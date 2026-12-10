/**
 * 文件说明：可折叠历史上传序列侧栏组件（src/components/HistorySidebar.tsx）
 * 职责：保留本次会话中已导入的所有本地 DICOM 序列（按 SeriesInstanceUID 自动去重合并），
 *       支持快速关键词筛选、点击切换当前阅片序列、追加上传新文件夹、单条移除（×）及一键清空列表，
 *       且支持折叠收起以释放更大阅片视野（零磁盘冗余）。
 */
import { useState } from 'react';
import type { LocalSeriesGroup } from '../services/localDicomLoader';

interface HistorySidebarProps {
  open: boolean;
  seriesList: LocalSeriesGroup[];
  selectedSeriesUid: string;
  onSelectSeries: (group: LocalSeriesGroup) => void;
  onRemoveSeries: (seriesUid: string) => void;
  onClearAll: () => void;
  onAppendFolder: () => void;
  onClose: () => void;
}

export function HistorySidebar({
  open,
  seriesList,
  selectedSeriesUid,
  onSelectSeries,
  onRemoveSeries,
  onClearAll,
  onAppendFolder,
  onClose,
}: HistorySidebarProps) {
  const [keyword, setKeyword] = useState('');

  if (!open) return null;

  const q = keyword.trim().toLowerCase();
  const filtered = q
    ? seriesList.filter(
        (g) =>
          g.modality.toLowerCase().includes(q) ||
          g.seriesDescription.toLowerCase().includes(q) ||
          g.patientName.toLowerCase().includes(q)
      )
    : seriesList;

  return (
    <aside
      style={{
        width: 280,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        background: '#0f172a',
        borderRight: '1px solid #1e293b',
        overflow: 'hidden',
      }}
    >
      {/* 侧栏头部 */}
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
          历史上传 ({seriesList.length})
        </span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            onClick={onAppendFolder}
            title="追加上传本地文件夹（自动按 SeriesUID 去重）"
            style={{
              padding: '3px 8px',
              borderRadius: 5,
              border: '1px solid #0284c7',
              background: '#0369a1',
              color: '#f8fafc',
              fontSize: 11.5,
              cursor: 'pointer',
            }}
          >
            + 追加
          </button>
          {seriesList.length > 0 && (
            <button
              onClick={onClearAll}
              title="清空全部历史记录并释放内存"
              style={{
                padding: '3px 7px',
                borderRadius: 5,
                border: '1px solid #475569',
                background: '#1e293b',
                color: '#fda4af',
                fontSize: 11.5,
                cursor: 'pointer',
              }}
            >
              清空
            </button>
          )}
          <button
            onClick={onClose}
            title="收起历史侧栏"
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

      {/* 关键词快速筛选 */}
      {seriesList.length > 0 && (
        <div style={{ padding: '8px 10px', borderBottom: '1px solid #1e293b', flexShrink: 0 }}>
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="筛选模态 / 患者 / 序列名..."
            style={{
              width: '100%',
              boxSizing: 'border-box',
              padding: '5px 8px',
              borderRadius: 6,
              border: '1px solid #334155',
              background: '#0b1120',
              color: '#e2e8f0',
              fontSize: 12,
              outline: 'none',
            }}
          />
        </div>
      )}

      {/* 历史序列列表 */}
      <div style={{ flex: 1, overflowY: 'auto', padding: 10 }}>
        {seriesList.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '28px 10px', color: '#64748b', fontSize: 12.5 }}>
            <div style={{ marginBottom: 10 }}>本次会话暂无上传记录</div>
            <button
              onClick={onAppendFolder}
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
              选择本地文件夹
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 20, color: '#64748b', fontSize: 12 }}>
            没有匹配「{keyword}」的序列
          </div>
        ) : (
          filtered.map((g) => {
            const isActive = g.seriesUid === selectedSeriesUid;
            return (
              <div
                key={g.seriesUid}
                style={{
                  position: 'relative',
                  marginBottom: 8,
                  borderRadius: 8,
                  border: `1px solid ${isActive ? '#38bdf8' : '#1e293b'}`,
                  background: isActive ? '#0f2942' : '#111827',
                  overflow: 'hidden',
                }}
              >
                <button
                  onClick={() => onSelectSeries(g)}
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    padding: '9px 28px 9px 10px',
                    background: 'transparent',
                    border: 'none',
                    color: '#f8fafc',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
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
                        fontSize: 11,
                        color: g.canBuildVolume ? '#4ade80' : '#94a3b8',
                        fontWeight: 600,
                      }}
                    >
                      {g.imageIds.length}{g.isMultiFrame ? '帧' : '层'}
                      {g.canBuildVolume ? ' · 3D/MPR' : ''}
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

                {/* 单条移除按钮 */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveSeries(g.seriesUid);
                  }}
                  title="从历史列表移除该序列"
                  style={{
                    position: 'absolute',
                    top: 6,
                    right: 6,
                    width: 20,
                    height: 20,
                    borderRadius: 4,
                    border: 'none',
                    background: 'transparent',
                    color: '#64748b',
                    fontSize: 14,
                    lineHeight: '18px',
                    cursor: 'pointer',
                  }}
                >
                  ×
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* 底部轻量说明 */}
      <div
        style={{
          padding: '7px 10px',
          borderTop: '1px solid #1e293b',
          fontSize: 11,
          color: '#64748b',
          flexShrink: 0,
        }}
      >
        会话级引用 · 按 SeriesUID 自动去重（零磁盘冗余）
      </div>
    </aside>
  );
}
