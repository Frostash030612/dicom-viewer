/**
 * 文件说明：Generic 通用平面视口单元组件（src/generic/PlanarViewportCell.tsx）
 *
 * 【学习要点：Cornerstone3D v6 的 PlanarViewport 核心 5 步】
 * 1. enableElement({ viewportId, type: ViewportType.PLANAR, element }) —— 创建平面视口
 * 2. toolGroup.addViewport(viewportId, engineId) —— 绑定交互工具（调窗/切层/缩放/平移/测距）
 * 3. displaySetRegistry.add(displaySetId, data) —— 注册逻辑数据集
 * 4. await viewport.setDisplaySets({ displaySetId, options: { orientation } }) —— 挂载数据并自动推断 2D/3D 路径
 * 5. viewport.setDisplaySetAppearance(displaySetId, ...) + viewport.render() —— 声明式设置窗宽/反相并渲染
 *
 * 与旧版区别：不需要区分 StackViewport 和 VolumeViewport，同一个 PLANAR 视口
 * 既能渲染 2D 原始切片栈（不传 volumeId），也能渲染 3D MPR 切面（传入 volumeId + 切面方向），
 * 并完整复现旧版 StackViewportPanel 的自动兜底窗宽、MONOCHROME1 反相、CT 预设、滑块同步与容器自适应。
 */
import { useEffect, useRef, useState } from 'react';
import {
  Enums,
  imageLoader,
  utilities,
  type PlanarViewport,
  displaySetRegistry,
} from '@cornerstonejs/core';
import { ToolGroupManager } from '@cornerstonejs/tools';
import { initCornerstone } from '../services/cornerstoneInit';
import {
  SHARED_ENGINE_ID,
  getSharedRenderingEngine,
  resizeSharedRenderingEngine,
} from '../services/engineManager';
import type { VoiCommand, VoiRangeValue } from '../types/viewer';

// PLANAR 的 setDisplaySets 只接受这 4 个切面枚举（不能写成宽泛的 Enums.OrientationAxis，否则 TS 报错）
export type SupportedPlanarAxis =
  | Enums.OrientationAxis.ACQUISITION
  | Enums.OrientationAxis.AXIAL
  | Enums.OrientationAxis.SAGITTAL
  | Enums.OrientationAxis.CORONAL;

export interface PlanarViewportCellProps {
  /** 当前视口在全局共享 RenderingEngine 中的唯一 ID */
  viewportId: string;
  /** 要绑定的 ToolGroup ID（由父组件提前创建好） */
  toolGroupId?: string;
  /** 工具组重建版本号（防止 HMR 热更新或重建 ToolGroup 后视口脱离工具组导致鼠标失效） */
  toolGroupTick?: number;
  /** 当前序列的 DICOM 切片 imageId 数组 */
  imageIds: string[];
  /** 3D 体数据 ID：为 null/undefined 时走 2D 原始切片路径；有值且切面为 MPR 时走 3D 体切片路径 */
  volumeId?: string | null;
  /** 切面方向：ACQUISITION（原始采集面）/ AXIAL / SAGITTAL / CORONAL */
  orientation?: SupportedPlanarAxis;
  /** 当前视口是否可见（用于主阅片器切换 Tab 后触发画布尺寸重算） */
  visible?: boolean;
  /** 外部复位版本号（递增时触发视角与窗宽窗位一键复位） */
  resetTick?: number;
  /** DICOM 头部自带默认窗宽 / 窗位（缺少时自动按首帧像素范围兜底） */
  defaultWW?: number;
  defaultWL?: number;
  /** DICOM 像素斜率与截距（用于无默认 WW/WL 时换算真实像素值范围，如 FDG PET） */
  slope?: number;
  intercept?: number;
  /** 光度解释：若为 MONOCHROME1 则自动反相显示 */
  photometric?: string;
  /** 外部传入的自动兜底窗宽范围 */
  autoVoiRange?: VoiRangeValue;
  /** 外部触发的窗宽窗位预设命令（如 CT 肺窗 / 纵隔窗 / 骨窗） */
  voiCommand?: VoiCommand | null;
  /** 切层变化回调：将当前层索引与总层数同步给父组件底部滑块 */
  onSliceChange?: (current: number, total: number) => void;
  /** 调窗文字回调：将 WW / WL 文本同步给顶部全局导航栏 */
  onVoiTextChange?: (text: string) => void;
  /** 外部统一注册的共享 DisplaySet ID（三视图 MPR 必须共享同一个 displaySetId，CrosshairsTool 才会判定为同一场景并允许拖动联动） */
  displaySetId?: string | null;
  /** 左上角自定义切面名称，不传则默认显示 PLANAR 视口与渲染模式 */
  label?: string;
  /** 左上角标签边框和文字高亮色（红黄绿对应axial，sagittal，coronal） */
  accentColor?: string;
  /** 视口完成 setDisplaySets 与首帧渲染后的回调（用于三视图 MPR 等齐 3 个视口后再初始化十字线） */
  onReady?: (viewportId: string) => void;
  /** 三视图 MPR 模式下由 CrosshairsTool.resetCrosshairs 统一复位视角，避免重复复位冲突 */
  skipResetViewState?: boolean;
}

