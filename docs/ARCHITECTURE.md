# 架构与接口

## 总览

```
┌──────────────────────────── 浏览器（仅本机 127.0.0.1） ────────────────────────────┐
│ index.html（目录/卡片/3D/图纸弹窗）  assembly.html（装配 + 演示入口）              │
│ demo.js（38 s 演示 + 录屏）          vendor/model-viewer.js、vendor/assembly.js     │
└───────────────────────────────────────┬────────────────────────────────────────────┘
                                        │ HTTP（JSON / 二进制）
                              server.py（ThreadingHTTPServer）
   ┌────────────────────┬───────────────────────┬─────────────────────┬──────────────┐
   │ 扫描/浏览/文件服务   │ 内嵌网格 & 预览图      │ OpenSW SLDDRW→SVG   │ sld2step 子进程 │
   │ scan_files/browse   │ sldprt_export（MIT）   │ drawing.py（AGPL）   │ GLB / STEP 导出 │
   └────────────────────┴───────────────────────┴─────────────────────┴──────────────┘
                                        │
                                  ffmpeg（上传视频转 MP4）
```

### 文件分工

| 文件 | 角色 | 要点 |
|---|---|---|
| `sld-preview/server.py` | 唯一后端 | 标准库 HTTP 服务、线程并发、路径受限的静态文件/API、调用引擎与缓存；`_find_tools_dir()` 定位 `tools/` |
| `sld-preview/index.html` | 预览台 | 目录选择、搜索筛选、卡片/表格、模型弹窗；内嵌 `model-viewer` 自定义元素渲染 GLB；通过 `/api/info` 驱动弹窗 Tab（3D、内嵌预览、图纸） |
| `sld-preview/assembly.html` | 装配工作台 | three.js 场景、OrbitControls、TransformControls、GLTFLoader；多选/导入、吸附/坐标输入、布局 JSON、GLB/STL/STEP 导出；挂载 `window.__assembly` 给演示/录屏使用 |
| `sld-preview/demo.js` | 演示 + 录屏 | 纯前端 IIFE，依赖 `window.__assembly` 暴露的场景、相机、渲染器和接口；在 1920×1080 的 2D Canvas 上合成动态 HUD；用 `MediaRecorder` 录 canvas，上传服务端转 MP4 |
| `sld-preview/batch_step.py` | 批量转 STEP | 命令行脚本，调用 `tools/venv312` + `tools/sld2step`；多进程/线程调度 + 工作目录 + CSV 报告 |
| `integrations/sld2step/step_glb.py` | STEP/STP → GLB | OpenCASCADE `STEPControl_Reader` 读入 compound，再交给 `sld2step.write_glb` 压缩成 glTF |
| `integrations/sld2step/assembly_step.py` | 摆放 → STEP AP214 | 逐零件调用 sld2step 的 Parasolid→B-rep，按位置/四元数/中心偏移变换后加入 XCAF 后再写 STEP |
| `integrations/assembly-entry.js` | 打包入口 | 把 three + 控件 + 导出器打成一个 IIFE，`global-name=AssemblyKit` |

## 目录与工具发现

`server.py` 启动时：

1. `APP_DIR = Path(__file__).parent`；
2. `_find_tools_dir()` 依次尝试：`SLD_PREVIEW_TOOLS` → `APP_DIR/engine` → `APP_DIR.parent/tools` → 开发工作区固定路径；
3. `_setup_paths()` 把 `TOOLS_DIR/vendor` 与 `TOOLS_DIR/OpenSW/src` 加入 `sys.path`；
4. `_venv_python()` 返回 `TOOLS_DIR/venv312/Scripts/python.exe`；
5. `_engine_status()` 返回 `sldprtExport/openSW/sld2step/gltfpack/node` 可用性，`/api/status` 输出。

转换依赖关系：

- **有显示网格的 SLDPRT / SLDASM**：直接用 `sldprt_export` 读文件内保存的三角网格，`/api/mesh` 以自定义二进制（顶点/索引，单位 mm）返回前端，无需转换。
- **无显示网格 / 需要精确打开**：`sld2step.py`（零件）或 `sldasm2step.py`（装配）带 `--glb --no-step` 输出 GLB，放进缓存。
- **STEP / STP**：`step_glb.py` 用 OpenCASCADE 读入后 `sld2step.write_glb` 输出 GLB。
- **SLDDRW**：`OpenSW` 的 `sldprt.drawing` 直接 import 并调用，结果是 SVG 与元数据（页数、图元数、尺寸等）。
- **装配 STEP 导出**：`assembly_step.py` 读取导出任务 JSON，输出 XCAF 装配 STEP（mm，AP214）。

## 扫描与文件模型

