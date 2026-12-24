/**
 * 文件说明：独立 3D 立体容积渲染视口组件（src/components/Volume3DViewportPanel.tsx）
 * 职责：封装 Cornerstone3D v6 的 VolumeViewport3D（复用共享 RenderingEngine + 独立 VOLUME_3D_TOOL_GROUP），
 *       接收父级传入的共享 volumeId，提供左键 360° 自由旋转（TrackballRotateTool）、右键平移、
 *       滚轮缩放、按模态自动选择初始材质预设、实时材质预设切换下拉框与一键视角复位。
 */
import { useEffect, useRef, useState } from 'react';
import type { VolumeViewport3D } from '@cornerstonejs/core';
import {
  CONSTANTS,
  Enums,
  Types,
  cache,
  displaySetRegistry,
} from '@cornerstonejs/core';
import {
  Enums as ToolEnums,
  ToolGroupManager,
  TrackballRotateTool,
  PanTool,
} from '@cornerstonejs/tools';
import { initCornerstone } from '../services/cornerstoneInit';
import {
  SHARED_ENGINE_ID,
  getSharedRenderingEngine,
  resizeSharedRenderingEngine,
} from '../services/engineManager';
import { PRESET_3D_OPTIONS } from '../types/viewer';

// 定义 3D 立体容积渲染视口和工具组 ID（底层复用全局共享 RenderingEngine）
const VOLUME_3D_VP_ID = 'VOLUME_3D_VP';
const VOLUME_3D_TOOL_GROUP_ID = 'VOLUME_3D_TOOL_GROUP';

interface Volume3DViewportPanelProps {
  volumeId: string | null;
  volumeStatus: string;
  modality: string;
  visible: boolean;
  resetTick: number;
}

function getDefaultPresetByModality(modality: string): string {
  if (modality === 'CT') return 'CT-Bone';
  if (modality === 'PT') return 'MR-MIP';
  return 'MR-Default';
}

interface VolumeAdaptiveStats {
  dataMin: number;
  dataMax: number;
  p99: number;
  autoBgPct: number;
}

// 从 Cornerstone3D 的 Volume VoxelManager 抽样统计真实灰度分布，并用 Otsu（大津法）自动计算每个序列的背景去噪阈值
function getVolumeAdaptiveStats(volumeId: string): VolumeAdaptiveStats | null {
  const volume = cache.getVolume(volumeId);
  const vm = volume?.voxelManager;
  if (!vm) return null;

  const data = vm.getCompleteScalarDataArray?.() ?? vm.getScalarData?.();
  if (!data || !data.length) {
    const directRange = vm.getRange?.();
    if (
      directRange &&
      Number.isFinite(directRange[0]) &&
      Number.isFinite(directRange[1]) &&
      directRange[1] > directRange[0]
    ) {
      return {
        dataMin: directRange[0],
        dataMax: directRange[1],
        p99: directRange[1],
        autoBgPct: 18,
      };
    }
    return null;
  }

  // 均匀抽样最多 60,000 个体素，耗时 < 5ms
  const step = Math.max(1, Math.floor(data.length / 60000));
  const samples: number[] = [];
  for (let i = 0; i < data.length; i += step) {
    const v = data[i];
    if (Number.isFinite(v)) samples.push(v);
  }
  if (samples.length < 16) return null;

  samples.sort((a, b) => a - b);
  const dataMin = samples[0];
  const dataMax = samples[samples.length - 1];
  // 用 99 分位数作为有效上限，防止个别极亮噪点压扁整体对比度
  const p99 = samples[Math.floor(samples.length * 0.99)] || dataMax;
  const effectiveMax = p99 > dataMin ? p99 : dataMax;
  const span = effectiveMax - dataMin;
  if (span <= 0) return null;

  // 256 级直方图 + Otsu（大津法）自动分离「背景空气噪点」与「前景解剖组织」
  const BINS = 256;
  const hist = new Uint32Array(BINS);
  for (let i = 0; i < samples.length; i++) {
    const norm = Math.max(0, Math.min(1, (samples[i] - dataMin) / span));
    hist[Math.min(BINS - 1, Math.floor(norm * (BINS - 1)))]++;
  }

  const total = samples.length;
  let sumAll = 0;
  for (let i = 0; i < BINS; i++) sumAll += i * hist[i];

  let sumBg = 0;
  let weightBg = 0;
  let maxBetweenVar = -1;
  let otsuBin = Math.floor(BINS * 0.18);

  for (let i = 0; i < BINS; i++) {
    weightBg += hist[i];
    if (weightBg === 0) continue;
    const weightFg = total - weightBg;
    if (weightFg === 0) break;

    sumBg += i * hist[i];
    const meanBg = sumBg / weightBg;
    const meanFg = (sumAll - sumBg) / weightFg;
    const diff = meanBg - meanFg;
    const betweenVar = weightBg * weightFg * diff * diff;
    if (betweenVar > maxBetweenVar) {
      maxBetweenVar = betweenVar;
      otsuBin = i;
    }
  }

  // 取 Otsu 阈值的 75% 作为安全背景去噪点，既抠掉空气盒子又不过度削薄软组织
  const rawPct = Math.round(((otsuBin / (BINS - 1)) * 0.75) * 100);
  const autoBgPct = Math.max(5, Math.min(55, rawPct));

  return { dataMin, dataMax, p99: effectiveMax, autoBgPct };
}

