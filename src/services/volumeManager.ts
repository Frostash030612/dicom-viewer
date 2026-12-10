/**
 * 文件说明：共享 3D Volume 生命周期管理服务（src/services/volumeManager.ts）
 * 职责：统一负责从 imageIds 构建并缓存 Cornerstone3D 流式体数据（cornerstoneStreamingImageVolume），
 *       使 3D 立体视口（Volume3DViewportPanel）与三视图 MPR（MprViewportPanel）共享同一份 volumeId，
 *       避免重复下载与双倍显存占用，并在切换序列时安全释放旧缓存。
 */
import { Types, cache, volumeLoader } from '@cornerstonejs/core';
import { preloadLocalImagesForVolume } from './localDicomLoader';

/**
 * 构建并缓存共享 3D Volume，返回 volumeId。
 * 本地 dicomfile: 序列会自动先分批预加载，确保 wadouri 元数据就绪后再建体数据。
 */
export async function buildSharedVolume(
  imageIds: string[],
  source: 'orthanc' | 'local',
  onStatus?: (msg: string) => void
): Promise<string> {
  if (source === 'local') {
    onStatus?.(`正在预加载本地切片 0 / ${imageIds.length}...`);
    await preloadLocalImagesForVolume(imageIds, (loaded, total) => {
      onStatus?.(`正在预加载本地切片 ${loaded} / ${total}...`);
    });
  }

  onStatus?.('正在构建 3D Volume 并重建三视图...');

  // 创建并缓存新 3D Volume
  const volumeId = `cornerstoneStreamingImageVolume:VOL_${Date.now()}_${Math.random()
    .toString(16)
    .slice(2, 6)}`;
  const volume = await volumeLoader.createAndCacheVolume(volumeId, { imageIds });

  // 启动切片加载进 3D
  (volume as Types.IStreamingImageVolume).load();

  return volumeId;
}

/**
 * 安全释放指定 volumeId 对应的 Cornerstone 缓存。
 * 注意：调用前应先由各 Volume 视口卸载对应 Actor，防止悬空引用。
 */
export function releaseSharedVolume(volumeId: string | null | undefined): void {
  if (!volumeId) return;
  try {
    cache.removeVolumeLoadObject(volumeId);
  } catch {
    // 忽略重复释放异常
  }
}
