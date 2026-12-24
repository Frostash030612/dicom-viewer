/**
 * 文件说明：Generic 新一代 3D 立体容积渲染面板（src/generic/GenericVolume3DPanel.tsx）
 * 职责：基于 Cornerstone3D v6 的 ViewportType.VOLUME_3D（VolumeViewport3D）构建：
 *       1. 通过 displaySetRegistry 注册逻辑 DisplaySet，再调用 vp.setDisplaySets({ displaySetId }) 挂载共享 volumeId；
 *       2. 复用 TrackballRotateTool（左键 360° 旋转）、PanTool（右键平移）与原生滚轮缩放（基于 getViewState/setViewState）；
 *       3. 支持 8 种内置 3D 材质预设、MIP 最大密度投影混合模式、以及基于 VoxelManager + Otsu 的 MR 灰度自适应去噪；
 *       4. 响应顶部「全部复位」指令，通过 setViewState + resetViewState 恢复初始正面朝向与自适应预设。
 */
import { useEffect, useRef, useState } from 'react';
import type { VolumeViewport3D } from '@cornerstonejs/core';
import { CONSTANTS, Enums, Types, cache } from '@cornerstonejs/core';
import { ToolGroupManager } from '@cornerstonejs/tools';
import { initCornerstone } from '../services/cornerstoneInit';
import {
  SHARED_ENGINE_ID,
  getSharedRenderingEngine,
  resizeSharedRenderingEngine,
} from '../services/engineManager';
import { PRESET_3D_OPTIONS, type ActiveSeries } from '../types/viewer';
import {
  registerPlanarDisplaySet,
  unregisterPlanarDisplaySet,
} from './displaySetRegistry';
import {
  GENERIC_3D_TOOL_GROUP_ID,
  GENERIC_3D_VP_ID,
} from './genericToolGroups';

interface VolumeAdaptiveStats {
  dataMin: number;
  dataMax: number;
  p99: number;
  autoBgPct: number;
}

interface GenericVolume3DPanelProps {
  series: ActiveSeries;
  volumeId: string;
  visible: boolean;
  toolGroupTick: number;
  resetTick: number;
}

function getDefaultPresetByModality(modality: string): string {
  if (modality === 'CT') return 'CT-Bone';
  if (modality === 'PT') return 'MR-MIP';
  return 'MR-Default';
}

// 从 VoxelManager 抽样统计真实灰度分布，并用 Otsu（大津法）自动计算每个序列的背景去噪阈值
function getVolumeAdaptiveStats(volumeId: string): VolumeAdaptiveStats | null {
  const vm = cache.getVolume(volumeId)?.voxelManager;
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
  const p99 = samples[Math.floor(samples.length * 0.99)] || dataMax;
  const effectiveMax = p99 > dataMin ? p99 : dataMax;
  const span = effectiveMax - dataMin;
  if (span <= 0) return null;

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
    const diff = sumBg / weightBg - (sumAll - sumBg) / weightFg;
    const betweenVar = weightBg * weightFg * diff * diff;
    if (betweenVar > maxBetweenVar) {
      maxBetweenVar = betweenVar;
      otsuBin = i;
    }
  }

  const rawPct = Math.round((otsuBin / (BINS - 1)) * 0.75 * 100);
  const autoBgPct = Math.max(5, Math.min(55, rawPct));
  return { dataMin, dataMax, p99: effectiveMax, autoBgPct };
}

