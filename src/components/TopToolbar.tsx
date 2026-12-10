/**
 * 文件说明：顶部全局导航与窗口切换栏组件（src/components/TopToolbar.tsx）
 * 职责：只放全局级操作（历史侧栏开关、上传新文件夹、切换序列、Orthanc 入口、当前序列与 WW/WL 状态、
 *       四种窗口模式切换、CT 模态下的 MPR 窗宽预设及全局一键复位）；2D 专属工具已内聚到 StackViewportPanel。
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
  onOpenSeriesPicker: () => void;
  onOpenOrthancPicker: () => void;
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
  onOpenSeriesPicker,
  onOpenOrthancPicker,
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
      {/* 左侧：历史侧栏开关 / 上传 / 切换序列 / Orthanc 入口 / 当前序列状态 */}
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
          历史侧栏 ({localSeriesCount})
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
          上传新文件夹
        </button>

        {localSeriesCount > 0 && (
          <button
            onClick={onOpenSeriesPicker}
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: '1px solid #334155',
              background: '#1e293b',
              color: '#f8fafc',
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            切换序列 ({localSeriesCount})
          </button>
        )}

        <button
          onClick={onOpenOrthancPicker}
          style={{
            padding: '6px 10px',
            borderRadius: 6,
            border: '1px solid #334155',
            background: '#1e293b',
            color: '#cbd5e1',
            fontSize: 12,
            cursor: 'pointer',
          }}
        >
          Orthanc PACS
        </button>

        {activeSeriesTitle && (
          <span style={{ fontSize: 13, color: '#7dd3fc', marginLeft: 4 }}>
            {activeSeriesTitle} · {stackStatusText} {voiText ? `| ${voiText}` : ''}
          </span>
        )}
      </div>

      {/* 中间：主窗口(2D+3D) / 独立三视图MPR / 仅2D / 仅3D 切换 */}
      <div style={{ display: 'flex', gap: 6 }}>
        {([
          ['split', '主窗口 (2D + 3D立体)'],
          ['mpr', '三视图 MPR'],
          ['stack', '仅 2D'],
          ['vr', '仅 3D'],
        ] as [LayoutMode, string][]).map(([mode, label]) => (
          <button
            key={mode}
            onClick={() => onChangeLayoutMode(mode)}
            style={{
              padding: '5px 11px',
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

      {/* 右侧：在独立三视图 MPR 查看 CT 时保留快捷窗宽预设 + 全局复位按钮 */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {activeModality === 'CT' && layoutMode === 'mpr' && (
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
