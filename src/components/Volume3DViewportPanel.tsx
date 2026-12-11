/**
 * 文件说明：独立 3D 立体容积渲染视口组件（src/components/Volume3DViewportPanel.tsx）
 * 职责：封装 Cornerstone3D 的 VOLUME_3D 视口（复用共享 RenderingEngine + 独立 VOLUME_3D_TOOL_GROUP），
 *       接收父级传入的共享 volumeId，提供左键 360° 自由旋转（TrackballRotateTool）、右键平移、
 *       滚轮缩放、按模态自动选择初始材质预设、实时材质预设切换下拉框与一键视角复位。
 */
import { useEffect, useRef, useState } from 'react';
import {
  Enums,
  Types,
  setVolumesForViewports,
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
  const [engineReadyTick, setEngineReadyTick] = useState(0);
  const [preset3D, setPreset3D] = useState<string>('MR-Default');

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
      const initVp = engine.getViewport(VOLUME_3D_VP_ID) as Types.IVolumeViewport | undefined;
      if (initVp) {
        const initCam = initVp.getCamera();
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
        | Types.IVolumeViewport
        | undefined;
      if (!vrVp) return;
      const camera = vrVp.getCamera();
      const factor = evt.deltaY < 0 ? 0.9 : 1.1; // 向上滚动放大，向下滚动缩小
      if (camera.parallelProjection && typeof camera.parallelScale === 'number') {
        const nextScale = Math.max(10, Math.min(2000, camera.parallelScale * factor));
        vrVp.setCamera({ parallelScale: nextScale });
      } else if (camera.position && camera.focalPoint) {
        const [px, py, pz] = camera.position;
        const [fx, fy, fz] = camera.focalPoint;
        vrVp.setCamera({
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

  // 2. 响应共享 volumeId 变化：清空旧 Actor 或绑定新 Volume 并套用 3D 材质预设
  useEffect(() => {
    if (engineReadyTick === 0) return;
    const engine = getSharedRenderingEngine();

    const vrVp = engine.getViewport(VOLUME_3D_VP_ID) as Types.IVolumeViewport | undefined;
    if (!vrVp) return;

    if (!volumeId) {
      try {
        vrVp.removeAllActors();
        vrVp.render();
      } catch {
        // ignore
      }
      return;
    }

    let cancelled = false;
    async function bindVolume() {
      try {
        vrVp!.removeAllActors();
        // 将共享 volumeId 绑定到立体窗口
        await setVolumesForViewports(engine, [{ volumeId: volumeId! }], [VOLUME_3D_VP_ID]);
        if (cancelled) return;

        // 自动挑选初始 3D 预设
        const defaultPreset = getDefaultPresetByModality(modality);
        setPreset3D(defaultPreset);

        vrVp!.setProperties({ preset: defaultPreset });
        if (defaultOriRef.current) {
          vrVp!.setCamera({
            viewPlaneNormal: [...defaultOriRef.current.viewPlaneNormal] as Types.Point3,
            viewUp: [...defaultOriRef.current.viewUp] as Types.Point3,
          });
        }
        vrVp!.resetCamera();
        vrVp!.render();
      } catch {
        // Volume 被中断或不支持时忽略
      }
    }

    void bindVolume();
    return () => {
      cancelled = true;
    };
  }, [volumeId, modality, engineReadyTick]);

  // 3. 响应顶部「全部复位」指令：同时恢复 3D 初始旋转朝向、缩放/平移视角与当前材质预设
  useEffect(() => {
    if (resetTick === 0) return;
    const vrVp = getSharedRenderingEngine().getViewport(VOLUME_3D_VP_ID) as
      | Types.IVolumeViewport
      | undefined;
    if (!vrVp || !volumeId) return;
    try {
      // VolumeViewport3D.resetCamera() 默认只复位平移/缩放，需先恢复初始 viewPlaneNormal/viewUp 才能把旋转归正
      if (defaultOriRef.current) {
        vrVp.setCamera({
          viewPlaneNormal: [...defaultOriRef.current.viewPlaneNormal] as Types.Point3,
          viewUp: [...defaultOriRef.current.viewUp] as Types.Point3,
        });
      }
      vrVp.resetCamera();
      vrVp.setProperties({ preset: preset3D });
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

  // 实时切换 3D 立体渲染材质预设
  function handleChangePreset3D(nextPreset: string) {
    setPreset3D(nextPreset);
    const vrVp = getSharedRenderingEngine().getViewport(VOLUME_3D_VP_ID) as
      | Types.IVolumeViewport
      | undefined;
    if (!vrVp || !volumeId) return;
    try {
      vrVp.setProperties({ preset: nextPreset });
      vrVp.render();
    } catch {
      // Volume 如果未加载就忽略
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
