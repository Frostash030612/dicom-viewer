# Cornerstone3D v5 医学影像阅片器（Stack / Volume / 3D / Generic）

基于 **Cornerstone3D `5.28.1` + React 18 + TypeScript + Vite 5 + pnpm** 构建的模块化 Web 医学影像阅片器，运行在 **WSL2（Ubuntu 24.04）**，主打**纯前端本地 DICOM 文件夹极速导入（兼容 `.dcm` / `.MR` / 无后缀 / 多层嵌套目录）**，同时保留 `dicomApi.ts` 备用 Orthanc DICOMweb（QIDO-RS / WADO-RS）服务层。

> 原理与架构深度说明见中文文档：
> - [Stack与Volume及3D视口区别说明.md](docs/Stack与Volume及3D视口区别说明.md)
> - [斜扫切片空间向量与MPR裁切不全原因说明.md](docs/斜扫切片空间向量与MPR裁切不全原因说明.md)

---

## 1. 核心功能特性

- **简洁本地上传与本次序列侧栏（`HistorySidebar`）**：一进页面即居中「上传」落地页（支持点击选文件夹、选多文件、直接拖拽文件夹），极速扫头后自动按 `SeriesInstanceUID` 分组并标出原生切面标签（`Ax` / `Sag` / `Cor`）；左侧仅展示**本次上传的序列列表**（点击直接切换，不堆积历史冗余），随时可点击「再次上传」或折叠侧栏腾出视野。
- **组件化独立 Viewport 架构**：三原生切面 `StackViewportPanel`、三切面 MPR `MprViewportPanel`、单窗口 `Volume3DViewportPanel` 以及 `GenericViewportPanel` 完全解耦，底层通过 `engineManager` 复用唯一的共享 `RenderingEngine`（只占 1 个 WebGL2 上下文），并通过 `volumeManager` **共享同一份 3D `volumeId`**（不重复解码、不占双倍显存）。
- **顶部四种模式一键切换**（视口常驻不销毁 WebGL，切窗零重载）：
  - **`Stack`**（1 个 `StackViewport` 单窗口）：直接展示当前选中序列的原始 2D 切片栈（无插值最清晰，兼容所有单层/多帧/单切面序列），内置调窗 / 测距 / 缩放 / 平移 / 清空测距（亦支持点选单条测距线按 `Delete` 删除）、CT 窗宽预设与底部切层滑块；
  - **`Volume`**（3 个 `VolumeViewport` 1+2 窗口）：对当前选中的连续多层序列构建 3D 体数据，按左大右二实时重建 `Axial`（轴位）/ `Sagittal`（矢状位）/ `Coronal`（冠状位）三切面，支持红/黄/绿 `CrosshairsTool` 十字定位线联动与滚轮切层；
  - **`3D`**（1 个 `VolumeViewport3D` 窗口）：独占单窗口 3D 立体容积渲染，支持左键 360° 球面旋转（`TrackballRotateTool`）、滚轮缩放、右键平移、8 种 3D 材质预设切换及完整视角/旋转朝向一键复位；
  - **`Generic`**：预留扩展视图占位。
- **区分化切片排序策略（与 RadiAnt 顺序一致）**：
  - **本地上传（`localDicomLoader.ts`）**：只解析到 `PixelData (7FE0,0010)` 之前极速扫头，按 `IOP` 叉乘出法向量与 `IPP` 点积做空间排序，再按首尾 `InstanceNumber (0020,0013)` 自动对齐设备扫描方向（如从头到脚编号的 MR/PET），无坐标时自动降级；
  - **远程 WADO-RS（`dicomApi.ts`）**：整组 `/metadata` 注入 `wadors.metaDataManager` 后，直接调用 Cornerstone3D 官方 `utilities.sortImageIdsAndGetSpacing(imageIds)` 排序，再对齐 `InstanceNumber` 方向。

---

## 2. 技术栈

| 层级 | 技术 / 工具 | 版本 | 说明 |
| :--- | :--- | :--- | :--- |
| **包管理器** | `pnpm` | `12.28.0` | `pnpm-lock.yaml` + `pnpm-workspace.yaml` |
| **构建工具** | `Vite` | `5.4.x` | HMR 热更新、Worker/WASM 打包、COOP/COEP 头、`/dicom-web` 代理 |
| **前端框架** | `React` + `TypeScript` | `18.3` / `5.9` | 严格类型检查与组件化开发 |
| **渲染核心** | `@cornerstonejs/core` | `5.28.1` | `RenderingEngine`、Stack/Volume/3D 视口、流式体数据缓存 |
| **交互工具** | `@cornerstonejs/tools` | `5.28.1` | `ToolGroupManager`、调窗/测距/旋转/十字线与 SVG 标注层 |
| **影像解码** | `@cornerstonejs/dicom-image-loader` | `5.28.1` | `wadors:` 与 `dicomfile:` 加载、Web Worker + 5 套 WASM 解码器 |
| **DICOM 解析** | `dicom-parser` | `1.8.21` | 本地文件夹极速扫头与按序列自动分组 |
| **PACS 后端（可选）** | `Orthanc` + `Nginx` | Docker | 暴露在 `http://localhost:8080` 提供 DICOMweb 接口 |

