# Generic Viewport 代码结构与函数作用说明

> 本文档参考旧架构说明风格，逐文件、逐函数详细拆解本项目 `src/generic/` 目录下每个模块、函数和 `useEffect` 的职责，并附带与旧版 `StackViewportPanel.tsx` 的一一对应关系，方便复习、维护和二次扩展。

---

## 1. 模块总览与数据流

本项目将 Generic（Cornerstone3D v5 `PLANAR_NEXT`）独立收拢在 `src/generic/` 目录，通过**双入口共用**同时服务「独立学习沙盒」和「主阅片器 Generic 标签页」：

```mermaid
flowchart TD
    A1["主阅片器 App.tsx<br/>(http://localhost:5173/)"] --> B["GenericViewportPanel.tsx<br/>(1 行薄壳转发)"]
    A2["独立沙盒 GenericSandboxApp.tsx<br/>(http://localhost:5173/generic-demo.html)"] --> C["GenericWorkspace.tsx<br/>工作台编排：ToolGroup + 工具栏 + 滑块"]
    B --> C
    C --> D["PlanarViewportCell.tsx<br/>核心 PLANAR_NEXT 视口单元"]
    D --> E1["engineManager.ts<br/>全局共享 RenderingEngine"]
    D --> E2["ToolGroupManager<br/>GENERIC_PLANAR_TOOL_GROUP"]
    D --> E3["genericViewportDisplaySetMetadataProvider<br/>逻辑 DisplaySet 元数据表"]
```

| 文件路径 | 核心定位 |
| :--- | :--- |
| `src/generic/PlanarViewportCell.tsx` | **核心视口单元**：封装 `ViewportType.PLANAR_NEXT` 的完整生命周期、数据挂载、窗宽/反相、复位、自适应缩放与 HUD 角标 |
| `src/generic/GenericWorkspace.tsx` | **工作台编排器**：管理专属 `ToolGroup`、切面切换、左键工具切换、测距清空/删除、CT 窗宽预设与底部切层滑块 |
| `src/generic/displaySetRegistry.ts` | **逻辑数据集注册表（可选封装）**：统一封装 `genericViewportDisplaySetMetadataProvider.add/remove`，便于后续多视口/多模态融合复用 |
| `src/generic/sandbox/GenericSandboxApp.tsx` | **独立沙盒外壳**：零干扰的最小页面，只负责选本地 DICOM 文件夹、建共享 Volume 并传给 `GenericWorkspace` |
| `src/generic/sandbox/main.tsx` | **沙盒 React 挂载入口**：由根目录 `generic-demo.html` 引入，挂载 `<GenericSandboxApp />` |
| `src/components/GenericViewportPanel.tsx` | **主阅片器桥接层**：1 行重导出 `GenericWorkspace`，让主阅片器与独立沙盒共享 100% 同一份代码 |

---

## 2. `PlanarViewportCell.tsx` 逐函数与 Effect 详解

文件路径：[src/generic/PlanarViewportCell.tsx](../src/generic/PlanarViewportCell.tsx)

### 2.1 关键类型与 Ref
- **`SupportedPlanarAxis`**：将切面方向收窄为 `ACQUISITION | AXIAL | SAGITTAL | CORONAL` 四种枚举联合类型，满足 `PlanarViewport.setDisplaySets` 的严格 TypeScript 类型要求。
- **`onSliceChangeRef` / `onVoiTextChangeRef`**：用 `useRef` 持有父组件传入的最新回调函数，避免父组件重渲染生成新函数引用时，误触发核心 `Effect 1` 反复销毁重建 WebGL 视口。

### 2.2 辅助函数与事件回调

| 函数名 | 作用与实现说明 |
| :--- | :--- |
| `formatVoiRange(range)` | 调用 `utilities.windowLevel.toWindowLevel(lower, upper)`，将 Cornerstone 内部的 `{ lower, upper }` 灰度区间换算为临床常用的 `WW: xxxx / WL: xxxx` 文本。 |
| `handleVoiModified(evt)` | 监听画布 DOM 上的 `VOI_MODIFIED` 事件。用户左键拖动调窗时实时更新右下角 `voiText`，并通过 `onVoiTextChangeRef` 同步给顶部全局导航栏。 |
| `handleImageRendered()` | 监听 `IMAGE_RENDERED` 事件。调用 **`vp.getNumberOfSlices()`** 和 **`vp.getSliceIndex()`** 获取当前切面方向真实的重建总层数与当前索引（解决 Sagittal/Coronal 下 `getImageIds().length` 仍是原始层数的问题），同步更新右下角 `Slice` 文字与父组件底部滑块。 |

### 2.3 六个 `useEffect` 分工一览

