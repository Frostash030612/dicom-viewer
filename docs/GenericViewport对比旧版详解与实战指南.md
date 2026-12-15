# Cornerstone3D v5：`GenericViewport` 对比旧版详解与实战指南

> 本文结合本项目（`@cornerstonejs/core@5.28.1`）的实际代码，系统讲清楚 **Generic Viewport 架构相比旧版（`StackViewport` / `VolumeViewport` / `VolumeViewport3D`）到底“通用”在哪里、核心优势是什么、新旧代码怎么对照写，以及实战中容易踩的坑**。

---

## 1. 先破除误解：Generic 到底“通用”在哪里？

刚接触 `GenericViewport` 时，如果只做“单序列 2D 翻片”，很容易觉得它好像只是把 `setStack()` 换成了 `setDisplaySets()`。  
实际上，Cornerstone3D 推出 `GenericViewport` 解决的是 **5 个比“换个函数名”更底层的架构问题**：

```mermaid
flowchart LR
    subgraph OLD["旧版架构：6 套分裂的视口类"]
        O1["StackViewport<br/>setStack / setProperties"]
        O2["VolumeViewport<br/>setVolumes / setProperties"]
        O3["VolumeViewport3D<br/>setVolumes / setPreset"]
        O4["Video / WSI / ECG<br/>各自独立实现"]
    end

    subgraph NEW["GenericViewport 统一内核（*_NEXT 家族）"]
        DS["逻辑 DisplaySet<br/>(metadataProvider.add)"]
        GV["GenericViewport 统一基类<br/>PLANAR_NEXT / VOLUME_3D_NEXT / VIDEO_NEXT ..."]
        RP["内部自动推断 RenderPath<br/>CPU / WebGL2D / VTK 2D / VTK Volume"]
        ST["两份纯语义状态<br/>ViewState（视角） + Presentation（外观）"]
        DS --> GV --> RP --> ST
    end
```

### 一张表看懂核心区别与优势

| 对比维度 | 旧版视口（`Stack` / `Volume` / `3D`） | 新版 Generic（`PLANAR_NEXT` / `VOLUME_3D_NEXT`） | 实际工程优势 |
| :--- | :--- | :--- | :--- |
| **视口类型** | 2D、MPR、3D、视频、病理、心电各自独立成类 | 全部继承同一个 `GenericViewport` 基类 | 生命周期、数据挂载、事件与工具适配高度统一 |
| **2D ↔ MPR 切换** | 必须销毁 `StackViewport`，换建 `VolumeViewport` | 同一个 `PLANAR_NEXT` 实例内无缝切换 | 减少组件重复，一套 `<PlanarViewportCell />` 通吃所有平面视图 |
| **渲染路径选择** | 业务层决定走 CPU 还是 GPU、2D 还是 Volume | 视口根据数据形态、切面方向和硬件自动热切换 | 业务代码与底层渲染后端彻底解耦 |
| **多模态融合 / 分割** | 单图为主，叠加 PET-CT 或分割掩膜需写特例代码 | `setDisplaySets(底图, 叠加图)` 原生有序图层数组 | 单图、融合、分割叠加全部走同一套模型，每个图层独立控窗宽和伪彩 |
| **相机与状态管理** | 直接读写 VTK Camera 矩阵，不同视口坐标系有差异 | 抽象为纯数据 `ViewState` + `Presentation` | 可序列化保存/恢复阅片状态，跨视口同步器更简单 |

> [!NOTE]
> **客观边界：什么变了，什么没变？**
> - **没变的**：底层 DICOM 解析（`dicom-image-loader`）、构建 3D 体数据（`volumeLoader`）、全局共享 `RenderingEngine`、以及交互工具组（`ToolGroupManager`）的写法基本不变。
> - **交互本质不会强行合一**：2D 平面（`PLANAR_NEXT`）适合滚轮切层、调窗、2D 测距；3D 立体（`VOLUME_3D_NEXT`）适合 360° 球面旋转（`TrackballRotateTool`）与传递函数预设。工程上两者依然各自用独立的 `ToolGroup`。

---

## 2. Generic 和旧版两大视口是什么关系？如何替代它们？

很多人一开始容易把 `Generic` 误解成“和 `Stack`、`Volume` 并列的第三种视口”，其实它们不是**并列关系**，而是 **“新一代上位替代 / 二合一”** 的关系：