---

## 3. 项目目录结构与文件职责

```text
dicom-viewer/
├── .npmrc                              # 依赖镜像配置（默认 npmmirror 加速 + @cornerstonejs 官方源兜底）
├── index.html                          # HTML 入口页面（挂载 #root）
├── package.json                        # 依赖清单、scripts 与 packageManager 声明
├── pnpm-lock.yaml                      # pnpm 精确依赖锁文件
├── pnpm-workspace.yaml                 # pnpm v12 配置：esbuild 构建白名单 + 编解码器 hoist 规则
├── tsconfig.json                       # TypeScript 严格模式配置
├── vite.config.ts                      # Vite 配置：COOP/COEP、WASM/Worker、optimizeDeps、Orthanc 代理
├── README.md                           # 本说明文档
├── start.bat                           # Windows 一键双击启动脚本（自动装 pnpm/依赖并打开浏览器）
├── start.sh                            # macOS / Linux / WSL 一键启动脚本
├── docs/                               # 中文原理与架构说明文档
│   ├── Stack与Volume及3D视口区别说明.md  # Stack / Volume / 3D 三大视口区别与三切面原理说明
│   └── 斜扫切片空间向量与MPR裁切不全原因说明.md # 斜扫 MRI 空间法向量、MPR 直边裁切与切片保序原理
├── recon/                              # 本地外来测试数据集（已在 .gitignore 中忽略，不会推到 GitHub）
└── src/
    ├── main.tsx                        # React 入口：挂载 <App /> 到 #root
    ├── App.tsx                         # 顶层编排组件：管理页面阶段、本次序列、activeSeries 与共享 volumeId
    ├── types/
    │   └── viewer.ts                   # 全局共享类型定义（LeftTool/LayoutMode/PlaneKey/ActiveSeries）
    ├── services/
    │   ├── cornerstoneInit.ts          # Cornerstone3D v5 Promise 单例初始化（Core/VolumeLoader/Worker/Tools）
    │   ├── engineManager.ts            # 全局共享 RenderingEngine 单例（单 WebGL2 上下文，各视口组件按需挂载）
    │   ├── dicomApi.ts                 # Orthanc DICOMweb 备用远程客户端（使用官方 sortImageIdsAndGetSpacing 排序）
    │   ├── localDicomLoader.ts         # 本地文件夹解析、IOP 切面识别、空间排序对齐与 dicomfile: 注册
    │   └── volumeManager.ts            # 共享 3D Volume 生命周期管理（构建、本地预加载、安全释放缓存）
    └── components/
        ├── StackViewportPanel.tsx      # 单窗口 2D Stack 视口组件（调窗/测距/清空测距/缩放/平移/CT 预设/切层滑块）
        ├── Volume3DViewportPanel.tsx   # 单窗口 3D 立体 VR 组件（Trackball 旋转、滚轮缩放、3D 预设与完整复位）
        ├── MprViewportPanel.tsx        # 1+2 三切面 Volume MPR 组件（左 Axial + 右上 Sagittal + 右下 Coronal 十字线联动）
        ├── GenericViewportPanel.tsx    # Generic 扩展模式预留占位组件
        ├── TopToolbar.tsx              # 顶部全局导航栏（本次序列开关/重新上传/Stack·Volume·3D·Generic 切换/全部复位）
        ├── HistorySidebar.tsx          # 本次上传序列侧栏（Ax/Sag/Cor 标签、点击切换与再次上传）
        └── UploadOverlay.tsx           # 全屏覆盖层（居中上传落地页 / 本次序列选择卡片）
```

---

## 4. 组件数据流与架构关系

```text
                    ┌──────────────────────────────────────────────────┐
                    │                     App.tsx                      │
                    │     (顶层编排：activeSeries / sharedVolumeId)     │
                    └───────┬───────────────┬───────────────┬──────────┘
                            │               │               │
                 activeSeries     volumeId + voiCommand  volumeId
                            ▼               ▼               ▼
         ┌──────────────────────┐  ┌──────────────────┐  ┌───────────────────┐
         │  StackViewportPanel  │  │ MprViewportPanel │  │Volume3DViewport   │
         │  (1×StackViewport)   │  │(3×VolumeViewport)│  │ (1×Volume3D单窗)  │
         │   STACK_TOOL_GROUP   │  │VOLUME_TOOL_GROUP │  │VOLUME_3D_TOOL_GRP │
         └──────────────────────┘  └──────────────────┘  └───────────────────┘
                                            ▲                      ▲
                                            └──────── 共享 ────────┘
                                             volumeManager.ts (缓存)
```

