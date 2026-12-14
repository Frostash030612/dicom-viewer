/**
 * 文件说明：Generic 工作台编排组件（src/generic/GenericWorkspace.tsx）
 *
 * 【组件职责】
 * 1. 同时服务两个入口：独立学习沙盒（generic-demo.html）与主阅片器的「Generic」标签页；
 * 2. 管理 Generic 专属的交互工具组（GENERIC_PLANAR_TOOL_GROUP），与旧版 Stack/Volume 工具组完全隔离；
 * 3. 提供顶部工具栏（切面切换 + 左键工具切换），并驱动下方的 <PlanarViewportCell />。
 */
import { useEffect, useState } from 'react';
import { Enums } from '@cornerstonejs/core';
import {
  Enums as ToolEnums,
  ToolGroupManager,
  WindowLevelTool,
  PanTool,
  ZoomTool,
  StackScrollTool,
  LengthTool,
} from '@cornerstonejs/tools';
import { initCornerstone } from '../services/cornerstoneInit';
import type { ActiveSeries, LeftTool, VoiCommand, VoiRangeValue } from '../types/viewer';
import { PlanarViewportCell, type SupportedPlanarAxis } from './PlanarViewportCell';

// Generic 视口专属工具组 ID（避免与旧版 STACK_TOOL_GROUP / VOLUME_TOOL_GROUP 冲突）
const GENERIC_TOOL_GROUP_ID = 'GENERIC_PLANAR_TOOL_GROUP';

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
  /** 预留给后续接入自动窗宽与顶部窗宽预设指令 */
  autoVoiRange?: VoiRangeValue;
  voiCommand: VoiCommand | null;
  resetTick: number;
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
  resetTick,
}: GenericWorkspaceProps) {
  // 工具组版本号（>0 表示已就绪；每次重建递增，确保 HMR 热更新后子视口自动重新绑定工具组）
  const [toolGroupTick, setToolGroupTick] = useState(0);
  // 当前选中的切面方向（默认看 2D 原始切片）
  const [axis, setAxis] = useState<SupportedPlanarAxis>(Enums.OrientationAxis.ACQUISITION);
  // 当前选中的鼠标左键交互工具（默认调窗）
  const [leftTool, setLeftTool] = useState<LeftTool>('WindowLevel');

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

      setToolGroupTick((t) => t + 1);
    }

    void setupToolGroup();

    return () => {
      cancelled = true;
      try {
        ToolGroupManager.destroyToolGroup(GENERIC_TOOL_GROUP_ID);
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
      {/* 顶部控制栏：左侧切换切面，右侧切换左键交互工具 */}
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
          <span style={{ fontSize: 12.5, color: '#94a3b8' }}>PLANAR_NEXT 切面：</span>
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
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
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
        ) : !toolGroupTick ? null : (
          <PlanarViewportCell
            viewportId="GENERIC_PLANAR_DEMO"
            toolGroupId={GENERIC_TOOL_GROUP_ID}
            toolGroupTick={toolGroupTick}
            imageIds={series.imageIds}
            // 2D 原始模式不传 volumeId（走 2D Stack 路径）；MPR 模式传 volumeId（走 3D Volume 路径）
            volumeId={activeAxis === Enums.OrientationAxis.ACQUISITION ? null : volumeId}
            orientation={activeAxis}
            visible={visible}
            resetTick={resetTick}
          />
        )}
      </div>
    </div>
  );
}
