# Generic Viewport 代码结构与函数作用说明

> 本文档参考旧架构说明风格，逐文件、逐函数详细拆解本项目 `src/generic/` 目录下每个模块、函数和 `useEffect` 的职责，并附带与旧版 `StackViewportPanel.tsx` 的一一对应关系，方便复习、维护和二次扩展。

---

## 1. 模块总览与数据流

本项目将 Generic（Cornerstone3D v5 `PLANAR_NEXT`）独立收拢在 `src/generic/` 目录，通过**双入口共用**同时服务「独立学习沙盒」和「主阅片器 Generic 标签页」：

```mermaid
flowchart TD
    A1["主阅片器 App.tsx<br/>(http://localhost:5173/)"] --> B["GenericViewportPanel.tsx<br/>(1 行薄壳转发)"]
    A2["独立沙盒 GenericSandboxApp.tsx<br/>(http://localhost:5173/generic-demo.html)"] --> C["GenericWorkspace.tsx<br/>顶层轻编排（状态与区域调度）"]
    B --> C
    C --> T["GenericToolbar.tsx<br/>顶部控制栏 UI"]
    C --> TG["genericToolGroups.ts<br/>单窗 & 三视图 ToolGroup 管理"]
    C --> S["GenericSinglePanel.tsx<br/>单窗 2D/MPR + 滑块 + Delete 删测距"]
    C --> M["GenericMprPanel.tsx<br/>三视图 MPR + 共享 DisplaySet + 十字线"]
    C --> V3["GenericVolume3DPanel.tsx<br/>VOLUME_3D_NEXT 3D 立体渲染 + 灰度自适应"]
    S --> P["PlanarViewportCell.tsx<br/>通用 PLANAR_NEXT 视口单元"]
    M --> P
    M --> R["displaySetRegistry.ts<br/>逻辑 DisplaySet 注册表"]
    V3 --> R
    P --> E["engineManager.ts<br/>全局共享 RenderingEngine"]
    V3 --> E
```

| 文件路径 | 核心定位 |
| :--- | :--- |
| `src/generic/GenericWorkspace.tsx` | **顶层轻编排器（~170 行）**：仅管理布局状态、切面/左键工具状态、CT 窗宽指令，组合顶部栏与单窗/三视图面板 |
| `src/generic/GenericToolbar.tsx` | **顶部控制栏（纯 UI）**：布局切换（单窗 / 三视图 MPR）、单窗 4 切面按钮、左键工具、清空测距与 CT 窗宽预设 |
| `src/generic/genericToolGroups.ts` | **工具组与标注服务**：封装单窗与三视图两套 ToolGroup 的初始化/销毁、左键工具切换及清空测距标注 |
| `src/generic/GenericSinglePanel.tsx` | **单窗视图面板**：封装单窗口 `<PlanarViewportCell />`、底部双向同步切层滑块与键盘 `Delete` 删除单条测距 |
| `src/generic/GenericMprPanel.tsx` | **三视图 MPR 面板**：复用 3 个 `<PlanarViewportCell />` 组成 1+2 网格，统一注册共享 `mprDisplaySetId`、等齐激活红/黄/绿 `CrosshairsTool` 与安全复位 |
| `src/generic/GenericVolume3DPanel.tsx` | **Generic 3D 立体渲染面板**：基于 `ViewportType.VOLUME_3D_NEXT` + `setDisplaySets` 实现 360° 球面旋转、滚轮缩放、8 种材质预设、Otsu MR 灰度自适应去噪与一键复位 |
| `src/generic/PlanarViewportCell.tsx` | **核心视口单元**：封装 `ViewportType.PLANAR_NEXT` 生命周期、数据挂载、窗宽/反相、复位、自适应缩放与 HUD 角标 |
| `src/generic/displaySetRegistry.ts` | **逻辑数据集注册表**：统一封装 `genericViewportDisplaySetMetadataProvider.add/remove`，供三视图 MPR 与后续多模态融合复用 |
| `src/generic/sandbox/GenericSandboxApp.tsx` | **独立沙盒外壳**：零干扰的最小页面，只负责选本地 DICOM 文件夹、建共享 Volume 并传给 `GenericWorkspace` |
| `src/generic/sandbox/main.tsx` | **沙盒 React 挂载入口**：由根目录 `generic-demo.html` 引入，挂载 `<GenericSandboxApp />` |
| `src/components/GenericViewportPanel.tsx` | **主阅片器桥接层**：1 行重导出 `GenericWorkspace`，让主阅片器与独立沙盒共享 100% 同一份代码 |

