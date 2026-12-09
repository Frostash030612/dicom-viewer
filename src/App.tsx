import { useEffect, useRef, useState } from 'react';
import { Enums, RenderingEngine, Types, cache, setVolumesForViewports, volumeLoader, utilities as csUtilities } from '@cornerstonejs/core';
import { initCornerstone } from './services/cornerstoneInit';
import {
    Enums as ToolEnums,
    ToolGroupManager,
    WindowLevelTool,
    PanTool,
    ZoomTool,
    StackScrollTool,
    LengthTool,
    CrosshairsTool,
} from '@cornerstonejs/tools';
import {
  DicomJson,
  fetchSeries,
  fetchSeriesImageIds,
  fetchStudies,
  getTagString,
} from './services/dicomApi';

//定义引擎和切片id
const ENGINE_ID = 'MY_RENDERING_ENGINE';
const STACK_VIEWPORT_ID = 'STACK_VP';
//定义3D视图ID
const AXIAL_VP_ID = 'VOLUME_AXIAL_VP';
const SAGITTAL_VP_ID = 'VOLUME_SAGITTAL_VP';
const CORONAL_VP_ID = 'VOLUME_CORONAL_VP';
const VOLUME_VP_IDS = [AXIAL_VP_ID, SAGITTAL_VP_ID, CORONAL_VP_ID];
//定义切片工具ID
const STACK_TOOL_GROUP_ID = 'STACK_TOOL_GROUP';
//定义3D工具ID
const VOLUME_TOOL_GROUP_ID = 'VOLUME_TOOL_GROUP';

//左键工具栏：调窗，测距，缩放，平移
type LeftTool = 'WindowLevel' | 'Length' | 'Zoom' | 'Pan';
//三种模式：同屏/仅切片/仅3D
type LayoutMode = 'split' | 'stack' | 'volume';

