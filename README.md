# SLD Preview Studio

一个完全本机运行的 CAD 预览与演示工具：

- 不用安装 SolidWorks / eDrawings，在浏览器里查看 **SLDPRT / SLDASM / SLDDRW / STEP**；
- 在网页「装配工作台」中多选摆放零件，保存/载入布局，导出 **GLB / STL / STEP AP214**；
- 用脚本化镜头、光路特效、透明剖视和标注生成 **1920×1080 产品演示视频**，并支持浏览器内录屏。

> 本项目是从一个激光功率检测模块的实际演示需求中整理出来的。仓库内**不包含**客户模型、工程图、PPT 或参考视频；`demo.js` 里的零件名、坐标和光路数值属于原演示脚本，改造成自己的演示时替换 `DEMO_LAYOUT`、光路坐标和 `CHAPTERS` 即可。当前 GitHub 仓库设为 **Private**；它包含原项目零件命名与个人路径，确认脱敏/许可后再决定是否公开。

## 功能

| 模块 | 入口 | 说明 |
|---|---|---|
| 文件目录预览 | `index.html`（`/`） | 目录选择/切换，按名称、类型、目录筛选；卡片/列表视图；SolidWorks 内嵌预览图 |
| 3D 预览 | `/api/mesh`、`/api/glb` | 有显示网格的 SLDPRT/SLDASM 直接读取网格；无网格的模型和 STEP/STP 由 OpenCASCADE 转 GLB 并缓存 |
| 2D 工程图预览 | `/api/drawing` | SLDDRW 由 OpenSW 转 SVG，可切换多张图纸、新标签页放大 |
| 装配工作台 | `/assembly.html` | 多选添加模型、拖动/旋转/吸附/隐藏、保存/载入布局、导出 GLB/STL/STEP |
| 产品演示 | `demo.js` | 五章 38 s 演示：入射 → 分光 → 匀化 → 实时监测 → 装配全景；激光束、光斑、粒子、透明剖视与 HUD |
| 录屏 | `demo.js` / `/api/assembly/export` | 浏览器 `MediaRecorder` 录制（演示或工作台三维画面/屏幕共享），服务端 ffmpeg 转 H.264 MP4 |
| 批量 STEP | `batch_step.py` | 将一个目录下全部未加密 SLDPRT/SLDASM 批量转成未加密 STEP AP214，输出扁平化目录与 CSV 报告 |

## 架构

```mermaid
flowchart LR
  subgraph Browser["Browser (127.0.0.1)"]
    IDX["index.html 预览台"]
    ASM["assembly.html 装配工作台"]
    DEMO["demo.js 产品演示 + 录屏"]
    VEN["vendor/model-viewer.js\nvendor/assembly.js"]
  end
  subgraph Server["Python 本地服务 server.py"]
    API["HTTP API\n扫描 / 转换 / 导出 / 视频转码"]
  end
  subgraph Engines["本机开源解析引擎"]
    SPE["sldprt-export (MIT)\n内嵌网格 / 预览图"]
    OSW["OpenSW (AGPL-3.0)\nSLDDRW → SVG"]
    S2S["sld2step (AGPL-3.0) + OpenCASCADE\nSLDPRT/SLDASM → GLB / STEP"]
    FF["ffmpeg\nMediaRecorder WebM → MP4"]
  end
  IDX --> API
  ASM --> API
  DEMO --> API
  IDX --> VEN
  ASM --> VEN
  API --> SPE
  API --> OSW
  API --> S2S
  API --> FF
```

浏览器只和本机 HTTP 服务通信，不向云端上传模型；转换结果放在 `sld-preview/_cache/`（GLB/SVG/B-rep）和当前模型目录的 `_装配输出/`（导出文件）。更细的模块、缓存与接口说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 目录结构

```text
sld-preview-studio/
├─ sld-preview/                  可直接运行的网页端
│  ├─ server.py                  HTTP 服务：扫描、预览、转换、导出、视频转码
│  ├─ index.html                 预览台前端
│  ├─ assembly.html              装配工作台前端
│  ├─ demo.js                    产品演示与录屏（依赖 window.__assembly）
│  ├─ batch_step.py              批量 SLDPRT/SLDASM → STEP
│  └─ vendor/
│     ├─ model-viewer.js         离线 three.js + GLTFLoader + meshopt 打包
│     └─ assembly.js             three.js + TransformControls + 导出器打包
├─ integrations/
│  ├─ assembly-entry.js          生成 vendor/assembly.js 的 esbuild 入口
│  ├─ package.json               three / esbuild 版本
│  └─ sld2step/
│     ├─ step_glb.py             STEP/STP → GLB（接入 sld2step 的 write_glb）
│     ├─ assembly_step.py        摆放零件 → XCAF 装配 STEP AP214
│     └─ sld2glb-windows.patch   修正 Windows 下 gltfpack 启动方式
├─ docs/
│  ├─ SETUP.md                   环境安装、外部引擎放置、常见问题
│  ├─ ARCHITECTURE.md            模块、接口、缓存、路由
│  └─ VIDEO_PIPELINE.md          演示视频制作流程、镜头/录制/排错
├─ NOTICE.md                     第三方组件与许可提示
├─ .gitignore
└─ README.md
```

