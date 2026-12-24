import { displaySetRegistry } from '@cornerstonejs/core';
/**
 * 封装 Cornerstone3D v6 的 displaySetRegistry
 * 1. registerPlanarDisplaySet(displaySetId, { imageIds, volumeId? })
 * 2. unregisterPlanarDisplaySet(displaySetId)
 * 注意：v6 的 initialImageIdIndex 是视口挂载选项，不能再放进 DisplaySet 描述符。
 */
export interface PlanarDisplaySetInput {
  imageIds: string[];
  volumeId?: string;
}

const registeredIds = new Set<string>();

//将一组imageid注册到cornerstone3D全局displaySet元数据表，之后任意一个viewport只要有这里的displaysetid就可以挂载显示，不用关心底层数据来源
export function registerPlanarDisplaySet(
  displaySetId: string,
  data: PlanarDisplaySetInput
): void {
  displaySetRegistry.add(displaySetId, {
    imageIds: data.imageIds,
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
    displaySetRegistry.remove(displaySetId);
  } catch {
    //忽略重复注销
  }
  registeredIds.delete(displaySetId);
}