```mermaid
flowchart LR
    subgraph LEGACY["旧版（按数据类型拆成两个独立视口）"]
        S["StackViewport (STACK)<br/>只负责 2D 原始切片<br/>对应 StackViewportPanel.tsx"]
        V["VolumeViewport (ORTHOGRAPHIC)<br/>只负责 3D MPR 三切面<br/>对应 MprViewportPanel.tsx"]
        V3["VolumeViewport3D (VOLUME_3D)<br/>负责 3D 立体容积<br/>对应 Volume3DViewportPanel.tsx"]
    end

    subgraph NEXT["新版 GenericViewport 家族（替代关系）"]
        P["PlanarViewport (PLANAR_NEXT)<br/>二合一：同时替代 Stack + Volume MPR<br/>对应 1 个通用 PlanarViewportCell.tsx"]
        P3["Volume3DViewport (VOLUME_3D_NEXT)<br/>替代旧版 VolumeViewport3D"]
    end

    S -- "完全替代" --> P
    V -- "完全替代" --> P
    V3 -- "完全替代" --> P3
```

> [!TIP]
> **为什么本项目顶部同时有 `Stack` / `Volume` / `3D` / `Generic` 四个 Tab？**  
> 因为当前阶段把 `Generic` 当作**独立学习与验证区**，不破坏已调通的旧版基线。一旦你在 `Generic` 里把所有功能验证稳定，就可以用 `src/generic/` 直接**替代掉** `StackViewportPanel.tsx` 和 `MprViewportPanel.tsx`。

### 具体怎么替代？有两条路径

#### 路径一：零改动兼容替代（全局开关平滑过渡）
如果你不想立刻重写现有组件，只需要在 [cornerstoneInit.ts](../src/services/cornerstoneInit.ts) 初始化时打开一个开关：

```ts
import { init as csRenderInit } from '@cornerstonejs/core';

// 开启后，旧代码里的 ViewportType.STACK 和 ViewportType.ORTHOGRAPHIC
// 会由底层自动映射到 PLANAR_NEXT，同时保留 setStack / setVolumes 兼容适配器
await csRenderInit({
  rendering: {
    useGenericViewport: true,
  },
});
```
- **适合场景**：已有庞大旧代码、想先低成本验证新引擎稳定性。
- **缺点**：代码表面还是旧写法，享受不到多图层融合、纯语义 `ViewState` 等新特性。

#### 路径二：原生架构替代（彻底合并旧组件，推荐）
用我们在 `src/generic/` 里写好的**同一个 `<PlanarViewportCell />`**，直接按布局替换掉旧版的两个独立大组件：

```tsx
// ① 替代旧版 StackViewportPanel.tsx（2D 单窗原始切片）
// 原理：不传 volumeId + orientation 设为 ACQUISITION -> 底层自动走 2D Stack 渲染路径
<PlanarViewportCell
  viewportId="MAIN_2D_VP"
  toolGroupId="PLANAR_TOOL_GROUP"
  imageIds={activeSeries.imageIds}
  volumeId={null}
  orientation={Enums.OrientationAxis.ACQUISITION}
/>

// ② 替代旧版 MprViewportPanel.tsx（3D MPR 三视图）
// 原理：传入共享 volumeId + 指定三个正交切面 -> 底层自动走 3D 体切片 MPR 渲染路径
<div className="mpr-grid">
  <PlanarViewportCell viewportId="MPR_AX" toolGroupId="MPR_TG" imageIds={imageIds} volumeId={sharedVolumeId} orientation={Enums.OrientationAxis.AXIAL} />
  <PlanarViewportCell viewportId="MPR_SAG" toolGroupId="MPR_TG" imageIds={imageIds} volumeId={sharedVolumeId} orientation={Enums.OrientationAxis.SAGITTAL} />
  <PlanarViewportCell viewportId="MPR_COR" toolGroupId="MPR_TG" imageIds={imageIds} volumeId={sharedVolumeId} orientation={Enums.OrientationAxis.CORONAL} />
</div>
```

- **替代前**：你需要分别维护 `StackViewportPanel.tsx`（486 行）和 `MprViewportPanel.tsx`（353 行）两套逻辑、两套 API。
- **替代后**：所有平面视图统一收敛到 **1 个 `<PlanarViewportCell />`**，外层只负责决定“摆 1 个格子还是摆 3 个格子”，代码量与维护成本大幅下降。

