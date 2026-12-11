/**
 * 文件说明：本次上传序列侧栏组件（src/components/HistorySidebar.tsx）
 * 职责：展示本次上传解析出的所有 DICOM 序列，点击任意序列即可切换阅片，
 *       并提供「再次上传」按钮与折叠收起按钮（不保留历史上传堆积）。
 */
import type { LocalSeriesGroup } from '../services/localDicomLoader';

interface HistorySidebarProps {
  open: boolean;
  seriesList: LocalSeriesGroup[];
  selectedSeriesUid: string;
  onSelectSeries: (group: LocalSeriesGroup) => void;
  onReupload: () => void;
  onClose: () => void;
}

export function HistorySidebar({
  open,
  seriesList,
  selectedSeriesUid,
  onSelectSeries,
  onReupload,
  onClose,
}: HistorySidebarProps) {
  if (!open) return null;

  return (
    <aside
      style={{
        width: 260,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        background: '#0f172a',
        borderRight: '1px solid #1e293b',
        overflow: 'hidden',
      }}
    >
      {/* 侧栏头部：显示本次上传序列数量 + 再次上传 + 收起 */}
      <div
        style={{
          padding: '10px 12px',
          borderBottom: '1px solid #1e293b',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>
          本次序列 ({seriesList.length})
        </span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            onClick={onReupload}
            title="再次上传本地 DICOM 文件夹"
            style={{
              padding: '3px 9px',
              borderRadius: 5,
              border: '1px solid #0284c7',
              background: '#0369a1',
              color: '#f8fafc',
              fontSize: 11.5,
              cursor: 'pointer',
            }}
          >
            再次上传
          </button>
          <button
            onClick={onClose}
            title="收起侧栏"
            style={{
              padding: '3px 7px',
              borderRadius: 5,
              border: '1px solid #334155',
              background: '#1e293b',
              color: '#94a3b8',
              fontSize: 11.5,
              cursor: 'pointer',
            }}
          >
            «
          </button>
        </div>
      </div>

      {/* 本次上传的序列列表 */}
      <div style={{ flex: 1, overflowY: 'auto', padding: 10 }}>
        {seriesList.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '28px 10px', color: '#64748b', fontSize: 12.5 }}>
            <div style={{ marginBottom: 10 }}>暂无已上传序列</div>
            <button
              onClick={onReupload}
              style={{
                padding: '6px 12px',
                borderRadius: 6,
                border: '1px solid #0284c7',
                background: '#0369a1',
                color: '#f8fafc',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              上传文件夹
            </button>
          </div>
        ) : (
          seriesList.map((g, index) => {
            const isActive = g.seriesUid === selectedSeriesUid;
            return (
              <button
                key={g.seriesUid}
                onClick={() => onSelectSeries(g)}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  marginBottom: 8,
                  padding: '9px 10px',
                  borderRadius: 8,
                  border: `1px solid ${isActive ? '#38bdf8' : '#1e293b'}`,
                  background: isActive ? '#0f2942' : '#111827',
                  color: '#f8fafc',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>
                      #{index + 1}
                    </span>
                    <span
                      style={{
                        padding: '1px 6px',
                        borderRadius: 4,
                        background: '#1e3a5f',
                        color: '#7dd3fc',
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                    >
                      {g.modality}
                    </span>
                    <span
                      style={{
                        padding: '1px 5px',
                        borderRadius: 4,
                        background: '#1e293b',
                        color:
                          g.plane === 'axial'
                            ? '#f87171'
                            : g.plane === 'sagittal'
                            ? '#facc15'
                            : '#4ade80',
                        fontSize: 10.5,
                        fontWeight: 600,
                      }}
                    >
                      {g.plane === 'axial' ? 'Ax' : g.plane === 'sagittal' ? 'Sag' : 'Cor'}
                    </span>
                  </div>
                  <span
                    style={{
                      fontSize: 11,
                      color: g.canBuildVolume ? '#4ade80' : '#94a3b8',
                      fontWeight: 600,
                    }}
                  >
                    {g.imageIds.length}{g.isMultiFrame ? '帧' : '层'}
                    {g.canBuildVolume ? ' · Volume/3D' : ' · Stack'}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                  title={g.seriesDescription}
                >
                  {g.seriesDescription}
                </div>
                <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 2 }}>
                  {g.patientName} · {g.cols}×{g.rows}
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
