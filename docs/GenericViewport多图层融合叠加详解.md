# Cornerstone3D v5：`GenericViewport` 多图层融合叠加详解

> 本文系统讲解 Cornerstone3D v5 `GenericViewport`（`PLANAR_NEXT`）最具代表性的能力——**多图层融合叠加（Multi-DisplaySet Fusion Overlay）**，涵盖临床场景、底层 `source / overlay` 图层模型、完整带注释代码、融合配准前提与避坑指南。

---

## 1. 什么是多图层融合叠加？

在临床影像中，单一模态往往只能看到身体信息的一半：
- **CT / MR（解剖模态）**：能看清骨骼、器官和病灶的**精确位置与轮廓**，但分不清病灶是不是高代谢活跃肿瘤；
- **PET / SPECT（功能/分子模态）**：能看清放射性示踪剂聚集的**高代谢热点**，但空间分辨率低（常为 `128×128`），看不清周围解剖结构。

**多图层融合（Image Fusion）**就是把这两套三维影像按**真实物理空间坐标（mm）**精准叠画在同一个视口里：底层用灰度显示 CT/MR 解剖结构，上层用半透明伪彩（如热铁色、彩虹色）叠加 PET/SPECT 代谢热点，医生一眼就能定位“哪个器官的哪个位置存在异常高代谢”。

此外，同一套多图层机制也直接覆盖 **AI 病灶分割掩膜（Segmentation Overlay）** 与 **多期相增强对比**。

---

## 2. Generic 的图层模型：像 Photoshop 一样管理医学影像

在旧版 Cornerstone3D 中，`StackViewport` 根本不支持多模态融合，`VolumeViewport` 做融合需要专门调用 `addVolumes`、手动查找各个 `actorUID` 并分别改写属性；  
而在 **`GenericViewport`（`PLANAR_NEXT`）** 中，视口原生就是一个**有序多图层合成器**：

```mermaid
flowchart LR
    subgraph DS["1. 逻辑数据集注册（displaySetRegistry）"]
        D1["ctDisplaySetId<br/>{ imageIds, volumeId: ctVol }"]
        D2["petDisplaySetId<br/>{ imageIds, volumeId: petVol }"]
    end

    subgraph VP["2. 同一个 PLANAR_NEXT 视口（ViewportDataBinding 有序列表）"]
        B1["Binding 0 · role: 'source'<br/>底层解剖图（决定默认相机与切面基准）"]
        B2["Binding 1 · role: 'overlay'<br/>叠加功能图（按真实物理坐标自动重采样对齐）"]
    end

    subgraph PRES["3. 按 displaySetId 独立控外观（Presentation）"]
        P1["CT Presentation<br/>voiRange: 软组织窗<br/>opacity: 1.0"]
        P2["PET Presentation<br/>voiRange: SUV/像素范围<br/>opacity: 0.45 · colormap: hsv"]
    end

    D1 --> B1 --> P1
    D2 --> B2 --> P2
```

### 新旧架构做融合的核心对比

| 对比维度 | 旧版 `VolumeViewport` | 新版 `GenericViewport`（`PLANAR_NEXT`） |
| :--- | :--- | :--- |
| **挂载方式** | `setVolumes` + `addVolumes` 两套接口混用 | 统一一个变参方法 `setDisplaySets(底图, 叠加图1, 叠加图2)` |
| **动态增删图层** | 操作 `removeVolumeActors([volumeId])` | 语义化 `addDisplaySet(id, { role: 'overlay' })` / `removeData(id)` |
| **单图层控制外观** | 需指定 `volumeId` 调 `setProperties`，且需手动处理 actor | 统一 `setDisplaySetPresentation(displaySetId, { voiRange, opacity, colormap, visible })` |
| **隐藏/显示某图层** | 手动查找 actor 改 visibility | 一行 `setDisplaySetPresentation(petId, { visible: false })` 瞬时开关 |
| **设计心智** | 单图是常态，融合是“特例大改造” | **融合是默认模型**，单图只是“长度为 1 的数组” |