| Effect | 触发依赖 | 核心职责 |
| :--- | :--- | :--- |
| **Effect 1：`run()`（核心生命周期）** | `[viewportId, toolGroupId, imageIds, volumeId, orientation]` | 按官方文档 5 步完成视口初始化与渲染：<br>1. `initCornerstone()` 等待全局初始化完成；<br>2. `engine.enableElement({ type: PLANAR_NEXT })` 启用视口；<br>3. `ToolGroupManager.getToolGroup(...).addViewport(...)` 接入交互工具；<br>4. `genericViewportDisplaySetMetadataProvider.add(displaySetId, ...)` 注册逻辑数据集（不传 `volumeId` 走 2D Stack，传 `volumeId` 且切 MPR 走 3D 体切片）；<br>5. `await vp.setDisplaySets({ displaySetId, options: { orientation } })` 挂载数据；<br>6. 计算兜底窗宽（适配无默认 WW/WL 的 PET）与 `MONOCHROME1` 自动反相，调用 `vp.setDisplaySetPresentation(...)` 与 `vp.render()`；<br>7. **Cleanup 清理**：置 `cancelled = true` 防竞态，依次解绑事件、注销 DisplaySet、移出 ToolGroup、`disableElement`。 |
| **Effect 2：ToolGroup 热更新重绑** | `[viewportId, toolGroupId, toolGroupTick]` | 当 Vite HMR 热更新导致父组件销毁并重建 `ToolGroup` 时，监听递增的 `toolGroupTick`，重新把当前 `viewportId` 绑定回新工具组，防止鼠标左/中/右键全部失灵。 |
| **Effect 3：响应 CT 窗宽预设** | `[voiCommand, viewportId]` | 响应肺窗 / 纵隔窗 / 骨窗预设命令，调用 `vp.setDisplaySetPresentation(displaySetId, { voiRange })` + `vp.render()`，并刷新右下角与顶部栏的 `WW / WL` 文字。 |
| **Effect 4：响应「全部复位」** | `[resetTick, viewportId, photometric]` | 调用 Generic 原生 `vp.resetViewState()`（复位缩放/平移/旋转）与 `vp.resetDisplaySetPresentation(displaySetId)`（复位窗宽），若为 `MONOCHROME1` 则重新补上 `invert: true`，最后重绘并同步 `WW / WL`。 |
| **Effect 5：切 Tab 显隐重排** | `[visible]` | 当主阅片器从 Stack/Volume/3D 切回 Generic（`visible` 变 `true`）时，在 `requestAnimationFrame` 内调用 `resizeSharedRenderingEngine()`，防止隐藏挂载导致 canvas 尺寸为 0 或黑屏。 |
| **Effect 6：`ResizeObserver` 自适应** | `[]` | 监听画布 DOM 容器尺寸变化（如收起左侧序列栏、拖拽浏览器窗口大小），自动触发 `resizeSharedRenderingEngine()`，防止图像拉伸变形。 |

---

## 3. `GenericWorkspace.tsx` 逐函数与 Effect 详解

文件路径：[src/generic/GenericWorkspace.tsx](../src/generic/GenericWorkspace.tsx)

### 3.1 常量与派生状态
- **`GENERIC_VIEWPORT_ID` / `GENERIC_TOOL_GROUP_ID`**：独立的视口与工具组 ID（`'GENERIC_PLANAR_DEMO'` / `'GENERIC_PLANAR_TOOL_GROUP'`），与旧版 `STACK_TOOL_GROUP` / `VOLUME_TOOL_GROUP` 彻底隔离。
- **`LEFT_TOOL_MAP`**：将界面按钮枚举 `'WindowLevel' | 'Length' | 'Zoom' | 'Pan'` 映射为 Cornerstone3D Tools 内部工具名。
- **`effectiveVoiCommand`**：合并主阅片器顶部全局栏的 `voiCommand` 与 Generic 内部 CT 预设按钮的 `localVoiCmd`，永远取 `tick` 更新的那一条。
- **`activeAxis`**：安全回退逻辑——当当前序列不支持或尚未建好 3D Volume（`volumeId === null`）时，自动回退到 `Enums.OrientationAxis.ACQUISITION`（2D 原始切片），避免引用空 Volume 报错。

### 3.2 四个 `useEffect` 与三个业务函数

