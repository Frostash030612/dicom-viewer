/**
 * 文件说明：Generic 工作台顶部控制栏组件（src/generic/GenericToolbar.tsx）
 * 职责：纯 UI 控制栏，负责展示「单窗 / 三视图 MPR」布局切换、单窗 4 切面按钮、
 *       左键交互工具（调窗/测距/缩放/平移）、清空测距按钮与 CT 模态快捷窗宽预设。
 */
import { Enums } from '@cornerstonejs/core';
import type { LeftTool } from '../types/viewer';
import type { SupportedPlanarAxis } from './PlanarViewportCell';

export type GenericLayoutMode = 'single' | 'mpr' | '3d';

interface GenericToolbarProps {
  layout: GenericLayoutMode;
  canUseVolume: boolean;
  volumeStatus: string;
  activeAxis: SupportedPlanarAxis;
  leftTool: LeftTool;
  modality?: string;
  onChangeLayout: (layout: GenericLayoutMode) => void;
  onChangeAxis: (axis: SupportedPlanarAxis) => void;
  onChangeLeftTool: (tool: LeftTool) => void;
  onClearLength: () => void;
  onApplyCtPreset: (ww: number, wl: number) => void;
}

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

export function GenericToolbar({
  layout,
  canUseVolume,
  volumeStatus,
  activeAxis,
  leftTool,
  modality,
  onChangeLayout,
  onChangeAxis,
  onChangeLeftTool,
  onClearLength,
  onApplyCtPreset,
}: GenericToolbarProps) {
  return (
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
      {/* 左侧：布局切换（单窗 / 三视图 MPR）+ 单窗切面切换 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12.5, color: '#94a3b8' }}>布局：</span>
        <button
          onClick={() => onChangeLayout('single')}
          style={{
            padding: '4px 10px',
            borderRadius: 6,
            border: `1px solid ${layout === 'single' ? '#0284c7' : '#334155'}`,
            background: layout === 'single' ? '#0284c7' : '#1e293b',
            color: '#f8fafc',
            fontSize: 12,
            cursor: 'pointer',
          }}
        >
          单窗
        </button>
        <button
          disabled={!canUseVolume}
          title={canUseVolume ? '用 3 个 PlanarViewportCell 组成三视图 MPR + 十字线联动' : volumeStatus}
          onClick={() => onChangeLayout('mpr')}
          style={{
            padding: '4px 10px',
            borderRadius: 6,
            border: `1px solid ${layout === 'mpr' ? '#0284c7' : '#334155'}`,
            background: layout === 'mpr' ? '#0284c7' : '#1e293b',
            color: !canUseVolume ? '#64748b' : '#f8fafc',
            fontSize: 12,
            cursor: !canUseVolume ? 'not-allowed' : 'pointer',
            opacity: !canUseVolume ? 0.55 : 1,
          }}
        >
          三视图 MPR
        </button>
        <button
          disabled={!canUseVolume}
          title={canUseVolume ? '使用 VolumeViewport3D（ViewportType.VOLUME_3D）进行 3D 立体容积渲染' : volumeStatus}
          onClick={() => onChangeLayout('3d')}
          style={{
            padding: '4px 10px',
            borderRadius: 6,
            border: `1px solid ${layout === '3d' ? '#9333ea' : '#334155'}`,
            background: layout === '3d' ? '#9333ea' : '#1e293b',
            color: !canUseVolume ? '#64748b' : '#f8fafc',
            fontSize: 12,
            cursor: !canUseVolume ? 'not-allowed' : 'pointer',
            opacity: !canUseVolume ? 0.55 : 1,
          }}
        >
          3D 立体
        </button>

        {layout === 'single' && (
          <>
            <span style={{ color: '#475569' }}>|</span>
            <span style={{ fontSize: 12.5, color: '#94a3b8' }}>切面：</span>
            {ORIENTATION_OPTIONS.map((opt) => {
              const disabled = opt.needVolume && !canUseVolume;
              const active = activeAxis === opt.axis;
              return (
                <button
                  key={opt.axis}
                  disabled={disabled}
                  title={disabled ? volumeStatus : opt.label}
                  onClick={() => onChangeAxis(opt.axis)}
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

      {/* 右侧：单窗工具 / 三视图提示 + CT 快捷窗宽预设 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {layout === 'single' ? (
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
                  onClick={() => onChangeLeftTool(tool)}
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

            <button
              onClick={onClearLength}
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
        ) : layout === 'mpr' ? (
          <span style={{ fontSize: 12, color: '#7dd3fc' }}>
            左键拖动红/黄/绿十字定位线联动三视图
          </span>
        ) : (
          <span style={{ fontSize: 12, color: '#c084fc' }}>
            Generic 3D 立体容积渲染（VOLUME_3D）
          </span>
        )}

        {modality === 'CT' && layout !== '3d' && (
          <>
            <span style={{ color: '#475569' }}>|</span>
            <button
              onClick={() => onApplyCtPreset(1500, -600)}
              style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 12, cursor: 'pointer' }}
            >
              肺窗
            </button>
            <button
              onClick={() => onApplyCtPreset(400, 40)}
              style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 12, cursor: 'pointer' }}
            >
              纵隔窗
            </button>
            <button
              onClick={() => onApplyCtPreset(2000, 400)}
              style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 12, cursor: 'pointer' }}
            >
              骨窗
            </button>
          </>
        )}

        {layout !== '3d' && (
          <span style={{ fontSize: 11.5, color: '#64748b', marginLeft: 4 }}>
            滚轮切层 · 右键缩放 · 中键平移
          </span>
        )}
      </div>
    </div>
  );
}
