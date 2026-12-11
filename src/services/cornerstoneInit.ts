/**
 * 文件说明：Cornerstone3D v5 全局初始化模块（src/services/cornerstoneInit.ts）
 * 职责：单例初始化 @cornerstonejs/core 渲染引擎、流式 Volume 加载器、DICOM Web Worker 解码器池，
 *       以及 @cornerstonejs/tools 并全局注册所有交互工具类。
 */
import {
    init as csRenderInit,
    volumeLoader,
    cornerstoneStreamingImageVolumeLoader,
} from '@cornerstonejs/core';
import { 
    init as csToolsInit,
    addTool,
    WindowLevelTool,
    PanTool,
    ZoomTool,
    StackScrollTool,
    LengthTool,
    CrosshairsTool,
    TrackballRotateTool,
} from '@cornerstonejs/tools';
import cornerstoneDICOMImageLoader from '@cornerstonejs/dicom-image-loader';

// 用 Promise 单例锁防止多个视口并发调用时抢跑 enableElement（避免 csToolsInit 未完成导致鼠标/滚轮事件全失效）
let initPromise: Promise<void> | null = null;

export function initCornerstone(): Promise<void> {
    if (!initPromise) {
        initPromise = (async () => {
            //初始化核心
            await csRenderInit();

            //注册volume加载器
            volumeLoader.registerUnknownVolumeLoader(
                cornerstoneStreamingImageVolumeLoader as unknown as Parameters<
                    typeof volumeLoader.registerUnknownVolumeLoader
                >[0]
            );

            //初始化DICOM解码器和Web Worker池
            cornerstoneDICOMImageLoader.init({
                maxWebWorkers: Math.min(navigator.hardwareConcurrency || 4, 4),
                useLegacyMetadataProvider: true,
            });

            //初始化工具模块
            csToolsInit();
            //注册全部交互工具
            addTool(WindowLevelTool);
            addTool(PanTool);
            addTool(ZoomTool);
            addTool(StackScrollTool);
            addTool(LengthTool);
            addTool(CrosshairsTool);
            addTool(TrackballRotateTool);
        })().catch((err) => {
            initPromise = null;
            throw err;
        });
    }
    return initPromise;
}