> [!IMPORTANT]
> **迁移前的务实提醒**：在把旧版 `MprViewportPanel.tsx` 彻底删掉之前，建议先在 Generic 里实测一遍你依赖的高级工具（尤其是 `CrosshairsTool` 三视图十字定位线联动、斜切与测距标注），确认行为完全符合预期后再下线旧组件。

---

## 3. 新旧代码逐行对照（带详细注释）

### 场景 A：创建视口并加载 2D 切片

#### 旧版写法（`StackViewport`）
```ts
// 1. 明确指定 STACK 类型，以后想切 MPR 必须销毁重建
engine.enableElement({
  viewportId: 'STACK_VP',
  type: Enums.ViewportType.STACK,
  element,
});
const vp = engine.getViewport('STACK_VP') as Types.IStackViewport;

// 2. 视口直接吃底层 imageIds，数据与视口强绑定
await vp.setStack(imageIds, Math.floor(imageIds.length / 2));
vp.render();
```

#### 新版 Generic 写法（`PLANAR_NEXT`）
```ts
// 1. 统一启用 PLANAR_NEXT（不再锁死在 2D Stack，随时可切 MPR）
engine.enableElement({
  viewportId: 'GENERIC_PLANAR_DEMO',
  type: Enums.ViewportType.PLANAR_NEXT,
  element,
  defaultOptions: { background: [0, 0, 0] },
});
const vp = engine.getViewport('GENERIC_PLANAR_DEMO') as PlanarViewport;

// 2. 先把数据注册成逻辑 DisplaySet（数据层与视口层解耦）
const displaySetId = 'ds:GENERIC_PLANAR_DEMO';
utilities.genericViewportDisplaySetMetadataProvider.add(displaySetId, {
  imageIds,
  initialImageIdIndex: Math.floor(imageIds.length / 2),
  // 不传 volumeId 时，PlanarViewport 自动选择 2D 原始切片路径（无三维重采样，最清晰）
});

// 3. 统一通过 setDisplaySets 挂载并渲染
await vp.setDisplaySets({
  displaySetId,
  options: { orientation: Enums.OrientationAxis.ACQUISITION },
});
vp.render();
```

---

### 场景 B：同一个视口切到 3D MPR（Axial / Sagittal / Coronal）

#### 旧版写法
必须新写一套 `ViewportType.ORTHOGRAPHIC` 视口，并改用完全不同的挂载函数 `setVolumesForViewports(engine, [{ volumeId }], [vpId])`。

#### 新版 Generic 写法
**视口不变、API 不变**，只需在注册 DisplaySet 时多带一个 `volumeId`，并在 `setDisplaySets` 里指定切面方向：

```ts
// 注册数据时带上 volumeId -> PlanarViewport 自动切换到 3D 体切片 MPR 路径
utilities.genericViewportDisplaySetMetadataProvider.add(displaySetId, {
  imageIds,
  initialImageIdIndex: Math.floor(imageIds.length / 2),
  volumeId, // 关键：带上共享 volumeId
});

// 指定切面方向：AXIAL（轴位）/ SAGITTAL（矢状位）/ CORONAL（冠状位）
await vp.setDisplaySets({
  displaySetId,
  options: { orientation: Enums.OrientationAxis.SAGITTAL },
});
vp.render();

// 可随时查询底层自动推断出的实际渲染模式：'stack' 或 'volume'
console.log('当前渲染模式:', vp.getCurrentMode());
```

---

### 场景 C：调窗、反相、伪彩（`Presentation`）与旋转、翻转、复位（`ViewState`）

#### 旧版写法
- 调窗/反相用 `vp.setProperties({ voiRange, invert })`（整个视口一套属性，多图层时不好区分）；
- 旋转/翻转/复位需要手动 `vp.getCamera()` / `vp.setCamera()` / `vp.resetCamera()` + `vp.resetProperties()`。

