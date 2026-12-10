# Cornerstone3D v5 医学影像阅片器（2D Stack + 3D 立体 VR + 独立三视图 MPR）

基于 **Cornerstone3D `5.28.1` + React 18 + TypeScript + Vite 5 + pnpm** 构建的模块化 Web 医学影像阅片器，运行在 **WSL2（Ubuntu 24.04）**，支持**本地 DICOM 文件夹导入（兼容 `.dcm` / `.MR` / 无后缀 / 多层嵌套目录）**以及 **Orthanc DICOMweb（QIDO-RS / WADO-RS）** 双数据源。

---

## 1. 核心功能特性

- **可折叠会话级历史上传侧栏（`HistorySidebar`）**：支持多次追加上传不同文件夹，按 `SeriesInstanceUID` 自动去重合并（零磁盘冗余），支持关键词筛选、单条移除（`×`）、一键清空释放缓存以及随时折叠腾出大屏空间。
- **简洁引导式交互**：一进页面即居中「上传」落地页（支持点击选文件夹、选多文件、直接拖拽文件夹），自动极速扫描头部并按 `SeriesInstanceUID` 分组展示「选择要查看的序列」。
- **组件化独立 Viewport 架构**：2D Stack、3D 立体 VR、三视图 MPR 拆分为三个完全解耦的独立组件，底层通过 `engineManager` 复用唯一的共享 `RenderingEngine`（只占 1 个 WebGL2 上下文），各自通过 `enableElement` / `disableElement` 独立管理自己的视口、`ToolGroup` 与 `ResizeObserver`，并通过 `volumeManager` **共享同一份 3D `volumeId`**（不重复下载、不占双倍显存）。
- **四种一键切换窗口模式**（视口常驻不销毁 WebGL，切窗零重载）：
  - **主窗口 (2D + 3D立体)**：左侧 2D 切片浏览 + 右侧大屏 3D 容积渲染模型；
  - **三视图 MPR**：独立全屏窗口，展示 Axial（轴位）+ Sagittal（矢状位）+ Coronal（冠状位）及红/黄/绿十字定位线三视图联动；
  - **仅 2D** / **仅 3D**：单屏全幅放大。
- **丰富的临床阅片交互**：
  - 2D Stack：左键可切调窗（WW/WL）/ 直线测距（mm）/ 缩放 / 平移，中键平移，右键缩放，滚轮/滑块切层，肺窗/纵隔窗/骨窗预设，无默认窗宽自动兜底（如 FDG PET），`MONOCHROME1` 反相兼容；
  - 3D 立体模型（`VOLUME_3D`）：左键 360° 球面旋转（`TrackballRotateTool`），滚轮缩放，右键平移，内置 8 种 3D 材质预设实时切换（`CT-Bone` / `CT-Soft-Tissue` / `CT-AAA` / `CT-Lung` / `CT-MIP` / `MR-Default` / `MR-T2-Brain` / `MR-MIP`）；
  - 三视图 MPR（`ORTHOGRAPHIC`）：左键拖动十字定位线（`CrosshairsTool`）三视图联动，滚轮逐层浏览。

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
├── recon/                              # 本地外来测试数据集（已在 .gitignore 中忽略，不会推到 GitHub）
└── src/
    ├── main.tsx                        # React 入口：挂载 <App /> 到 #root
    ├── App.tsx                         # 顶层编排组件：管理页面阶段、当前序列、共享 volumeId 与子组件通信
    ├── types/
    │   └── viewer.ts                   # 全局共享类型定义（LeftTool/LayoutMode/ViewStage/ActiveSeries/3D 预设）
    ├── services/
    │   ├── cornerstoneInit.ts          # Cornerstone3D v5 全局单例初始化（Core/VolumeLoader/Worker/Tools）
    │   ├── engineManager.ts            # 全局共享 RenderingEngine 单例（单 WebGL2 上下文，各视口组件按需挂载）
    │   ├── dicomApi.ts                 # Orthanc DICOMweb 客户端（QIDO-RS 查询、WADO-RS 元数据与 wadors: 拼接）
    │   ├── localDicomLoader.ts         # 本地文件夹/拖拽解析、按 SeriesInstanceUID 自动分组与 dicomfile: 注册
    │   └── volumeManager.ts            # 共享 3D Volume 生命周期管理（构建、本地预加载、安全释放缓存）
    └── components/
        ├── StackViewportPanel.tsx      # 独立 2D Stack 视口组件（内置 2D 工具栏、CT 预设、切层滑块与 WW/WL 事件）
        ├── Volume3DViewportPanel.tsx   # 独立 3D 立体 VR 组件（自管 VOLUME_3D_TOOL_GROUP + 3D 材质预设）
        ├── MprViewportPanel.tsx        # 独立三视图 MPR 组件（自管 VOLUME_TOOL_GROUP + 红黄绿十字线）
        ├── TopToolbar.tsx              # 顶部全局导航栏（历史侧栏开关/上传/切序列/4 模式切换/全部复位）
        ├── HistorySidebar.tsx          # 可折叠会话级历史上传侧栏（按 SeriesUID 去重、筛选、单条删除与清空释放）
        └── UploadOverlay.tsx           # 全屏覆盖层（居中上传落地页 / 序列选择卡片 / Orthanc 序列树）
```

---

## 4. 组件数据流与架构关系

```text
                    ┌────────────────────────────────────────┐
                    │                App.tsx                 │
                    │  (顶层编排：activeSeries / volumeId)   │
                    └───────┬──────────┬──────────┬──────────┘
                            │          │          │
        imageIds + leftTool │          │ volumeId │ volumeId + voiCommand
                            ▼          ▼          ▼
         ┌───────────────────┐  ┌──────────────┐  ┌────────────────────┐
         │StackViewportPanel │  │Volume3DPanel │  │  MprViewportPanel  │
         │  (2D Stack 引擎)  │  │ (3D VR 引擎) │  │ (3视图 MPR 引擎)   │
         │ STACK_TOOL_GROUP  │  │ VR_TOOL_GRP  │  │ VOLUME_TOOL_GROUP  │
         └───────────────────┘  └──────────────┘  └────────────────────┘
                                       ▲                    ▲
                                       └────── 共享 ────────┘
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
3. **工具切换与 `setToolPassive`（`StackViewportPanel.tsx`）**：
   - Cornerstone3D 的 `setToolActive` 为追加绑定，切换左键工具前必须对所有左键候选工具调用 `setToolPassive` 清掉残留 `Primary` 绑定（中/右键会自动保留）。
4. **切序列先卸 Actor 再清 Volume 缓存（`App.tsx` + `volumeManager.ts`）**：
   - 切换序列时先将 `sharedVolumeId` 置空触发 3D 与 MPR 组件 `removeAllActors()`，再调用 `cache.removeVolumeLoadObject`，避免残留上一例画面或悬空引用报错。
