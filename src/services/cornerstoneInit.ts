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
        maxWebWorkers: Math.min(navigator.hardwareConcurrency || 4,4),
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

    initialized = true;
}