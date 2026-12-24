/**
 * 文件说明：Generic 三视图 MPR 联动面板（src/generic/GenericMprPanel.tsx）
 * 职责：复用 3 个 <PlanarViewportCell /> 组成左大 Axial（红）+ 右上 Sagittal（黄）+ 右下 Coronal（绿）
 *       1+2 三切面网格，统一注册 1 份共享 DisplaySet 供 CrosshairsTool 判定同场景联动，
 *       并处理 3 视口就绪后激活十字线及绕开 5.28.1 resetCrosshairs 递归 Bug 的安全复位。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Enums, type PlanarViewport } from '@cornerstonejs/core';
import {
  Enums as ToolEnums,
  ToolGroupManager,
  CrosshairsTool,
  PanTool,
  ZoomTool,
  StackScrollTool,
} from '@cornerstonejs/tools';
import { getSharedRenderingEngine } from '../services/engineManager';
import type { ActiveSeries, VoiCommand, VoiRangeValue } from '../types/viewer';
import {
  registerPlanarDisplaySet,
  unregisterPlanarDisplaySet,
} from './displaySetRegistry';
import { PlanarViewportCell } from './PlanarViewportCell';
import {
  GENERIC_MPR_AXIAL_VP,
  GENERIC_MPR_CORONAL_VP,
  GENERIC_MPR_SAGITTAL_VP,
  GENERIC_MPR_TOOL_GROUP_ID,
  GENERIC_MPR_VP_IDS,
} from './genericToolGroups';

interface GenericMprPanelProps {
  series: ActiveSeries;
  volumeId: string;
  visible: boolean;
  toolGroupTick: number;
  autoVoiRange?: VoiRangeValue;
  voiCommand: VoiCommand | null;
  resetTick: number;
}

export function GenericMprPanel({
  series,
  volumeId,
  visible,
  toolGroupTick,
  autoVoiRange,
  voiCommand,
  resetTick,
}: GenericMprPanelProps) {
  const readySetRef = useRef<Set<string>>(new Set());
  const [readyCount, setReadyCount] = useState(0);
  // 3 个切面必须共享同一个 displaySetId，CrosshairsTool._checkIfViewportsRenderingSameScene 才会返回 true
  const [mprDisplaySetId, setMprDisplaySetId] = useState<string | null>(null);

  // 1. 为当前 volumeId 统一注册 1 份共享 DisplaySet，卸载或切序列时自动注销
  useEffect(() => {
    readySetRef.current.clear();
    setReadyCount(0);

    // v6：initialImageIdIndex 改为每个 PlanarViewport 的挂载选项，共享描述符只保留 imageIds / volumeId
    const sharedId = `generic-mpr:${volumeId}`;
    registerPlanarDisplaySet(sharedId, {
      imageIds: series.imageIds,
      volumeId,
    });
    setMprDisplaySetId(sharedId);

    return () => {
      unregisterPlanarDisplaySet(sharedId);
      try {
        ToolGroupManager.getToolGroup(GENERIC_MPR_TOOL_GROUP_ID)?.setToolDisabled(
          CrosshairsTool.toolName
        );
      } catch {
        // ignore
      }
    };
  }, [series, volumeId]);

  // 2. 子视口完成 setDisplaySets 与首帧渲染后登记就绪状态
  const handleViewportReady = useCallback((vpId: string) => {
    if (!readySetRef.current.has(vpId)) {
      readySetRef.current.add(vpId);
      setReadyCount(readySetRef.current.size);
    }
  }, []);

  // 3. 等 3 个 MPR 视口全部就绪（或 HMR 重建工具组后），统一绑定并激活十字线、平移、缩放与滚轮
  useEffect(() => {
    if (!toolGroupTick || readyCount < 3) return;
    const raf = requestAnimationFrame(() => {
      const mprGroup = ToolGroupManager.getToolGroup(GENERIC_MPR_TOOL_GROUP_ID);
      if (!mprGroup) return;
      try {
        const engine = getSharedRenderingEngine();
        for (const vpId of GENERIC_MPR_VP_IDS) {
          if (engine.getViewport(vpId)) {
            mprGroup.addViewport(vpId, engine.id);
          }
        }
        mprGroup.setToolActive(CrosshairsTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
        });
        mprGroup.setToolActive(PanTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Auxiliary }],
        });
        mprGroup.setToolActive(ZoomTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary }],
        });
        mprGroup.setToolActive(StackScrollTool.toolName, {
          bindings: [{ mouseButton: ToolEnums.MouseBindings.Wheel }],
        });
      } catch {
        // 忽略切换过程中的瞬时异常
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [toolGroupTick, readyCount]);

  // 4. 响应顶部「全部复位」：先临时禁用 CrosshairsTool 避开 5.28.1 递归 Bug -> 复位视角并回到中间层 -> 下一帧重新激活十字线
  useEffect(() => {
    if (!resetTick) return;
    let raf2: number | null = null;
    const raf1 = requestAnimationFrame(() => {
      const mprGroup = ToolGroupManager.getToolGroup(GENERIC_MPR_TOOL_GROUP_ID);
      if (!mprGroup) return;
      try {
        mprGroup.setToolDisabled(CrosshairsTool.toolName);
        const engine = getSharedRenderingEngine();
        for (const vpId of GENERIC_MPR_VP_IDS) {
          const vp = engine.getViewport(vpId) as PlanarViewport | undefined;
          if (!vp) continue;
          vp.resetViewState();
          const total = vp.getNumberOfSlices();
          if (total > 0) {
            void vp.setImageIdIndex(Math.floor(total / 2));
          }
          vp.render();
        }
        raf2 = requestAnimationFrame(() => {
          try {
            mprGroup.setToolActive(CrosshairsTool.toolName, {
              bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
            });
            for (const vpId of GENERIC_MPR_VP_IDS) {
              engine.getViewport(vpId)?.render();
            }
          } catch {
            // ignore
          }
        });
      } catch {
        // ignore
      }
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2 !== null) cancelAnimationFrame(raf2);
    };
  }, [resetTick]);

  if (!mprDisplaySetId) return null;

  const sharedCellProps = {
    toolGroupId: GENERIC_MPR_TOOL_GROUP_ID,
    toolGroupTick,
    displaySetId: mprDisplaySetId,
    imageIds: series.imageIds,
    volumeId,
    visible,
    resetTick,
    defaultWW: series.defaultWW,
    defaultWL: series.defaultWL,
    slope: series.slope,
    intercept: series.intercept,
    photometric: series.photometric,
    autoVoiRange,
    voiCommand,
    onReady: handleViewportReady,
    skipResetViewState: true,
  };

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'grid',
        gridTemplateColumns: '1.35fr 1fr',
        gridTemplateRows: '1fr 1fr',
        gap: 8,
      }}
    >
      <div style={{ gridRow: '1 / span 2', minHeight: 0 }}>
        <PlanarViewportCell
          {...sharedCellProps}
          viewportId={GENERIC_MPR_AXIAL_VP}
          orientation={Enums.OrientationAxis.AXIAL}
          label="Axial (轴位)"
          accentColor="#ef4444"
        />
      </div>
      <div style={{ minHeight: 0 }}>
        <PlanarViewportCell
          {...sharedCellProps}
          viewportId={GENERIC_MPR_SAGITTAL_VP}
          orientation={Enums.OrientationAxis.SAGITTAL}
          label="Sagittal (矢状位)"
          accentColor="#facc15"
        />
      </div>
      <div style={{ minHeight: 0 }}>
        <PlanarViewportCell
          {...sharedCellProps}
          viewportId={GENERIC_MPR_CORONAL_VP}
          orientation={Enums.OrientationAxis.CORONAL}
          label="Coronal (冠状位)"
          accentColor="#22c55e"
        />
      </div>
    </div>
  );
}
