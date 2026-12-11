# Cornerstone3D 视图架构说明：Stack vs Volume vs 3D（为什么都能呈现三个切面）

本文档用于说明本阅片器顶部四个模式（**`Stack` / `Volume` / `3D` / `Generic`**）在 **Cornerstone3D v5** 底层渲染机制上的核心区别，特别是**为什么 `Stack` 和 `Volume` 都可以展示 3 个切面窗口，以及它们背后的本质差异**。

---

## 1. 一张表看懂三大视口引擎

在 Cornerstone3D v5 中，所有视口都挂在同一个 `RenderingEngine`（共享 1 个 WebGL2 上下文）下，但底层数据结构和 GPU 渲染管线完全不同：

| 对比维度 | **Stack（`StackViewport`）** | **Volume（`VolumeViewport` / `ORTHOGRAPHIC`）** | **3D（`VolumeViewport3D` / `VOLUME_3D`）** |
| :--- | :--- | :--- | :--- |
| **底层数据模型** | **一维 2D 切片数组**（`imageIds[]`）<br>像一摞独立的胶片，按需加载当前帧 | **三维体素立方体**（`IImageVolume`）<br>把整组切片按空间坐标拼成 `X × Y × Z` 连续体素矩阵 | **与 Volume 共享同一个 `volumeId` 体素立方体**<br>（不重复解码、不占双倍显存） |
| **GPU 渲染管线** | 直接将单张 2D 原始像素纹理贴图输出（无三维重采样） | 用虚拟正交/斜切平面实时切割 3D 体素并做三线性插值（MPR 多平面重建） | 光线投射（Ray Casting）+ 传递函数（Transfer Function 透明度/伪彩）渲染立体模型 |
| **画质与开销** | **原始扫描画质最清晰**、首帧秒开、内存占用极低 | 需加载整组切片构建体数据，层厚方向会插值重采样 | 需加载整组切片，GPU 计算量最高 |
| **能否凭空切出新切面** | **不能**（没有 3D 立方体，只显示原始采集平面） | **能**（仅凭 1 组轴位序列就能实时切出 Axial / Sagittal / Coronal 及任意斜切面） | 支持 360° 自由旋转与骨骼/软组织/血管/MIP 预设 |
| **适用 DICOM 数据** | 几乎全部类型：单张 X 光、多帧单文件 SPECT/超声、变层厚扫描、原生各切面序列 | 必须满足连续 3D 重建条件：多层单帧灰度图、同尺寸、同方向、具备完整 `IPP`/`IOP` | 同 Volume |
| **核心交互工具** | 调窗（WW/WL）、测距、缩放、平移、滚轮/滑块切层 | 十字定位线三视图联动（`CrosshairsTool`）、滚轮沿法线切层、缩放、平移 | 360° 球面旋转（`TrackballRotateTool`）、滚轮缩放、右键平移、3D 材质预设 |

> 注：在类继承关系上，**`VolumeViewport`（MPR）与 `VolumeViewport3D`（3D 立体）同属 `BaseVolumeViewport` 家族**，都依赖 `volumeLoader` 产出的 3D `volumeId`；而 `StackViewport` 完全独立，直接消费 `imageIds[]`。

---

## 2. 为什么 `Stack` 和 `Volume` 都可以有三个窗口（对应三个切面）？

虽然界面上都是「左 / 中 / 右三个切面窗口（Axial 轴位 · Sagittal 矢状位 · Coronal 冠状位）」，但**底层来源完全不同**：

```mermaid
flowchart TD
    subgraph S["Stack 模式（做法 A：多原生序列挂片）"]
        S1["原生 Ax 序列 imageIds[]"] --> V1["StackViewport 1 (Axial 轴位)"]
        S2["原生 Sag 序列 imageIds[]"] --> V2["StackViewport 2 (Sagittal 矢状位)"]
        S3["原生 Cor 序列 imageIds[]"] --> V3["StackViewport 3 (Coronal 冠状位)"]
    end

    subgraph V["Volume 模式（单序列 3D 体素 MPR 重建）"]
        D1["任意 1 组连续多层序列"] --> VOL["共享 3D 体素立方体 (volumeId)"]
        VOL --> M1["VolumeViewport 1 (Axial 切面)"]
        VOL --> M2["VolumeViewport 2 (Sagittal 切面)"]
        VOL --> M3["VolumeViewport 3 (Coronal 切面)"]
        VOL --> VR["3D 模式：VolumeViewport3D (单窗口立体渲染)"]
    end
```

