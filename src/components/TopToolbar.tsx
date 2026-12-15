/**
 * 文件说明：顶部全局导航与窗口切换栏组件（src/components/TopToolbar.tsx）
 * 职责：提供本次序列侧栏开关、重新上传按钮、当前序列与 WW/WL 状态、
 *       Stack / Volume / 3D / Generic 四种视图模式切换、CT 模态下 Volume 窗宽预设及全局复位按钮。
 */
import type { LayoutMode } from '../types/viewer';

interface TopToolbarProps {
  sidebarOpen: boolean;
  localSeriesCount: number;
  activeSeriesTitle: string;
  activeModality: string;
  stackStatusText: string;
  voiText: string;
  layoutMode: LayoutMode;
  onToggleSidebar: () => void;
  onOpenUpload: () => void;
  onChangeLayoutMode: (mode: LayoutMode) => void;
  onApplyWindowPreset: (ww: number, wl: number) => void;
  onReset: () => void;
}

export function TopToolbar({
  sidebarOpen,
  localSeriesCount,
  activeSeriesTitle,
  activeModality,
  stackStatusText,
  voiText,
  layoutMode,
  onToggleSidebar,
  onOpenUpload,
  onChangeLayoutMode,
  onApplyWindowPreset,
  onReset,
}: TopToolbarProps) {
  return (
    <header
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 10,
        padding: '10px 16px',
        background: '#111827',
        borderBottom: '1px solid #1e293b',
        flexShrink: 0,
      }}
    >
      {/* 左侧：本次序列侧栏开关 / 重新上传 / 当前序列状态 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button
          onClick={onToggleSidebar}
          style={{
            padding: '6px 11px',
            borderRadius: 6,
            border: `1px solid ${sidebarOpen ? '#38bdf8' : '#334155'}`,
            background: sidebarOpen ? '#0f2942' : '#1e293b',
            color: sidebarOpen ? '#7dd3fc' : '#f8fafc',
            fontWeight: 600,
            fontSize: 12.5,
            cursor: 'pointer',
          }}
        >
          本次序列 ({localSeriesCount})
        </button>

        <button
          onClick={onOpenUpload}
          style={{
            padding: '6px 12px',
            borderRadius: 6,
            border: '1px solid #0284c7',
            background: '#0369a1',
            color: '#f8fafc',
            fontWeight: 600,
            fontSize: 12.5,
            cursor: 'pointer',
          }}
        >
          重新上传
        </button>

        {activeSeriesTitle && (
          <span style={{ fontSize: 13, color: '#7dd3fc', marginLeft: 4 }}>
            {activeSeriesTitle} · {stackStatusText} {voiText ? `| ${voiText}` : ''}
          </span>
        )}
      </div>

      {/* 中间：Stack / Volume / 3D / Generic 四种模式切换 */}
      <div style={{ display: 'flex', gap: 6 }}>
        {([
          ['stack', 'Stack'],
          ['volume', 'Volume'],
          ['3d', '3D'],
          ['generic', 'Generic'],
        ] as [LayoutMode, string][]).map(([mode, label]) => (
          <button
            key={mode}
            onClick={() => onChangeLayoutMode(mode)}
            style={{
              padding: '5px 14px',
              borderRadius: 6,
              border: '1px solid #334155',
              background: layoutMode === mode ? '#0f766e' : '#1e293b',
              color: '#f8fafc',
              fontWeight: layoutMode === mode ? 600 : 400,
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 右侧：在 Volume 视图查看 CT 时提供快捷窗宽预设 + 全局复位 */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {activeModality === 'CT' && (layoutMode === 'volume' || layoutMode === 'generic') && (
          <>
            <button onClick={() => onApplyWindowPreset(1500, -600)} style={{ padding: '5px 9px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 12, cursor: 'pointer' }}>肺窗</button>
            <button onClick={() => onApplyWindowPreset(400, 40)} style={{ padding: '5px 9px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 12, cursor: 'pointer' }}>纵隔窗</button>
            <button onClick={() => onApplyWindowPreset(2000, 400)} style={{ padding: '5px 9px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 12, cursor: 'pointer' }}>骨窗</button>
          </>
        )}
        <button
          onClick={onReset}
          style={{
            padding: '5px 11px',
            borderRadius: 6,
            border: '1px solid #475569',
            background: '#334155',
            color: '#f8fafc',
            fontSize: 12,
            cursor: 'pointer',
          }}
        >
          全部复位
        </button>
      </div>
    </header>
  );
}