// 【3D 灰度自适应映射】针对 MR 等无固定 HU 单位的高动态范围序列，切换序列时自动按真实灰度分布与 Otsu 阈值重映射传递函数，抠除低灰度背景噪点
function applyAdaptive3DRange(
  vrVp: VolumeViewport3D,
  displaySetId: string,
  volumeId: string,
  presetName: string,
  enabled: boolean,
  bgThresholdPct?: number
): { range: [number, number]; usedBgPct: number } | null {
  const basePreset = CONSTANTS.VIEWPORT_PRESETS.find((p) => p.name === presetName);
  const stats = getVolumeAdaptiveStats(volumeId);
  // v6：MIP / 合成通过 BlendModes 枚举配置，不再直接调用 mapper.setBlendModeToMaximumIntensity()
  const blendMode = presetName.endsWith('-MIP')
    ? Enums.BlendModes.MAXIMUM_INTENSITY_BLEND
    : Enums.BlendModes.COMPOSITE;

  if (!stats) {
    // v6：通过外观 API 应用 preset / blendMode，不再直接修改 vtk Actor
    vrVp.setDisplaySetAppearance(displaySetId, { preset: presetName, blendMode });
    return null;
  }

  const usedBgPct = bgThresholdPct ?? stats.autoBgPct;

  if (!enabled || !basePreset) {
    vrVp.setDisplaySetAppearance(displaySetId, { preset: presetName, blendMode });
    return { range: [stats.dataMin, stats.dataMax], usedBgPct };
  }

  const dataMin = stats.dataMin;
  const dataMax = stats.p99;
  const span = dataMax - dataMin;
  const cutLow = dataMin + span * (usedBgPct / 100);
  const effectiveSpan = Math.max(1e-6, dataMax - cutLow);

  const colorNums = basePreset.colorTransfer.trim().split(/\s+/).slice(1).map(Number);
  const opacityNums = basePreset.scalarOpacity.trim().split(/\s+/).slice(1).map(Number);

  let presetMin = Infinity;
  let presetMax = -Infinity;
  for (let i = 0; i < colorNums.length; i += 4) {
    if (colorNums[i] < presetMin) presetMin = colorNums[i];
    if (colorNums[i] > presetMax) presetMax = colorNums[i];
  }
  const presetSpan = Math.max(1e-6, presetMax - presetMin);

  // 按真实区间 [cutLow, p99] 重映射 colorTransfer
  const mappedColor: number[] = [dataMin, colorNums[1] ?? 0, colorNums[2] ?? 0, colorNums[3] ?? 0];
  for (let i = 0; i < colorNums.length; i += 4) {
    const t = Math.max(0, Math.min(1, (colorNums[i] - presetMin) / presetSpan));
    mappedColor.push(
      cutLow + t * effectiveSpan,
      colorNums[i + 1],
      colorNums[i + 2],
      colorNums[i + 3]
    );
  }

  // 按真实区间重映射 scalarOpacity，并将 [dataMin, cutLow] 强制置为全透明（0）
  const mappedOpacity: number[] = [dataMin, 0, cutLow, 0];
  for (let i = 0; i < opacityNums.length; i += 2) {
    const t = Math.max(0, Math.min(1, (opacityNums[i] - presetMin) / presetSpan));
    const x = cutLow + t * effectiveSpan;
    const op = t === 0 ? 0 : opacityNums[i + 1];
    mappedOpacity.push(x, op);
  }

  const adaptedPreset = {
    ...basePreset,
    colorTransfer: `${mappedColor.length} ${mappedColor.join(' ')}`,
    scalarOpacity: `${mappedOpacity.length} ${mappedOpacity.join(' ')}`,
    gradientOpacity: `4 0 0 ${Math.max(1, Math.round(span * 0.2))} 1`,
  };

  // 将重映射后的预设对象作为 Volume3D 的外观传入
  vrVp.setDisplaySetAppearance(displaySetId, { preset: adaptedPreset, blendMode });
  return { range: [stats.dataMin, stats.dataMax], usedBgPct };
}

