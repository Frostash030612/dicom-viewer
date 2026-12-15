/**
 * 文件说明：Generic 工作台编排组件（src/generic/GenericWorkspace.tsx）
 *
 * 【组件职责】
 * 1. 同时服务两个入口：独立学习沙盒（generic-demo.html）与主阅片器的「Generic」标签页；
 * 2. 管理 Generic 专属的交互工具组（GENERIC_PLANAR_TOOL_GROUP），与旧版 Stack/Volume 工具组完全隔离；
 * 3. 完整复现旧版 StackViewportPanel 的全部 2D 交互能力：
 *    - 滚轮与底部滑块双向同步切层
 *    - 左键工具切换（调窗 / 测距 / 缩放 / 平移）+ 清空测距 + 键盘 Delete 删单条测距
 *    - CT 模态专属窗宽预设（肺窗 / 纵隔窗 / 骨窗）
 *    - 同时支持在同一视口内直接切换到 Axial / Sagittal / Coronal 3D MPR 切面
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Enums, utilities as csUtilities, type PlanarViewport } from '@cornerstonejs/core';
import {
  Enums as ToolEnums,
  ToolGroupManager,
  WindowLevelTool,
  PanTool,
  ZoomTool,
  StackScrollTool,
  LengthTool,
  annotation,
  CrosshairsTool,
} from '@cornerstonejs/tools';
import { initCornerstone } from '../services/cornerstoneInit';
import { getSharedRenderingEngine, resizeSharedRenderingEngine } from '../services/engineManager';
import {
  registerPlanarDisplaySet,
  unregisterPlanarDisplaySet,
} from './displaySetRegistry';
import type { ActiveSeries, LeftTool, VoiCommand, VoiRangeValue } from '../types/viewer';
import { PlanarViewportCell, type SupportedPlanarAxis } from './PlanarViewportCell';

// Generic 视口 ID 与专属工具组 ID（避免与旧版 STACK_TOOL_GROUP / VOLUME_TOOL_GROUP 冲突）
const GENERIC_VIEWPORT_ID = 'GENERIC_PLANAR_DEMO';
const GENERIC_TOOL_GROUP_ID = 'GENERIC_PLANAR_TOOL_GROUP';
// Generic 三视图MPR专属视口ID和工具组ID
const GENERIC_MPR_AXIAL_VP = 'GENERIC_MPR_AXIAL_VP';
const GENERIC_MPR_SAGITTAL_VP = 'GENERIC_MPR_SAGITTAL_VP';
const GENERIC_MPR_CORONAL_VP = 'GENERIC_MPR_CORONAL_VP';
const GENERIC_MPR_TOOL_GROUP_ID = 'GENERIC_MPR_TOOL_GROUP';

// 顶部左键工具按钮 -> Cornerstone3D Tools 内部工具名映射表
const LEFT_TOOL_MAP: Record<LeftTool, string> = {
  WindowLevel: WindowLevelTool.toolName,
  Length: LengthTool.toolName,
  Zoom: ZoomTool.toolName,
  Pan: PanTool.toolName,
};

export interface GenericWorkspaceProps {
  /** 当前活跃的 DICOM 序列（包含 imageIds 等信息） */
  series: ActiveSeries | null;
  /** 共享 3D Volume ID（多层连续序列构建完成后传入，用于 Axial/Sagittal/Coronal MPR） */
  volumeId: string | null;
  /** Volume 构建状态提示文案（按钮禁用时作为 hover 提示） */
  volumeStatus: string;
  /** 当前工作台是否处于可见状态 */
  visible: boolean;
  /** 自动兜底窗宽范围（来自 App 层的共享计算结果） */
  autoVoiRange?: VoiRangeValue;
  /** 外部（顶部工具栏）触发的窗宽预设指令 */
  voiCommand: VoiCommand | null;
  /** 顶部「全部复位」递增版本号 */
  resetTick: number;
  /** 可选回调：将实时 WW/WL 上报给主阅片器顶部全局状态栏 */
  onVoiTextChange?: (text: string) => void;
}

// 顶部 4 个切面切换按钮配置
const ORIENTATION_OPTIONS: Array<{
  axis: SupportedPlanarAxis;
  label: string;
  needVolume: boolean;
}> = [
  { axis: Enums.OrientationAxis.ACQUISITION, label: '2D 原始', needVolume: false },
  { axis: Enums.OrientationAxis.AXIAL, label: 'Axial', needVolume: true },
  { axis: Enums.OrientationAxis.SAGITTAL, label: 'Sagittal', needVolume: true },
  { axis: Enums.OrientationAxis.CORONAL, label: 'Coronal', needVolume: true },
];