---

## 2. `PlanarViewportCell.tsx` 逐函数与 Effect 详解

文件路径：[src/generic/PlanarViewportCell.tsx](../src/generic/PlanarViewportCell.tsx)

### 2.1 关键类型、Props 与 Ref
- **`SupportedPlanarAxis`**：将切面方向收窄为 `ACQUISITION | AXIAL | SAGITTAL | CORONAL` 四种枚举联合类型，满足 `PlanarViewport.setDisplaySets` 的严格 TypeScript 类型要求。
- **三视图 MPR 复用新增 Props**：
  - `displaySetId?: string | null`：支持由父组件统一注册并传入**共享 `displaySetId`**（三视图 MPR 必须共享同一个 `displaySetId`，`CrosshairsTool` 才会判定为同一场景允许拖动联动）；不传时则按 `ds:${viewportId}` 自动注册与清理。
  - `label` / `accentColor`：左上角切面名称与红/黄/绿高亮色（对应 Axial / Sagittal / Coronal）。
  - `onReady?: (viewportId: string) => void`：在 `setDisplaySets` 与首帧 `render` 完成后回调父组件，供三视图等齐 3 个视口后再激活十字线。
  - `skipResetViewState?: boolean`：三视图 MPR 模式下设为 `true`，由父组件按安全时序统一复位视角与中间层，避免触发 `CrosshairsTool` 递归 Bug。
- **`onSliceChangeRef` / `onVoiTextChangeRef` / `onReadyRef`**：用 `useRef` 持有父组件传入的最新回调函数，避免父组件重渲染生成新函数引用时，误触发核心 `Effect 1` 反复销毁重建 WebGL 视口。

### 2.2 辅助函数与事件回调

| 函数名 | 作用与实现说明 |
| :--- | :--- |
| `formatVoiRange(range)` | 调用 `utilities.windowLevel.toWindowLevel(lower, upper)`，将 Cornerstone 内部的 `{ lower, upper }` 灰度区间换算为临床常用的 `WW: xxxx / WL: xxxx` 文本。 |
| `handleVoiModified(evt)` | 监听画布 DOM 上的 `VOI_MODIFIED` 事件。用户左键拖动调窗时实时更新右下角 `voiText`，并通过 `onVoiTextChangeRef` 同步给顶部全局导航栏。 |
| `handleImageRendered()` | 监听 `IMAGE_RENDERED` 事件。调用 **`vp.getNumberOfSlices()`** 和 **`vp.getSliceIndex()`** 获取当前切面方向真实的重建总层数与当前索引（解决 Sagittal/Coronal 下 `getImageIds().length` 仍是原始层数的问题），同步更新右下角 `Slice` 文字与父组件底部滑块。 |

### 2.3 五个 `useEffect` 分工一览

