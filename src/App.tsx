/**
 * 文件说明：应用顶层编排组件（src/App.tsx）
 * 职责：1. 管理上传/选序列/Orthanc/阅片四个页面阶段（viewStage）
 *       2. 调度本地或 Orthanc 序列加载，统一生成 ActiveSeries 与共享 volumeId
 *       3. 将数据与控制指令分别下发给 3 个独立视口组件（Stack / 3D VR / 三视图 MPR）与顶部工具栏
 */
import { useEffect, useRef, useState } from 'react';
import { cache, utilities as csUtilities } from '@cornerstonejs/core';
import cornerstoneDICOMImageLoader from '@cornerstonejs/dicom-image-loader';
import { initCornerstone } from './services/cornerstoneInit';
import { resizeSharedRenderingEngine } from './services/engineManager';
import { LocalSeriesGroup, parseLocalDicomFiles } from './services/localDicomLoader';
import { buildSharedVolume, releaseSharedVolume } from './services/volumeManager';
import { StackViewportPanel } from './components/StackViewportPanel';
import { Volume3DViewportPanel } from './components/Volume3DViewportPanel';
import { MprViewportPanel } from './components/MprViewportPanel';
import { TopToolbar } from './components/TopToolbar';
import { UploadOverlay } from './components/UploadOverlay';
import { HistorySidebar } from './components/HistorySidebar';
import { GenericViewportPanel } from './components/GenericViewportPanel';
import type {
  ActiveSeries,
  LayoutMode,
  ViewStage,
  VoiCommand,
  VoiRangeValue,
} from './types/viewer';

