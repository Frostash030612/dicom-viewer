/**
 * 文件说明：Generic 工具组与标注工具管理模块（src/generic/genericToolGroups.ts）
 * 职责：统一管理 Generic 单窗工具组（GENERIC_PLANAR_TOOL_GROUP）与三视图 MPR 工具组（GENERIC_MPR_TOOL_GROUP）
 *       的常量定义、初始化、销毁、左键工具切换及 LengthTool 测距标注清理，让 UI 组件彻底解耦底层 Tools 配置。
 */
import {
  Enums as ToolEnums,
  ToolGroupManager,
  WindowLevelTool,
  PanTool,
  ZoomTool,
  StackScrollTool,
  LengthTool,
  CrosshairsTool,
  TrackballRotateTool,
  annotation,
  unload,
} from '@cornerstonejs/tools';
import { getSharedRenderingEngine } from '../services/engineManager';
import type { LeftTool } from '../types/viewer';

// 单窗 Generic 视口与工具组 ID
export const GENERIC_SINGLE_VP_ID = 'GENERIC_PLANAR_DEMO';
export const GENERIC_SINGLE_TOOL_GROUP_ID = 'GENERIC_PLANAR_TOOL_GROUP';

// 三视图 MPR 视口与工具组 ID
export const GENERIC_MPR_AXIAL_VP = 'GENERIC_MPR_AXIAL_VP';
export const GENERIC_MPR_SAGITTAL_VP = 'GENERIC_MPR_SAGITTAL_VP';
export const GENERIC_MPR_CORONAL_VP = 'GENERIC_MPR_CORONAL_VP';
export const GENERIC_MPR_VP_IDS = [
  GENERIC_MPR_AXIAL_VP,
  GENERIC_MPR_SAGITTAL_VP,
  GENERIC_MPR_CORONAL_VP,
] as const;
export const GENERIC_MPR_TOOL_GROUP_ID = 'GENERIC_MPR_TOOL_GROUP';

// 3D 立体容积渲染视口与工具组 ID（VOLUME_3D 专属）
export const GENERIC_3D_VP_ID = 'GENERIC_3D_NEXT_VP';
export const GENERIC_3D_TOOL_GROUP_ID = 'GENERIC_3D_TOOL_GROUP';

// 顶部左键工具按钮 -> Cornerstone3D Tools 内部工具名映射表
const LEFT_TOOL_MAP: Record<LeftTool, string> = {
  WindowLevel: WindowLevelTool.toolName,
  Length: LengthTool.toolName,
  Zoom: ZoomTool.toolName,
  Pan: PanTool.toolName,
};

/**
 * 初始化单窗与三视图两套 Generic 专属 ToolGroup（兼容 HMR 与 StrictMode 重复调用）
 */