// 【Generic 3D 预设与自适应灰度映射】v6 通过 VolumeViewport3D 的外观 API 应用 preset / blendMode
function applyGeneric3DPreset(
  vp: VolumeViewport3D,
  displaySetId: string,
  volumeId: string,
  presetName: string,
  adaptiveEnabled: boolean,
  bgThresholdPct?: number
): { range: [number, number]; usedBgPct: number } | null {
  const basePreset = CONSTANTS.VIEWPORT_PRESETS.find((p) => p.name === presetName);
  if (!basePreset) return null;
  const stats = getVolumeAdaptiveStats(volumeId);
  // v6：MIP / 合成通过 BlendModes 枚举配置，不再直接调用 mapper.setBlendModeToMaximumIntensity()
  const blendMode = presetName.endsWith('-MIP')
    ? Enums.BlendModes.MAXIMUM_INTENSITY_BLEND
    : Enums.BlendModes.COMPOSITE;

  if (!stats) {
    // 未取到灰度统计时退回到内置预设名称
    vp.setDisplaySetAppearance(displaySetId, { preset: basePreset, blendMode });
    return null;
  }

  const usedBgPct = bgThresholdPct ?? stats.autoBgPct;
  if (!adaptiveEnabled) {
    // 关闭灰度自适应时直接使用原始预设
    vp.setDisplaySetAppearance(displaySetId, { preset: basePreset, blendMode });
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

  const mappedOpacity: number[] = [dataMin, 0, cutLow, 0];
  for (let i = 0; i < opacityNums.length; i += 2) {
    const t = Math.max(0, Math.min(1, (opacityNums[i] - presetMin) / presetSpan));
    const x = cutLow + t * effectiveSpan;
    mappedOpacity.push(x, t === 0 ? 0 : opacityNums[i + 1]);
  }

  const adaptedPreset = {
    ...basePreset,
    colorTransfer: `${mappedColor.length} ${mappedColor.join(' ')}`,
    scalarOpacity: `${mappedOpacity.length} ${mappedOpacity.join(' ')}`,
    gradientOpacity: `4 0 0 ${Math.max(1, Math.round(span * 0.2))} 1`,
  };

  // 自适应重映射后的预设对象 + blendMode 一起写入外观
  vp.setDisplaySetAppearance(displaySetId, { preset: adaptedPreset, blendMode });
  return { range: [stats.dataMin, stats.dataMax], usedBgPct };
}

export function GenericVolume3DPanel({
  series,
  volumeId,
  visible,
  toolGroupTick,
  resetTick,
}: GenericVolume3DPanelProps) {
  const elRef = useRef<HTMLDivElement | null>(null);
  // v6：预设和灰度自适应都按 DisplaySet 写入 VolumeViewport3D 的外观
  const activeDisplaySetIdRef = useRef<string | null>(null);
  const defaultOriRef = useRef<{
    viewPlaneNormal: Types.Point3;
    viewUp: Types.Point3;
  } | null>(null);

  const [preset3D, setPreset3D] = useState<string>(() =>
    getDefaultPresetByModality(series.modality)
  );
  const [adaptiveRange, setAdaptiveRange] = useState<boolean>(series.modality !== 'CT');
  const [bgThresholdPct, setBgThresholdPct] = useState<number>(18);
  const [scalarRange, setScalarRange] = useState<[number, number] | null>(null);

  // Effect 1：启用 VOLUME_3D 视口 -> 绑定 3D 工具组 -> 注册 DisplaySet -> setDisplaySets 挂载渲染
  useEffect(() => {
    const element = elRef.current;
    if (!element) return;

    let cancelled = false;
    const displaySetId = `generic-3d:${volumeId}`;

    async function setup3D() {
      await initCornerstone();
      if (cancelled) return;

      const engine = getSharedRenderingEngine();
      engine.enableElement({
        viewportId: GENERIC_3D_VP_ID,
        type: Enums.ViewportType.VOLUME_3D,
        element: element!,
        defaultOptions: {
          orientation: Enums.OrientationAxis.CORONAL,
          background: [0.04, 0.06, 0.12] as Types.Point3,
        },
      });

      try {
        ToolGroupManager.getToolGroup(GENERIC_3D_TOOL_GROUP_ID)?.addViewport(
          GENERIC_3D_VP_ID,
          SHARED_ENGINE_ID
        );
      } catch {
        // 忽略重复绑定
      }

      const vp = engine.getViewport(GENERIC_3D_VP_ID) as unknown as
        | VolumeViewport3D
        | undefined;
      if (!vp) return;

      // 注册逻辑 DisplaySet（DefaultVolume3DDataProvider 复用已缓存的共享 volumeId）
      registerPlanarDisplaySet(displaySetId, {
        imageIds: series.imageIds,
        volumeId,
      });

      await vp.setDisplaySets({ displaySetId });
      if (cancelled) return;
      // 挂载成功后才记录当前 DisplaySet ID，供后续预设切换和复位使用
      activeDisplaySetIdRef.current = displaySetId;

      // 记录初始正面朝向，供后续「全部复位」恢复旋转角度
      const initCam = vp.getViewState();
      if (initCam.viewPlaneNormal && initCam.viewUp) {
        defaultOriRef.current = {
          viewPlaneNormal: [...initCam.viewPlaneNormal] as Types.Point3,
          viewUp: [...initCam.viewUp] as Types.Point3,
        };
      }

      const defaultPreset = getDefaultPresetByModality(series.modality);
      const shouldAdapt = series.modality !== 'CT';
      setPreset3D(defaultPreset);
      setAdaptiveRange(shouldAdapt);

      const res = applyGeneric3DPreset(vp, displaySetId, volumeId, defaultPreset, shouldAdapt);
      if (res) {
        setScalarRange(res.range);
        setBgThresholdPct(res.usedBgPct);
      } else {
        setScalarRange(null);
      }
      vp.resetViewState();
      vp.render();
    }

    void setup3D();

    // 原生滚轮缩放（通过 Generic 3D 的 getViewState / setViewState 调整相机视距或 parallelScale）
    const onWheelZoom = (evt: WheelEvent) => {
      evt.preventDefault();
      const vp = getSharedRenderingEngine().getViewport(GENERIC_3D_VP_ID) as unknown as
        | VolumeViewport3D
        | undefined;
      if (!vp) return;
      const cam = vp.getViewState();
      const factor = evt.deltaY < 0 ? 0.9 : 1.1;
      if (cam.parallelProjection && typeof cam.parallelScale === 'number') {
        vp.setViewState({
          parallelScale: Math.max(10, Math.min(2000, cam.parallelScale * factor)),
        });
      } else if (cam.position && cam.focalPoint) {
        const [px, py, pz] = cam.position;
        const [fx, fy, fz] = cam.focalPoint;
        vp.setViewState({
          position: [
            fx + (px - fx) * factor,
            fy + (py - fy) * factor,
            fz + (pz - fz) * factor,
          ],
        });
      }
      vp.render();
    };
    element.addEventListener('wheel', onWheelZoom, { passive: false });

    return () => {
      cancelled = true;
      element.removeEventListener('wheel', onWheelZoom);
      if (activeDisplaySetIdRef.current === displaySetId) {
        activeDisplaySetIdRef.current = null;
      }
      // 清理本组件注册的 DisplaySet，防止切换序列 / 卸载后全局注册表残留
      unregisterPlanarDisplaySet(displaySetId);
      try {
        ToolGroupManager.getToolGroup(GENERIC_3D_TOOL_GROUP_ID)?.removeViewports(
          SHARED_ENGINE_ID,
          GENERIC_3D_VP_ID
        );
      } catch {
        // ignore
      }
      try {
        getSharedRenderingEngine().disableElement(GENERIC_3D_VP_ID);
      } catch {
        // ignore
      }
    };
  }, [series, volumeId]);

  // Effect 2：HMR 重建工具组后自动重新绑定 3D 视口
  useEffect(() => {
    if (!toolGroupTick) return;
    const engine = getSharedRenderingEngine();
    if (!engine.getViewport(GENERIC_3D_VP_ID)) return;
    try {
      ToolGroupManager.getToolGroup(GENERIC_3D_TOOL_GROUP_ID)?.addViewport(
        GENERIC_3D_VP_ID,
        SHARED_ENGINE_ID
      );
    } catch {
      // ignore
    }
  }, [toolGroupTick]);

  // Effect 3：响应顶部「全部复位」恢复初始 3D 朝向、缩放与 Otsu 自适应预设
  useEffect(() => {
    if (!resetTick) return;
    const displaySetId = activeDisplaySetIdRef.current;
    const vp = getSharedRenderingEngine().getViewport(GENERIC_3D_VP_ID) as unknown as
      | VolumeViewport3D
      | undefined;
    if (!vp || !displaySetId) return;
    try {
      if (defaultOriRef.current) {
        vp.setViewState({
          viewPlaneNormal: [...defaultOriRef.current.viewPlaneNormal] as Types.Point3,
          viewUp: [...defaultOriRef.current.viewUp] as Types.Point3,
        });
      }
      vp.resetViewState();
      const res = applyGeneric3DPreset(vp, displaySetId, volumeId, preset3D, adaptiveRange);
      if (res) {
        setScalarRange(res.range);
        setBgThresholdPct(res.usedBgPct);
      }
      vp.render();
    } catch {
      // ignore
    }
  }, [resetTick, volumeId, preset3D, adaptiveRange]);

  // Effect 4：容器尺寸变化自适应
  useEffect(() => {
    const element = elRef.current;
    if (!element || !visible) return;
    let lastW = element.clientWidth;
    let lastH = element.clientHeight;
    const ro = new ResizeObserver(() => {
      const w = element.clientWidth;
      const h = element.clientHeight;
      if (Math.abs(w - lastW) <= 1 && Math.abs(h - lastH) <= 1) return;
      lastW = w;
      lastH = h;
      resizeSharedRenderingEngine();
    });
    ro.observe(element);
    return () => ro.disconnect();
  }, [visible]);

  function handleChangePreset(nextPreset: string) {
    setPreset3D(nextPreset);
    const displaySetId = activeDisplaySetIdRef.current;
    const vp = getSharedRenderingEngine().getViewport(GENERIC_3D_VP_ID) as unknown as
      | VolumeViewport3D
      | undefined;
    if (!vp || !displaySetId) return;
    const res = applyGeneric3DPreset(vp, displaySetId, volumeId, nextPreset, adaptiveRange, bgThresholdPct);
    if (res) setScalarRange(res.range);
    vp.render();
  }

  function handleUpdateAdaptive(nextAdaptive: boolean, nextThresholdPct: number) {
    setAdaptiveRange(nextAdaptive);
    setBgThresholdPct(nextThresholdPct);
    const displaySetId = activeDisplaySetIdRef.current;
    const vp = getSharedRenderingEngine().getViewport(GENERIC_3D_VP_ID) as unknown as
      | VolumeViewport3D
      | undefined;
    if (!vp || !displaySetId) return;
    const res = applyGeneric3DPreset(vp, displaySetId, volumeId, preset3D, nextAdaptive, nextThresholdPct);
    if (res) setScalarRange(res.range);
    vp.render();
  }

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        border: '1px solid #a855f7',
        borderRadius: 8,
        padding: 8,
        background: '#0f172a',
        boxSizing: 'border-box',
      }}
    >
      {/* 3D 专属控制条：材质预设 + 灰度自适应 + 背景去噪滑块 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 12, color: '#c084fc', fontWeight: 600 }}>
          VOLUME_3D（左键 360° 旋转 · 滚轮缩放 · 右键平移）
        </span>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <label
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
            onChange={(e) => handleChangePreset(e.target.value)}
            style={{
              fontSize: 12,
              padding: '3px 8px',
              borderRadius: 5,
              border: '1px solid #475569',
              background: '#1e293b',
              color: '#f8fafc',
              cursor: 'pointer',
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

      {/* VOLUME_3D WebGL 画布 */}
      <div style={{ flex: 1, minHeight: 0, position: 'relative', borderRadius: 6, overflow: 'hidden', background: '#0a0f1e' }}>
        <div
          ref={elRef}
          onContextMenu={(e) => e.preventDefault()}
          style={{ width: '100%', height: '100%' }}
        />
      </div>
    </div>
  );
}
