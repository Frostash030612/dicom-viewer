/**
 * 文件说明：上传引导与序列选择覆盖层组件（src/components/UploadOverlay.tsx）
 * 职责：负责本地上传的全屏覆盖界面，不影响底层常驻的 WebGL 视口：
 *       1. 居中「上传」落地页（支持点击选文件夹、选多文件、以及拖拽文件夹）
 *       2. 「选择要查看的序列」自动分组卡片列表
 */
import { useState } from 'react';
import { LocalSeriesGroup, collectFilesFromDataTransfer } from '../services/localDicomLoader';
import type { ViewStage } from '../types/viewer';

interface UploadOverlayProps {
  viewStage: ViewStage;
  hasLoadedAny: boolean;
  scanStatus: string;
  localSeriesList: LocalSeriesGroup[];
  selectedLocalUid: string;
  onTriggerFolderPick: () => void;
  onTriggerFilesPick: () => void;
  onDropFiles: (files: File[]) => void;
  onSelectLocalSeries: (group: LocalSeriesGroup) => void;
  onCloseToViewer: () => void;
}

export function UploadOverlay({
  viewStage,
  hasLoadedAny,
  scanStatus,
  localSeriesList,
  selectedLocalUid,
  onTriggerFolderPick,
  onTriggerFilesPick,
  onDropFiles,
  onSelectLocalSeries,
  onCloseToViewer,
}: UploadOverlayProps) {
  const [isDragOver, setIsDragOver] = useState(false);

  if (viewStage === 'viewer') return null;

  // 覆盖层 1：居中「上传」界面
  if (viewStage === 'upload') {
    return (
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          void collectFilesFromDataTransfer(e.dataTransfer).then(onDropFiles);
        }}
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 50,
          background: 'rgba(11, 17, 32, 0.96)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: 560,
            padding: '48px 36px',
            borderRadius: 16,
            border: `2px dashed ${isDragOver ? '#38bdf8' : '#334155'}`,
            background: isDragOver ? 'rgba(14, 165, 233, 0.08)' : '#111827',
            textAlign: 'center',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.45)',
          }}
        >
          <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>
            Cornerstone3D 医学影像阅片器
          </div>
          <p style={{ fontSize: 14, color: '#94a3b8', marginTop: 0, marginBottom: 28 }}>
            点击上传本地 DICOM 文件夹（或直接拖入），支持 Stack / Volume 三切面 / 3D 视图切换
          </p>

          {/* 核心居中「上传」大按钮 */}
          <button
            onClick={onTriggerFolderPick}
            style={{
              padding: '14px 44px',
              fontSize: 16,
              fontWeight: 600,
              borderRadius: 10,
              border: '1px solid #38bdf8',
              background: '#0284c7',
              color: '#ffffff',
              cursor: 'pointer',
              boxShadow: '0 6px 20px rgba(2, 132, 199, 0.35)',
            }}
          >
            上传
          </button>

          <div style={{ marginTop: 18, display: 'flex', justifyContent: 'center', gap: 14, flexWrap: 'wrap' }}>
            <button
              onClick={onTriggerFilesPick}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#7dd3fc',
                fontSize: 13,
                cursor: 'pointer',
                textDecoration: 'underline',
              }}
            >
              选择单个 / 多个文件
            </button>
            {hasLoadedAny && (
              <>
                <span style={{ color: '#475569' }}>·</span>
                <button
                  onClick={onCloseToViewer}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#4ade80',
                    fontSize: 13,
                    cursor: 'pointer',
                    textDecoration: 'underline',
                  }}
                >
                  返回当前阅片
                </button>
              </>
            )}
          </div>

          {scanStatus && (
            <div style={{ marginTop: 20, fontSize: 13.5, color: '#38bdf8' }}>{scanStatus}</div>
          )}

          <div style={{ marginTop: 22, fontSize: 12, color: '#64748b' }}>
            兼容 .dcm / .MR / 无后缀 DICOM · 支持多层级目录自动按序列分组
          </div>
        </div>
      </div>
    );
  }

  // 覆盖层 2：上传完成后的「选择序列」卡片列表
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        background: 'rgba(11, 17, 32, 0.94)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 760,
          maxHeight: '84vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 14,
          border: '1px solid #334155',
          background: '#111827',
          overflow: 'hidden',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.5)',
        }}
      >
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid #1e293b',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <div>
            <div style={{ fontSize: 17, fontWeight: 700 }}>选择要查看的序列</div>
            <div style={{ fontSize: 12.5, color: '#94a3b8', marginTop: 2 }}>
              本次共扫描出 {localSeriesList.length} 组有效医学影像序列，点击任意一项进入阅片
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={onTriggerFolderPick}
              style={{
                padding: '7px 14px',
                borderRadius: 7,
                border: '1px solid #0284c7',
                background: '#0369a1',
                color: '#fff',
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              重新上传文件夹
            </button>
            {hasLoadedAny && (
              <button
                onClick={onCloseToViewer}
                style={{
                  padding: '7px 14px',
                  borderRadius: 7,
                  border: '1px solid #334155',
                  background: '#1e293b',
                  color: '#e2e8f0',
                  fontSize: 12.5,
                  cursor: 'pointer',
                }}
              >
                返回阅片
              </button>
            )}
          </div>
        </div>

        <div
          style={{
            padding: 16,
            overflowY: 'auto',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))',
            gap: 10,
          }}
        >
          {localSeriesList.map((g) => {
            const isSelected = g.seriesUid === selectedLocalUid;
            return (
              <button
                key={g.seriesUid}
                onClick={() => onSelectLocalSeries(g)}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 10,
                  border: `1px solid ${isSelected ? '#38bdf8' : '#1e293b'}`,
                  background: isSelected ? '#0f2942' : '#0f172a',
                  color: '#f8fafc',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      padding: '2px 7px',
                      borderRadius: 5,
                      background: '#1e3a5f',
                      color: '#7dd3fc',
                      fontSize: 11.5,
                      fontWeight: 700,
                    }}
                  >
                    {g.modality}
                  </span>
                  <span
                    style={{
                      fontSize: 11.5,
                      color: g.canBuildVolume ? '#4ade80' : '#94a3b8',
                      fontWeight: 600,
                    }}
                  >
                    {g.imageIds.length} {g.isMultiFrame ? '帧' : '层'}
                    {g.canBuildVolume ? ' · 支持 Volume / 3D' : ' · 仅 Stack'}
                  </span>
                </div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{g.seriesDescription}</div>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>
                  患者：{g.patientName} · 分辨率：{g.cols} × {g.rows}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