---

## 3. 核心 API 与完整代码（带详细注释）

### 3.1 关键类型定义（`@cornerstonejs/core@5.28.1`）

```ts
// 每个绑定图层在视口中的角色
type BindingRole = 'source' | 'overlay';

// 每个图层独立的外观属性（均可通过 setDisplaySetPresentation(displaySetId, props) 单独修改）
interface PlanarPresentationProps {
  visible?: boolean;           // 是否显示该图层（瞬时开关叠加层，无需卸载重建）
  opacity?: number;            // 不透明度（0 ~ 1，叠加层常用 0.35 ~ 0.55）
  colormap?: { name: string }; // 伪彩映射表（如 'hsv'、'hot_iron'、'Grayscale' 等）
  voiRange?: { lower: number; upper: number }; // 独立窗宽窗位区间
  invert?: boolean;            // 是否反相
}
```

### 3.2 完整 4 步实现 PET-CT（或 MR-PET / SPECT-CT）融合

```ts
import { Enums, utilities, type PlanarViewport } from '@cornerstonejs/core';
import { getSharedRenderingEngine } from '../services/engineManager';

async function mountFusionDemo(
  viewportId: string,
  ctImageIds: string[],
  ctVolumeId: string,
  petImageIds: string[],
  petVolumeId: string
) {
  const engine = getSharedRenderingEngine();
  const vp = engine.getViewport(viewportId) as PlanarViewport;

  // 【第 1 步】把底层（CT/MR）和叠加层（PET/SPECT）分别注册为逻辑 DisplaySet
  // 注意：跨模态融合通常分辨率与层厚不同，两个数据集都必须带上 volumeId 走三维重采样路径
  const ctId = `fusion-base:${ctVolumeId}`;
  const petId = `fusion-overlay:${petVolumeId}`;

  utilities.genericViewportDisplaySetMetadataProvider.add(ctId, {
    imageIds: ctImageIds,
    initialImageIdIndex: Math.floor(ctImageIds.length / 2),
    volumeId: ctVolumeId,
  });

  utilities.genericViewportDisplaySetMetadataProvider.add(petId, {
    imageIds: petImageIds,
    initialImageIdIndex: Math.floor(petImageIds.length / 2),
    volumeId: petVolumeId,
  });

  // 【第 2 步】一次 setDisplaySets 同时挂载两个图层
  // - 第 1 个默认 role: 'source'（决定坐标系与切面基准）
  // - 第 2 个显式指定 role: 'overlay'（按物理空间坐标叠画在 source 上方）
  await vp.setDisplaySets(
    {
      displaySetId: ctId,
      options: { orientation: Enums.OrientationAxis.AXIAL },
    },
    {
      displaySetId: petId,
      options: { role: 'overlay' },
    }
  );

  // 【第 3 步】按 displaySetId 分别独立设置窗宽窗位、透明度与伪彩（互不干扰！）
  vp.setDisplaySetPresentation(ctId, {
    voiRange: utilities.windowLevel.toLowHighRange(400, 40), // CT 纵隔软组织窗
    opacity: 1,
  });

  vp.setDisplaySetPresentation(petId, {
    voiRange: { lower: 0, upper: 6000 }, // PET 单独调窗（不污染 CT 窗宽）
    opacity: 0.45,                       // 45% 半透明叠加
    colormap: { name: 'hsv' },           // 伪彩高亮代谢热点
  });

  // 【第 4 步】统一渲染
  vp.render();
}
```

### 3.3 动态控制叠加层（拖动透明度滑块 / 开关显示 / 增删图层）

