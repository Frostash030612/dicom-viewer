/**
 * 文件说明：Generic 单窗视图面板（src/generic/GenericSinglePanel.tsx）
 * 职责：负责单窗模式下的 PLANAR 视口渲染（支持 2D 原始切片与单切面 Axial/Sagittal/Coronal）、
 *       底部双向同步切层滑块，以及键盘 Delete/Backspace 删除选中测距线。
 */
import { useEffect, useState } from 'react';
import { Enums, type PlanarViewport } from '@cornerstonejs/core';
import { LengthTool, annotation } from '@cornerstonejs/tools';
import { getSharedRenderingEngine } from '../services/engineManager';
import type { ActiveSeries, VoiCommand, VoiRangeValue } from '../types/viewer';
import { PlanarViewportCell, type SupportedPlanarAxis } from './PlanarViewportCell';
import {
  GENERIC_SINGLE_TOOL_GROUP_ID,
  GENERIC_SINGLE_VP_ID,
} from './genericToolGroups';

interface GenericSinglePanelProps {
  series: ActiveSeries;
  volumeId: string | null;
  activeAxis: SupportedPlanarAxis;
  visible: boolean;
  toolGroupTick: number;
  autoVoiRange?: VoiRangeValue;
  voiCommand: VoiCommand | null;
  resetTick: number;
  onVoiTextChange?: (text: string) => void;
}

export function GenericSinglePanel({
  series,
  volumeId,
  activeAxis,
  visible,
  toolGroupTick,
  autoVoiRange,
  voiCommand,
  resetTick,
  onVoiTextChange,
}: GenericSinglePanelProps) {
  const [currentSlice, setCurrentSlice] = useState(0);
  const [totalSlices, setTotalSlices] = useState(0);

  // 键盘 Delete / Backspace 删除当前选中的单条测距线
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key !== 'Delete' && evt.key !== 'Backspace') return;
      const tag = (evt.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const selectedUids = annotation.selection.getAnnotationsSelected();
      if (!selectedUids.length) return;

      // v6：removeAnnotation 返回 boolean；返回 false 表示删除被拒绝，不能当作已删除
      let removed = false;
      for (const uid of selectedUids) {
        const ann = annotation.state.getAnnotation(uid);
        if (
          ann?.metadata?.toolName === LengthTool.toolName &&
          annotation.state.removeAnnotation(uid)
        ) {
          removed = true;
        }
      }
      if (removed) {
        evt.preventDefault();
        try {
          getSharedRenderingEngine().getViewport(GENERIC_SINGLE_VP_ID)?.render();
        } catch {
          // 忽略渲染异常
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible]);

  // 拖动底部滑块跳转切片（2D Stack 与 MPR 切面均支持 setImageIdIndex）
  async function handleSliceSliderChange(index: number) {
    setCurrentSlice(index);
    const vp = getSharedRenderingEngine().getViewport(GENERIC_SINGLE_VP_ID) as
      | PlanarViewport
      | undefined;
    if (!vp) return;
    try {
      await vp.setImageIdIndex(index);
    } catch {
      // 忽略越界或未就绪异常
    }
  }

  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        <PlanarViewportCell
          viewportId={GENERIC_SINGLE_VP_ID}
          toolGroupId={GENERIC_SINGLE_TOOL_GROUP_ID}
          toolGroupTick={toolGroupTick}
          imageIds={series.imageIds}
          // 2D 原始模式不传 volumeId（走 2D Stack 路径）；MPR 模式传 volumeId（走 3D Volume 路径）
          volumeId={activeAxis === Enums.OrientationAxis.ACQUISITION ? null : volumeId}
          orientation={activeAxis}
          visible={visible}
          resetTick={resetTick}
          defaultWW={series.defaultWW}
          defaultWL={series.defaultWL}
          slope={series.slope}
          intercept={series.intercept}
          photometric={series.photometric}
          autoVoiRange={autoVoiRange}
          voiCommand={voiCommand}
          onSliceChange={(idx, total) => {
            setCurrentSlice(idx);
            setTotalSlices(total);
          }}
          onVoiTextChange={onVoiTextChange}
        />
      </div>

      {/* 底部切层滑块（与滚轮切层双向同步，仅多层序列显示） */}
      {totalSlices > 1 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '2px 4px',
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: 12, color: '#cbd5e1', minWidth: 84 }}>
            切片 {Math.min(currentSlice, totalSlices - 1) + 1} / {totalSlices}
          </span>
          <input
            type="range"
            min={0}
            max={totalSlices - 1}
            value={Math.min(currentSlice, totalSlices - 1)}
            onChange={(e) => void handleSliceSliderChange(Number(e.target.value))}
            style={{ flex: 1, cursor: 'pointer' }}
          />
        </div>
      )}
    </div>
  );
}