export function setupGenericToolGroups(): void {
  // 1. 单窗工具组：默认左键调窗、中键平移、右键缩放、滚轮切层
  ToolGroupManager.destroyToolGroup(GENERIC_SINGLE_TOOL_GROUP_ID);
  const singleGroup = ToolGroupManager.createToolGroup(GENERIC_SINGLE_TOOL_GROUP_ID);
  if (singleGroup) {
    singleGroup.addTool(WindowLevelTool.toolName);
    singleGroup.addTool(PanTool.toolName);
    singleGroup.addTool(ZoomTool.toolName);
    singleGroup.addTool(StackScrollTool.toolName);
    singleGroup.addTool(LengthTool.toolName);

    singleGroup.setToolActive(WindowLevelTool.toolName, {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
    });
    singleGroup.setToolActive(PanTool.toolName, {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Auxiliary }],
    });
    singleGroup.setToolActive(ZoomTool.toolName, {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary }],
    });
    singleGroup.setToolActive(StackScrollTool.toolName, {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Wheel }],
    });
  }

  // 2. 三视图 MPR 工具组：配置红/黄/绿 CrosshairsTool，初始先禁用，等 3 个 MPR 视口就绪后再激活
  ToolGroupManager.destroyToolGroup(GENERIC_MPR_TOOL_GROUP_ID);
  const mprGroup = ToolGroupManager.createToolGroup(GENERIC_MPR_TOOL_GROUP_ID);
  if (mprGroup) {
    mprGroup.addTool(CrosshairsTool.toolName, {
      getReferenceLineColor: (viewportId: string) => {
        if (viewportId === GENERIC_MPR_AXIAL_VP) return 'rgb(239, 68, 68)';    // 红色轴位
        if (viewportId === GENERIC_MPR_SAGITTAL_VP) return 'rgb(250, 204, 21)'; // 黄色矢位
        return 'rgb(34, 197, 94)';                                              // 绿色冠位
      },
      // @cornerstonejs/tools@5.28.1 在 GenericViewport 上暂未实现层厚拖拽（OPERATION.SLAB 直接 return），隐藏方块手柄避免误导
      getReferenceLineSlabThicknessControlsOn: () => false,
    });
    mprGroup.addTool(PanTool.toolName);
    mprGroup.addTool(ZoomTool.toolName);
    mprGroup.addTool(StackScrollTool.toolName);

    mprGroup.setToolDisabled(CrosshairsTool.toolName);
    mprGroup.setToolActive(PanTool.toolName, {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Auxiliary }],
    });
    mprGroup.setToolActive(ZoomTool.toolName, {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary }],
    });
    mprGroup.setToolActive(StackScrollTool.toolName, {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Wheel }],
    });
  }

  // 3. 3D 立体渲染工具组（VOLUME_3D 专属：左键 360° 球面旋转，右键平移）
  ToolGroupManager.destroyToolGroup(GENERIC_3D_TOOL_GROUP_ID);
  const vrGroup = ToolGroupManager.createToolGroup(GENERIC_3D_TOOL_GROUP_ID);
  if (vrGroup) {
    vrGroup.addTool(TrackballRotateTool.toolName);
    vrGroup.addTool(PanTool.toolName);
    vrGroup.setToolActive(TrackballRotateTool.toolName, {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
    });
    vrGroup.setToolActive(PanTool.toolName, {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Secondary }],
    });
  }
}

/**
 * 卸载时销毁三套 Generic 专属 ToolGroup
 */
export function destroyGenericToolGroups(): void {
  try {
    ToolGroupManager.destroyToolGroup(GENERIC_SINGLE_TOOL_GROUP_ID);
    ToolGroupManager.destroyToolGroup(GENERIC_MPR_TOOL_GROUP_ID);
    ToolGroupManager.destroyToolGroup(GENERIC_3D_TOOL_GROUP_ID);
  } catch {
    // 忽略卸载异常
  }
}

/**
 * 切换单窗工具组的鼠标左键工具（先清空旧绑定防止 setToolActive 追加导致平移抢占测距/缩放）
 */
export function applyGenericLeftTool(leftTool: LeftTool): void {
  const group = ToolGroupManager.getToolGroup(GENERIC_SINGLE_TOOL_GROUP_ID);
  if (!group) return;

  for (const toolName of Object.values(LEFT_TOOL_MAP)) {
    group.setToolPassive(toolName, { removeAllBindings: true });
  }

  const targetName = LEFT_TOOL_MAP[leftTool];
  const panBindings = [{ mouseButton: ToolEnums.MouseBindings.Auxiliary }];
  const zoomBindings = [{ mouseButton: ToolEnums.MouseBindings.Secondary }];

  if (targetName === PanTool.toolName) {
    panBindings.unshift({ mouseButton: ToolEnums.MouseBindings.Primary });
  } else if (targetName === ZoomTool.toolName) {
    zoomBindings.unshift({ mouseButton: ToolEnums.MouseBindings.Primary });
  } else {
    group.setToolActive(targetName, {
      bindings: [{ mouseButton: ToolEnums.MouseBindings.Primary }],
    });
  }

  group.setToolActive(PanTool.toolName, { bindings: panBindings });
  group.setToolActive(ZoomTool.toolName, { bindings: zoomBindings });
}

/**
 * 清空全部 LengthTool 测距标注（不影响 MPR 的 CrosshairsTool 十字定位线）
 */
export function clearGenericLengthAnnotations(): void {
  for (const ann of annotation.state.getAllAnnotations()) {
    if (ann.metadata?.toolName === LengthTool.toolName && ann.annotationUID) {
      // 应用级清除测距标注：v6 用 unload 彻底移除（不是模拟用户删除）
      unload({ annotationUID: ann.annotationUID });
    }
  }
  try {
    getSharedRenderingEngine().getViewport(GENERIC_SINGLE_VP_ID)?.render();
  } catch {
    // 忽略渲染异常
  }
}
