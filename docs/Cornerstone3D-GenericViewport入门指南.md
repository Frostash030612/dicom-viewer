# Cornerstone3D v5 Generic Viewport 入门指南

> 写给已经用过 `StackViewport` / `VolumeViewport`、首次接触新一代统一视口架构的开发者。  
> 适用版本：`@cornerstonejs/core v5` · 官方文档：[Generic Viewport](https://www.cornerstonejs.org/docs/concepts/cornerstone-core/generic-viewport/)

---

## 先看核心结论（TL;DR）

- **破除第一误区**：`ViewportType` 里**并没有**叫 `GENERIC` 的枚举。它对应的是带 `_NEXT` 后缀的新一代视口家族（如 `PLANAR_NEXT`、`VOLUME_3D_NEXT`），全部继承自抽象基类 `GenericViewport`。
- **给谁减负**：对**终端用户（医生）**而言，基础 2D / MPR 画面几乎无感知变化；对**开发者**而言，它把分裂的视口 API、相机状态与渲染管线统一成了一套模型。
- **真正改了哪一层**：底层抓图 / 建 Volume 基本不变，上层 `ToolGroup` 写法基本不变；**变化最大的是中间的“视口数据挂载与状态管理层”**。

---

## 1. 为什么推出 Generic Viewport？新旧视口怎么对应？

写过 `StackViewport` 和 `VolumeViewport` 的开发者很快会感受到旧架构的“割裂感”：明明都是展示一张二维平面切图，却要维护两套挂载接口（`setStack` vs `setVolumes`）、两套相机与属性操作，连融合叠加、同步器、工具适配都要分别判断视口类型。

`GenericViewport` 的目标就是**大一统**：提取公共抽象基类，用一套统一的数据绑定、状态管理与渲染分发机制，收口所有视口类型。

```mermaid
flowchart LR
    subgraph OLD["旧版经典视口（割裂）"]
        O1["StackViewport (STACK)\n2D 切片栈"]
        O2["VolumeViewport (ORTHOGRAPHIC)\n3D MPR 切面"]
        O3["VolumeViewport3D (VOLUME_3D)\n3D 立体渲染"]
        O4["Video / WSI / ECG\n各自独立实现"]
    end

    subgraph NEW["新版 GenericViewport 家族（统一基类）"]
        N1["PlanarViewport (PLANAR_NEXT)\n同时统一 Stack + Volume MPR"]
        N2["GenericVolumeViewport3D (VOLUME_3D_NEXT)\n新版 3D"]
        N3["VideoGeneric / WSIGeneric / ECGGeneric\n(*_NEXT)"]
    end

    O1 --> N1
    O2 --> N1
    O3 --> N2
    O4 --> N3
```

> [!TIP]
> 对于常规 CT / MR / PET / SPECT 放射影像，学习 Generic Viewport 的核心入口就是 **`PlanarViewport`（`ViewportType.PLANAR_NEXT`）**。

---

## 2. 核心架构与官方完整数据流

官方用一条清晰的职责链路概括了 Generic Viewport 的运行机制：

```mermaid
flowchart LR
    A["1. Logical Data ID\n(逻辑数据集 ID)"] --> B["2. DataProvider\n(查找并加载数据)"]
    B --> C["3. RenderPath\n(自动选择渲染管线)"]
    C --> D["4. ViewportDataBinding\n(绑定 source / overlay)"]
    D --> E["5. viewState + DataPresentation\n(导航状态 + 数据表现)"]
    E --> F["6. ResolvedView & Projection\n(投影为底层渲染指令)"]
```

### 四大核心设计

1. **统一的数据挂载（`DisplaySet` + `setDisplaySets()`）**
   - 不再区分 `setStack()` 与 `setVolumes()`，统一使用 `setDisplaySets()` / `addDisplaySet()`。
   - 先通过 `utilities.genericViewportDisplaySetMetadataProvider.add()` 注册逻辑数据集，再挂载到视口。
   - `setDisplaySets()` 支持变长参数：**第 1 个默认作为主数据源（`source`），第 2 个起自动作为叠加层（`overlay`）**，天生适合 PET-CT 融合与分割掩膜叠加。

2. **状态与渲染分离（`viewState -> ResolvedView -> Projection`）**
   - 旧版直接读写 VTK Camera 对象，状态和渲染引擎强耦合。
   - 新版以纯数据对象 **`viewState`** 为唯一可信数据源（通过 `getViewState()` / `setViewState()` / `updateViewState()` 操作）。
   - 渲染时按单向流投影到底层渲染器，天然适合状态序列化保存与跨视口同步。

3. **表现层解耦（View 级 vs Data 级）**
   - **View 级（视口导航 `viewState`）**：管“怎么看”——缩放、平移、旋转、翻转、切面方向 / 层位、显示区域。
   - **Data 级（数据集表现 `DataPresentation`）**：管“数据长什么样”——窗宽窗位 VOI、透明度 `opacity`、伪彩 Colormap、混合模式（MIP / MinIP / AIP），通过 `setDisplaySetPresentation(displaySetId, props)` 按图层独立控制，互不干扰。

4. **渲染后端无关 & 自动选路（`RenderPathResolver`）**
   - 抽象基类不关心底层是 WebGL / VTK 还是 CPU Canvas，交给 `RenderPathResolver` 在运行时根据“数据形态 + 硬件能力”自动匹配具体 `RenderPath`。
   - 以 `PlanarViewport` 为例，内置 4 条渲染路径：
     - `VtkImageMapperRenderPath`（GPU 2D 切片，≈ 原 Stack）
     - `VtkVolumeSliceRenderPath`（GPU 3D 体素切面，≈ 原 Volume MPR）
     - `CpuImageSliceRenderPath`（CPU 2D 降级渲染）
     - `CpuVolumeSliceRenderPath`（CPU 体素切面降级渲染）

---

## 3. 新旧视口架构速查对比

| 对比维度 | 旧版经典架构（Stack / Volume / 3D） | 新版 GenericViewport（`*_NEXT`） |
| :--- | :--- | :--- |
| **视口类** | `StackViewport`、`VolumeViewport`、`VolumeViewport3D` 各自独立 | 统一继承 `GenericViewport`（如 `PlanarViewport`、`GenericVolumeViewport3D`） |
| **挂载数据** | `setStack(imageIds)` / `setVolumes([{ volumeId }])` | 先注册 `DisplaySet`，再统一调用 `setDisplaySets()` / `addDisplaySet()` |
| **相机 / 导航状态** | 直接读写 VTK Camera 字段 | 读写纯数据 `viewState`，经 `ResolvedView` 投影到底层 |
| **窗宽 / 透明度 / 伪彩** | 分散在 viewport properties 与不同 actor 上 | 按数据集收口到 `setDisplaySetPresentation(displaySetId, props)` |
| **Stack 与 MPR 切换** | 需要切换不同类型的视口实例 | 同一个 `PlanarViewport` 按需自动切换 Image / Volume `RenderPath` |
| **当前成熟度** | 稳定主力，社区资料和工具适配最全 | v5 新一代演进架构（带 `_NEXT` 后缀，提供兼容适配层过渡） |

---

## 4. 从旧视口迁移：到底什么变了、什么没变？

把一个 Cornerstone3D 阅片器拆成三层，迁移边界一目了然：

| 架构层级 | 典型职责 | 换成 GenericViewport 后的变化 |
| :--- | :--- | :--- |
| **1. 数据抓取与加载层** | 本地 DICOM 解析、WADO-RS 拉取、像素解码、生成 `imageIds` 与构建 3D `volumeId` | **基本不变**。序列分组、连续性校验、3D 体素构建与显存释放全都照旧；只多一步把 `imageIds` / `volumeId` 注册成逻辑 `DisplaySet`。 |
| **2. 视口渲染与状态层** | 创建视口、挂载数据、切层 / 切面、调窗、缩放平移复位、多图层叠加融合 | **核心变化区**。统一改为 `setDisplaySets()` + `viewState` + `setDisplaySetPresentation()` + `RenderPath` 自动选路。 |
| **3. 工具交互层** | `@cornerstonejs/tools`：创建 `ToolGroup`、绑定调窗 / 测距 / 缩放 / 平移 / 十字线 | **外部写法基本不变**。依然把 `viewportId` 加入 `ToolGroup` 并激活工具；底层由内置兼容适配层（`PlanarViewportLegacyAdapter`）转接。 |

---

## 5. 最小代码对照 & 两种官方接入路径

### 路径 A：显式使用 `PLANAR_NEXT`（推荐用于实验区 / 新功能）

```typescript
import { Enums, RenderingEngine, utilities, type PlanarViewport } from '@cornerstonejs/core';

// 1. 创建 PLANAR_NEXT 视口（不再区分 STACK 还是 ORTHOGRAPHIC）
renderingEngine.enableElement({
  viewportId: 'PLANAR_MAIN',
  type: Enums.ViewportType.PLANAR_NEXT,
  element,
  defaultOptions: { background: [0, 0, 0] },
});
const viewport = renderingEngine.getViewport('PLANAR_MAIN') as PlanarViewport;

// 2. 先注册逻辑 DisplaySet（把 imageIds 或 volumeId 包装成逻辑数据集）
const displaySetId = 'ct-series-1';
utilities.genericViewportDisplaySetMetadataProvider.add(displaySetId, {
  kind: 'planar',
  imageIds,
  initialImageIdIndex: 0,
});

// 3. 统一挂载（传多个条目即可实现 source + overlay 融合叠加）
await viewport.setDisplaySets({ displaySetId });

// 4. 按数据集设置表现属性（窗宽窗位 / 透明度 / 伪彩等）
viewport.setDisplaySetPresentation(displaySetId, {
  voiRange: { lower: -1500, upper: 2500 },
});
viewport.render();
```

### 对照：旧版 `StackViewport` 写法

```typescript
import { Enums, type Types } from '@cornerstonejs/core';

renderingEngine.enableElement({
  viewportId: 'STACK_MAIN',
  type: Enums.ViewportType.STACK,
  element,
});
const viewport = renderingEngine.getViewport('STACK_MAIN') as Types.IStackViewport;

await viewport.setStack(imageIds, 0);
viewport.setProperties({ voiRange: { lower: -1500, upper: 2500 } });
viewport.render();
```

### 路径 B：全局兼容开关（零改动平滑过渡）

```typescript
import { init } from '@cornerstonejs/core';

// 开启后，旧代码里的 ViewportType.STACK / ORTHOGRAPHIC
// 会由底层自动映射到 PLANAR_NEXT，同时保留 setStack / setVolumes 兼容适配
await init({
  rendering: {
    useGenericViewport: true,
  },
});
```

---

## 5.5 完整 React 参考组件（单视口支持 2D Stack + 3D MPR + 多图层融合）

下面是一份可直接对照 `@cornerstonejs/core@5.28.1` 的最小 React + TypeScript 参考实现，展示了从创建 `PLANAR_NEXT`、绑定 `ToolGroup`、切换 Stack / Volume MPR、调窗、改视角状态到卸载清理的全流程：

```tsx
import { useEffect, useRef, useState } from 'react';
import {
  Enums,
  utilities,
  type PlanarViewport,
} from '@cornerstonejs/core';
import {
  ToolGroupManager,
  WindowLevelTool,
  ZoomTool,
  PanTool,
  StackScrollTool,
  Enums as csToolsEnums,
} from '@cornerstonejs/tools';
import { getSharedRenderingEngine } from '../services/engineManager';

const VIEWPORT_ID = 'GENERIC_PLANAR_DEMO';
const TOOL_GROUP_ID = 'GENERIC_PLANAR_TOOL_GROUP';

interface Props {
  imageIds: string[];      // 当前序列的切片数组
  volumeId: string | null; // 如果已构建 3D Volume，则传入 volumeId
}

export function GenericPlanarDemo({ imageIds, volumeId }: Props) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const displaySetIdRef = useRef<string | null>(null);

  // 同一个 PlanarViewport，可以自由切换 2D 原始切片 或 3D MPR 任意切面
  const [mode, setMode] = useState<'stack' | 'axial' | 'sagittal' | 'coronal'>('stack');

  // 1. 初始化视口 + 绑定 ToolGroup（工具写法和旧版完全一致）
  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    const renderingEngine = getSharedRenderingEngine();

    // 关键变化 ①：不再用 STACK 或 ORTHOGRAPHIC，统一启用 PLANAR_NEXT
    renderingEngine.enableElement({
      viewportId: VIEWPORT_ID,
      type: Enums.ViewportType.PLANAR_NEXT,
      element,
      defaultOptions: { background: [0, 0, 0] },
    });

    // 工具组注册和绑定与旧版完全相同
    const toolGroup =
      ToolGroupManager.getToolGroup(TOOL_GROUP_ID) ??
      ToolGroupManager.createToolGroup(TOOL_GROUP_ID);

    if (toolGroup) {
      [WindowLevelTool, ZoomTool, PanTool, StackScrollTool].forEach((T) => {
        if (!toolGroup.hasTool(T.toolName)) toolGroup.addTool(T.toolName);
      });
      toolGroup.setToolActive(WindowLevelTool.toolName, {
        bindings: [{ mouseButton: csToolsEnums.MouseBindings.Primary }],
      });
      toolGroup.setToolActive(PanTool.toolName, {
        bindings: [{ mouseButton: csToolsEnums.MouseBindings.Secondary }],
      });
      toolGroup.setToolActive(StackScrollTool.toolName, {
        bindings: [{ mouseButton: csToolsEnums.MouseBindings.Wheel }],
      });
      toolGroup.addViewport(VIEWPORT_ID, renderingEngine.id);
    }

    return () => {
      toolGroup?.removeViewports(renderingEngine.id, VIEWPORT_ID);
      if (displaySetIdRef.current) {
        utilities.genericViewportDisplaySetMetadataProvider.remove(displaySetIdRef.current);
        displaySetIdRef.current = null;
      }
      renderingEngine.disableElement(VIEWPORT_ID);
    };
  }, []);

  // 2. 注册 DisplaySet 并挂载到 PlanarViewport
  useEffect(() => {
    if (!imageIds.length) return;
    const renderingEngine = getSharedRenderingEngine();
    const viewport = renderingEngine.getViewport(VIEWPORT_ID) as PlanarViewport | undefined;
    if (!viewport) return;

    let cancelled = false;

    async function mountData() {
      // 清理上一次注册的逻辑数据集
      if (displaySetIdRef.current) {
        utilities.genericViewportDisplaySetMetadataProvider.remove(displaySetIdRef.current);
      }

      const useVolume = mode !== 'stack' && Boolean(volumeId);
      const displaySetId = `generic-ds-${useVolume ? 'vol' : 'stack'}-${Date.now()}`;
      displaySetIdRef.current = displaySetId;

      // 关键变化 ②：先注册逻辑 DisplaySet（传 volumeId 就会自动走 Volume 渲染路径）
      utilities.genericViewportDisplaySetMetadataProvider.add(displaySetId, {
        kind: 'planar',
        imageIds,
        initialImageIdIndex: Math.floor(imageIds.length / 2),
        ...(useVolume && volumeId ? { volumeId } : {}),
      });

      const orientationMap = {
        stack: Enums.OrientationAxis.ACQUISITION,
        axial: Enums.OrientationAxis.AXIAL,
        sagittal: Enums.OrientationAxis.SAGITTAL,
        coronal: Enums.OrientationAxis.CORONAL,
      } as const;

      // 关键变化 ③：统一用 setDisplaySets() 挂载，取代 setStack() / setVolumes()
      await viewport.setDisplaySets({
        displaySetId,
        options: { orientation: orientationMap[mode] },
      });

      if (cancelled) return;

      // 关键变化 ④：按数据集独立设置显示表现（窗宽窗位 / 透明度 / 反色等）
      viewport.setDisplaySetPresentation(displaySetId, {
        voiRange: { lower: -150, upper: 250 },
      });

      viewport.render();
    }

    void mountData();
    return () => {
      cancelled = true;
    };
  }, [imageIds, volumeId, mode]);

  // 关键变化 ⑤：修改导航状态直接改 viewState，不再手动操作 VTK Camera
  function handleRotate90() {
    const viewport = getSharedRenderingEngine().getViewport(VIEWPORT_ID) as PlanarViewport | undefined;
    if (!viewport) return;
    viewport.updateViewState((prev) => ({
      rotation: ((prev.rotation ?? 0) + 90) % 360,
    }));
    viewport.render();
  }

  function handleReset() {
    const viewport = getSharedRenderingEngine().getViewport(VIEWPORT_ID) as PlanarViewport | undefined;
    if (!viewport) return;
    viewport.resetViewState();
    viewport.render();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={() => setMode('stack')}>2D 原始栈</button>
        <button onClick={() => setMode('axial')} disabled={!volumeId}>MPR 轴位</button>
        <button onClick={() => setMode('sagittal')} disabled={!volumeId}>MPR 矢状位</button>
        <button onClick={() => setMode('coronal')} disabled={!volumeId}>MPR 冠状位</button>
        <button onClick={handleRotate90}>旋转 90°</button>
        <button onClick={handleReset}>复位</button>
      </div>
      <div ref={elementRef} style={{ flex: 1, background: '#000' }} />
    </div>
  );
}
```

### 进阶示意：多模态融合（PET-CT / SPECT-CT）

```typescript
// 第 1 个自动作为底层 source（CT/MR），第 2 个自动作为 overlay 叠加层（PET/SPECT）
await viewport.setDisplaySets(
  { displaySetId: ctDisplaySetId, options: { orientation: Enums.OrientationAxis.AXIAL } },
  { displaySetId: petDisplaySetId, options: { role: 'overlay' } }
);

// 分别独立控制两个图层的窗宽、透明度、伪彩，互不干扰
viewport.setDisplaySetPresentation(ctDisplaySetId, {
  voiRange: { lower: -150, upper: 250 },
});
viewport.setDisplaySetPresentation(petDisplaySetId, {
  opacity: 0.45,
  colormap: { name: 'hsv' },
});
viewport.render();
```

### 阅读代码时重点对照这 5 处变化
1. **启用视口**：`ViewportType.PLANAR_NEXT`（一个类型通吃 Stack 和 Volume MPR）。
2. **注册数据**：`genericViewportDisplaySetMetadataProvider.add(id, { kind: 'planar', imageIds, volumeId? })`。
3. **挂载数据**：`viewport.setDisplaySets(...)`（取代 `setStack` / `setVolumes`，且原生支持多图层叠加）。
4. **调窗 / 透明度**：`viewport.setDisplaySetPresentation(displaySetId, { voiRange, opacity, colormap })`。
5. **改视角 / 复位**：`viewport.updateViewState(...)` 与 `viewport.resetViewState()`（纯数据驱动，不用碰 VTK Camera）。

---

## 6. 有旧视口经验的人最关心的 4 个问题

<details open>
<summary><strong>Q1：理论上能完全抛弃 StackViewport 和 VolumeViewport，只用 GenericViewport 吗？</strong></summary>

**理论上完全可以**，这本来就是它的设计初衷。但工程落地时必须注意 4 个现实边界：
1. **数据物理约束不变**：单张图、多帧 SPECT、非连续切片依然无法建 3D Volume，只是被封装在了不同 `RenderPath` 里。
2. **复杂工具兼容性需实测**：基础工具（调窗、缩放、平移、滚轮切层）通常无缝，但像三视图 `CrosshairsTool` 联动、斜切、标注删除等复杂交互，经过兼容适配层后仍有踩边缘 Bug 的可能。
3. **`_NEXT` 仍在演进期**：小版本升级时，新 API 细节比经典视口更容易调整。
4. **业务交互形态仍需区分**：即使底层都是 `PlanarViewport`，产品上仍需区分“单窗原始切片”和“三窗 MPR 联动”。

</details>

<details>
<summary><strong>Q2：如果我是终端用户（医生），换成 Generic 后看到的画面会变吗？</strong></summary>

**基础功能几乎无感知变化**——同样的 2D 切片、同样的 MPR、同样的调窗与缩放。但底层统一后，能顺带解锁用户明显可感知的进阶体验：
- **单窗口无缝升级**：无需销毁视口或切换 Tab，原窗口即可在 2D 原始切片与 3D MPR 间切换；
- **更顺滑的多模态融合**：原生多图层挂载（`source` + `overlay`），PET / SPECT 叠加 CT / MR 并独立调窗和透明度更自然；
- **状态保存与精确同步**：纯数据 `viewState` 便于保存 / 恢复阅片现场；
- **GPU / CPU 无感降级**：显卡受限时由 `RenderPath` 自动兜底。

</details>

<details>
<summary><strong>Q3：既然用户看不到“Generic”这个概念，导航栏还该叫 Generic 吗？</strong></summary>

- **开发 / 学习阶段**：非常适合保留一个 `Generic` Tab 作为新架构实验区，方便与现有 `Stack` / `Volume` 并排对照。
- **面向真实用户时**：医生不理解什么叫“Generic 视图”。落地时要么用它在底层**悄悄替换**现有 Stack / Volume，要么把该 Tab 包装成医生听得懂的业务模式（如**“多模态融合”**或**“综合工作台”**）。

</details>

<details>
<summary><strong>Q4：Generic Viewport 会增加显存开销吗？能和现有视口共存吗？</strong></summary>

可以完全共存。只要继续复用全局唯一的 `RenderingEngine`，给新视口分配独立的 `viewportId` 和 `toolGroupId`，且复用同一个 `volumeId` / 缓存池，就不会多开 WebGL 上下文，也不会和现有 `Stack` / `Volume` / `3D` 冲突。

</details>

---

## 7. 给老手的务实落地三步法

1. **保稳**：先保留已经跑通的 `StackViewport` 和 `VolumeViewport` 基线，不要一上来就删除旧代码。
2. **验证**：在独立实验区用显式 `PLANAR_NEXT` 跑通 `DisplaySet` 注册、切层 / 切面、调窗及真实多模态数据（MR / CT / PET / SPECT），重点测试 `LengthTool` 与 `CrosshairsTool` 的兼容性。
3. **决策**：确认工具兼容性与渲染表现全面达标后，再决定逐步用 `PlanarViewport` 统一替代旧视口，或直接基于其多图层能力上线 PET-CT / SPECT-CT 融合功能。