export function GenericWorkspace({
  series,
  volumeId,
  volumeStatus,
  visible,
  autoVoiRange,
  voiCommand,
  resetTick,
  onVoiTextChange,
}: GenericWorkspaceProps) {
  // 工具组版本号（>0 表示已就绪；每次重建递增，确保 HMR 热更新后子视口自动重新绑定工具组）
  const [toolGroupTick, setToolGroupTick] = useState(0);
  // 布局模式：'single' 单窗 | 'mpr' 三视图 MPR（左大 Axial + 右上 Sagittal + 右下 Coronal）
  const [genericLayout, setGenericLayout] = useState<'single' | 'mpr'>('single');
  // 当前选中的切面方向（单窗模式下生效，默认看 2D 原始切片）
  const [axis, setAxis] = useState<SupportedPlanarAxis>(Enums.OrientationAxis.ACQUISITION);
  // 当前选中的鼠标左键交互工具（默认调窗）
  const [leftTool, setLeftTool] = useState<LeftTool>('WindowLevel');
  // 底部切层滑块状态（与 PlanarViewportCell 滚轮切层双向同步）
  const [currentSlice, setCurrentSlice] = useState(0);
  const [totalSlices, setTotalSlices] = useState(0);
  // Generic 内部 CT 窗宽预设命令（独立沙盒无顶部全局栏时也能直接点肺窗/纵隔窗/骨窗）
  const [localVoiCmd, setLocalVoiCmd] = useState<VoiCommand | null>(null);

  // 安全回退：当前序列没有 3D Volume 时自动回退到单窗 2D
  const effectiveLayout: 'single' | 'mpr' =
    genericLayout === 'mpr' && !volumeId ? 'single' : genericLayout;

  // 记录三视图 MPR 中已经完成首帧渲染的视口 ID 与计数，等齐 3 个后再激活 CrosshairsTool
  const mprReadySetRef = useRef<Set<string>>(new Set());
  const [mprReadyCount, setMprReadyCount] = useState(0);
  // 三视图 MPR 共享的逻辑 DisplaySet ID（3 个切面必须挂载同一个 displaySetId，CrosshairsTool 才会判定为同一场景允许拖动联动）
  const [mprDisplaySetId, setMprDisplaySetId] = useState<string | null>(null);

  // 合并外部（顶部栏）与内部（Generic 工具栏）的窗宽预设命令，取 tick 更新的一条
  const effectiveVoiCommand =
    localVoiCmd && (!voiCommand || localVoiCmd.tick >= voiCommand.tick)
      ? localVoiCmd
      : voiCommand;

  // Effect 1：创建 Generic 专属 ToolGroup，并注册所有交互工具与默认鼠标按键绑定
  useEffect(() => {
    let cancelled = false;

    async function setupToolGroup() {
      await initCornerstone();
      if (cancelled) return;

      // 先清理可能残留的同名旧工具组（兼容 HMR 热更新与 React 严格模式）
      ToolGroupManager.destroyToolGroup(GENERIC_TOOL_GROUP_ID);
      const group = ToolGroupManager.createToolGroup(GENERIC_TOOL_GROUP_ID);
      if (!group) return;

      // 向该工具组添加交互工具（工具类本身已在 cornerstoneInit.ts 全局 addTool 过）
      group.addTool(WindowLevelTool.toolName);
      group.addTool(PanTool.toolName);
      group.addTool(ZoomTool.toolName);
      group.addTool(StackScrollTool.toolName);
      group.addTool(LengthTool.toolName);

      // 配置默认鼠标绑定：左键调窗、中键平移、右键缩放、滚轮切层
      group.setToolActive(WindowLevelTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
      });
      group.setToolActive(PanTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Auxiliary }],
      });
      group.setToolActive(ZoomTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary }],
      });
      group.setToolActive(StackScrollTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Wheel }],
      });

      // 同时创建三视图 MPR 专属工具组（与旧版 MprViewportPanel.tsx 保持一致的红/黄/绿十字线配色）
      ToolGroupManager.destroyToolGroup(GENERIC_MPR_TOOL_GROUP_ID);
      const mprGroup = ToolGroupManager.createToolGroup(GENERIC_MPR_TOOL_GROUP_ID);
      if (mprGroup) {
        mprGroup.addTool(CrosshairsTool.toolName, {
          getReferenceLineColor: (viewportId: string) => {
            if (viewportId === GENERIC_MPR_AXIAL_VP) return 'rgb(239, 68, 68)';    // 红色轴位
            if (viewportId === GENERIC_MPR_SAGITTAL_VP) return 'rgb(250, 204, 21)'; // 黄色矢位
            return 'rgb(34, 197, 94)';                                              // 绿色冠位
          },
          // @cornerstonejs/tools@5.28.1 在 GenericViewport 上暂未实现层厚拖拽（OPERATION.SLAB 直接 return），隐藏方块手柄避免误导
          getReferenceLineSlabThicknessControlsOn: () => false,
        });
        mprGroup.addTool(PanTool.toolName);
        mprGroup.addTool(ZoomTool.toolName);
        mprGroup.addTool(StackScrollTool.toolName);

        // 初始先将 CrosshairsTool 置为禁用，等三视图 3 个 PlanarViewportCell 都完成 setDisplaySets 后再激活
        mprGroup.setToolDisabled(CrosshairsTool.toolName);
        mprGroup.setToolActive(PanTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Auxiliary }],
        });
        mprGroup.setToolActive(ZoomTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary }],
        });
        mprGroup.setToolActive(StackScrollTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Wheel }],
        });
      }

      setToolGroupTick((t) => t + 1);
    }

    void setupToolGroup();

    return () => {
      cancelled = true;
      try {
        ToolGroupManager.destroyToolGroup(GENERIC_TOOL_GROUP_ID);
        ToolGroupManager.destroyToolGroup(GENERIC_MPR_TOOL_GROUP_ID);
      } catch {
        // 忽略卸载异常
      }
    };
  }, []);

  // Effect 2：当用户点击顶部「调窗 / 测距 / 缩放 / 平移」时，动态切换鼠标左键（Primary）绑定的工具
  useEffect(() => {
    if (!toolGroupTick) return;
    const group = ToolGroupManager.getToolGroup(GENERIC_TOOL_GROUP_ID);
    if (!group) return;

    // 关键：Cornerstone3D 的 setToolActive 默认会「追加」按键绑定而不会清除旧绑定，
    // 所以切换前必须先用 removeAllBindings: true 清空左键组工具的旧绑定，防止平移/缩放持续抢占左键
    for (const toolName of Object.values(LEFT_TOOL_MAP)) {
      group.setToolPassive(toolName, { removeAllBindings: true });
    }

    const targetName = LEFT_TOOL_MAP[leftTool];
    const panBindings = [{ mouseButton: ToolEnums.MouseBindings.Auxiliary }];
    const zoomBindings = [{ mouseButton: ToolEnums.MouseBindings.Secondary }];

    if (targetName === PanTool.toolName) {
      panBindings.unshift({ mouseButton: ToolEnums.MouseBindings.Primary });
    } else if (targetName === ZoomTool.toolName) {
      zoomBindings.unshift({ mouseButton: ToolEnums.MouseBindings.Primary });
    } else {
      group.setToolActive(targetName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
      });
    }

    // 始终保留中键平移与右键缩放快捷键（若左键也选中了平移/缩放，则同时响应左键）
    group.setToolActive(PanTool.toolName, { bindings: panBindings });
    group.setToolActive(ZoomTool.toolName, { bindings: zoomBindings });
  }, [toolGroupTick, leftTool]);

  // Effect 3：键盘 Delete / Backspace 删除当前选中的单条测距线（复现旧版 StackViewportPanel 交互）
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key !== 'Delete' && evt.key !== 'Backspace') return;
      const tag = (evt.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const selectedUids = annotation.selection.getAnnotationsSelected();
      if (!selectedUids.length) return;

      let removed = false;
      for (const uid of selectedUids) {
        const ann = annotation.state.getAnnotation(uid);
        if (ann?.metadata?.toolName === LengthTool.toolName) {
          annotation.state.removeAnnotation(uid);
          removed = true;
        }
      }
      if (removed) {
        evt.preventDefault();
        try {
          getSharedRenderingEngine().getViewport(GENERIC_VIEWPORT_ID)?.render();
        } catch {
          // 忽略渲染异常
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible]);

  // 切到空序列时重置底部滑块状态
  useEffect(() => {
    if (!series) {
      setCurrentSlice(0);
      setTotalSlices(0);
    }
  }, [series]);

  // 为三视图 MPR 统一注册 1 份共享 DisplaySet（Axial / Sagittal / Coronal 共同引用同一个 dataId）
  useEffect(() => {
    if (!series || !volumeId) {
      setMprDisplaySetId(null);
      return;
    }
    const sharedId = `generic-mpr:${volumeId}`;
    registerPlanarDisplaySet(sharedId, {
      imageIds: series.imageIds,
      initialImageIdIndex: Math.floor(series.imageIds.length / 2),
      volumeId,
    });
    setMprDisplaySetId(sharedId);
    return () => {
      unregisterPlanarDisplaySet(sharedId);
    };
  }, [series, volumeId]);

  // 切换布局或序列时清空三视图就绪计数；切回单窗时禁用 CrosshairsTool（顺带清理残留交互锁）
  useEffect(() => {
    mprReadySetRef.current.clear();
    setMprReadyCount(0);
    if (effectiveLayout !== 'mpr') {
      try {
        ToolGroupManager.getToolGroup(GENERIC_MPR_TOOL_GROUP_ID)?.setToolDisabled(
          CrosshairsTool.toolName
        );
      } catch {
        // ignore
      }
    }
  }, [effectiveLayout, series, volumeId, mprDisplaySetId]);

  // 子视口完成 setDisplaySets 与首帧渲染后登记就绪状态
  const handleMprViewportReady = useCallback((vpId: string) => {
    if (!mprReadySetRef.current.has(vpId)) {
      mprReadySetRef.current.add(vpId);
      setMprReadyCount(mprReadySetRef.current.size);
    }
  }, []);

  // 等 3 个 MPR 视口全部就绪（或 HMR 重建 ToolGroup 后），统一把 3 个视口绑进 mprGroup 并激活十字线与滚轮/缩放/平移
  useEffect(() => {
    if (effectiveLayout !== 'mpr' || !toolGroupTick || mprReadyCount < 3) return;
    const raf = requestAnimationFrame(() => {
      const mprGroup = ToolGroupManager.getToolGroup(GENERIC_MPR_TOOL_GROUP_ID);
      if (!mprGroup) return;
      try {
        // 幂等绑定 3 个视口（防止 HMR 重建工具组后漏绑）
        const engine = getSharedRenderingEngine();
        for (const vpId of [
          GENERIC_MPR_AXIAL_VP,
          GENERIC_MPR_SAGITTAL_VP,
          GENERIC_MPR_CORONAL_VP,
        ]) {
          if (engine.getViewport(vpId)) {
            mprGroup.addViewport(vpId, engine.id);
          }
        }
        mprGroup.setToolActive(CrosshairsTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
        });
        mprGroup.setToolActive(PanTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Auxiliary }],
        });
        mprGroup.setToolActive(ZoomTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary }],
        });
        mprGroup.setToolActive(StackScrollTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Wheel }],
        });
      } catch {
        // 忽略切换过程中的瞬时异常
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [effectiveLayout, toolGroupTick, mprReadyCount]);

  // 三视图 MPR 模式下响应顶部「全部复位」：
  // 避坑（@cornerstonejs/tools@5.28.1 官方 Bug）：CrosshairsTool.resetCrosshairs() 内部调用
  // viewport.resetViewState() 会触发 CAMERA_RESET -> onResetCamera() -> 再次调用 resetCrosshairs() 导致无限递归卡死。
  // 解决：先临时禁用 CrosshairsTool 解绑监听器 -> 手动复位 3 个视口 -> 再重新激活 CrosshairsTool 居中重绘十字线。
  useEffect(() => {
    if (!resetTick || effectiveLayout !== 'mpr') return;
    let raf2: number | null = null;
    const raf1 = requestAnimationFrame(() => {
      const mprGroup = ToolGroupManager.getToolGroup(GENERIC_MPR_TOOL_GROUP_ID);
      if (!mprGroup) return;
      try {
        mprGroup.setToolDisabled(CrosshairsTool.toolName);
        const engine = getSharedRenderingEngine();
        const vpIds = [
          GENERIC_MPR_AXIAL_VP,
          GENERIC_MPR_SAGITTAL_VP,
          GENERIC_MPR_CORONAL_VP,
        ];
        for (const vpId of vpIds) {
          const vp = engine.getViewport(vpId) as PlanarViewport | undefined;
          if (!vp) continue;
          vp.resetViewState();
          // resetViewState() 只复位缩放/平移/旋转，不复位当前切片层号，需显式回到中间层让十字线居中
          const total = vp.getNumberOfSlices();
          if (total > 0) {
            void vp.setImageIdIndex(Math.floor(total / 2));
          }
          vp.render();
        }
        // 等下一帧 3 个视口完成复位后的相机与切片更新，再重新激活十字线并重绘
        raf2 = requestAnimationFrame(() => {
          try {
            mprGroup.setToolActive(CrosshairsTool.toolName, {
              bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
            });
            for (const vpId of vpIds) {
              engine.getViewport(vpId)?.render();
            }
          } catch {
            // ignore
          }
        });
      } catch {
        // ignore
      }
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2 !== null) cancelAnimationFrame(raf2);
    };
  }, [resetTick, effectiveLayout]);

  // 切换单窗/三视图布局时，重算共享渲染引擎画布尺寸
  useEffect(() => {
    if (!visible) return;
    const raf = requestAnimationFrame(() => resizeSharedRenderingEngine());
    return () => cancelAnimationFrame(raf);
  }, [visible, effectiveLayout]);

  // 一键清空全部测距线（只删除 LengthTool 标注，不影响 MPR 十字定位线）
  function handleClearLengthAnnotations() {  
    for (const ann of annotation.state.getAllAnnotations()) {
      if (ann.metadata?.toolName === LengthTool.toolName && ann.annotationUID) {
        annotation.state.removeAnnotation(ann.annotationUID);
      }
    }
    try {
      getSharedRenderingEngine().getViewport(GENERIC_VIEWPORT_ID)?.render();
    } catch {
      // 忽略渲染异常
    }
  }

  // 点击 CT 肺窗 / 纵隔窗 / 骨窗快捷预设，生成递增 tick 命令下发给 PlanarViewportCell
  function handleApplyCtPreset(ww: number, wl: number) {
    const range = csUtilities.windowLevel.toLowHighRange(ww, wl);
    setLocalVoiCmd((prev) => ({
      range,
      tick: Math.max(prev?.tick ?? 0, voiCommand?.tick ?? 0) + 1,
    }));
  }

  // 拖动底部滑块跳转切片（PlanarViewport 原生支持 setImageIdIndex）
  async function handleSliceSliderChange(index: number) {
    setCurrentSlice(index);
    const vp = getSharedRenderingEngine().getViewport(GENERIC_VIEWPORT_ID) as
      | PlanarViewport
      | undefined;
    if (!vp) return;
    try {
      await vp.setImageIdIndex(index);
    } catch {
      // 忽略越界或未就绪异常
    }
  }

  // 安全回退：若当前序列不支持或尚未建好 3D Volume，自动回到 2D 原始切片，避免引用空 volumeId
  const activeAxis: SupportedPlanarAxis =
    axis !== Enums.OrientationAxis.ACQUISITION && !volumeId
      ? Enums.OrientationAxis.ACQUISITION
      : axis;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        visibility: visible ? 'visible' : 'hidden',
        pointerEvents: visible ? 'auto' : 'none',
        zIndex: visible ? 2 : 0,
      }}
    >
      {/* 顶部控制栏：左侧切换切面，右侧切换左键工具、清空测距及 CT 窗宽预设 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          padding: '8px 12px',
          background: '#111827',
          border: '1px solid #1e293b',
          borderRadius: 8,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, color: '#94a3b8' }}>布局：</span>
          <button
            onClick={() => setGenericLayout('single')}
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              border: `1px solid ${effectiveLayout === 'single' ? '#0284c7' : '#334155'}`,
              background: effectiveLayout === 'single' ? '#0284c7' : '#1e293b',
              color: '#f8fafc',
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            单窗
          </button>
          <button
            disabled={!volumeId}
            title={volumeId ? '用 3 个 PlanarViewportCell 组成三视图 MPR + 十字线联动' : volumeStatus}
            onClick={() => setGenericLayout('mpr')}
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              border: `1px solid ${effectiveLayout === 'mpr' ? '#0284c7' : '#334155'}`,
              background: effectiveLayout === 'mpr' ? '#0284c7' : '#1e293b',
              color: !volumeId ? '#64748b' : '#f8fafc',
              fontSize: 12,
              cursor: !volumeId ? 'not-allowed' : 'pointer',
              opacity: !volumeId ? 0.55 : 1,
            }}
          >
            三视图 MPR
          </button>

          {/* 仅在单窗模式下显示 4 个切面切换按钮 */}
          {effectiveLayout === 'single' && (
            <>
              <span style={{ color: '#475569' }}>|</span>
              <span style={{ fontSize: 12.5, color: '#94a3b8' }}>切面：</span>
              {ORIENTATION_OPTIONS.map((opt) => {
                const disabled = opt.needVolume && !volumeId;
                const active = activeAxis === opt.axis;
                return (
                  <button
                    key={opt.axis}
                    disabled={disabled}
                    title={disabled ? volumeStatus : opt.label}
                    onClick={() => setAxis(opt.axis)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 6,
                      border: `1px solid ${active ? '#0f766e' : '#334155'}`,
                      background: active ? '#0f766e' : '#1e293b',
                      color: disabled ? '#64748b' : '#f8fafc',
                      fontSize: 12,
                      cursor: disabled ? 'not-allowed' : 'pointer',
                      opacity: disabled ? 0.55 : 1,
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {/* 单窗模式显示左键工具与清空测距；三视图 MPR 模式左键专用于拖动红/黄/绿十字定位线 */}
          {effectiveLayout === 'single' ? (
            <>
              <span style={{ fontSize: 12, color: '#94a3b8' }}>左键工具：</span>
              {([
                ['WindowLevel', '调窗'],
                ['Length', '测距'],
                ['Zoom', '缩放'],
                ['Pan', '平移'],
              ] as [LeftTool, string][]).map(([tool, label]) => {
                const active = leftTool === tool;
                return (
                  <button
                    key={tool}
                    onClick={() => setLeftTool(tool)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 6,
                      border: `1px solid ${active ? '#4f46e5' : '#334155'}`,
                      background: active ? '#4f46e5' : '#1e293b',
                      color: '#f8fafc',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    {label}
                  </button>
                );
              })}

              {/* 一键清空测距标注（同时支持点选单条测距线后按 Delete 删除） */}
              <button
                onClick={handleClearLengthAnnotations}
                title="清空全部测距线（点选单条按 Delete 可单独删除）"
                style={{
                  padding: '4px 9px',
                  borderRadius: 6,
                  border: '1px solid #7f1d1d',
                  background: '#450a0a',
                  color: '#fecaca',
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                清空测距
              </button>
            </>
          ) : (
            <span style={{ fontSize: 12, color: '#7dd3fc' }}>
              左键拖动红/黄/绿十字定位线联动三视图
            </span>
          )}

          {/* 肺窗 / 纵隔窗 / 骨窗仅在 CT 模态下显示（MR / PET 无统一 HU 刻度） */}
          {series?.modality === 'CT' && (
            <>
              <span style={{ color: '#475569' }}>|</span>
              <button
                onClick={() => handleApplyCtPreset(1500, -600)}
                style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 12, cursor: 'pointer' }}
              >
                肺窗
              </button>
              <button
                onClick={() => handleApplyCtPreset(400, 40)}
                style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 12, cursor: 'pointer' }}
              >
                纵隔窗
              </button>
              <button
                onClick={() => handleApplyCtPreset(2000, 400)}
                style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 12, cursor: 'pointer' }}
              >
                骨窗
              </button>
            </>
          )}

          <span style={{ fontSize: 11.5, color: '#64748b', marginLeft: 4 }}>
            滚轮切层 · 右键缩放 · 中键平移
          </span>
        </div>
      </div>

      {/* 主视口区域：等 ToolGroup 建好后再挂载 PlanarViewportCell */}
      <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        {!series ? (
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px dashed #334155',
              borderRadius: 8,
              background: '#0f172a',
              color: '#94a3b8',
              fontSize: 13.5,
            }}
          >
            请先选择一个本地 DICOM 文件夹
          </div>
        ) : !toolGroupTick ? null : effectiveLayout === 'single' ? (
          <PlanarViewportCell
            viewportId={GENERIC_VIEWPORT_ID}
            toolGroupId={GENERIC_TOOL_GROUP_ID}
            toolGroupTick={toolGroupTick}
            imageIds={series.imageIds}
            // 2D 原始模式不传 volumeId（走 2D Stack 路径）；MPR 模式传 volumeId（走 3D Volume 路径）
            volumeId={activeAxis === Enums.OrientationAxis.ACQUISITION ? null : volumeId}
            orientation={activeAxis}
            visible={visible}
            resetTick={resetTick}
            defaultWW={series.defaultWW}
            defaultWL={series.defaultWL}
            slope={series.slope}
            intercept={series.intercept}
            photometric={series.photometric}
            autoVoiRange={autoVoiRange}
            voiCommand={effectiveVoiCommand}
            onSliceChange={(idx, total) => {
              setCurrentSlice(idx);
              setTotalSlices(total);
            }}
            onVoiTextChange={onVoiTextChange}
          />
        ) : !mprDisplaySetId ? null : (
          /* 三视图 MPR（左大 Axial + 右上 Sagittal + 右下 Coronal），共享同一个 mprDisplaySetId 实现十字线联动 */
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'grid',
              gridTemplateColumns: '1.35fr 1fr',
              gridTemplateRows: '1fr 1fr',
              gap: 8,
            }}
          >
            <div style={{ gridRow: '1 / span 2', minHeight: 0 }}>
              <PlanarViewportCell
                viewportId={GENERIC_MPR_AXIAL_VP}
                toolGroupId={GENERIC_MPR_TOOL_GROUP_ID}
                toolGroupTick={toolGroupTick}
                displaySetId={mprDisplaySetId}
                imageIds={series.imageIds}
                volumeId={volumeId}
                orientation={Enums.OrientationAxis.AXIAL}
                visible={visible}
                resetTick={resetTick}
                label="Axial (轴位)"
                accentColor="#ef4444"
                defaultWW={series.defaultWW}
                defaultWL={series.defaultWL}
                slope={series.slope}
                intercept={series.intercept}
                photometric={series.photometric}
                autoVoiRange={autoVoiRange}
                voiCommand={effectiveVoiCommand}
                onReady={handleMprViewportReady}
                skipResetViewState={true}
              />
            </div>
            <div style={{ minHeight: 0 }}>
              <PlanarViewportCell
                viewportId={GENERIC_MPR_SAGITTAL_VP}
                toolGroupId={GENERIC_MPR_TOOL_GROUP_ID}
                toolGroupTick={toolGroupTick}
                displaySetId={mprDisplaySetId}
                imageIds={series.imageIds}
                volumeId={volumeId}
                orientation={Enums.OrientationAxis.SAGITTAL}
                visible={visible}
                resetTick={resetTick}
                label="Sagittal (矢状位)"
                accentColor="#facc15"
                defaultWW={series.defaultWW}
                defaultWL={series.defaultWL}
                slope={series.slope}
                intercept={series.intercept}
                photometric={series.photometric}
                autoVoiRange={autoVoiRange}
                voiCommand={effectiveVoiCommand}
                onReady={handleMprViewportReady}
                skipResetViewState={true}
              />
            </div>
            <div style={{ minHeight: 0 }}>
              <PlanarViewportCell
                viewportId={GENERIC_MPR_CORONAL_VP}
                toolGroupId={GENERIC_MPR_TOOL_GROUP_ID}
                toolGroupTick={toolGroupTick}
                displaySetId={mprDisplaySetId}
                imageIds={series.imageIds}
                volumeId={volumeId}
                orientation={Enums.OrientationAxis.CORONAL}
                visible={visible}
                resetTick={resetTick}
                label="Coronal (冠状位)"
                accentColor="#22c55e"
                defaultWW={series.defaultWW}
                defaultWL={series.defaultWL}
                slope={series.slope}
                intercept={series.intercept}
                photometric={series.photometric}
                autoVoiRange={autoVoiRange}
                voiCommand={effectiveVoiCommand}
                onReady={handleMprViewportReady}
                skipResetViewState={true}
              />
            </div>
          </div>
        )}
      </div>

      {/* 底部切层滑块（与滚轮切层双向同步，仅单窗多层序列显示） */}
      {effectiveLayout === 'single' && totalSlices > 1 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '2px 4px',
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: 12, color: '#cbd5e1', minWidth: 84 }}>
            切片 {Math.min(currentSlice, totalSlices - 1) + 1} / {totalSlices}
          </span>
          <input
            type="range"
            min={0}
            max={totalSlices - 1}
            value={Math.min(currentSlice, totalSlices - 1)}
            onChange={(e) => void handleSliceSliderChange(Number(e.target.value))}
            style={{ flex: 1, cursor: 'pointer' }}
          />
        </div>
      )}
    </div>
  );
}