export default function App(){
    const stackElRef = useRef<HTMLDivElement | null>(null);
    const engineRef = useRef<RenderingEngine | null>(null);
    //三视图Ref
    const axialElRef = useRef<HTMLDivElement | null>(null);
    const sagittalElRef = useRef<HTMLDivElement | null>(null);
    const coronalElRef = useRef<HTMLDivElement | null>(null);

    //VolumeID 记录
    const stageRef = useRef<HTMLDivElement | null>(null);
    const currentVolumeIdRef = useRef<string | null>(null);

    //布局与提示状态
    const [layoutMode, setLayoutMode] = useState<LayoutMode>('split');
    const [volumeStatus, setVolumeStatus] = useState<string>('等待选择多层 CT / MR 序列...');
    
    const [studies, setStudies] = useState<DicomJson[]>([])
    const [selectedStudyUid, setSelectedStudyUid] = useState<string>('');
    const [seriesList, setSeriesList] = useState<DicomJson[]>([]);
    const [selectedSeriesUid, setSelectedSeriesUid] = useState<string>('');

    //记录左键工具和实时窗宽窗位
    const [leftTool, setLeftTool] = useState<LeftTool>('WindowLevel');
    const [voiText, setVoiText] = useState<string>('');

    const [totalSlices, setTotalSlices] = useState(0);
    const [currentSlice, setCurrentSlice] = useState(0);
    const [message, setMessage] = useState('请先在左侧点击一个检查，再选择一个序列');

    //初始化cornerstone3D，绑定StackViewport
    useEffect(() => {
        const element = stackElRef.current;
        if (!element) return;
        //防止StrictMode两次挂载时更新
        let cancelled = false;

        async function setup(){
            await initCornerstone();
            if(cancelled) return;

            //清理残留旧工具组
            ToolGroupManager.destroyToolGroup(STACK_TOOL_GROUP_ID);

            const engine = new RenderingEngine(ENGINE_ID);
            engineRef.current = engine;

            engine.enableElement({
                viewportId: STACK_VIEWPORT_ID,
                type: Enums.ViewportType.STACK,
                element: element!,
            });

            //创建新工具组并加入工具
            const toolGroup = ToolGroupManager.createToolGroup(STACK_TOOL_GROUP_ID)!;
            toolGroup.addTool(WindowLevelTool.toolName);
            toolGroup.addTool(PanTool.toolName);
            toolGroup.addTool(ZoomTool.toolName);
            toolGroup.addTool(StackScrollTool.toolName);
            toolGroup.addTool(LengthTool.toolName);

            //配置默认鼠标按键绑定
            //左键调窗
            toolGroup.setToolActive(WindowLevelTool.toolName,{
                bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary}],
            });
            //中键平移
            toolGroup.setToolActive(PanTool.toolName, {
                bindings: [{ mouseButton: ToolEnums.MouseBindings.Auxiliary}],
            });
            //右键缩放
            toolGroup.setToolActive(ZoomTool.toolName, {
                bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary}],
            });
            //滚轮切层
            toolGroup.setToolActive(StackScrollTool.toolName, {
                bindings: [{ mouseButton: ToolEnums.MouseBindings.Wheel}],
            });
            //测距设为passive
            toolGroup.setToolPassive(LengthTool.toolName);
            //窗口视图挂入工具组
            toolGroup.addViewport(STACK_VIEWPORT_ID, ENGINE_ID);
        }

        setup().catch((err) => setMessage(`引擎初始化失败: ${String(err)}`));

        //监听滚轮/代码切层事件，然后自动同步滑块和层号
        const onNewImage = (evt: Event) => {
            const detail = (evt as CustomEvent).detail as { imageIdIndex?: number} | undefined;
            if (typeof detail?. imageIdIndex === 'number'){
                setCurrentSlice(detail.imageIdIndex);
            }
            updateVoiDisplay();
        };

        //监听鼠标拖动调窗事件，然后自动更新WW/WL文本
        const onVoiModified = () => {
            updateVoiDisplay();
        };

        element.addEventListener(Enums.Events.STACK_NEW_IMAGE, onNewImage);
        element.addEventListener(Enums.Events.VOI_MODIFIED, onVoiModified);

        const ro = new ResizeObserver(() => {
            try {
                engineRef.current?.resize(true, false);
            } catch {
                // ignore during teardown
            }
        });
        ro.observe(element);

        return () => {
            cancelled = true;
            ro.disconnect();
            element.removeEventListener(Enums.Events.STACK_NEW_IMAGE, onNewImage);
            element.removeEventListener(Enums.Events.VOI_MODIFIED, onVoiModified);
            ToolGroupManager.destroyToolGroup(STACK_TOOL_GROUP_ID);
            engineRef.current?.destroy();
            engineRef.current = null;
        };
    },[]);

    //启动拉取列表
    useEffect(() => {
        fetchStudies()
            .then(setStudies)
            .catch((err) => setMessage(`获取检查列表失败: ${String(err)}`));
    }, []);

    //点击案例加载下拉序列列表
    async function handleSelectStudy(studyUid: string){
        setSelectedStudyUid(studyUid);
        setSelectedSeriesUid('');
        setSeriesList([]);
        try{
            const list = await fetchSeries(studyUid);
            setSeriesList(list);
        } catch(err) {
            setMessage(`获取序列失败: ${String(err)}`)
        }
    }

    //点击某个序列之后，拉取imageid并且放进stackviewport中间进行渲染
    async function handleSelectSeries(seriesUid: string){
        setSelectedSeriesUid(seriesUid);
        setMessage('正在加载并解码 DICOM 序列...');
        try {
            const imageIds = await fetchSeriesImageIds(selectedStudyUid, seriesUid);
            const vp = engineRef.current?.getViewport(STACK_VIEWPORT_ID) as
                | Types.IStackViewport
                | undefined;
            if (!vp) throw new Error('StackViewport 尚未初始化');

            await vp.setStack(imageIds, 0);
            vp.resetCamera();
            vp.render();
            updateVoiDisplay();

            setTotalSlices(imageIds.length);
            setCurrentSlice(0);
            setMessage(`加载完成：共 ${imageIds.length} 层/帧`);
        } catch (err) {
            setTotalSlices(0);
            setMessage(`渲染失败: ${String(err)}`);
        }
    }

    //拖动滑块切换切片
    async function handleSliceChange(index: number){
        setCurrentSlice(index);
        const vp = engineRef.current?.getViewport(STACK_VIEWPORT_ID) as
            | Types.IStackViewport
            | undefined;
        if (!vp) return;
        await vp.setImageIdIndex(index);
    }

    //切换左键绑定工具，其余保留
    function handleSelectLeftTool(next: LeftTool) {
        setLeftTool(next);
        const tg = ToolGroupManager.getToolGroup(STACK_TOOL_GROUP_ID);
        if (!tg) return;

        // 4 个工具都先 setToolPassive，清掉残留的左键 (Primary)，中键平移和右键缩放会自动保留
        tg.setToolPassive(WindowLevelTool.toolName);
        tg.setToolPassive(LengthTool.toolName);
        tg.setToolPassive(PanTool.toolName);
        tg.setToolPassive(ZoomTool.toolName);

        // 把当前选中工具绑到左键
        const map: Record<LeftTool, string> = {
            WindowLevel: WindowLevelTool.toolName,
            Length: LengthTool.toolName,
            Zoom: ZoomTool.toolName,
            Pan: PanTool.toolName,
        };
        tg.setToolActive(map[next], {
            bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
        });
    }

    //一键应用窗宽窗位预设（WW：Window Width窗宽，WL：Window Level窗位,有时候也称为Window Center）
    function applyWindowPreset(ww: number, wl: number) {
        const vp = engineRef.current?.getViewport(STACK_VIEWPORT_ID) as
            | Types.IStackViewport
            | undefined;
        if (!vp) return;
        const voiRange = csUtilities.windowLevel.toLowHighRange(ww, wl);
        vp.setProperties({ voiRange });
        vp.render();
        updateVoiDisplay();
    }

    //一键复位相机和窗宽窗位
    function handleReset(){
        const vp = engineRef.current?.getViewport(STACK_VIEWPORT_ID) as
            | Types.IStackViewport
            | undefined;
        if (!vp) return;
        vp.resetCamera();
        vp.resetProperties();
        vp.render();
        updateVoiDisplay();
    }
    
    //读取WW/WL给事件回调复位
    function updateVoiDisplay(){
        const vp = engineRef.current?.getViewport(STACK_VIEWPORT_ID) as
            | Types.IStackViewport
            | undefined;
        if (!vp) return;
        const { voiRange } = vp.getProperties();
        if (!voiRange) return;
        const { windowWidth, windowCenter } = csUtilities.windowLevel.toWindowLevel(
            voiRange.lower,
            voiRange.upper
        );
        if (Number.isFinite(windowWidth) && Number.isFinite(windowCenter)){
            setVoiText(`WW: ${Math.round(windowWidth)} / WL: ${Math.round(windowCenter)}`)
        }
    }

    return (
    <div style={{ display: 'flex', height: '100vh', background: '#0b1120', color: '#e2e8f0', fontFamily: 'sans-serif' }}>
      {/* 左侧目录栏 */}
      <aside style={{ width: 320, borderRight: '1px solid #1e293b', padding: 16, overflowY: 'auto', flexShrink: 0 }}>
        <h2 style={{ marginTop: 0, fontSize: 16 }}>第 2 关：2D Stack 渲染</h2>
        {studies.map((s) => {
          const studyUid = getTagString(s, '0020000D');
          const isOpen = studyUid === selectedStudyUid;
          return (
            <div key={studyUid} style={{ marginBottom: 10 }}>
              <button
                onClick={() => handleSelectStudy(studyUid)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 10px',
                  background: isOpen ? '#1e3a5f' : '#111827',
                  color: '#e2e8f0',
                  border: '1px solid #334155',
                  borderRadius: 6,
                  cursor: 'pointer',
                }}
              >
                <strong>{getTagString(s, '00100010', '未命名')}</strong>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>
                  {getTagString(s, '00081030', '无描述')}
                </div>
              </button>

              {isOpen && (
                <div style={{ paddingLeft: 12, marginTop: 6 }}>
                  {seriesList.map((ser) => {
                    const serUid = getTagString(ser, '0020000E');
                    const active = serUid === selectedSeriesUid;
                    return (
                      <button
                        key={serUid}
                        onClick={() => handleSelectSeries(serUid)}
                        style={{
                          display: 'block',
                          width: '100%',
                          textAlign: 'left',
                          marginBottom: 4,
                          padding: '6px 8px',
                          background: active ? '#0284c7' : '#0f172a',
                          color: '#f8fafc',
                          border: '1px solid #1e293b',
                          borderRadius: 5,
                          cursor: 'pointer',
                          fontSize: 12.5,
                        }}
                      >
                        [{getTagString(ser, '00080060')}] {getTagString(ser, '0008103E', '未命名序列')}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </aside>

      {/* 右侧视口区 */}
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', padding: 16, overflowY: 'auto' }}>
        <div style={{ display: 'flex', gap: 12, marginBottom: 10, fontSize: 13.5, flexShrink: 0 }}>
          <span style={{ color: '#7dd3fc' }}>{message}</span>
          {voiText && <span style={{ color: '#94a3b8' }}>| {voiText}</span>}
        </div>

        {/* 工具栏 */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', flexShrink: 0 }}>
            {(['WindowLevel', 'Length', 'Zoom', 'Pan'] as LeftTool[]).map((tool) => (
                <button
                    key={tool}
                    onClick={() => handleSelectLeftTool(tool)}
                    style={{
                        padding: '5px 12px',
                        borderRadius: 6,
                        border: '1px solid #334155',
                        background: leftTool === tool ? '#0284c7' : '#1e293b',
                        color: '#f8fafc',
                        cursor: 'pointer',
                    }}
                >
                    {tool === 'WindowLevel' ? '调窗' : tool === 'Length' ? '测距' : tool === 'Zoom' ? '缩放' : '平移'}
                </button>
            ))}

            <span style={{ color: '#475569' }}>|</span>
            <button onClick={() => applyWindowPreset(1500, -600)} style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', cursor: 'pointer' }}>肺窗</button>
            <button onClick={() => applyWindowPreset(400, 40)} style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', cursor: 'pointer' }}>纵隔窗</button>
            <button onClick={() => applyWindowPreset(2000, 400)} style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #334155', background: '#1e293b', color: '#f8fafc', cursor: 'pointer' }}>骨窗</button>
            <button onClick={handleReset} style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #334155', background: '#334155', color: '#f8fafc', cursor: 'pointer' }}>复位</button>
        </div>

        {/* Cornerstone 挂载容器：必须有明确的非 0 宽高 */}
        <div
          ref={stackElRef}
          onContextMenu={(e) => e.preventDefault()}
          style={{ width: 500, height: 500, position: 'relative', overflow: 'hidden', background: '#000', border: '1px solid #334155', flexShrink: 0 }}
        />

        {totalSlices > 1 && (
          <div style={{ marginTop: 12, width: 500, display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
            <span style={{ fontSize: 13 }}>
              切片 {currentSlice + 1} / {totalSlices}
            </span>
            <input
              type="range"
              min={0}
              max={totalSlices - 1}
              value={currentSlice}
              onChange={(e) => handleSliceChange(Number(e.target.value))}
              style={{ flex: 1 }}
            />
          </div>
        )}
      </main>
    </div>
  );
}