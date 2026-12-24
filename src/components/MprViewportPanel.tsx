/**
 * 文件说明：独立三视图 MPR 多平面重建组件（src/components/MprViewportPanel.tsx）
 * 职责：封装 Axial（轴位）/ Sagittal（矢状位）/ Coronal（冠状位）三个正交 PlanarViewport
 *       （复用共享 RenderingEngine + 独立 VOLUME_TOOL_GROUP），接收父级传入的共享 volumeId，
 *       提供红/黄/绿 CrosshairsTool 十字定位线三视图联动、滚轮切层、窗宽预设同步与一键复位。
 */
import { useEffect, useRef, useState } from 'react';
import type { PlanarViewport } from '@cornerstonejs/core';
import { Enums, displaySetRegistry } from '@cornerstonejs/core';
import {
  Enums as ToolEnums,
  ToolGroupManager,
  CrosshairsTool,
  PanTool,
  ZoomTool,
  StackScrollTool,
} from '@cornerstonejs/tools';
import { initCornerstone } from '../services/cornerstoneInit';
import {
  SHARED_ENGINE_ID,
  getSharedRenderingEngine,
  resizeSharedRenderingEngine,
} from '../services/engineManager';
import type { VoiCommand, VoiRangeValue } from '../types/viewer';

// 定义三视图 MPR 视口和工具组 ID（底层复用全局共享 RenderingEngine）
const AXIAL_VP_ID = 'VOLUME_AXIAL_VP';
const SAGITTAL_VP_ID = 'VOLUME_SAGITTAL_VP';
const CORONAL_VP_ID = 'VOLUME_CORONAL_VP';
const VOLUME_VP_IDS = [AXIAL_VP_ID, SAGITTAL_VP_ID, CORONAL_VP_ID];
const VOLUME_VP_ORIENTATIONS: Record<string, Enums.OrientationAxis> = {
  [AXIAL_VP_ID]: Enums.OrientationAxis.AXIAL,
  [SAGITTAL_VP_ID]: Enums.OrientationAxis.SAGITTAL,
  [CORONAL_VP_ID]: Enums.OrientationAxis.CORONAL,
};
const VOLUME_TOOL_GROUP_ID = 'VOLUME_TOOL_GROUP';

interface MprViewportPanelProps {
  volumeId: string | null;
  volumeStatus: string;
  visible: boolean;
  autoVoiRange?: VoiRangeValue;
  voiCommand: VoiCommand | null;
  resetTick: number;
}