### 2.1 `Stack` 的三切面（做法 A：原生多序列自动分槽）
- **机制**：一次临床检查（尤其是头颅、脊柱、关节 MRI）往往会由扫描仪**分别采集**轴位（`Ax`）、矢状位（`Sag`）、冠状位（`Cor`）多组独立序列。
- **自动分槽原理（IOP 法向量判定）**：
  利用 DICOM 标签 **`(0020,0037) ImageOrientationPatient (IOP)`** 的行方向向量 $\vec{r}=(r_x,r_y,r_z)$ 与列方向向量 $\vec{c}=(c_x,c_y,c_z)$ 做叉乘，得到切片平面的法向量：
  $$\vec{n} = \vec{r} \times \vec{c} = (n_x, n_y, n_z)$$
  在 DICOM LPS（Left-Posterior-Superior）患者坐标系中：
  - $|n_z|$ 最大 → 切面垂直于头脚轴（S-I）→ **Axial（轴位）**，自动挂入窗口 1；
  - $|n_x|$ 最大 → 切面垂直于左右轴（R-L）→ **Sagittal（矢状位）**，自动挂入窗口 2；
  - $|n_y|$ 最大 → 切面垂直于前后轴（A-P）→ **Coronal（冠状位）**，自动挂入窗口 3。
- **临床优势**：
  1. 三个窗口看到的都是**未经插值的原始高分辨率切片**；
  2. 即使某个序列是多帧单文件（如 SPECT）或大层厚 2D 扫描（无法拼高质量 3D），也能直接在对应 `StackViewport` 流畅浏览；
  3. 如果本次上传中只包含某一个方向（例如只有 Axial），其余空槽会保持待命提示，用户也可以**点击选中任意槽位，再点击左侧序列手动填入**，实现同方向多序列（如 `T1` / `T2` / `FLAIR`）并排对照。

### 2.2 `Volume` 的三切面（单序列体素实时 MPR）
- **机制**：不需要扫描仪分别扫三个方向，只要选中**任意 1 组满足 3D 条件的连续多层序列**，Cornerstone3D 就会在内存中构造出连续 3D 体素网格，再让 3 个 `ORTHOGRAPHIC` `VolumeViewport` 从三个正交方向实时切割这同一份体数据。
- **临床优势**：
  1. 哪怕只拍了一套轴位薄层 CT/MR，也能立刻看到矢状位和冠状位；
  2. 支持 `CrosshairsTool` 红/黄/绿十字定位线三视图精确联动与任意角度斜切；
  3. 同一份 `volumeId` 还可以零拷贝直接交给 **`3D` 模式（`VolumeViewport3D`）** 做单窗口立体容积渲染。
- **局限**：
  1. 若原始序列层厚较厚（如 5mm 常规 MRI），重建出来的另两个切面在层厚方向会有明显锯齿/模糊；
  2. 若原始扫描带倾角（如头颅 AC-PC 斜轴位），用世界坐标绝对水平面切割靠近上下边界时会出现斜边裁切现象。

---

## 3. 本项目四个顶部 Tab 的当前实现定位

1. **`Stack`（1 个 `StackViewport` 单窗口）**：由于当前绝大多数测试与临床单次上传序列仅包含单一原始采集切面，本项目将 `Stack` 精简为**单窗口原始 2D 切片栈**（无插值最清晰、首帧秒开，且兼容单张影像与多帧单文件 SPECT），内置调窗 / 测距 / 清空测距（支持点选单条按 `Delete` 删除）/ 缩放 / 平移 / CT 预设与底部切层滑块；同时左侧序列栏仍保留由 `IOP` 法向量算出的 `Ax` / `Sag` / `Cor` 切面标签。*(若未来业务需要同时对比多组不同方向的原生序列，也可按上文第 2.1 节扩展为三槽位挂片。)*
2. **`Volume`（3 个 `VolumeViewport` 1+2 窗口）**：针对当前选中的单个连续多层序列，构建共享 3D `volumeId`，按左大右二实时重建 `Axial` / `Sagittal` / `Coronal` 三正交切面并支持红/黄/绿十字定位线联动。
3. **`3D`（1 个 `VolumeViewport3D` 单窗口）**：复用同一个 `volumeId`，独占单窗口进行 360° 立体容积渲染、8 种临床材质预设切换与完整视角/旋转朝向复位。
4. **`Generic`（预留扩展位）**：暂留占位，后续可用于自定义协议/多模态融合（如 PET-CT 融合、SUV 定量、AI 标注结果展示等）。