- `TYPE_MAP` 决定扩展名 → `kind`（`part/assembly/drawing/cad/mesh/image/pdf`）以及显示标签。
- `scan_files(BASE_DIR)` 递归遍历当前 base（跳过运行时/缓存目录，如 `sld-preview`、`_cache`、`_装配输出`、隐藏目录等），返回文件元数据、目录列表、统计与目录分组。
- 每个文件记录 `name/rel/folder/ext/kind/typeLabel/badge/size/mtime`；SolidWorks 文件额外检测是否为企业透明加密（读前 16 个字节是否等于 `%TSD-Header-###%`）→ `encrypted: true`。
- 加密文件的行为：
  - `/api/info` 返回 `kind: "encrypted"` 及 `alternate`（同名目录旧版）；
  - `/api/preview` 返回 204；
  - `/api/mesh`、`/api/glb`、`/api/drawing` 返回 422 + 可读错误，不送进开源引擎；
  - 前端在卡片标「已加密」，弹窗写明原因；若存在未加密旧版可一键跳转到旧版目录查看。

## HTTP 接口

前端使用到的接口如下（实现见 `server.py` 的 `do_GET` / `do_POST`，路径均相对于本地服务根）：

| 方法 | 路径 | 参数 / 请求体 | 说明 |
|---|---|---|---|
| GET | `/`、`/index.html` | — | 首页 |
| GET | `/assembly`、`/assembly.html` | — | 装配工作台 |
| GET | `/demo.js` | — | 演示/录屏脚本 |
| GET | `/vendor/<name>` | — | 离线 JS 包 |
| GET | `/api/status` | — | 引擎状态与 base |
| GET | `/api/scan` | — | 扫描当前 base |
| GET | `/api/browse?path=` | 目录 | 目录浏览（返回父级、子目录、快捷位置等） |
| GET | `/api/info?rel=` | 相对路径 | 模型/图纸/加密信息 |
| GET | `/api/mesh?rel=` | 相对路径 | 内嵌显示网格二进制 |
| GET | `/api/glb?rel=` | 相对路径 | GLB（缓存命中直接返回） |
| GET | `/api/drawing?rel=` | 相对路径 | 工程图元数据 / SVG（按 `sheet`） |
| GET | `/api/file?rel=` | 相对路径 | 原始文件下载/预览 |
| GET | `/api/preview?rel=` | 相对路径 | 内嵌缩略图 PNG |
| POST | `/api/assembly/export?format=&name=` | `multipart/form-data`（模型/布局/录制文件）或 JSON | 保存布局、导出 GLB/STL/STEP、上传录屏并转码 |
| POST | `/api/set-dir` | JSON `{path}` | 切换当前 base（会话内），清空扫描缓存 |
| POST | `/api/reveal` | JSON `{rel}` | 在资源管理器定位文件 |
| POST | `/api/open` | JSON `{rel}` | 用本机默认程序打开文件 |

> `/api/assembly/export` 的录制分支：浏览器上传 `webm`（或 `mp4`），服务端用 ffmpeg 转 H.264 MP4，文件放进 `<base>/_装配输出/`；导出和保存均生成不重名的文件名（`_2`, `_3` … 或时间戳）。

## 导出与 `_装配输出`

- 所有导出都写到当前 base 的 `_装配输出/` 目录（首次自动创建）；布局文件名为 `装配布局_YYYYMMDD_HHMMSS.json`，视频为 `产品演示_YYYYMMDD_HHMMSS.mp4` 或 `三维画面_*.mp4`。
- 布局 JSON：保存当前 base（`base`）、目录名（`baseName`）与 `parts` 列表（相对路径、名称、位置 mm、四元数、包围盒中心）。只记录摆位，不复制模型。
- 载入布局时，如果 `base` 和当前 base 不同：优先按 `base` 切换；没有 `base` 的旧布局按 `baseName` 在当前 base 的上级目录查找，找到后询问用户；用户取消则留在当前目录加载，缺失/加密零件会跳过并汇总提示。
- GLB/STL/STEP 导出由浏览器收集 scene 中可见/全部零件的位置、四元数、中心；上传给 `assembly_step.py` 时 file 路径相对于 base 传到后端。
- 装配导出是**展示/交换用途**的网格或 B-rep 装配，不含 SolidWorks 草图和特征约束；不会改写源 `.SLDPRT/.SLDASM`。

## 缓存

| 缓存 | 位置 | 说明 |
|---|---|---|
| GLB | `sld-preview/_cache/glb/` | 无显示网格模型、STEP/STP 的精确预览；键含绝对路径、mtime、size；文件旁边可有同名属性/报错文本 |
| SVG 图纸 | `sld-preview/_cache/drawing/` | 每张图纸的 SVG 与 metadata（页数、图元数、宽度、高度）|
| B-rep | `sld-preview/_cache/brep/` | sld2step 内部缓存（默认在 tools/sld2step 一侧也可能有 B-rep 临时缓存）|