## 快速开始（Windows）

完整步骤如下，依赖下载和外部仓库放置见 [docs/SETUP.md](docs/SETUP.md)。简要版：

1. 安装 Python 3.12+、Node.js、Chrome/Edge（开启硬件加速）与 Git。
2. 在仓库同级的 `tools/` 目录放置外部引擎：`tools/vendor/sldprt_export`、`tools/OpenSW`、`tools/sld2step`、`tools/venv312`，并按 `docs/SETUP.md` 安装依赖、复制 `integrations/sld2step/*`、应用补丁。  
   若不放在默认位置，设置环境变量 `SLD_PREVIEW_TOOLS=<你的 tools 目录>`。
3. 启动服务并指定模型目录：

   ```powershell
   python my\path\to\sld-preview\server.py "D:\models" --port 8765 --open
   ```

   然后访问 `http://127.0.0.1:8765/`。装配工作台是右上角按钮，或直接打开 `/assembly.html`。

> `server.py` 里默认目录常量仍保留着原项目路径（`新版模型3D-最终版` / `新版模型3D-2`）。换机器时请在命令行给出目录参数，或修改 `server.py` 顶部的 `_NEW_FOLDER_DIR` 等常量；界面切换的目录只在当前服务会话内生效，重启回到启动目录。

## 使用流程

### 1. 模型预览

- 首页顶部「选择目录」或点击路径可切换任意本机文件夹；扫描时递归处理 `SLDPRT/SLDASM/SLDDRW/STEP/STP`。
- 点击卡片：有内嵌网格或可转换的模型进入 3D 预览；SLDDRW 显示 SVG 工程图；其余文件显示文件信息。
- 首次转换的 GLB/SVG 会缓存，后续秒开。缓存键包含绝对路径、修改时间、大小。

### 2. 装配与导出

1. 从首页进入「装配工作台」；在顶部选择模型目录（例如已转换好的 `STEP输出` 或原始模型目录）。
2. 「添加零件」可一次多选多个 SLDPRT/SLDASM/STEP。左侧可输入位置（mm）/旋转角（°）、贴地、隐藏、删除。
3. 「保存布局」写 JSON 到当前目录的 `_装配输出/`；「载入布局」会按布局文件里的 `base` 自动切到原目录（旧布局没有 `base` 时按 `baseName` 在同级目录查找，必要时弹出确认）。
4. 「导出 GLB / STL / STEP」输出未加密文件到当前目录 `_装配输出/`：
   - GLB 保留零件节点，适合通用三维查看和 PPT 嵌入；
   - STL 合并网格；
   - STEP AP214 装配保留零件层级（仅支持单个 SLDPRT 或 STEP 零件；遇到 SLDASM 会返回提示，改用 GLB/STL）。
5. 导出的 STEP/GLB/STL 是网格/B-rep 摆放结果，**不是** SolidWorks 原生 `.SLDASM` 特征装配，不能代替 SolidWorks 的建模与配合约束。

### 3. 生成产品演示视频

1. 准备工作：把演示用模型准备好（有网格或已转 STEP/GLB），在装配台里打开它们或打开已经保存的布局。
2. 点击装配台顶部 **▶ 产品演示**。演示片头加载 `demo.js` 内 `DEMO_LAYOUT` 列出的 8 个零件（首次加载/转换大模型可能较慢），加载完成后自动播放 38 s 演示。
3. 演示中顶部有「● 开始录制」：录的是 1920×1080 的 2D 合成画布（3D 实时画面 + 光路特效 + HUD），录制结束自动上传为 WebM，由服务端 ffmpeg 转为 `H.264 / yuv420p / 30fps / +faststart` 的 MP4，保存到 `<当前模型目录>/_装配输出/`。
4. 非演示模式点击装配台顶部「● 录屏」可选择：
   - 「录三维画面」：录制当前工作台 WebGL 画面；
   - 「整页录屏」：通过 `getDisplayMedia` 选择当前标签页/窗口/屏幕，带操作界面。