export default function App() {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const volumeSeqRef = useRef(0);
  const activeVolumeIdRef = useRef<string | null>(null);

  // 页面阶段：一进来默认显示居中的「上传」页面
  const [viewStage, setViewStage] = useState<ViewStage>('upload');
  const [hasLoadedAny, setHasLoadedAny] = useState(false);

  // 本地导入序列状态（会话级历史，按 SeriesInstanceUID 去重）
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [localSeriesList, setLocalSeriesList] = useState<LocalSeriesGroup[]>([]);
  const [selectedLocalUid, setSelectedLocalUid] = useState<string>('');
  const [scanStatus, setScanStatus] = useState<string>('');

  // 当前加载序列与共享 3D Volume 状态
  const [activeSeries, setActiveSeries] = useState<ActiveSeries | null>(null);
  const [sharedVolumeId, setSharedVolumeId] = useState<string | null>(null);
  const [volumeStatus, setVolumeStatus] = useState<string>('等待选择多层序列...');

  // 布局与全局同步指令（窗宽预设 / 复位）
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('volume'); //默认模式是volume
  const [stackStatusText, setStackStatusText] = useState<string>('就绪');
  const [voiText, setVoiText] = useState<string>('');
  const [autoVoiRange, setAutoVoiRange] = useState<VoiRangeValue | undefined>(undefined);
  const [voiCommand, setVoiCommand] = useState<VoiCommand | null>(null);
  const [resetTick, setResetTick] = useState<number>(0);

  // 1. 提前预热 Cornerstone3D 全局初始化，卸载时释放共享 Volume 缓存
  useEffect(() => {
    void initCornerstone();
    return () => {
      releaseSharedVolume(activeVolumeIdRef.current);
      activeVolumeIdRef.current = null;
    };
  }, []);

  // 侧栏展开/收起时重算画布尺寸，保证 2D / 3D / MPR 铺满剩余空间
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      resizeSharedRenderingEngine();
    });
    return () => cancelAnimationFrame(raf);
  }, [sidebarOpen]);

  // 2. 响应 activeSeries 变化，统一构建并共享 volumeId 给 3D 立体和三视图 MPR 组件
  useEffect(() => {
    if (!activeSeries) return;
    const seq = ++volumeSeqRef.current;

    async function prepareSharedVolume() {
      const prevVolumeId = activeVolumeIdRef.current;
      activeVolumeIdRef.current = null;

      // 先把传给子视口的 volumeId 置空，让 3D 和 MPR 卸载旧 Actor，再释放缓存防悬空引用
      setSharedVolumeId(null);
      if (prevVolumeId) {
        await new Promise((r) => setTimeout(r, 0));
        releaseSharedVolume(prevVolumeId);
      }
      if (seq !== volumeSeqRef.current) return;

      if (!activeSeries!.canBuildVolume || activeSeries!.imageIds.length < 2) {
        setVolumeStatus(
          activeSeries!.volumeBlockedReason ||
            '当前序列仅 1 张切片，仅支持 2D Stack（MPR / 3D 至少需要多层连续切片）'
        );
        return;
      }

      try {
        await initCornerstone();
        if (seq !== volumeSeqRef.current) return;

        const volumeId = await buildSharedVolume(
          activeSeries!.imageIds,
          activeSeries!.source,
          (statusMsg) => {
            if (seq === volumeSeqRef.current) setVolumeStatus(statusMsg);
          }
        );

        if (seq !== volumeSeqRef.current) {
          releaseSharedVolume(volumeId);
          return;
        }

        activeVolumeIdRef.current = volumeId;
        setSharedVolumeId(volumeId);
        setVolumeStatus(`3D Volume 已就绪（${activeSeries!.imageIds.length} 层）`);
      } catch (err) {
        if (seq === volumeSeqRef.current) {
          setVolumeStatus(`当前序列不支持 3D Volume 重建: ${String(err)}`);
        }
      }
    }

    void prepareSharedVolume();
  }, [activeSeries]);

  // 选中任意序列的统一入口
  function activateSeries(series: ActiveSeries) {
    setAutoVoiRange(undefined);
    setVoiText('');
    setActiveSeries(series);
    setHasLoadedAny(true);
    setViewStage('viewer');
  }

  // 处理上传的本地文件数组（支持文件夹选择、多文件选择、拖拽文件夹；按 SeriesInstanceUID 去重合并进历史侧栏）
  async function handleIncomingFiles(files: File[]) {
    if (!files.length) return;
    setScanStatus(`正在扫描 ${files.length} 个文件...`);
    try {
      //在注册新文件前清空缓存
      if (activeVolumeIdRef.current) {
        const oldVolId = activeVolumeIdRef.current;
        activeVolumeIdRef.current = null;
        setSharedVolumeId(null);
        await new Promise((r) => setTimeout(r, 0));
        releaseSharedVolume(oldVolId);
      }
      try {
        cornerstoneDICOMImageLoader.wadouri.fileManager.purge();
        cache.purgeCache();
      } catch {
        //忽略
      }

      const groups = await parseLocalDicomFiles(files, (done, total) => {
        setScanStatus(`正在解析 DICOM 头部 ${done} / ${total}...`);
      });
      if (!groups.length) {
        setScanStatus('未在所选文件夹中发现有效像素 DICOM 文件，请重试。');
        return;
      }

      //替换成这次上传的序列，不保留历史堆积
      setLocalSeriesList(groups);
      setScanStatus('');

      // 本次上传仅 1 组序列时直接打开阅片；本次上传包含多组序列时展示「选择序列」列表
      if (groups.length === 1) {
        handleSelectLocalSeries(groups[0]);
      } else {
        setViewStage('select-series');
      }
    } catch (err) {
      setScanStatus(`解析失败: ${String(err)}`);
    }
  }

  //转换函数，方便分槽和手动点击复用
  function toActiveSeries(group: LocalSeriesGroup): ActiveSeries {
    return {
      id: `local:${group.seriesUid}:${Date.now()}`,
      title: `[${group.modality}] ${group.seriesDescription} · ${group.patientName}`,
      modality: group.modality,
      source: 'local',
      imageIds: group.imageIds,
      canBuildVolume: group.canBuildVolume,
      volumeBlockedReason: group.volumeBlockedReason,
      defaultWW: group.defaultWW,
      defaultWL: group.defaultWL,
      slope: group.slope,
      intercept: group.intercept,
      photometric: group.photometric,
    };
  }

  //点选序列后同步更新当前活跃序列
  function handleSelectLocalSeries(group: LocalSeriesGroup) {
    setSelectedLocalUid(group.seriesUid);
    const series = toActiveSeries(group);

    // 多帧单文件/单张切片不支持 Volume/3D，自动切到 Stack（若当前在 generic 模式则保持）
    if (!group.canBuildVolume && (layoutMode === 'volume' || layoutMode === '3d')) {
      setLayoutMode('stack');
    }
    activateSeries(series);
  }

  // 一键应用窗宽窗位预设（WW：Window Width窗宽，WL：Window Level窗位）
  function handleApplyWindowPreset(ww: number, wl: number) {
    const range = csUtilities.windowLevel.toLowHighRange(ww, wl);
    setVoiCommand((prev) => ({ range, tick: (prev?.tick ?? 0) + 1 }));
  }

  // 一键复位相机、窗宽窗位与 3D 视角
  function handleResetAll() {
    setResetTick((t) => t + 1);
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
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {/* 隐藏的本地文件夹 / 多文件选择器 */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          void handleIncomingFiles(files);
          e.target.value = '';
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          void handleIncomingFiles(files);
          e.target.value = '';
        }}
      />

      {/* 顶部全局导航与窗口切换栏 */}
      <TopToolbar
        sidebarOpen={sidebarOpen}
        localSeriesCount={localSeriesList.length}
        activeSeriesTitle={activeSeries?.title ?? ''}
        activeModality={activeSeries?.modality ?? ''}
        stackStatusText={stackStatusText}
        voiText={voiText}
        layoutMode={layoutMode}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onOpenUpload={() => setViewStage('upload')}
        onChangeLayoutMode={setLayoutMode}
        onApplyWindowPreset={handleApplyWindowPreset}
        onReset={handleResetAll}
      />

      {/* 主体区：左侧本次上传序列侧栏 + 右侧核心视口舞台 */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
        <HistorySidebar
          open={sidebarOpen}
          seriesList={localSeriesList}
          selectedSeriesUid={selectedLocalUid}
          onSelectSeries={handleSelectLocalSeries}
          onReupload={() => folderInputRef.current?.click()}
          onClose={() => setSidebarOpen(false)}
        />

        {/* 核心视口舞台：stack(单窗) / volume(三切面MPR) / 3d(单窗) / generic(预留) */}
        <main
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            position: 'relative',
            margin: 12,
          }}
        >
          {/* stack单窗口视口 */}
          <StackViewportPanel
            series={activeSeries}
            visible={layoutMode === 'stack'}
            voiCommand={voiCommand}
            resetTick={resetTick}
            onApplyWindowPreset={handleApplyWindowPreset}
            onVoiTextChange={setVoiText}
            onAutoVoiRange={setAutoVoiRange}
            onStatusChange={setStackStatusText}
          />

          {/* volume三切面MPR视口 */}
          <MprViewportPanel
            volumeId={sharedVolumeId}
            volumeStatus={volumeStatus}
            visible={layoutMode === 'volume' && viewStage === 'viewer'}
            autoVoiRange={autoVoiRange}
            voiCommand={voiCommand}
            resetTick={resetTick}
          />

          {/* 3d单窗口立体视口 */}
          <Volume3DViewportPanel
            volumeId={sharedVolumeId}
            volumeStatus={volumeStatus}
            modality={activeSeries?.modality ?? 'MR'}
            visible={layoutMode === '3d'}
            resetTick={resetTick}
          />

          {/* Generic 新一代统一视口（与独立沙盒共用 src/generic/GenericWorkspace） */}
          <GenericViewportPanel
            series={activeSeries}
            volumeId={sharedVolumeId}
            volumeStatus={volumeStatus}
            visible={layoutMode === 'generic' && viewStage === 'viewer'}
            autoVoiRange={autoVoiRange}
            voiCommand={voiCommand}
            resetTick={resetTick}
            onVoiTextChange={setVoiText}
          />
        </main>
      </div>

      {/* 全屏覆盖层：仅保留本地上传页与本次序列选择页 */}
      <UploadOverlay
        viewStage={viewStage}
        hasLoadedAny={hasLoadedAny}
        scanStatus={scanStatus}
        localSeriesList={localSeriesList}
        selectedLocalUid={selectedLocalUid}
        onTriggerFolderPick={() => folderInputRef.current?.click()}
        onTriggerFilesPick={() => filesInputRef.current?.click()}
        onDropFiles={(files) => void handleIncomingFiles(files)}
        onSelectLocalSeries={handleSelectLocalSeries}
        onCloseToViewer={() => setViewStage('viewer')}
      />
    </div>
  );
}