export function PlanarViewportCell({
  viewportId,
  toolGroupId,
  toolGroupTick = 0,
  imageIds,
  volumeId,
  orientation = Enums.OrientationAxis.ACQUISITION,
  visible = true,
  resetTick = 0,
  defaultWW,
  defaultWL,
  slope,
  intercept,
  photometric,
  autoVoiRange,
  voiCommand,
  onSliceChange,
  onVoiTextChange,
  displaySetId: externalDisplaySetId,
  label,
  accentColor = '#38bdf8',
  onReady,
  skipResetViewState = false,
}: PlanarViewportCellProps) {
  // 供 Cornerstone3D 挂载 WebGL Canvas 的真实 DOM 容器
  const elRef = useRef<HTMLDivElement | null>(null);

  // 用 Ref 持有最新回调，避免回调引用变化触发 Effect 1 反复销毁重建 WebGL 视口
  const onSliceChangeRef = useRef(onSliceChange);
  const onVoiTextChangeRef = useRef(onVoiTextChange);
  const onReadyRef = useRef(onReady);
  onSliceChangeRef.current = onSliceChange;
  onVoiTextChangeRef.current = onVoiTextChange;
  onReadyRef.current = onReady;

  // 右下角实时 HUD 状态：窗宽/窗位（WW/WL）、当前切片序号、底层实际渲染模式（stack/volume）
  const [voiText, setVoiText] = useState<string>('');
  const [sliceText, setSliceText] = useState<string>('');
  const [renderMode, setRenderMode] = useState<string>('');

  // 辅助函数：把 Cornerstone 的 { lower, upper } 区间换算成临床常用的 WW（窗宽）/ WL（窗位）文字
  function formatVoiRange(range?: { lower: number; upper: number }): string {
    if (!range) return '';
    const { windowWidth, windowCenter } = utilities.windowLevel.toWindowLevel(
      range.lower,
      range.upper
    );
    if (!Number.isFinite(windowWidth) || !Number.isFinite(windowCenter)) return '';
    return `WW: ${Math.round(windowWidth)} / WL: ${Math.round(windowCenter)}`;
  }

  // Effect 1（核心）：创建 PLANAR 视口 -> 绑定工具组 -> 注册 DisplaySet -> 挂载并应用初始窗宽/反相
  useEffect(() => {
    const element = elRef.current;
    if (!element || !imageIds.length) return;

    // 防止 React 严格模式二次挂载或快速切切面时，旧的异步回调晚回来覆盖新画面
    let cancelled = false;
    // 若父组件传入共享 displaySetId（如三视图 MPR），则直接复用；否则按视口 ID 自动注册
    const isManagedExternally = Boolean(externalDisplaySetId);
    const displaySetId = externalDisplaySetId || `ds:${viewportId}`;

    // 实时监听显示外观变化（v6 用 DISPLAY_SET_APPEARANCE_CHANGED 取代 VOI_MODIFIED）
    const handleVoiModified = (evt: Event) => {
      const detail = (evt as CustomEvent<{ effective?: { voiRange?: VoiRangeValue } }>).detail;
      const text = formatVoiRange(detail?.effective?.voiRange);
      if (text) {
        setVoiText(text);
        onVoiTextChangeRef.current?.(text); // 同步给顶部全局栏
      }
    };

    // 实时监听渲染完成事件（滚轮切层或滑块跳层后会触发 IMAGE_RENDERED，用于刷新 Slice 序号与滑块）
    const handleImageRendered = () => {
      const vp = getSharedRenderingEngine().getViewport(viewportId) as
        | PlanarViewport
        | undefined;
      if (!vp) return;
      try {
        // 关键：在 MPR（Sagittal/Coronal）切面下，getImageIds().length 仍是原始层数（如 29），
        // 必须用 getNumberOfSlices() 和 getSliceIndex() 才能拿到当前切面方向真实的重建总层数（如 520/640）
        const total = vp.getNumberOfSlices();
        const idx = vp.getSliceIndex();
        if (total > 0 && idx >= 0) {
          setSliceText(`Slice: ${idx + 1} / ${total}`);
          onSliceChangeRef.current?.(idx, total); // 反向同步父组件底部滑块
        }
      } catch {
        // 忽略刚初始化时索引未就绪的瞬间
      }
    };

    element.addEventListener(Enums.Events.DISPLAY_SET_APPEARANCE_CHANGED, handleVoiModified);
    element.addEventListener(Enums.Events.IMAGE_RENDERED, handleImageRendered);

    async function run() {
      // 确保 Cornerstone3D 核心与工具库全局初始化完成
      await initCornerstone();
      if (cancelled) return;

      const engine = getSharedRenderingEngine();

      // 【步骤 1】在全局共享 RenderingEngine 上启用 PLANAR 视口
      // 关键：必须把 orientation 写进 defaultOptions，否则 resize / resetViewState 时 resolveRequestedOrientation() 会回退成原始采集面（Axial）
      engine.enableElement({
        viewportId,
        type: Enums.ViewportType.PLANAR,
        element: element!,
        defaultOptions: {
          orientation,
          background: [0, 0, 0] as [number, number, number],
        },
      });

      // 【步骤 2】把当前视口加入父组件建好的 ToolGroup，从而获得滚轮切层/调窗/缩放/平移/测距能力
      if (toolGroupId) {
        try {
          ToolGroupManager.getToolGroup(toolGroupId)?.addViewport(
            viewportId,
            SHARED_ENGINE_ID
          );
        } catch {
          // 忽略重复绑定
        }
      }

      const vp = engine.getViewport(viewportId) as PlanarViewport;

      // 【步骤 3】向全局 DisplaySet 元数据表注册逻辑数据集（若父组件已统一注册共享 DisplaySet 则直接复用）
      // 注意：initialImageIdIndex 已移到下一步的挂载 options；写进 descriptor 会被 PlanarViewport 拒绝
      if (!isManagedExternally) {
        displaySetRegistry.add(displaySetId, {
          imageIds,
          ...(volumeId ? { volumeId } : {}),
        });
      }

      // 【步骤 4】统一挂载数据集（取代旧版 Stack/Volume 视口的 setStack/setVolumes）
      await vp.setDisplaySets({ displaySetId, options: { orientation, initialImageIdIndex: Math.floor(imageIds.length / 2) } });
      if (cancelled) return;

      // 【步骤 4.5】复现旧版 StackViewportPanel 的自动兜底窗宽（适配缺默认 WW/WL 的 PET）与 MONOCHROME1 自动反相
      let fallbackRange: VoiRangeValue | undefined = autoVoiRange;
      if (!fallbackRange && defaultWW && defaultWL !== undefined) {
        fallbackRange = utilities.windowLevel.toLowHighRange(defaultWW, defaultWL);
      } else if (!fallbackRange) {
        try {
          const img = await imageLoader.loadAndCacheImage(imageIds[0]);
          if (cancelled) return;
          if (Number.isFinite(img.minPixelValue) && Number.isFinite(img.maxPixelValue)) {
            const lower = img.minPixelValue * (slope ?? 1) + (intercept ?? 0);
            const upper = img.maxPixelValue * (slope ?? 1) + (intercept ?? 0);
            if (upper > lower) fallbackRange = { lower, upper };
          }
        } catch {
          // 忽略首帧像素范围读取失败，交由 Cornerstone 默认窗宽处理
        }
      }

      const initPresentation: { voiRange?: VoiRangeValue; invert?: boolean } = {};
      if (fallbackRange) initPresentation.voiRange = fallbackRange;
      if (photometric === 'MONOCHROME1') initPresentation.invert = true;

      if (initPresentation.voiRange || initPresentation.invert) {
        // v6 用声明式 setDisplaySetAppearance 替代旧版 vp.setProperties
        vp.setDisplaySetAppearance(displaySetId, initPresentation);
      }

      // 【步骤 5】触发 WebGL 渲染
      vp.render();

      // 首次挂载完成后，主动读取一次初始 WW/WL、切片序号与底层渲染模式，立即展示在角标上
      try {
        // v6 不再公开 getCurrentMode；用 render plan 描述当前平面对的绘制方式
        const firstLayer = vp.getRenderPlan()[0];
        if (firstLayer) {
          const renderPath = firstLayer.reslice === 'none' ? 'images' : 'volume';
          setRenderMode(`${renderPath} · ${firstLayer.draw}`);
        } else {
          setRenderMode('');
        }
        const initialRange =
          vp.getDisplaySetAppearance(displaySetId)?.voiRange ??
          vp.getDefaultVOIRange(displaySetId);
        const text = formatVoiRange(initialRange);
        if (text) {
          setVoiText(text);
          onVoiTextChangeRef.current?.(text);
        }
        handleImageRendered();
      } catch {
        // 忽略读取异常
      }

      // 通知父组件：当前视口已完成 setDisplaySets 和首帧渲染（三视图 MPR 用来等齐 3 个视口后激活十字线）
      onReadyRef.current?.(viewportId);
    }

    void run();

    // 清理函数：切换序列/切面或卸载组件时，依次解绑事件、注销元数据、移出工具组并销毁视口
    return () => {
      cancelled = true;
      element.removeEventListener(Enums.Events.DISPLAY_SET_APPEARANCE_CHANGED, handleVoiModified);
      element.removeEventListener(Enums.Events.IMAGE_RENDERED, handleImageRendered);
      if (!isManagedExternally) {
        // 只注销本组件自己注册的 DisplaySet；外部共享的（如三视图 MPR）由父组件统一注销
        displaySetRegistry.remove(displaySetId);
      }
      if (toolGroupId) {
        try {
          ToolGroupManager.getToolGroup(toolGroupId)?.removeViewports(
            SHARED_ENGINE_ID,
            viewportId
          );
        } catch {
          // 忽略解绑异常
        }
      }
      try {
        getSharedRenderingEngine().disableElement(viewportId);
      } catch {
        // 忽略重复销毁
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewportId, toolGroupId, imageIds, volumeId, orientation, externalDisplaySetId]);

  // Effect 2：工具组重建（例如 Vite HMR 热更新）时重新绑定当前视口，避免鼠标左/中/右键与滚轮脱离工具组
  useEffect(() => {
    if (!toolGroupId || !toolGroupTick) return;
    const engine = getSharedRenderingEngine();
    if (!engine.getViewport(viewportId)) return;
    try {
      ToolGroupManager.getToolGroup(toolGroupId)?.addViewport(
        viewportId,
        SHARED_ENGINE_ID
      );
    } catch {
      // 忽略重复绑定
    }
  }, [viewportId, toolGroupId, toolGroupTick]);

  // Effect 3：响应 CT 肺窗 / 纵隔窗 / 骨窗预设命令（通过 setDisplaySetPresentation 下发 voiRange）
  useEffect(() => {
    if (!voiCommand) return;
    const vp = getSharedRenderingEngine().getViewport(viewportId) as
      | PlanarViewport
      | undefined;
    if (!vp) return;

    const displaySetId = externalDisplaySetId || `ds:${viewportId}`;
    try {
      vp.setDisplaySetAppearance(displaySetId, { voiRange: voiCommand.range });
      vp.render();
      const text = formatVoiRange(voiCommand.range);
      if (text) {
        setVoiText(text);
        onVoiTextChangeRef.current?.(text);
      }
    } catch {
      // 忽略视口尚未就绪时的预设指令
    }
  }, [voiCommand, viewportId, externalDisplaySetId]);

  // Effect 4：响应顶部「全部复位」指令，通过 Generic 原生 API 一键恢复视角与默认窗宽窗位
  useEffect(() => {
    if (!resetTick) return;
    const vp = getSharedRenderingEngine().getViewport(viewportId) as
      | PlanarViewport
      | undefined;
    if (!vp) return;

    const displaySetId = externalDisplaySetId || `ds:${viewportId}`;
    try {
      if (!skipResetViewState) {
        vp.resetViewState();
      }
      vp.resetDisplaySetAppearance(displaySetId);
      // 复位后若为 MONOCHROME1，仍需保持反相显示
      if (photometric === 'MONOCHROME1') {
        vp.setDisplaySetAppearance(displaySetId, { invert: true });
      }
      vp.render();

      const resetRange =
        vp.getDisplaySetAppearance(displaySetId)?.voiRange ??
        vp.getDefaultVOIRange(displaySetId);
      const text = formatVoiRange(resetRange);
      if (text) {
        setVoiText(text);
        onVoiTextChangeRef.current?.(text);
      }
    } catch {
      // 忽略未挂载完成时的复位异常
    }
  }, [resetTick, viewportId, photometric, skipResetViewState, externalDisplaySetId]);

  // Effect 5：监听容器真实尺寸变化（仅在可见且宽高变化超过 1px 时触发），彻底杜绝 ResizeObserver 死循环
  useEffect(() => {
    const element = elRef.current;
    if (!element || !visible) return;
    let lastW = element.clientWidth;
    let lastH = element.clientHeight;
    const ro = new ResizeObserver(() => {
      const w = element.clientWidth;
      const h = element.clientHeight;
      if (Math.abs(w - lastW) <= 1 && Math.abs(h - lastH) <= 1) return;
      lastW = w;
      lastH = h;
      resizeSharedRenderingEngine();
    });
    ro.observe(element);
    return () => ro.disconnect();
  }, [visible]);

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: '#000',
        borderRadius: 6,
        overflow: 'hidden',
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Cornerstone3D 渲染画布容器 */}
      <div ref={elRef} style={{ width: '100%', height: '100%' }} />

      {/* 左上角：显示切面名称与底层渲染路径 */}
      {(label || renderMode) && (
        <div
          style={{
            position: 'absolute',
            top: 8,
            left: 10,
            padding: '2px 8px',
            borderRadius: 4,
            background: 'rgba(15, 23, 42, 0.78)',
            border: `1px solid ${accentColor}`,
            color: accentColor,
            fontSize: 11.5,
            fontWeight: 600,
            pointerEvents: 'none',
          }}
        >
          {label ? `${label}${renderMode ? ` · ${renderMode}` : ''}` : `PLANAR · ${renderMode}`}
        </div>
      )}

      {/* 右下角：实时显示切片序号与调窗数值（WW / WL） */}
      {(sliceText || voiText) && (
        <div
          style={{
            position: 'absolute',
            right: 12,
            bottom: 10,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            gap: 3,
            padding: '4px 8px',
            borderRadius: 6,
            background: 'rgba(15, 23, 42, 0.68)',
            color: '#e2e8f0',
            fontSize: 12,
            fontVariantNumeric: 'tabular-nums',
            pointerEvents: 'none',
          }}
        >
          {sliceText && <div>{sliceText}</div>}
          {voiText && <div style={{ color: '#7dd3fc', fontWeight: 600 }}>{voiText}</div>}
        </div>
      )}
    </div>
  );
}