#### 新版 Generic 写法（清晰拆成「数据外观」和「视口视角」两套纯数据 API）
```ts
// 1. Presentation（按 displaySetId 独立控制该图层的显示外观）
vp.setDisplaySetPresentation(displaySetId, {
  voiRange: { lower: -150, upper: 250 }, // 窗宽窗位区间
  invert: false,                         // 是否反相（MONOCHROME1 可设为 true）
  // colormap: { name: 'hsv' },          // 伪彩（PET/SPECT 常用）
});

// 2. ViewState（纯声明式修改视角，不用碰 VTK Camera 矩阵）
vp.updateViewState((prev) => ({
  rotation: ((prev.rotation ?? 0) + 90) % 360, // 顺时针旋转 90°
}));
vp.updateViewState((prev) => ({
  flipHorizontal: !prev.flipHorizontal,        // 水平翻转
}));

// 3. 一键复位（视角与外观各归其位）
vp.resetViewState();                           // 复位缩放、平移、旋转、翻转
vp.resetDisplaySetPresentation(displaySetId);  // 复位默认窗宽窗位与反相
vp.render();
```

---

### 场景 D：多模态融合叠加（Generic 最能拉开差距的场景）

在 PET-CT / SPECT-CT / MR-PET 融合场景下，旧版需要专门处理多 Volume Actor 和透明度映射；而在 Generic 里，**`setDisplaySets` 天生支持传多个数据集**：

```ts
// 第 1 个自动作为底层（source，如 CT/MR），第 2 个作为叠加层（overlay，如 PET/SPECT）
await vp.setDisplaySets(
  { displaySetId: ctDisplaySetId, options: { orientation: Enums.OrientationAxis.AXIAL } },
  { displaySetId: petDisplaySetId, options: { role: 'overlay' } }
);

// 两个图层各自独立调窗、独立设透明度和伪彩，互不干扰
vp.setDisplaySetPresentation(ctDisplaySetId, {
  voiRange: { lower: -150, upper: 250 },
});
vp.setDisplaySetPresentation(petDisplaySetId, {
  opacity: 0.45,
  colormap: { name: 'hsv' },
});
vp.render();
```

---

## 4. 本项目的 Generic 模块结构（独立沙盒 + 主阅片器共用）

为了既方便独立学习、又能在主阅片器里直接使用，本项目采用了**双入口共用同一套 `src/generic/` 模块**的结构：

```text
dicom-viewer/
├── index.html                           # 主阅片器入口（http://localhost:5173/）
├── generic-demo.html                    # 独立学习沙盒入口（http://localhost:5173/generic-demo.html）
└── src/
    ├── generic/
    │   ├── GenericWorkspace.tsx         # 顶层轻编排：布局状态、工具组调度、组合各子区域
    │   ├── GenericToolbar.tsx           # 顶部控制栏：布局/切面/左键工具/清空测距/CT 预设
    │   ├── GenericSinglePanel.tsx       # 单窗面板：单视口 + 底部滑块 + Delete 删单条测距
    │   ├── GenericMprPanel.tsx          # 三视图 MPR 面板：1+2 网格 + 共享 DisplaySet + 十字线联动与安全复位
    │   ├── PlanarViewportCell.tsx       # 核心：PLANAR_NEXT 视口单元（含 WW/WL 与 Slice 实时 HUD）
    │   ├── genericToolGroups.ts         # 工具组管理：单窗 & 三视图 ToolGroup 生命周期与测距清理
    │   ├── displaySetRegistry.ts        # 逻辑数据集注册表（三视图共享 / 后续多模态融合）
    │   └── sandbox/
    │       ├── main.tsx                 # 沙盒 React 入口
    │       └── GenericSandboxApp.tsx    # 沙盒极简外壳：选本地文件夹 -> 建 Volume -> 渲染工作台
    └── components/
        └── GenericViewportPanel.tsx     # 1 行转发：直接复用 src/generic/GenericWorkspace.tsx
```

---

## 5. 实战踩坑备忘录（本项目亲测）

在 `@cornerstonejs/core@5.28.1` + React 18 + Vite 环境下落地 Generic 时，下面这 4 个坑最常见：

1. **`orientation` 的 TypeScript 窄类型限制**
   - `PlanarViewport.setDisplaySets` 的 `options.orientation` 只接受 `ACQUISITION | AXIAL | SAGITTAL | CORONAL` 的联合类型，**不能**把参数类型写成宽泛的 `Enums.OrientationAxis`（否则 `tsc` 报 `TS2322`）。