| Effect | 触发依赖 | 核心职责 |
| :--- | :--- | :--- |
| **Effect 1：`run()`（核心生命周期）** | `[viewportId, toolGroupId, imageIds, volumeId, orientation, externalDisplaySetId]` | 按官方文档 5 步完成视口初始化与渲染：<br>1. `initCornerstone()` 等待全局初始化完成；<br>2. `engine.enableElement({ type: PLANAR_NEXT, defaultOptions: { orientation, background } })` 启用视口（**必须在 `defaultOptions` 中显式传入 `orientation`**，否则 `resize` / `resetViewState` 会把 Sagittal/Coronal 重置回 Axial）；<br>3. `ToolGroupManager.getToolGroup(...).addViewport(...)` 接入交互工具；<br>4. 若父组件未传外部 `displaySetId`，则向 `genericViewportDisplaySetMetadataProvider` 自动注册 `ds:${viewportId}`；<br>5. `await vp.setDisplaySets({ displaySetId, options: { orientation } })` 挂载数据；<br>6. 计算兜底窗宽（适配无默认 WW/WL 的 PET）与 `MONOCHROME1` 自动反相，调用 `vp.setDisplaySetPresentation(...)`、`vp.render()` 并触发 `onReady(viewportId)`；<br>7. **Cleanup 清理**：置 `cancelled = true` 防竞态，依次解绑事件、注销本地 DisplaySet、移出 ToolGroup、`disableElement`。 |
| **Effect 2：ToolGroup 热更新重绑** | `[viewportId, toolGroupId, toolGroupTick]` | 当 Vite HMR 热更新导致父组件销毁并重建 `ToolGroup` 时，监听递增的 `toolGroupTick`，重新把当前 `viewportId` 绑定回新工具组，防止鼠标左/中/右键全部失灵。 |
| **Effect 3：响应 CT 窗宽预设** | `[voiCommand, viewportId, externalDisplaySetId]` | 响应肺窗 / 纵隔窗 / 骨窗预设命令，调用 `vp.setDisplaySetPresentation(displaySetId, { voiRange })` + `vp.render()`，并刷新右下角与顶部栏的 `WW / WL` 文字。 |
| **Effect 4：响应「全部复位」** | `[resetTick, viewportId, photometric, skipResetViewState, externalDisplaySetId]` | 当 `skipResetViewState` 为 `false`（单窗模式）时调用 `vp.resetViewState()`；随后调用 `vp.resetDisplaySetPresentation(displaySetId)` 复位窗宽，若为 `MONOCHROME1` 则重新补上 `invert: true`，最后重绘并同步 `WW / WL`。 |
| **Effect 5：`ResizeObserver` 自适应** | `[visible]` | 仅在 `visible === true` 且容器宽高真实变化超过 `1px` 时触发 `resizeSharedRenderingEngine()`（底层在 `engineManager.ts` 中通过 `requestAnimationFrame` 防抖合并并以 `keepCamera = true` 执行），杜绝 Resize 风暴与死循环。 |

---

## 3. 按区域拆分后的 5 个协作模块详解

为了避免 `GenericWorkspace.tsx` 膨胀，已参照旧架构的模块化思想将其拆分为 **1 个顶层轻编排 + 4 个区域专职模块**：

### 3.1 顶层编排：[src/generic/GenericWorkspace.tsx](../src/generic/GenericWorkspace.tsx)
| 函数 / Effect | 作用与实现说明 |
| :--- | :--- |
| **Effect 1：`initTools()`** | 等 `initCornerstone()` 完成后调用 `setupGenericToolGroups()` 创建单窗与三视图两套工具组，递增 `toolGroupTick`；卸载时调用 `destroyGenericToolGroups()`。 |
| **Effect 2：左键工具联动** | 监听 `[toolGroupTick, leftTool]`，调用 `applyGenericLeftTool(leftTool)` 切换单窗左键绑定。 |
| **Effect 3：布局/显隐重排** | 监听 `[visible, effectiveLayout]`，调用 `resizeSharedRenderingEngine()`（内部 `rAF` 合并防抖）。 |
| `handleApplyCtPreset(ww, wl)` | 将 CT 肺窗/纵隔窗/骨窗转为 `voiRange`，生成递增 `tick` 的 `localVoiCmd` 传给子面板。 |

### 3.2 工具组与标注服务：[src/generic/genericToolGroups.ts](../src/generic/genericToolGroups.ts)
| 函数名 | 作用与实现说明 |
| :--- | :--- |
| `setupGenericToolGroups()` | 统一创建单窗 `GENERIC_PLANAR_TOOL_GROUP` 与三视图 `GENERIC_MPR_TOOL_GROUP`（含红/黄/绿 `CrosshairsTool`，隐藏 `5.28.1` 暂不支持的层厚方块手柄，初始置为 `Disabled`）。 |
| `destroyGenericToolGroups()` | 卸载时安全销毁两套工具组。 |
| `applyGenericLeftTool(leftTool)` | 先对左键组 4 个工具调用 `setToolPassive(name, { removeAllBindings: true })` 防止按键追加抢占，再重新分配左键 `Primary` 并保留中键平移与右键缩放。 |
| `clearGenericLengthAnnotations()` | 一键移除所有 `LengthTool` 测距标注（不影响 MPR 十字定位线），并触发重绘。 |