| 函数 / Effect | 作用与实现说明 |
| :--- | :--- |
| **Effect 1：`setupToolGroup()`** | 等 `initCornerstone()` 完成后销毁残留同名工具组并新建 `GENERIC_PLANAR_TOOL_GROUP`，添加 `WindowLevel` / `Pan` / `Zoom` / `StackScroll` / `Length` 5 个工具，绑定默认键位（左键调窗、中键平移、右键缩放、滚轮切层），最后递增 `toolGroupTick` 通知子视口挂载并绑定。 |
| **Effect 2：左键工具切换** | 响应 `leftTool` 变化。先对 4 个左键组工具统一调用 `setToolPassive(toolName, { removeAllBindings: true })` 清空旧按键绑定（防止 `setToolActive` 追加绑定导致平移抢占测距/缩放），再重新分配左键 `Primary`，同时保留中键平移与右键缩放快捷键。 |
| **Effect 3：键盘删除单条测距** | 在 `visible === true` 时监听全局 `keydown`（忽略输入框焦点）。按下 `Delete` / `Backspace` 时检查 `annotation.selection.getAnnotationsSelected()`，仅删除 `toolName === LengthTool.toolName` 的测距线并触发重绘。 |
| **Effect 4：空序列重置滑块** | 当 `series` 变为空时，将 `currentSlice` 与 `totalSlices` 清零。 |
| `handleClearLengthAnnotations()` | 遍历 `annotation.state.getAllAnnotations()`，一键移除所有 `LengthTool` 测距标注（不影响 MPR 的 `CrosshairsTool` 十字线），并重绘视口。 |
| `handleApplyCtPreset(ww, wl)` | 将 CT 肺窗（1500/-600）、纵隔窗（400/40）、骨窗（2000/400）通过 `toLowHighRange` 转为 `voiRange`，生成递增 `tick` 的 `localVoiCmd` 下发给 `PlanarViewportCell`。 |
| `handleSliceSliderChange(index)` | 响应底部切层滑块拖动，调用 `PlanarViewport.setImageIdIndex(index)` 精准跳层（在 2D 原始切片与 Axial/Sagittal/Coronal MPR 模式下均有效）。 |

---

## 4. `displaySetRegistry.ts` 与沙盒外壳函数说明

### 4.1 [src/generic/displaySetRegistry.ts](../src/generic/displaySetRegistry.ts)
| 函数名 | 作用 |
| :--- | :--- |
| `registerPlanarDisplaySet(displaySetId, data)` | 将 `{ imageIds, initialImageIdIndex?, volumeId? }` 写入全局 `genericViewportDisplaySetMetadataProvider` 并记录到 `registeredIds` 集合中，适合后续扩展多窗口/多模态融合（如 CT + PET 双数据集）时集中管理。 |
| `unregisterPlanarDisplaySet(displaySetId)` | 从全局元数据表与 `registeredIds` 中安全移除指定 `displaySetId`，防止切换序列后内存泄漏。 |

### 4.2 [src/generic/sandbox/GenericSandboxApp.tsx](../src/generic/sandbox/GenericSandboxApp.tsx)
| 函数 / Effect | 作用 |
| :--- | :--- |
| **初始化 `useEffect`** | 页面加载时预热 `initCornerstone()`；页面卸载时调用 `releaseSharedVolume` 释放 3D Volume 显存。 |
| `selectGroup(group)` | 选中某一组 DICOM 序列：构造 `ActiveSeries` → 先释放旧 Volume 防止悬空引用 → 单帧/不可建 Volume 序列直接保留 2D 模式 → 多层序列调用 `buildSharedVolume` 构建共享 `volumeId` 交给 `GenericWorkspace`。 |
| `handlePickFolder(files)` | 接收 `<input type="file" webkitdirectory>` 选中的本地文件，调用 `parseLocalDicomFiles` 解析分组，更新下拉列表并自动打开第一组序列。 |

---

## 5. 新旧架构核心函数对照表（旧版 `StackViewportPanel` ↔ 新版 `src/generic/`）

| 业务能力 | 旧版 `StackViewportPanel.tsx` 写法 | 新版 `src/generic/`（`PLANAR_NEXT`）写法 |
| :--- | :--- | :--- |
| 启用视口 | `engine.enableElement({ type: ViewportType.STACK })` | `engine.enableElement({ type: ViewportType.PLANAR_NEXT })` |
| 加载影像 | `await vp.setStack(imageIds, 0)` | `metadataProvider.add(id, { imageIds, volumeId? })` + `await vp.setDisplaySets({ displaySetId, options: { orientation } })` |
| 获取总层数 / 当前层 | `series.imageIds.length` / `STACK_NEW_IMAGE` 事件 | `vp.getNumberOfSlices()` / `vp.getSliceIndex()`（同时兼容 2D 与 MPR 切面） |
| 滑块跳层 | `await vp.setImageIdIndex(index)` | `await vp.setImageIdIndex(index)`（API 一致，但同时支持 MPR 切面） |
| 调窗 / 反相 | `vp.setProperties({ voiRange, invert })` | `vp.setDisplaySetPresentation(displaySetId, { voiRange, invert })` |
| 全部复位 | `vp.resetCamera()` + `vp.resetProperties()` | `vp.resetViewState()` + `vp.resetDisplaySetPresentation(displaySetId)` |
| 测距删除 / 清空 | `annotation.state.removeAnnotation(...)` | 完全一致（`@cornerstonejs/tools` 无缝复用） |