5. 录制帧率注意：浏览器需开启**硬件加速**（GPU）。软件渲染下 WebGL 实际画面更新可能只有几 fps；演示录制固定请求 30 fps，编码后时长约 38 s。可用 `chrome://gpu` 确认 WebGL 为 Hardware accelerated。

详细的镜头章节、参数、自动化接口和排错见 [docs/VIDEO_PIPELINE.md](docs/VIDEO_PIPELINE.md)。

### 4. 批量转 STEP

```powershell
python sld-preview\batch_step.py `
  --src "D:\models" `
  --out "D:\models\STEP输出" `
  --work "D:\work\_step_batch" `
  --tools "<workspace>\tools" `
  --workers 3 --timeout 600
```

输出目录包含全部 STEP 文件、`_转换报告.csv`、`_转换进度.txt`；已存在的同名结果默认跳过。`SLDDRW` 不转换；企业透明加密文件（`%TSD-Header-###%`）脚本不会也不能绕过，需先在授权环境解密/另存。

## 常用 HTTP API（摘要）

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/scan` | 扫描当前目录，返回文件列表、类型、预览/加密状态 |
| GET | `/api/browse?path=` | 浏览本机文件夹（目录选择弹窗） |
| GET | `/api/status` | 引擎状态（sldprt-export / OpenSW / sld2step / gltfpack / node）与当前 base |
| GET | `/api/info?rel=` | 单文件信息（网格、尺寸、网格数、内嵌预览、加密状态等） |
| GET | `/api/mesh?rel=` | 原始显示网格（二进制，含统计头） |
| GET | `/api/glb?rel=` | 转换/读取并返回 GLB（带缓存） |
| GET | `/api/drawing?rel=` | SLDDRW → SVG/图纸列表 |
| GET | `/api/file` / `/api/preview` | 下载文件 / 内嵌预览 PNG |
| POST | `/api/assembly/export?format=glb\|stl\|step\|json\|webm\|mp4` | 装配导出、布局保存、录屏上传与 MP4 转码 |
| POST | `/api/set-dir` / `/api/reveal` / `/api/open` | 切换目录 / 资源管理器定位 / 本机程序打开 |

完整请求字段、缓存路径和路由实现见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 已知限制

- 仅支持本机 `127.0.0.1` 访问；文件读取被限制在当前 base 目录内（目录选择接口按用户操作浏览文件夹）。
- 企业透明加密的 SolidWorks 文件（文件头 `%TSD-Header-###%`）离线不可读，界面会标「已加密」；若同名目录下存在未加密旧版，弹窗可提示打开旧版；不提供解密绕过。
- 装配预览中的大装配可能只有部分显示网格；`/api/info` 会返回 `assembly.complete=false`，界面默认优先展示文件内嵌预览 PNG，并把 3D 标签标为「3D 模型（部分）」。
- STEP 预览把整个文件当单个 compound 网格显示，不展开内部装配树；首次转换超时 300 s；批量转换单文件超时默认 600 s。
- 装配台导出 STEP 仅支持单个 SLDPRT / STEP 零件；中文零件名在部分 CAD 查看器中可能显示为乱码（几何/层级正常）。
- `demo.js` 依赖 8 个零件坐标与演示光路参数，是原项目的演示脚本；复用前请核对模型文件和光路几何。图片/视频/模型文件因版权与体积未纳入仓库。

## 第三方组件与许可

- 本仓库由原作者整理发布；原始代码未附带统一的开源许可证，公开发布前请自行决定许可。
- `sldprt-export`（MIT）：<https://github.com/XRTC5/sldprt-export>
- `OpenSW`（AGPL-3.0）：<https://github.com/cehaho/OpenSW>
- `sld2step`（AGPL-3.0）：<https://github.com/dsandall/sld2step>
- `three.js`（MIT）及 examples（OrbitControls、TransformControls、GLTFLoader、GLTFExporter、STLExporter、meshopt decoder）：<https://github.com/mrdoob/three.js>
- Open CASCADE Technology（LGPL-2.1 with exception）、gltfpack / meshoptimizer（MIT）
- ffmpeg：由 `imageio-ffmpeg` 提供或放入 `tools/bin/ffmpeg.exe`，遵循其构建所带许可（导入 MP4 时使用 libx264）

详见 [NOTICE.md](NOTICE.md)。