缓存不依赖浏览器存储；删除 `_cache` 即可强制重新生成，不影响原始模型文件。服务端用锁避免同一缓存键并发重复转换。

## 前端要点

### 预览台（index.html）

- 顶部头部显示目录与统计（文件总数、零件、装配体、工程图、占用空间）；右上「选择目录」/「重新扫描」。
- 工具栏：搜索框、排序（名称/大小/修改时间）、卡片/列表切换；类型筛选与目录筛选。
- 卡片内显示类型 badge、缩略图（若有内嵌 PNG 则用 `/api/preview`）、名称、目录、大小、日期；点击进入弹窗。
- 弹窗右侧是文件详情（路径、大小、修改时间、网格数、包围盒、特征/组件、加密状态、解析引擎等）；左侧根据文件类型是：
  - 3D：`<model-viewer>`（读取 `/api/glb`；如无网格则现场转换）；支持适应视图、线框、全屏；无网格/慢转换时显示进度，失败显示后端错误。
  - 图纸：SVG 容器，图纸 Tab 切换、新标签页、全屏；
  - 内嵌预览图：PNG 展示。
- 对装配体信息里 `complete: false` 且存在内嵌预览的，默认打开「内嵌预览」并标注「3D 模型（部分）」，避免用户误以为缺失组件是渲染错误。

### 装配工作台（assembly.html）

- 场景：`THREE.Scene` + 透视相机（FOV 42）+ ACES 色调映射、环境灯光、网格地面、坐标轴；OrbitControls（左键旋转/滚轮缩放/右键平移）；TransformControls 负责选中物体的移动/旋转（W/E 切换，吸附 1 mm）。
- 添加模型：弹出目录选择，只列当前 base 中的模型（可导入未加密 `kind=model` 项），允许多选；`addFiles` 用 2 个并发 worker 依次加载：
  - `info.savedMesh=true` → `/api/mesh` 自定义二进制 → BufferGeometry；
  - 否则 → `/api/glb`（如果是 STEP，由后端用 OpenCASCADE 转 GLB 并缓存）；
  - `info.kind !== "model"`（如加密/工程图）或加载失败会标红并跳过。
- 每个零件包一层 `root`（位置/旋转）和居中后的 `inner`；`mesh.userData` 记录来源；给每个条目分配固定调色板颜色（GLB 的材质统一处理，便于统一外观）。
- 选中后显示包围盒辅助线（selBox），左侧面板可输入位置（mm）、旋转角（°），按钮：底部贴地、移到原点、旋转归零、聚焦、隐藏、移除。
- 布局保存/载入：`FileReader` 读取 JSON → 比较 base → `set-dir` → 重建条目；导出时通过 `fetch('/api/assembly/export?...', {method:'POST'})` 上传 Blob/JSON；结果 toast 显示路径并保留「在资源管理器中显示」「复制路径」按钮。
- 调试/自动化接口：`window.__assembly` 暴露 `state`、`addFiles`、`addRel(rel,name)`、`select/deselect/remove`、`exportGlb/exportStl/exportStep(name)`、`snapshot()`、`ctx`（THREE、scene、camera、renderer、viewport、orbit、transform、selBox、grid、axes、clearAll、refreshScan、fitAll、resizeRenderer、showExportResult/showToast/showStatus 等）。`demo.js` 依赖这些接口读取场景和图元。

## 错误处理与安全

- 所有 `rel` 路径经 `safe_join()` 限制在当前 base 内，禁止 `..` 越界；静态 `/vendor/<name>` 只允许文件名不含斜杠/点开头。
- 服务绑定 `127.0.0.1`，没有认证；它是本机工具，不要暴露到公网。目录浏览接口能列出本机目录，仅用于本机选择模型目录。
- 子进程转换有超时与进程树清理（Windows 上用 `taskkill /T /F`），失败时把 stderr 最后若干行作为错误文本返回。
- 不支持企业透明加密（TSD）文件的解密；检测到 `%TSD-Header-###%` 即拒绝转换并提示在授权环境另存。
- 通过 `--open` 用系统默认浏览器打开页面；`/api/reveal` / `/api/open` 仅对当前 base 内的文件可用。

## 可扩展点

- 接入新文件类型：`TYPE_MAP` 添加扩展名与 kind；在 `_model_info/_drawing_info/_simple_info` 分支补充元数据；前端加展示逻辑。
- 新演示主题：复制 `demo.js` 或修改 `DEMO_LAYOUT` / `CAM` / `CHAPTERS` / 光路坐标；录制和 HUD 合成与具体文件名解耦（通过 `__assembly` 添加所需模型）。
- 新转换器：在 `tools/` 放独立脚本，通过 `/api/assembly/export` 的 format 分支或新 API 注入；缓存键仍建议包含绝对路径+mtime+size。
