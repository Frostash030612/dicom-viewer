/**
 * 独立学习沙盒外壳（http://localhost:5173/generic-demo.html）
 * 职责：复用现有的 initCornerstone / parseLocalDicomFiles / buildSharedVolume，
 *       将解析后的 activeSeries 与 volumeId 传入 <GenericWorkspace />。
 */
import { useEffect, useRef, useState } from 'react';
import { initCornerstone } from '../../services/cornerstoneInit';
import { parseLocalDicomFiles, type LocalSeriesGroup } from '../../services/localDicomLoader';
import { buildSharedVolume, releaseSharedVolume } from '../../services/volumeManager';
import type { ActiveSeries } from '../../types/viewer';
import { GenericWorkspace } from '../GenericWorkspace';

export function GenericSandboxApp() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const volumeIdRef = useRef<string | null>(null);

  const [seriesList, setSeriesList] = useState<LocalSeriesGroup[]>([]);
  const [activeSeries, setActiveSeries] = useState<ActiveSeries | null>(null);
  const [volumeId, setVolumeId] = useState<string | null>(null);
  const [volumeStatus, setVolumeStatus] = useState('请选择本地 DICOM 文件夹');

  useEffect(() => {
    void initCornerstone();
    return () => {
      releaseSharedVolume(volumeIdRef.current);
      volumeIdRef.current = null;
    };
  }, []);

  // 更新 DICOM 序列，先释放旧 3D Volume，再按需构建新 3D Volume
  async function selectGroup(group: LocalSeriesGroup) {
    const series: ActiveSeries = {
      id: `sandbox:${group.seriesUid}:${Date.now()}`,
      title: `[${group.modality}] ${group.seriesDescription}`,
      modality: group.modality,
      source: 'local',
      imageIds: group.imageIds,
      canBuildVolume: group.canBuildVolume,
      volumeBlockedReason: group.volumeBlockedReason,
      photometric: group.photometric,
    };
    setActiveSeries(series);

    // 释放旧 Volume
    const prevVol = volumeIdRef.current;
    volumeIdRef.current = null;
    setVolumeId(null);
    if (prevVol) releaseSharedVolume(prevVol);

    // 单帧或不支持建 Volume 的序列直接结束，保留 2D 观看
    if (!group.canBuildVolume || group.imageIds.length < 2) {
      setVolumeStatus(group.volumeBlockedReason || '单帧序列仅支持 2D 模式');
      return;
    }

    // 构建新 3D Volume，交给 GenericWorkspace 做 MPR
    const nextVolId = await buildSharedVolume(group.imageIds, 'local', setVolumeStatus);
    volumeIdRef.current = nextVolId;
    setVolumeId(nextVolId);
    setVolumeStatus(`Volume 已就绪（${group.imageIds.length} 层）`);
  }

  // 接收 <input type="file"> 选中的本地文件夹，解析并按序列分组，默认打开第一组
  async function handlePickFolder(files: File[]) {
    if (!files.length) return;
    setVolumeStatus(`正在解析 ${files.length} 个文件...`);
    const groups = await parseLocalDicomFiles(files);
    setSeriesList(groups);
    if (groups[0]) void selectGroup(groups[0]);
  }

  return (
    <div
      style={{
        height: '100vh',
        width: '100vw',
        display: 'flex',
        flexDirection: 'column',
        background: '#0b1120',
        color: '#e2e8f0',
        fontFamily: 'sans-serif',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '10px 16px',
          background: '#111827',
          borderBottom: '1px solid #1e293b',
          fontSize: 13.5,
        }}
      >
        <strong>Generic Viewport 独立学习沙盒</strong>
        <input
          ref={inputRef}
          type="file"
          multiple
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
          style={{ display: 'none' }}
          onChange={(e) => {
            void handlePickFolder(e.target.files ? Array.from(e.target.files) : []);
            e.target.value = '';
          }}
        />
        <button
          onClick={() => inputRef.current?.click()}
          style={{
            padding: '5px 12px',
            borderRadius: 6,
            border: '1px solid #0284c7',
            background: '#0369a1',
            color: '#f8fafc',
            fontSize: 12.5,
            cursor: 'pointer',
          }}
        >
          打开本地 DICOM 文件夹
        </button>

        {seriesList.length > 1 && (
          <select
            onChange={(e) => {
              const g = seriesList[Number(e.target.value)];
              if (g) void selectGroup(g);
            }}
            style={{
              padding: '4px 8px',
              borderRadius: 6,
              background: '#1e293b',
              color: '#f8fafc',
              border: '1px solid #334155',
              fontSize: 12.5,
            }}
          >
            {seriesList.map((g, i) => (
              <option key={g.seriesUid} value={i}>
                {`[${g.modality}] ${g.seriesDescription} (${g.imageIds.length})`}
              </option>
            ))}
          </select>
        )}

        <span style={{ color: '#7dd3fc', fontSize: 12.5 }}>{volumeStatus}</span>
      </header>

      <main style={{ flex: 1, minHeight: 0, position: 'relative', margin: 12 }}>
        <GenericWorkspace
          series={activeSeries}
          volumeId={volumeId}
          volumeStatus={volumeStatus}
          visible={true}
          voiCommand={null}
          resetTick={0}
        />
      </main>
    </div>
  );
}