### 3.3 顶部控制栏：[src/generic/GenericToolbar.tsx](../src/generic/GenericToolbar.tsx)
- 纯受控 UI 组件：左侧负责「单窗 / 三视图 MPR」布局切换与单窗 4 切面按钮；右侧负责左键工具按钮、清空测距、三视图提示文案及 CT 模态快捷窗宽预设。

### 3.4 单窗视图面板：[src/generic/GenericSinglePanel.tsx](../src/generic/GenericSinglePanel.tsx)
| 函数 / Effect | 作用与实现说明 |
| :--- | :--- |
| **键盘删测距 `useEffect`** | 在 `visible === true` 时监听 `keydown`（跳过输入框焦点），按 `Delete / Backspace` 精准删除选中的 `LengthTool` 测距线并重绘。 |
| `handleSliceSliderChange(index)` | 响应底部切层滑块拖动，调用 `PlanarViewport.setImageIdIndex(index)` 精准跳层，与滚轮切层双向同步。 |

### 3.5 三视图 MPR 面板：[src/generic/GenericMprPanel.tsx](../src/generic/GenericMprPanel.tsx)
| 函数 / Effect | 作用与实现说明 |
| :--- | :--- |
| **Effect 1：共享 `mprDisplaySetId`** | 调用 `registerPlanarDisplaySet('generic-mpr:' + volumeId, ...)` 为 3 个切面统一注册 1 份共享数据集，卸载/切序列时自动注销并禁用 `CrosshairsTool`。 |
| `handleViewportReady(vpId)` | 接收 3 个 `<PlanarViewportCell />` 的 `onReady` 回调，登记已就绪视口并更新 `readyCount`。 |
| **Effect 3：三视图就绪激活十字线** | 监听 `[toolGroupTick, readyCount]`，当 3 个视口全部就绪（或 HMR 重建工具组）后，幂等绑定 3 个视口到 `GENERIC_MPR_TOOL_GROUP` 并激活红/黄/绿 `CrosshairsTool`、平移、缩放与滚轮。 |
| **Effect 4：安全「全部复位」** | 避开 `5.28.1` `resetCrosshairs()` 递归 Bug：先 `setToolDisabled(CrosshairsTool)` → 遍历 3 个视口执行 `resetViewState()` + `setImageIdIndex(Math.floor(total / 2))` 回到中间层 + `render()` → 下一帧（`raf2`）再 `setToolActive(CrosshairsTool)` 居中重绘十字线。 |

### 3.6 Generic 3D 立体渲染面板：[src/generic/GenericVolume3DPanel.tsx](../src/generic/GenericVolume3DPanel.tsx)
| 函数 / Effect | 作用与实现说明 |
| :--- | :--- |
| `getVolumeAdaptiveStats(volumeId)` | 从 `VoxelManager` 抽样统计像素分布，取 99 分位数（`p99`）防噪点过曝，并用 Otsu（大津法）自动计算当前序列的背景去噪百分比。 |
| `applyGeneric3DPreset(...)` | 通过 `utilities.applyPreset(actor, adaptedPreset)` 作用于 `VOLUME_3D_NEXT` 的 `vtkVolume` Actor，按真实灰度区间重映射颜色/不透明度传递函数，并对 `-MIP` 预设切换最大密度投影混合模式。 |
| **Effect 1：`setup3D()` + 滚轮缩放** | 启用 `ViewportType.VOLUME_3D_NEXT` → 绑定 `GENERIC_3D_TOOL_GROUP`（左键 `TrackballRotateTool` + 右键 `PanTool`）→ 注册 `generic-3d:${volumeId}` DisplaySet → `await vp.setDisplaySets({ displaySetId })` → 记录初始正面朝向并应用自适应预设；同时绑定原生 `wheel` 监听通过 `getViewState / setViewState` 实现平滑缩放。 |
| **Effect 2：HMR 工具组重绑** | 监听 `toolGroupTick`，热更新重建工具组后自动重新绑定 `GENERIC_3D_NEXT_VP`。 |
| **Effect 3：响应「全部复位」** | 通过 `vp.setViewState` 恢复初始正面 `viewPlaneNormal / viewUp` + `vp.resetViewState()` + 重新应用 Otsu 自适应预设。 |
| **Effect 4：`ResizeObserver`** | 容器宽高真实变化超过 `1px` 时调用 `resizeSharedRenderingEngine()`。 |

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