export function MprViewportPanel({
  volumeId,
  volumeStatus,
  visible,
  autoVoiRange,
  voiCommand,
  resetTick,
}: MprViewportPanelProps) {
  // 三视图容器 Ref
  const containerRef = useRef<HTMLDivElement | null>(null);
  const axialElRef = useRef<HTMLDivElement | null>(null);
  const sagittalElRef = useRef<HTMLDivElement | null>(null);
  const coronalElRef = useRef<HTMLDivElement | null>(null);
  const [engineReadyTick, setEngineReadyTick] = useState(0);
  // 当前三个 MPR 视口挂载的 DisplaySet ID（v6 以 displaySetId 管理数据和外观）
  const activeDisplaySetIdRef = useRef<string | null>(null);

  // 1. 注册 3 个正交 MPR 视口 + CrosshairsTool 工具组
  useEffect(() => {
    const axialEl = axialElRef.current;
    const sagittalEl = sagittalElRef.current;
    const coronalEl = coronalElRef.current;
    if (!axialEl || !sagittalEl || !coronalEl) return;

    // 防止 StrictMode 两次挂载时更新
    let cancelled = false;

    async function setup() {
      await initCornerstone();
      if (cancelled) return;

      // 清理残留旧工具组
      ToolGroupManager.destroyToolGroup(VOLUME_TOOL_GROUP_ID);

      const engine = getSharedRenderingEngine();

      engine.enableElement({
        viewportId: AXIAL_VP_ID,
        type: Enums.ViewportType.PLANAR,
        element: axialEl!,
        defaultOptions: { orientation: Enums.OrientationAxis.AXIAL },
      });
      engine.enableElement({
        viewportId: SAGITTAL_VP_ID,
        type: Enums.ViewportType.PLANAR,
        element: sagittalEl!,
        defaultOptions: { orientation: Enums.OrientationAxis.SAGITTAL },
      });
      engine.enableElement({
        viewportId: CORONAL_VP_ID,
        type: Enums.ViewportType.PLANAR,
        element: coronalEl!,
        defaultOptions: { orientation: Enums.OrientationAxis.CORONAL },
      });

      // Volume 工具组（用 CrosshairsTool 定位三视图）
      const volGroup = ToolGroupManager.createToolGroup(VOLUME_TOOL_GROUP_ID)!;
      volGroup.addTool(CrosshairsTool.toolName, {
        getReferenceLineColor: (viewportId: string) => {
          if (viewportId === AXIAL_VP_ID) return 'rgb(239, 68, 68)';    // 红色轴位
          if (viewportId === SAGITTAL_VP_ID) return 'rgb(250, 204, 21)'; // 黄色矢位
          return 'rgb(34, 197, 94)';                                     // 绿色冠位
        },
      });
      volGroup.addTool(PanTool.toolName);
      volGroup.addTool(ZoomTool.toolName);
      volGroup.addTool(StackScrollTool.toolName);

      // 三视图中左键拖十字线，中键平移，右键缩放，滚轮切层
      volGroup.setToolActive(CrosshairsTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
      });
      volGroup.setToolActive(PanTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Auxiliary }],
      });
      volGroup.setToolActive(ZoomTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary }],
      });
      volGroup.setToolActive(StackScrollTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Wheel }],
      });

      // 放置在同一个 toolGroup 开始联动
      VOLUME_VP_IDS.forEach((vpId) => volGroup.addViewport(vpId, SHARED_ENGINE_ID));

      setEngineReadyTick((t) => t + 1);
    }

    void setup();

    // 监听三视图容器尺寸变化，同步刷新三个画布
    const ro = new ResizeObserver(() => {
      resizeSharedRenderingEngine();
    });
    if (containerRef.current) ro.observe(containerRef.current);

    return () => {
      cancelled = true;
      ro.disconnect();
      ToolGroupManager.destroyToolGroup(VOLUME_TOOL_GROUP_ID);
      const engine = getSharedRenderingEngine();
      VOLUME_VP_IDS.forEach((vpId) => {
        try {
          engine.disableElement(vpId);
        } catch {
          // ignore
        }
      });
    };
  }, []);

  // 2. 响应共享 volumeId 变化：注册基于该缓存 Volume 的 DisplaySet，并挂载到三个 PlanarViewport
  useEffect(() => {
    if (engineReadyTick === 0 || !volumeId) return;

    const engine = getSharedRenderingEngine();
    // 用已缓存的共享 Volume 生成只读 DisplaySet 描述；三视图共用同一 ID，仅 orientation 不同
    const displaySetId = `legacy-mpr:${volumeId}`;
    const descriptor = { volumeId };
    let cancelled = false;

    async function bindMpr() {
      try {
        // v6 中 volumeId 只标识数据，具体切面由每个 PlanarViewport 的挂载选项 orientation 决定
        displaySetRegistry.add(displaySetId, descriptor);
        for (const vpId of VOLUME_VP_IDS) {
          const mprVp = engine.getViewport(vpId) as PlanarViewport | undefined;
          if (!mprVp) continue;
          await mprVp.setDisplaySets({
            displaySetId,
            options: { orientation: VOLUME_VP_ORIENTATIONS[vpId] },
          });
          if (cancelled) {
            // 挂载期间 volumeId 已变化：异步挂载完成后立即清理，避免残留旧 Volume
            try {
              mprVp.removeDisplaySet(displaySetId);
              mprVp.render();
            } catch {
              // ignore
            }
            return;
          }
        }

        // 三个视图都挂载成功后才记录当前显示集 ID，供后续窗宽和复位操作使用
        activeDisplaySetIdRef.current = displaySetId;
        VOLUME_VP_IDS.forEach((vpId) => {
          const mprVp = engine.getViewport(vpId) as PlanarViewport | undefined;
          if (!mprVp) return;
          mprVp.resetViewState();
          if (autoVoiRange) {
            mprVp.setDisplaySetAppearance(displaySetId, { voiRange: autoVoiRange });
          }
          mprVp.render();
        });
      } catch {
        // Volume 被中断或不支持时忽略；下方 cleanup 会清理半完成状态
      }
    }

    void bindMpr();
    return () => {
      cancelled = true;
      if (activeDisplaySetIdRef.current === displaySetId) {
        activeDisplaySetIdRef.current = null;
      }
      VOLUME_VP_IDS.forEach((vpId) => {
        const mprVp = engine.getViewport(vpId) as PlanarViewport | undefined;
        try {
          mprVp?.removeDisplaySet(displaySetId);
          mprVp?.render();
        } catch {
          // ignore
        }
      });
      // 只注销本次注册的 descriptor，防止误删后来同名重新注册的 DisplaySet
      if (displaySetRegistry.get(displaySetId) === descriptor) {
        displaySetRegistry.remove(displaySetId);
      }
    };
  }, [volumeId, engineReadyTick]);

  // 3. 当 Stack 算出兜底 autoVoiRange（如 PET）后同步应用到三视图
  useEffect(() => {
    const displaySetId = activeDisplaySetIdRef.current;
    if (!volumeId || !autoVoiRange || !displaySetId) return;
    const engine = getSharedRenderingEngine();
    VOLUME_VP_IDS.forEach((vpId) => {
      const mprVp = engine.getViewport(vpId) as PlanarViewport | undefined;
      try {
        mprVp?.setDisplaySetAppearance(displaySetId, { voiRange: autoVoiRange });
        mprVp?.render();
      } catch {
        // ignore
      }
    });
  }, [autoVoiRange, volumeId]);

  // 4. 响应顶部窗宽窗位预设命令
  useEffect(() => {
    const displaySetId = activeDisplaySetIdRef.current;
    if (!volumeId || !voiCommand || !displaySetId) return;
    const engine = getSharedRenderingEngine();
    VOLUME_VP_IDS.forEach((vpId) => {
      const mprVp = engine.getViewport(vpId) as PlanarViewport | undefined;
      try {
        mprVp?.setDisplaySetAppearance(displaySetId, { voiRange: voiCommand.range });
        mprVp?.render();
      } catch {
        // ignore
      }
    });
  }, [voiCommand]);

  // 5. 响应顶部「复位」指令
  useEffect(() => {
    if (!volumeId || resetTick === 0) return;
    const displaySetId = activeDisplaySetIdRef.current;
    if (!displaySetId) return;
    const engine = getSharedRenderingEngine();
    let cancelled = false;

    async function resetMpr() {
      for (const vpId of VOLUME_VP_IDS) {
        const mprVp = engine.getViewport(vpId) as PlanarViewport | undefined;
        if (!mprVp) continue;
        try {
          mprVp.resetViewState();
          mprVp.resetDisplaySetAppearance(displaySetId!);
          // v5 的 VolumeViewport.resetCamera() 会回到中间层；v6 需要显式回到中间层
          const total = mprVp.getNumberOfSlices();
          if (total > 0) {
            await mprVp.setImageIdIndex(Math.floor(total / 2));
          }
          if (cancelled) return;
          mprVp.render();
        } catch {
          // ignore
        }
      }
    }

    void resetMpr();
    return () => {
      cancelled = true;
    };
  }, [resetTick]);

  // 6. 切换到三视图窗口时刷新尺寸与渲染
  useEffect(() => {
    if (!visible) return;
    const raf = requestAnimationFrame(() => {
      resizeSharedRenderingEngine();
      try {
        getSharedRenderingEngine().renderViewports(VOLUME_VP_IDS);
      } catch {
        // ignore
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [visible]);

  return (
    <div
      ref={containerRef}
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        border: '1px solid #334155',
        borderRadius: 8,
        padding: 8,
        background: '#0f172a',
        visibility: visible ? 'visible' : 'hidden',
        pointerEvents: visible ? 'auto' : 'none',
        zIndex: visible ? 2 : 0,
      }}
    >
      <div style={{ fontSize: 12.5, color: '#2dd4bf', marginBottom: 6, flexShrink: 0 }}>
        Volume 三切面视图（Axial 轴位 · Sagittal 矢状位 · Coronal 冠状位 · 左键拖十字线 · 滚轮切层） — {volumeStatus}
      </div>
      <div
        style={{
          flex: 1,
          position: 'relative',
          minHeight: 0,
        }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'grid',
            gridTemplateColumns: '1.35fr 1fr',
            gridTemplateRows: '1fr 1fr',
            gap: 8,
            visibility: visible && volumeId ? 'visible' : 'hidden',
          }}
        >
          {/* 左侧整列：轴位 Axial */}
          <div style={{ gridRow: '1 / span 2', position: 'relative', overflow: 'hidden', background: '#000', border: '1px solid #ef4444', borderRadius: 6 }}>
            <span style={{ position: 'absolute', top: 6, left: 8, zIndex: 2, fontSize: 12, color: '#f87171', pointerEvents: 'none' }}>
              Axial 轴位
            </span>
            <div ref={axialElRef} onContextMenu={(e) => e.preventDefault()} style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }} />
          </div>

          {/* 右上：矢状位 Sagittal */}
          <div style={{ position: 'relative', overflow: 'hidden', background: '#000', border: '1px solid #eab308', borderRadius: 6 }}>
            <span style={{ position: 'absolute', top: 6, left: 8, zIndex: 2, fontSize: 12, color: '#facc15', pointerEvents: 'none' }}>
              Sagittal 矢状位
            </span>
            <div ref={sagittalElRef} onContextMenu={(e) => e.preventDefault()} style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }} />
          </div>

          {/* 右下：冠状位 Coronal */}
          <div style={{ position: 'relative', overflow: 'hidden', background: '#000', border: '1px solid #22c55e', borderRadius: 6 }}>
            <span style={{ position: 'absolute', top: 6, left: 8, zIndex: 2, fontSize: 12, color: '#4ade80', pointerEvents: 'none' }}>
              Coronal 冠状位
            </span>
            <div ref={coronalElRef} onContextMenu={(e) => e.preventDefault()} style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }} />
          </div>
        </div>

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
              background: '#0a0f1e',
              borderRadius: 6,
              pointerEvents: 'none',
            }}
          >
            {volumeStatus || '当前序列不支持 Volume 三切面重建，请切换到 Stack 查看'}
          </div>
        )}
      </div>
    </div>
  );
}