```ts
// ① 实时拖动透明度滑块（只改 overlay 的 Presentation，极快且不影响底层 CT）
function onChangeOverlayOpacity(vp: PlanarViewport, petId: string, opacity: number) {
  vp.setDisplaySetPresentation(petId, { opacity });
  vp.render();
}

// ② 实时切换伪彩（如 'hsv' / 'hot_iron' / 'Grayscale'）
function onChangeOverlayColormap(vp: PlanarViewport, petId: string, colormapName: string) {
  vp.setDisplaySetPresentation(petId, { colormap: { name: colormapName } });
  vp.render();
}

// ③ 瞬时隐藏/显示叠加层（比删掉重挂更快，适合对比按钮）
function onToggleOverlayVisible(vp: PlanarViewport, petId: string, visible: boolean) {
  vp.setDisplaySetPresentation(petId, { visible });
  vp.render();
}

// ④ 动态追加或移除叠加层（不需要重新挂载底层 source）
await vp.addDisplaySet(petId, { role: 'overlay' }); // 追加叠加层
vp.removeData(petId);                               // 移除叠加层
vp.render();
```

---

## 4. 多图层融合的 4 个关键前提与避坑指南

> [!IMPORTANT]
> **为什么随便挑两套本地序列叠在一起，可能会看不到叠影或位置错开？**  
> 医学影像融合不是“把两张 2D 图片按左上角像素硬叠”，而是严格按 **DICOM 三维物理世界坐标（单位：毫米 mm）** 进行空间配准的：

1. **必须有相同的物理空间范围（`FrameOfReferenceUID` 与重合的 IPP 坐标）**
   - 临床上同一台 PET-CT / SPECT-CT 一次检查拍出的两套序列，共享相同的 `FrameOfReferenceUID`，且它们的 `ImagePositionPatient (IPP)` 落在同一块三维空间区域内，Cornerstone3D 才能把它们严丝合缝地叠在一起。
   - 如果拿**两个不同患者**（甚至同一患者不同部位）的序列去叠加，它们在三维世界里的坐标盒子可能完全不重合，叠加层就会落在视野之外。
2. **跨分辨率融合必须两个都走 Volume 路径（都带 `volumeId`）**
   - 例如 CT 是 `512×512`（层厚 1mm），PET 是 `128×128`（层厚 3mm）。只有把两套都建成 3D `IImageVolume` 并传入 `volumeId`，GPU 才能在任意切面（Axial / Sagittal / Coronal）上实时做三维插值重采样对齐。
3. **叠加层必须独立设置合适的 `voiRange`**
   - CT 是 `-1000 ~ +1000 HU`，而 PET/SPECT 像素值可能是 `0 ~ 30000` 或 `0 ~ 10 SUV`。如果忘了单独给 `petId` 设置合适的 `voiRange`，叠加层可能会全黑或整片过曝遮住底层。
4. **三视图 MPR 与融合可以无缝叠加组合**
   - 只需要把同一对 `(ctDisplaySetId, petDisplaySetId)` 同时挂到 Axial / Sagittal / Coronal 3 个 `<PlanarViewportCell />` 上，就能直接得到**三视图 PET-CT 融合 + 十字线联动工作台**！

---

## 5. 在本项目里的后续接入思路

依托我们刚刚拆分好的模块化结构（`src/generic/`），后续想把融合功能接进项目非常轻松，只需新增一个面板模块：

1. **数据源**：把 `App.tsx` 里已解析好的 `localSeriesList` 传入 `GenericWorkspace`，让用户能从下拉框里选出「底层序列（Source）」和「叠加序列（Overlay）」。
2. **Volume 管理**：底层继续复用 `sharedVolumeId`，叠加层单独调用 `buildSharedVolume(overlaySeries.imageIds, 'local')` 建第二个 `overlayVolumeId`（卸载时用 `releaseSharedVolume` 释放）。
3. **独立面板**：新建 `src/generic/GenericFusionPanel.tsx`，顶部放「叠加序列选择」「透明度滑块 `0~100%`」「伪彩下拉框」「显示/隐藏开关」，下方复用 `PlanarViewportCell`（扩展支持可选 `overlayDisplaySetId`）即可跑通。
