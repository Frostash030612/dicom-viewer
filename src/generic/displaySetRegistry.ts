import { utilities as csUtilities } from '@cornerstonejs/core';
/**
 * TODO: 封装 Cornerstone3D v5 的 genericViewportDisplaySetMetadataProvider
 * 1. registerPlanarDisplaySet(displaySetId, { imageIds, initialImageIdIndex?, volumeId? })
 * 2. unregisterPlanarDisplaySet(displaySetId)
 */
export interface PlanarDisplaySetInput {
  imageIds: string[];
  initialImageIdIndex?: number;
  volumeId?: string;
}

const registeredIds = new Set<string>();

//将一组imageid注册到cornerstone3D全局displaySet元数据表，之后任意一个viewport只要有这里的displaysetid就可以挂载显示，不用关心底层数据来源
export function registerPlanarDisplaySet(
  displaySetId: string,
  data: PlanarDisplaySetInput
): void {
  csUtilities.genericViewportDisplaySetMetadataProvider.add(displaySetId, {
    imageIds: data.imageIds,
    initialImageIdIndex: data.initialImageIdIndex ?? 0,
    ...(data.volumeId ? { volumeId: data.volumeId } : {}),
  });
  registeredIds.add(displaySetId);
}

//移除不需要的displaysetId，防止内存泄漏
export function unregisterPlanarDisplaySet(
  displaySetId: string | null | undefined
): void {
  if (!displaySetId) return;
  try {
    csUtilities.genericViewportDisplaySetMetadataProvider.remove(displaySetId);
  } catch {
    //忽略重复注销
  }
  registeredIds.delete(displaySetId);
}
