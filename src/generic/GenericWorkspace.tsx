/**
 * 文件说明：Generic 工作台顶层编排组件（src/generic/GenericWorkspace.tsx）
 * 职责：轻量级编排器（同时服务独立学习沙盒 generic-demo.html 与主阅片器 Generic 标签页）：
 *       1. 管理当前布局模式（单窗 / 三视图 MPR）、单窗切面方向、左键工具与 CT 窗宽命令；
 *       2. 调度 genericToolGroups 初始化两套隔离的 ToolGroup；
 *       3. 按区域组合 <GenericToolbar />、<GenericSinglePanel /> 与 <GenericMprPanel />。
 */
import { useEffect, useState } from 'react';
import { Enums, utilities as csUtilities } from '@cornerstonejs/core';
import { initCornerstone } from '../services/cornerstoneInit';
import { resizeSharedRenderingEngine } from '../services/engineManager';
import type { ActiveSeries, LeftTool, VoiCommand, VoiRangeValue } from '../types/viewer';
import type { SupportedPlanarAxis } from './PlanarViewportCell';
import {
  applyGenericLeftTool,
  clearGenericLengthAnnotations,
  destroyGenericToolGroups,
  setupGenericToolGroups,
} from './genericToolGroups';
import { GenericToolbar, type GenericLayoutMode } from './GenericToolbar';
import { GenericSinglePanel } from './GenericSinglePanel';
import { GenericMprPanel } from './GenericMprPanel';
import { GenericVolume3DPanel } from './GenericVolume3DPanel';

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
  const [toolGroupTick, setToolGroupTick] = useState(0);
  const [genericLayout, setGenericLayout] = useState<GenericLayoutMode>('single');
  const [axis, setAxis] = useState<SupportedPlanarAxis>(Enums.OrientationAxis.ACQUISITION);
  const [leftTool, setLeftTool] = useState<LeftTool>('WindowLevel');
  const [localVoiCmd, setLocalVoiCmd] = useState<VoiCommand | null>(null);

  // 安全回退：当前序列没有 3D Volume 时，布局回退到单窗、切面回退到 2D 原始切片
  const effectiveLayout: GenericLayoutMode =
    (genericLayout === 'mpr' || genericLayout === '3d') && !volumeId
      ? 'single'
      : genericLayout;
  const activeAxis: SupportedPlanarAxis =
    axis !== Enums.OrientationAxis.ACQUISITION && !volumeId
      ? Enums.OrientationAxis.ACQUISITION
      : axis;

  // 合并外部（顶部全局栏）与内部（GenericToolbar）的 CT 窗宽预设命令
  const effectiveVoiCommand =
    localVoiCmd && (!voiCommand || localVoiCmd.tick >= voiCommand.tick)
      ? localVoiCmd
      : voiCommand;

  // Effect 1：初始化单窗与三视图 MPR 两套专属 ToolGroup
  useEffect(() => {
    let cancelled = false;

    async function initTools() {
      await initCornerstone();
      if (cancelled) return;
      setupGenericToolGroups();
      setToolGroupTick((t) => t + 1);
    }

    void initTools();

    return () => {
      cancelled = true;
      destroyGenericToolGroups();
    };
  }, []);

  // Effect 2：单窗左键工具切换
  useEffect(() => {
    if (!toolGroupTick) return;
    applyGenericLeftTool(leftTool);
  }, [toolGroupTick, leftTool]);

  // Effect 3：切 Tab 或切换单窗/三视图布局时，下一帧重算画布尺寸
  useEffect(() => {
    if (!visible) return;
    resizeSharedRenderingEngine();
  }, [visible, effectiveLayout]);

  // 点击 CT 肺窗 / 纵隔窗 / 骨窗快捷预设
  function handleApplyCtPreset(ww: number, wl: number) {
    const range = csUtilities.windowLevel.toLowHighRange(ww, wl);
    setLocalVoiCmd((prev) => ({
      range,
      tick: Math.max(prev?.tick ?? 0, voiCommand?.tick ?? 0) + 1,
    }));
  }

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
      {/* 区域 1：顶部控制栏 */}
      <GenericToolbar
        layout={effectiveLayout}
        canUseVolume={Boolean(volumeId)}
        volumeStatus={volumeStatus}
        activeAxis={activeAxis}
        leftTool={leftTool}
        modality={series?.modality}
        onChangeLayout={setGenericLayout}
        onChangeAxis={setAxis}
        onChangeLeftTool={setLeftTool}
        onClearLength={clearGenericLengthAnnotations}
        onApplyCtPreset={handleApplyCtPreset}
      />

      {/* 区域 2：主视口舞台（按布局切换单窗面板或三视图 MPR 面板） */}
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
          <GenericSinglePanel
            series={series}
            volumeId={volumeId}
            activeAxis={activeAxis}
            visible={visible}
            toolGroupTick={toolGroupTick}
            autoVoiRange={autoVoiRange}
            voiCommand={effectiveVoiCommand}
            resetTick={resetTick}
            onVoiTextChange={onVoiTextChange}
          />
        ) : effectiveLayout === 'mpr' ? (
          <GenericMprPanel
            series={series}
            volumeId={volumeId!}
            visible={visible}
            toolGroupTick={toolGroupTick}
            autoVoiRange={autoVoiRange}
            voiCommand={effectiveVoiCommand}
            resetTick={resetTick}
          />
        ) : (
          <GenericVolume3DPanel
            series={series}
            volumeId={volumeId!}
            visible={visible}
            toolGroupTick={toolGroupTick}
            resetTick={resetTick}
          />
        )}
      </div>
    </div>
  );
}
