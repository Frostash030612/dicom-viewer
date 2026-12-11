/**
 * 文件说明：单窗口 2D Stack 视口组件（src/components/StackViewportPanel.tsx）
 * 职责：封装单个 Cornerstone3D StackViewport（复用共享 RenderingEngine + 独立 STACK_TOOL_GROUP），
 *       内置 2D 工具栏（调窗/测距/缩放/平移/清空测距，及 CT 模态专属的肺窗/纵隔窗/骨窗预设），
 *       支持滚轮与滑块切层、点选测距线按 Delete 删除、自动兜底窗宽窗位、MONOCHROME1 反相与实时 WW/WL 上报。
 */
import { useEffect, useRef, useState } from 'react';
import {
  Enums,
  Types,
  imageLoader,
  utilities as csUtilities,
} from '@cornerstonejs/core';
import {
  Enums as ToolEnums,
  ToolGroupManager,
  WindowLevelTool,
  PanTool,
  ZoomTool,
  StackScrollTool,
  LengthTool,
  annotation,
} from '@cornerstonejs/tools';
import { initCornerstone } from '../services/cornerstoneInit';
import {
  SHARED_ENGINE_ID,
  getSharedRenderingEngine,
  resizeSharedRenderingEngine,
} from '../services/engineManager';
import type { ActiveSeries, LeftTool, VoiCommand, VoiRangeValue } from '../types/viewer';

// 定义单窗口 Stack 视口和工具组 ID（底层复用全局共享 RenderingEngine）
const STACK_VIEWPORT_ID = 'STACK_VP';
const STACK_TOOL_GROUP_ID = 'STACK_TOOL_GROUP';

interface StackViewportPanelProps {
  series: ActiveSeries | null;
  visible: boolean;
  voiCommand: VoiCommand | null;
  resetTick: number;
  onApplyWindowPreset: (ww: number, wl: number) => void;
  onVoiTextChange: (text: string) => void;
  onAutoVoiRange?: (range: VoiRangeValue | undefined) => void;
  onStatusChange?: (msg: string) => void;
}

