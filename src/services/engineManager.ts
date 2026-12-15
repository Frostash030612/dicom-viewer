/**
 * 文件说明：共享 RenderingEngine 单例管理服务（src/services/engineManager.ts）
 * 职责：为整个应用提供唯一的 Cornerstone3D RenderingEngine 实例（只占用 1 个 WebGL2 上下文），
 *       各独立 Viewport 组件通过 enableElement / disableElement 各自注册和卸载自己的视口，
 *       既保持组件 100% 解耦，又避免多 WebGL 上下文导致的显存浪费与着色器异常。
 */
import { RenderingEngine } from '@cornerstonejs/core';

export const SHARED_ENGINE_ID = 'DICOM_VIEWER_SHARED_ENGINE';

let sharedEngine: RenderingEngine | null = null;
let resizeRafId: number | null = null;

export function getSharedRenderingEngine(): RenderingEngine {
  if (!sharedEngine || sharedEngine.hasBeenDestroyed) {
    sharedEngine = new RenderingEngine(SHARED_ENGINE_ID);
  }
  return sharedEngine;
}

/**
 * 合并同一帧内多个视口/ResizeObserver 发起的 resize 请求，避免同时重绘 8 个 WebGL 视口导致主线程卡死
 */
export function resizeSharedRenderingEngine(): void {
  if (!sharedEngine || sharedEngine.hasBeenDestroyed) return;
  if (resizeRafId !== null) return;

  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = null;
    if (!sharedEngine || sharedEngine.hasBeenDestroyed) return;
    try {
      // keepCamera=true：重算画布尺寸时保留当前切面方向、缩放、平移和十字线位置
      sharedEngine.resize(true, true);
    } catch {
      // 忽略销毁期间的 resize 异常
    }
  });
}