---

## 5. 快速开始（跨平台：Windows / macOS / Linux / WSL）

> **无需安装 WSL 或 Docker/Orthanc**，本应用默认支持纯前端本地上传任意 DICOM 文件夹即可看 2D / 3D / MPR（Orthanc PACS 为可选远程数据源）。

### 方式 A：一键启动（最简单，推荐给首次使用者）

- **Windows 用户**：克隆或下载解压后，直接双击项目根目录的 **`start.bat`**（自动检查 Node.js、自动安装 `pnpm` 与依赖、3 秒后自动弹出浏览器打开 `http://localhost:5173`）。
- **macOS / Linux / WSL 用户**：在终端执行：
  ```bash
  ./start.sh
  ```

### 方式 B：命令行 3 步启动

前提：已安装 **Node.js（推荐 v20 / v22 LTS）** 与 **pnpm**（未装 pnpm 可执行 `npm install -g pnpm`）。

```bash
# 1. 克隆并进入项目目录
git clone https://github.com/Frostash030612/dicom-viewer.git
cd dicom-viewer

# 2. 安装依赖（已内置 .npmrc：常规依赖走 npmmirror 镜像，@cornerstonejs 走官方源兜底）
pnpm install

# 3. 启动开发服务器（监听 0.0.0.0:5173）
pnpm dev
```

然后在浏览器（Chrome / Edge）访问：**http://localhost:5173**

*(重要：请务必使用 `localhost` 或 `https://` 访问，以便浏览器启用 `SharedArrayBuffer` 安全上下文并调用显卡 WebGL2 硬件加速。)*

### 常用开发与静态部署命令

```bash
pnpm dev                   # 启动 Vite 热更新开发服务
pnpm exec tsc --noEmit     # TypeScript 类型检查
pnpm build                 # 类型检查 + Vite 生产打包（输出至 dist/）
pnpm preview               # 本地预览生产构建结果（端口 4173）
```

> **线上静态部署提示（Vercel / Cloudflare Pages / Nginx）**：执行 `pnpm build` 部署 `dist/` 目录即可，注意在 Web 服务器上为页面补充以下两个响应头，确保 WASM 多线程解码器正常工作：
> ```text
> Cross-Origin-Opener-Policy: same-origin
> Cross-Origin-Embedder-Policy: require-corp
> ```

---

## 6. 关键工程配置说明（避坑记录）

1. **`vite.config.ts` 与 `pnpm-workspace.yaml`**：
   - `@cornerstonejs/dicom-image-loader` 必须放在 `optimizeDeps.exclude` 中以保护 Web Worker 与 `.wasm` URL 解析；
   - 其底层依赖的 CommonJS 模块（`dicom-parser`、`loglevel`、`pako` 以及 5 个 `@cornerstonejs/codec-*/decodewasmjs`）需通过 `pnpm-workspace.yaml` 的 `publicHoistPattern` 提升，并在 `vite.config.ts` 的 `optimizeDeps.include` 中显式预构建为 ESM。
2. **`useLegacyMetadataProvider: true`（`cornerstoneInit.ts`）**：
   - 规避 Cornerstone3D `5.28.1` 在 Vite dev 模式下 `dicomfile:` 触发 `@cornerstonejs/metadata` 双实例缓存隔离导致的 `no pixel data in NATURALIZED` 异常。
3. **初始化并发竞态锁（`cornerstoneInit.ts`）**：
   - 使用模块级 **Promise 单例（`initPromise`）** 替代简单布尔标记，防止多个视口组件同时挂载时抢跑 `enableElement`，导致 `csToolsInit()` 漏听 `ELEMENT_ENABLED` 而使滚轮/鼠标工具整体失灵。
4. **工具切换与 `setToolPassive`（`StackViewportPanel.tsx`）**：
   - Cornerstone3D 的 `setToolActive` 为追加绑定，切换左键工具前必须对所有左键候选工具调用 `setToolPassive` 清掉残留 `Primary` 绑定（中/右键会自动保留）。
5. **切序列先卸 Actor 再清 Volume 缓存（`App.tsx` + `volumeManager.ts`）**：
   - 切换序列或重新上传时先将 `sharedVolumeId` 置空并等待一个事件循环让 3D 与 MPR 组件完成 `removeAllActors()`，再调用 `cache.removeVolumeLoadObject`，避免残留上一例画面或悬空引用报错。
6. **3D 完整视角复位（`Volume3DViewportPanel.tsx`）**：
   - `VolumeViewport3D.resetCamera()` 默认只复位平移和缩放、不重置旋转朝向，因此在首次启用时快照保存初始 `viewPlaneNormal` / `viewUp`，点击「全部复位」时先还原相机朝向再执行 `resetCamera()`。