export function StackViewportPanel({
  series,
  visible,
  voiCommand,
  resetTick,
  onApplyWindowPreset,
  onVoiTextChange,
  onAutoVoiRange,
  onStatusChange,
}: StackViewportPanelProps) {
  const stackElRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);
  const loadedSeriesIdRef = useRef<string | null>(null);

  const [engineReadyTick, setEngineReadyTick] = useState(0);
  const [leftTool, setLeftTool] = useState<LeftTool>('WindowLevel');
  const [totalSlices, setTotalSlices] = useState(0);
  const [currentSlice, setCurrentSlice] = useState(0);

  // 读取 WW/WL 给事件回调和复位使用
  function emitVoiDisplay() {
    const vp = getSharedRenderingEngine().getViewport(STACK_VIEWPORT_ID) as
      | Types.IStackViewport
      | undefined;
    if (!vp) return;
    const { voiRange } = vp.getProperties();
    if (!voiRange) return;
    const { windowWidth, windowCenter } = csUtilities.windowLevel.toWindowLevel(
      voiRange.lower,
      voiRange.upper
    );
    if (Number.isFinite(windowWidth) && Number.isFinite(windowCenter)) {
      onVoiTextChange(`WW: ${Math.round(windowWidth)} / WL: ${Math.round(windowCenter)}`);
    }
  }

  // 1. 初始化单窗口 StackViewport + STACK_TOOL_GROUP
  useEffect(() => {
    const stackEl = stackElRef.current;
    if (!stackEl) return;

    let cancelled = false;

    async function setup() {
      await initCornerstone();
      if (cancelled) return;

      ToolGroupManager.destroyToolGroup(STACK_TOOL_GROUP_ID);
      loadedSeriesIdRef.current = null;
      const engine = getSharedRenderingEngine();

      engine.enableElement({
        viewportId: STACK_VIEWPORT_ID,
        type: Enums.ViewportType.STACK,
        element: stackEl!,
      });

      const stackGroup = ToolGroupManager.createToolGroup(STACK_TOOL_GROUP_ID)!;
      stackGroup.addTool(WindowLevelTool.toolName);
      stackGroup.addTool(PanTool.toolName);
      stackGroup.addTool(ZoomTool.toolName);
      // Windows 真实鼠标向下滚 wheelDeltaY=-120 -> spinY=+1 -> direction=+1，默认 invert:false 即向下滚下一张
      stackGroup.addTool(StackScrollTool.toolName);
      stackGroup.addTool(LengthTool.toolName);

      // 配置默认鼠标按键绑定：左键调窗、中键平移、右键缩放、滚轮切层
      stackGroup.setToolActive(WindowLevelTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
      });
      stackGroup.setToolActive(PanTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Auxiliary }],
      });
      stackGroup.setToolActive(ZoomTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary }],
      });
      stackGroup.setToolActive(StackScrollTool.toolName, {
        bindings: [{ mouseButton: ToolEnums.MouseBindings.Wheel }],
      });
      stackGroup.setToolPassive(LengthTool.toolName);
      stackGroup.addViewport(STACK_VIEWPORT_ID, SHARED_ENGINE_ID);

      // 每次视口重新初始化（含热更新/StrictMode 重挂）都清空已加载标记，防止新视口跳过 setStack 黑屏
      loadedSeriesIdRef.current = null;
      setEngineReadyTick((t) => t + 1);
    }

    setup().catch((err) => onStatusChange?.(`Stack 引擎初始化失败: ${String(err)}`));

    // 监听滚轮/代码切层事件，自动同步滑块和层号
    const onNewImage = (evt: Event) => {
      const detail = (evt as CustomEvent).detail as { imageIdIndex?: number } | undefined;
      if (typeof detail?.imageIdIndex === 'number') {
        setCurrentSlice(detail.imageIdIndex);
      }
      emitVoiDisplay();
    };
    // 监听鼠标拖动调窗事件，自动更新 WW/WL 文本
    const onVoiModified = () => emitVoiDisplay();

    stackEl.addEventListener(Enums.Events.STACK_NEW_IMAGE, onNewImage);
    stackEl.addEventListener(Enums.Events.VOI_MODIFIED, onVoiModified);

    const ro = new ResizeObserver(() => {
      resizeSharedRenderingEngine();
    });
    ro.observe(stackEl);

    return () => {
      cancelled = true;
      ro.disconnect();
      stackEl.removeEventListener(Enums.Events.STACK_NEW_IMAGE, onNewImage);
      stackEl.removeEventListener(Enums.Events.VOI_MODIFIED, onVoiModified);
      ToolGroupManager.destroyToolGroup(STACK_TOOL_GROUP_ID);
      loadedSeriesIdRef.current = null;
      try {
        getSharedRenderingEngine().disableElement(STACK_VIEWPORT_ID);
      } catch {
        // ignore
      }
    };
  }, []);

  // 2. 响应左键工具切换（4 个工具都先 setToolPassive 清掉残留 Primary，中/右键自动保留）
  useEffect(() => {
    const tg = ToolGroupManager.getToolGroup(STACK_TOOL_GROUP_ID);
    if (!tg) return;
    tg.setToolPassive(WindowLevelTool.toolName);
    tg.setToolPassive(LengthTool.toolName);
    tg.setToolPassive(PanTool.toolName);
    tg.setToolPassive(ZoomTool.toolName);

    const map: Record<LeftTool, string> = {
      WindowLevel: WindowLevelTool.toolName,
      Length: LengthTool.toolName,
      Zoom: ZoomTool.toolName,
      Pan: PanTool.toolName,
    };
    tg.setToolActive(map[leftTool], {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
    });
  }, [leftTool, engineReadyTick]);

  // 3. 响应当前序列变化，加载并渲染单窗口 Stack
  useEffect(() => {
    if (engineReadyTick === 0) return;

    const nextId = series?.id ?? null;
    if (loadedSeriesIdRef.current === nextId) return;
    loadedSeriesIdRef.current = nextId;

    if (!series || !series.imageIds.length) {
      loadSeqRef.current++;
      setTotalSlices(0);
      setCurrentSlice(0);
      return;
    }

    const seq = ++loadSeqRef.current;
    const vp = getSharedRenderingEngine().getViewport(STACK_VIEWPORT_ID) as
      | Types.IStackViewport
      | undefined;
    if (!vp) return;

    async function loadStack() {
      onStatusChange?.('正在加载并解码 Stack 影像...');
      try {
        await imageLoader.loadAndCacheImage(series!.imageIds[0]);
        if (seq !== loadSeqRef.current) return;

        await vp!.setStack(series!.imageIds, 0);
        if (seq !== loadSeqRef.current) return;

        vp!.resetCamera();
        vp!.resetProperties();

        // 缺少默认 WW/WL 时（如 FDG PET）按实际像素范围计算兜底 voiRange
        let autoVoiRange: VoiRangeValue | undefined;
        if (series!.defaultWW && series!.defaultWL !== undefined) {
          autoVoiRange = csUtilities.windowLevel.toLowHighRange(
            series!.defaultWW,
            series!.defaultWL
          );
          vp!.setProperties({ voiRange: autoVoiRange });
        } else {
          const csImg = vp!.getCornerstoneImage();
          if (
            csImg &&
            Number.isFinite(csImg.minPixelValue) &&
            Number.isFinite(csImg.maxPixelValue)
          ) {
            const slope = series!.slope ?? 1;
            const intercept = series!.intercept ?? 0;
            const lower = csImg.minPixelValue * slope + intercept;
            const upper = csImg.maxPixelValue * slope + intercept;
            if (upper > lower) {
              autoVoiRange = { lower, upper };
              vp!.setProperties({ voiRange: autoVoiRange });
            }
          }
        }

        if (series!.photometric === 'MONOCHROME1') {
          vp!.setProperties({ invert: true });
        }

        vp!.render();
        emitVoiDisplay();
        onAutoVoiRange?.(autoVoiRange);
        setTotalSlices(series!.imageIds.length);
        setCurrentSlice(0);
        onStatusChange?.(`共 ${series!.imageIds.length} 层/帧`);
      } catch (err) {
        if (seq === loadSeqRef.current) {
          onStatusChange?.(`Stack 影像渲染失败: ${String(err)}`);
        }
      }
    }

    void loadStack();
  }, [series, engineReadyTick]);

  // 4. 响应窗宽窗位预设命令
  useEffect(() => {
    if (!voiCommand) return;
    const vp = getSharedRenderingEngine().getViewport(STACK_VIEWPORT_ID) as
      | Types.IStackViewport
      | undefined;
    if (!vp || !series) return;
    try {
      vp.setProperties({ voiRange: voiCommand.range });
      vp.render();
      emitVoiDisplay();
    } catch {
      // ignore
    }
  }, [voiCommand]);

  // 5. 响应顶部「全部复位」指令
  useEffect(() => {
    if (resetTick === 0 || !series) return;
    const vp = getSharedRenderingEngine().getViewport(STACK_VIEWPORT_ID) as
      | Types.IStackViewport
      | undefined;
    if (!vp) return;
    try {
      vp.resetCamera();
      vp.resetProperties();
      if (series.photometric === 'MONOCHROME1') {
        vp.setProperties({ invert: true });
      }
      vp.render();
      emitVoiDisplay();
    } catch {
      // ignore
    }
  }, [resetTick]);

  // 6. 视口从隐藏切回可见时重算画布尺寸
  useEffect(() => {
    if (!visible) return;
    const raf = requestAnimationFrame(() => {
      resizeSharedRenderingEngine();
      try {
        getSharedRenderingEngine().getViewport(STACK_VIEWPORT_ID)?.render();
      } catch {
        // ignore
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [visible]);

  // 7. 键盘 Delete / Backspace 删除当前选中的单条测距线
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key !== 'Delete' && evt.key !== 'Backspace') return;
      const tag = (evt.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const selectedUids = annotation.selection.getAnnotationsSelected();
      if (!selectedUids.length) return;

      let removed = false;
      for (const uid of selectedUids) {
        const ann = annotation.state.getAnnotation(uid);
        if (ann?.metadata?.toolName === LengthTool.toolName) {
          annotation.state.removeAnnotation(uid);
          removed = true;
        }
      }
      if (removed) {
        evt.preventDefault();
        try {
          getSharedRenderingEngine().getViewport(STACK_VIEWPORT_ID)?.render();
        } catch {
          // ignore
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible]);

  // 一键清空全部测距线（只删 LengthTool，不影响 MPR 的 CrosshairsTool 十字线）
  function handleClearLengthAnnotations() {
    const all = annotation.state.getAllAnnotations();
    for (const ann of all) {
      if (ann.metadata?.toolName === LengthTool.toolName && ann.annotationUID) {
        annotation.state.removeAnnotation(ann.annotationUID);
      }
    }
    try {
      getSharedRenderingEngine().getViewport(STACK_VIEWPORT_ID)?.render();
    } catch {
      // ignore
    }
  }

  // 拖动滑块切换切片
  async function handleSliceChange(index: number) {
    setCurrentSlice(index);
    const vp = getSharedRenderingEngine().getViewport(STACK_VIEWPORT_ID) as
      | Types.IStackViewport
      | undefined;
    if (!vp) return;
    await vp.setImageIdIndex(index);
  }

  return (
    <div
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
      {/* Stack 顶部工具条：标题 + 2D 左键工具 + 清空测距 + CT 预设 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 6,
          marginBottom: 6,
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 12.5, color: '#38bdf8' }}>
          Stack 视口（滚轮切层 · 右键缩放 · 中键平移）
        </span>

        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
          {(['WindowLevel', 'Length', 'Zoom', 'Pan'] as LeftTool[]).map((tool) => (
            <button
              key={tool}
              onClick={() => setLeftTool(tool)}
              style={{
                padding: '3px 8px',
                borderRadius: 5,
                border: '1px solid #334155',
                background: leftTool === tool ? '#0284c7' : '#1e293b',
                color: '#f8fafc',
                fontSize: 11.5,
                cursor: 'pointer',
              }}
            >
              {tool === 'WindowLevel' ? '调窗' : tool === 'Length' ? '测距' : tool === 'Zoom' ? '缩放' : '平移'}
            </button>
          ))}
          <button
            onClick={handleClearLengthAnnotations}
            title="清空全部测距线"
            style={{
              padding: '3px 8px',
              borderRadius: 5,
              border: '1px solid #7f1d1d',
              background: '#450a0a',
              color: '#fecaca',
              fontSize: 11.5,
              cursor: 'pointer',
            }}
          >
            清空测距
          </button>

          {/* 肺窗 / 纵隔窗 / 骨窗仅在 CT 模态下显示（MR / PET 无统一 HU 刻度） */}
          {series?.modality === 'CT' && (
            <>
              <span style={{ color: '#475569' }}>|</span>
              <button onClick={() => onApplyWindowPreset(1500, -600)} style={{ padding: '3px 7px', borderRadius: 5, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 11.5, cursor: 'pointer' }}>肺窗</button>
              <button onClick={() => onApplyWindowPreset(400, 40)} style={{ padding: '3px 7px', borderRadius: 5, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 11.5, cursor: 'pointer' }}>纵隔窗</button>
              <button onClick={() => onApplyWindowPreset(2000, 400)} style={{ padding: '3px 7px', borderRadius: 5, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', fontSize: 11.5, cursor: 'pointer' }}>骨窗</button>
            </>
          )}
        </div>
      </div>

      {/* 单窗口 Stack WebGL 画布 */}
      <div
        ref={stackElRef}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          flex: 1,
          width: '100%',
          position: 'relative',
          overflow: 'hidden',
          background: '#000',
          borderRadius: 6,
        }}
      />

      {/* 底部切层滑块 */}
      {totalSlices > 1 && (
        <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
          <span style={{ fontSize: 12 }}>
            切片 {currentSlice + 1} / {totalSlices}
          </span>
          <input
            type="range"
            min={0}
            max={totalSlices - 1}
            value={currentSlice}
            onChange={(e) => void handleSliceChange(Number(e.target.value))}
            style={{ flex: 1 }}
          />
        </div>
      )}
    </div>
  );
}
