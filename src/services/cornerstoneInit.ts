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

let initialized = false;

export async function initCornerstone() {
    if (initialized) return;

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
    //注册五个工具
    addTool(WindowLevelTool);
    addTool(PanTool);
    addTool(ZoomTool);
    addTool(StackScrollTool);
    addTool(LengthTool);
    addTool(CrosshairsTool);
    addTool(TrackballRotateTool);

    initialized = true;
}