2. **`ToolGroup.setToolActive` 默认会“追加”按键绑定**
   - 切换鼠标左键工具（调窗 / 测距 / 缩放 / 平移）前，必须先对这组工具统一调用：
     ```ts
     group.setToolPassive(toolName, { removeAllBindings: true });
     ```
     否则一旦点过「平移」，`PanTool` 会一直保留左键 `Primary` 绑定，导致后面切「测距 / 缩放」全被平移抢走。
3. **Vite HMR 热更新导致鼠标全部失效**
   - 修改父组件触发 HMR 重建 `ToolGroup` 时，新工具组的 `viewportsInfo` 是空的；若子视口没重新调用 `addViewport`，左/中/右键和滚轮会全部失灵。
   - **解法**：父组件维护递增的 `toolGroupTick` 传给子组件，子组件监听 `toolGroupTick` 自动重新绑定 `addViewport(viewportId, SHARED_ENGINE_ID)`。
4. **React 严格模式与组件卸载清理**
   - 异步 `setDisplaySets` 前后必须用 `let cancelled = false` 防止旧请求晚回来覆盖新切面；
   - `useEffect` 的 cleanup 里务必依次清理：`removeEventListener` → `genericViewportDisplaySetMetadataProvider.remove(displaySetId)` → `toolGroup.removeViewports` → `engine.disableElement(viewportId)`。
5. **`enableElement` 的 `defaultOptions` 必须显式传入 `orientation`**
   - 如果只在 `setDisplaySets({ options: { orientation } })` 里传切面，一旦发生 `resize` 或 `resetViewState()`，`PlanarViewport.resolveRequestedOrientation()` 会读取为空的 `defaultOptions.orientation`，把 `Sagittal` / `Coronal` 全重置回 `Axial`（且 3 个平行平面无交线，十字线随之消失）。
6. **三视图 MPR 必须共享同一个 `displaySetId`（否则十字线拖不动）**
   - `CrosshairsTool._checkIfViewportsRenderingSameScene` 在 Generic 视口上会严格比较 `ref.dataId === otherRef.dataId`；若 3 个切面各自注册了不同 `displaySetId`，十字线虽然能画出来但无法拖动联动。通过 `displaySetRegistry.ts` 统一注册 1 份共享 `mprDisplaySetId` 传入 3 个 `<PlanarViewportCell />` 即可解决。
7. **`CrosshairsTool` 必须等 3 个 MPR 视口全部 `setDisplaySets` 完成后再激活**
   - 提前激活会导致 `toolCenter` 为 `undefined`，点击视口时 `CrosshairsTool._jump` 抛错中断并把全局 `state.isInteractingWithTool` 锁死在 `true`。通过子视口 `onReady` 回调凑齐 3 个视口后再调用 `setToolActive(CrosshairsTool)`。
8. **`@cornerstonejs/tools@5.28.1` 在 GenericViewport 上的已知限制与 Bug**
   - **官方递归 Bug**：`CrosshairsTool.resetCrosshairs()` 会调用 `viewport.resetViewState()` → 触发 `CAMERA_RESET` → 回调 `onResetCamera()` → 再次调 `resetCrosshairs()` 导致页面无限递归卡死；绕过办法是**先 `setToolDisabled(CrosshairsTool)` → 手动 `resetViewState()` + `setImageIdIndex(Math.floor(total / 2))` 回到中间层 → 下一帧再 `setToolActive(CrosshairsTool)`**。
   - **暂未开放的操作**：`5.28.1` 源码在 `CrosshairsTool.js` 第 1044 行（`OPERATION.ROTATE` 斜切旋转）和第 1117 行（`OPERATION.SLAB` 层厚拖拽）对 `GenericViewport` 直接写了 `return`，目前仅支持拖动十字线交点/线条平移联动；需斜切旋转时请使用旧版 `Volume`（`MprViewportPanel.tsx`）。
9. **共享引擎的 Resize 防抖合并与 `keepCamera = true`**
   - 多个面板与 `ResizeObserver` 同一帧反复调用 `sharedEngine.resize()` 容易引起主线程卡顿，在 `engineManager.ts` 中通过 `requestAnimationFrame` 合并同帧请求，并使用 `sharedEngine.resize(true, true)` 避免缩放窗口时重置当前切面与十字线位置。
