/**
 * 文件说明：阅片器全局 TypeScript 类型定义文件（src/types/viewer.ts）
 * 职责：统一管理布局模式、左键工具类型、页面阶段、当前加载序列模型、窗宽窗位指令及 3D 预设选项，
 *       供 App 顶层编排组件与各个独立 Viewport / UI 子组件共享。
 */

// 左键工具栏：调窗，测距，缩放，平移
export type LeftTool = 'WindowLevel' | 'Length' | 'Zoom' | 'Pan';

// 三种窗口模式：stack/volume/3D/generic(暂时未做)
export type LayoutMode = 'stack' | 'volume' | '3d' | 'generic';

//三个切面键名（用于侧栏显示 Ax / Sag / Cor 切面标签）
export type PlaneKey = 'axial' | 'sagittal' | 'coronal';

// 页面四个阶段：上传页 / 序列选择页 / 阅片主界面
export type ViewStage = 'upload' | 'select-series' | 'viewer';

export interface VoiRangeValue {
  lower: number;
  upper: number;
}

// 通过递增 tick 驱动子视口重复响应窗宽窗位预设命令
export interface VoiCommand {
  range: VoiRangeValue;
  tick: number;
}

// 统一后的当前活跃序列模型（同时兼容 Orthanc WADO-RS 与本地导入 dicomfile:）
export interface ActiveSeries {
  id: string;
  title: string;
  modality: string;
  source: 'orthanc' | 'local';
  imageIds: string[];
  canBuildVolume: boolean;
  volumeBlockedReason?: string;
  defaultWW?: number;
  defaultWL?: number;
  slope?: number;
  intercept?: number;
  photometric?: string;
}

// 常用内置 3D 材质预设（Cornerstone3D 5.28.1 原生内置）
export const PRESET_3D_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'CT-Bone', label: 'CT-Bone (骨骼)' },
  { value: 'CT-Soft-Tissue', label: 'CT-Soft-Tissue (软组织)' },
  { value: 'CT-AAA', label: 'CT-AAA (血管/主动脉)' },
  { value: 'CT-Lung', label: 'CT-Lung (肺部)' },
  { value: 'CT-MIP', label: 'CT-MIP (3D 最大密度投影)' },
  { value: 'MR-Default', label: 'MR-Default (磁共振默认)' },
  { value: 'MR-T2-Brain', label: 'MR-T2-Brain (磁共振脑部)' },
  { value: 'MR-MIP', label: 'MR-MIP (磁共振 MIP)' },
];