export function Volume3DViewportPanel({
  volumeId,
  volumeStatus,
  modality,
  visible,
  resetTick,
}: Volume3DViewportPanelProps) {
  // 3D 立体画布容器、初始正面朝向快照和 3D 预设状态
  const vrElRef = useRef<HTMLDivElement | null>(null);
  const defaultOriRef = useRef<{ viewPlaneNormal: Types.Point3; viewUp: Types.Point3 } | null>(null);
  // 当前已挂载到 VolumeViewport3D 的 DisplaySet ID：预设、外观更新和复位都要用它定位外观
  const activeDisplaySetIdRef = useRef<string | null>(null);
  const [engineReadyTick, setEngineReadyTick] = useState(0);
  const [preset3D, setPreset3D] = useState<string>('MR-Default');
  // 非 CT 模态（如 MR/PT）默认开启 3D 灰度自适应映射，CT 保持固定 HU 预设
  const [adaptiveRange, setAdaptiveRange] = useState<boolean>(modality !== 'CT');
  const [bgThresholdPct, setBgThresholdPct] = useState<number>(18);
  const [scalarRange, setScalarRange] = useState<[number, number] | null>(null);

  // 1. 注册 VOLUME_3D 视口 + VOLUME_3D_TOOL_GROUP
  useEffect(() => {
    const vrEl = vrElRef.current;
    if (!vrEl) return;

    // 防止 StrictMode 两次挂载时更新
    let cancelled = false;

    async function setup() {
      await initCornerstone();
      if (cancelled) return;

      // 清理残留旧工具组
      ToolGroupManager.destroyToolGroup(VOLUME_3D_TOOL_GROUP_ID);

      const engine = getSharedRenderingEngine();

      engine.enableElement({
        viewportId: VOLUME_3D_VP_ID,
        type: Enums.ViewportType.VOLUME_3D, // 3D 核心渲染
        element: vrEl!,
        defaultOptions: {
          orientation: Enums.OrientationAxis.CORONAL,
          background: [0.04, 0.06, 0.12] as Types.Point3, // 调色
        },
      });

      // 3D 立体窗口专用工具组：左键 360° 旋转，右键平移（滚轮缩放由下方原生 wheel 相机回调处理）
      const vrGroup = ToolGroupManager.createToolGroup(VOLUME_3D_TOOL_GROUP_ID)!;
      vrGroup.addTool(TrackballRotateTool.toolName);
      vrGroup.addTool(PanTool.toolName);

      vrGroup.setToolActive(TrackballRotateTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
      });
      vrGroup.setToolActive(PanTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary }],
      });
      vrGroup.addViewport(VOLUME_3D_VP_ID, SHARED_ENGINE_ID);

      // 记录刚启用时的初始正面朝向（CORONAL），供后续「全部复位」恢复 3D 旋转角度
      const initVp = engine.getViewport(VOLUME_3D_VP_ID) as VolumeViewport3D | undefined;
      if (initVp) {
        const initCam = initVp.getViewState();
        if (initCam.viewPlaneNormal && initCam.viewUp) {
          defaultOriRef.current = {
            viewPlaneNormal: [...initCam.viewPlaneNormal] as Types.Point3,
            viewUp: [...initCam.viewUp] as Types.Point3,
          };
        }
      }

      setEngineReadyTick((t) => t + 1);
    }

    void setup();

    // 3D 滚轮缩放：直接调整相机 parallelScale / 透视视距（绕开 ZoomTool 滚轮在 VOLUME_3D 上不生效的限制）
    const onWheelZoom = (evt: WheelEvent) => {
      evt.preventDefault();
      const vrVp = getSharedRenderingEngine().getViewport(VOLUME_3D_VP_ID) as
        | VolumeViewport3D
        | undefined;
      if (!vrVp) return;
      const camera = vrVp.getViewState();
      const factor = evt.deltaY < 0 ? 0.9 : 1.1; // 向上滚动放大，向下滚动缩小
      if (camera.parallelProjection && typeof camera.parallelScale === 'number') {
        const nextScale = Math.max(10, Math.min(2000, camera.parallelScale * factor));
        vrVp.setViewState({ parallelScale: nextScale });
      } else if (camera.position && camera.focalPoint) {
        const [px, py, pz] = camera.position;
        const [fx, fy, fz] = camera.focalPoint;
        vrVp.setViewState({
          position: [
            fx + (px - fx) * factor,
            fy + (py - fy) * factor,
            fz + (pz - fz) * factor,
          ],
        });
      }
      vrVp.render();
    };
    vrEl.addEventListener('wheel', onWheelZoom, { passive: false });

    const ro = new ResizeObserver(() => {
      resizeSharedRenderingEngine();
    });
    ro.observe(vrEl);

    return () => {
      cancelled = true;
      ro.disconnect();
      vrEl.removeEventListener('wheel', onWheelZoom);
      ToolGroupManager.destroyToolGroup(VOLUME_3D_TOOL_GROUP_ID);
      try {
        getSharedRenderingEngine().disableElement(VOLUME_3D_VP_ID);
      } catch {
        // ignore
      }
    };
  }, []);

  // 2. 响应共享 volumeId 变化：注册基于该缓存 Volume 的 DisplaySet，并挂载到 VolumeViewport3D
  useEffect(() => {
    if (engineReadyTick === 0 || !volumeId) return;
    const engine = getSharedRenderingEngine();
    const vrVp = engine.getViewport(VOLUME_3D_VP_ID) as VolumeViewport3D | undefined;
    if (!vrVp) return;

    let cancelled = false;
    // 给已缓存的共享 Volume 注册 DisplaySet；VolumeViewport3D 只需要 displaySetId 即可挂载
    const displaySetId = `legacy-3d:${volumeId}`;
    const descriptor = { volumeId };

    async function bindVolume() {
      try {
        displaySetRegistry.add(displaySetId, descriptor);
        await vrVp!.setDisplaySets({ displaySetId });
        if (cancelled) {
          // 异步挂载期间 volumeId 已变化时，清理刚挂载的旧 Volume
          try {
            vrVp!.removeDisplaySet(displaySetId);
            vrVp!.render();
          } catch {
            // ignore
          }
          return;
        }
        // 挂载成功后才设为当前 DisplaySet ID，避免异步挂载被取消时残留失效引用
        activeDisplaySetIdRef.current = displaySetId;

        // 自动挑选初始 3D 预设，并针对非 CT 模态自动按当前序列灰度分布（Otsu）自适应计算背景去噪阈值
        const defaultPreset = getDefaultPresetByModality(modality);
        const shouldAdapt = modality !== 'CT';
        setPreset3D(defaultPreset);
        setAdaptiveRange(shouldAdapt);

        const result = applyAdaptive3DRange(
          vrVp!,
          displaySetId,
          volumeId!,
          defaultPreset,
          shouldAdapt
        );
        if (result) {
          setScalarRange(result.range);
          setBgThresholdPct(result.usedBgPct);
        } else {
          setScalarRange(null);
        }
        if (defaultOriRef.current) {
          vrVp!.setViewState({
            viewPlaneNormal: [...defaultOriRef.current.viewPlaneNormal] as Types.Point3,
            viewUp: [...defaultOriRef.current.viewUp] as Types.Point3,
          });
        }
        vrVp!.resetViewState();
        vrVp!.render();
      } catch {
        // Volume 被中断或不支持时忽略
      }
    }

    void bindVolume();
    return () => {
      cancelled = true;
      if (activeDisplaySetIdRef.current === displaySetId) {
        activeDisplaySetIdRef.current = null;
      }
      try {
        vrVp.removeDisplaySet(displaySetId);
        vrVp.render();
      } catch {
        // 视口可能已经销毁
      }
      // 仅当注册表里仍是本次 descriptor 时才注销，避免误删后续同名注册
      if (displaySetRegistry.get(displaySetId) === descriptor) {
        displaySetRegistry.remove(displaySetId);
      }
    };
  }, [volumeId, modality, engineReadyTick]);

  // 3. 响应顶部「全部复位」指令：同时恢复 3D 初始旋转朝向、缩放/平移视角与当前材质预设
  useEffect(() => {
    if (resetTick === 0) return;
    const displaySetId = activeDisplaySetIdRef.current;
    const vrVp = getSharedRenderingEngine().getViewport(VOLUME_3D_VP_ID) as
      | VolumeViewport3D
      | undefined;
    if (!vrVp || !volumeId || !displaySetId) return;
    try {
      // v6 resetViewState 保留当前朝向，先恢复初始 viewPlaneNormal/viewUp 才能把旋转归正
      if (defaultOriRef.current) {
        vrVp.setViewState({
          viewPlaneNormal: [...defaultOriRef.current.viewPlaneNormal] as Types.Point3,
          viewUp: [...defaultOriRef.current.viewUp] as Types.Point3,
        });
      }
      vrVp.resetViewState();
      const result = applyAdaptive3DRange(
        vrVp,
        displaySetId,
        volumeId,
        preset3D,
        adaptiveRange
      );
      if (result) {
        setScalarRange(result.range);
        setBgThresholdPct(result.usedBgPct);
      }
      vrVp.render();
    } catch {
      // ignore
    }
  }, [resetTick]);

  // 4. 视口从隐藏切回可见时重算画布尺寸
  useEffect(() => {
    if (!visible) return;
    const raf = requestAnimationFrame(() => {
      resizeSharedRenderingEngine();
      try {
        getSharedRenderingEngine().getViewport(VOLUME_3D_VP_ID)?.render();
      } catch {
        // ignore
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [visible]);

  // 实时切换 3D 立体渲染材质预设（切换后自动叠加当前的自适应灰度映射设置）
  function handleChangePreset3D(nextPreset: string) {
    setPreset3D(nextPreset);
    const displaySetId = activeDisplaySetIdRef.current;
    const vrVp = getSharedRenderingEngine().getViewport(VOLUME_3D_VP_ID) as
      | VolumeViewport3D
      | undefined;
    if (!vrVp || !volumeId || !displaySetId) return;
    try {
      const result = applyAdaptive3DRange(
        vrVp,
        displaySetId,
        volumeId,
        nextPreset,
        adaptiveRange,
        bgThresholdPct
      );
      if (result) setScalarRange(result.range);
      vrVp.render();
    } catch {
      // Volume 如果未加载就忽略
    }
  }

  // 实时切换自适应灰度开关或拖动背景去噪阈值滑块
  function handleUpdateAdaptive(nextAdaptive: boolean, nextThresholdPct: number) {
    setAdaptiveRange(nextAdaptive);
    setBgThresholdPct(nextThresholdPct);
    const displaySetId = activeDisplaySetIdRef.current;
    const vrVp = getSharedRenderingEngine().getViewport(VOLUME_3D_VP_ID) as
      | VolumeViewport3D
      | undefined;
    if (!vrVp || !volumeId || !displaySetId) return;
    try {
      const result = applyAdaptive3DRange(
        vrVp,
        displaySetId,
        volumeId,
        preset3D,
        nextAdaptive,
        nextThresholdPct
      );
      if (result) setScalarRange(result.range);
      vrVp.render();
    } catch {
      // ignore
    }
  }

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        border: '1px solid #a855f7',
        borderRadius: 8,
        padding: 8,
        background: '#0f172a',
        visibility: visible ? 'visible' : 'hidden',
        pointerEvents: visible ? 'auto' : 'none',
        zIndex: visible ? 2 : 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          marginBottom: 6,
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 12.5, color: '#c084fc' }}>
          3D 视图（左键拖动旋转 · 滚轮缩放 · 右键平移） — {volumeStatus}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {/* 3D 灰度自适应映射开关 + 背景去噪阈值滑块 */}
          <label
            title="按当前 3D 体数据真实灰度范围自适应重映射传递函数，解决高动态范围 MR 过曝发白或背景噪点糊块问题"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 12,
              color: adaptiveRange ? '#7dd3fc' : '#94a3b8',
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            <input
              type="checkbox"
              checked={adaptiveRange}
              onChange={(e) => handleUpdateAdaptive(e.target.checked, bgThresholdPct)}
            />
            灰度自适应
          </label>

          {adaptiveRange && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                color: '#cbd5e1',
              }}
            >
              <span>背景去噪 {bgThresholdPct}%</span>
              <input
                type="range"
                min={0}
                max={70}
                step={1}
                value={bgThresholdPct}
                onChange={(e) => handleUpdateAdaptive(adaptiveRange, Number(e.target.value))}
                style={{ width: 96, cursor: 'pointer' }}
              />
            </label>
          )}

          {scalarRange && (
            <span style={{ fontSize: 11.5, color: '#94a3b8' }}>
              灰度[{Math.round(scalarRange[0])}~{Math.round(scalarRange[1])}]
            </span>
          )}

          <select
            value={preset3D}
            onChange={(e) => handleChangePreset3D(e.target.value)}
            style={{
              fontSize: 12,
              padding: '3px 8px',
              borderRadius: 5,
              border: '1px solid #475569',
              background: '#1e293b',
              color: '#f8fafc',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            {PRESET_3D_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div
        style={{
          flex: 1,
          width: '100%',
          position: 'relative',
          overflow: 'hidden',
          background: '#0a0f1e',
        }}
      >
        <div
          ref={vrElRef}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            overflow: 'hidden',
            visibility: visible && volumeId ? 'visible' : 'hidden',
          }}
        />
        {!volumeId && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#94a3b8',
              fontSize: 13,
              padding: 20,
              textAlign: 'center',
              pointerEvents: 'none',
            }}
          >
            {volumeStatus || '当前序列不支持 3D 容积重建'}
          </div>
        )}
      </div>
    </div>
  );
}
