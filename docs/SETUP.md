# 环境安装（Windows 实测）

本项目在 Windows 10/11 x64 上开发验证：系统 Python 3.14、外部转换 venv Python 3.12、Node 24、Chrome 159（需开启硬件加速）。Linux/macOS 可参考使用，但 `server.py` 查找 `tools/venv312/Scripts/python.exe`、`api/reveal` 等为 Windows 路径习惯，需要自行改路径。

## 1. 推荐目录布局

```
<workspace>/
├─ sld-preview-studio/          本仓库
├─ sld-preview/                 运行目录（可把仓库里的 sld-preview/ 复制出来，或直接在仓库里运行）
└─ tools/
   ├─ vendor/sldprt_export/     sldprt-export 的 src/sldprt 复制并重命名
   ├─ OpenSW/                   git clone cehaho/OpenSW
   ├─ sld2step/                 git clone dsandall/sld2step + npm ci + 本项目集成脚本
   ├─ venv312/                  sld2step 专用 Python 3.12 venv
   └─ bin/ffmpeg.exe            可选；否则回退 imageio-ffmpeg 或 PATH
```

`server.py` 通过 `_find_tools_dir()` 按以下顺序寻找 `tools`：

1. 环境变量 `SLD_PREVIEW_TOOLS`；
2. `<server.py 所在目录>/engine`；
3. `<server.py 所在目录>/../tools`；
4. 本机开发工作区的 `tools` 路径。

也可以把 `tools` 目录改名为 `engine` 放在 `sld-preview/` 内。最省事的方式是设置：

```powershell
$env:SLD_PREVIEW_TOOLS = "D:\cad\tools"
```

## 2. 系统 Python 依赖

`server.py` 本身主要用标准库；读取 SolidWorks 内嵌预览会用 Pillow，可选 `imageio-ffmpeg` 提供 ffmpeg：

```powershell
python -m pip install pillow olefile imageio-ffmpeg
```

`sldprt_export` 与 OpenSW 的读取代码可直接从源码目录加载，无需 pip 安装到系统环境。

## 3. sldprt-export（MIT）

- 仓库：<https://github.com/XRTC5/sldprt-export>
- 作用：读取 SLDPRT/SLDASM 容器、内嵌显示网格（`savedmesh`）、内嵌 PNG 等。

```powershell
git clone https://github.com/XRTC5/sldprt-export.git tools\sldprt-export
New-Item -ItemType Directory -Force tools\vendor | Out-Null
Copy-Item -Recurse -Force tools\sldprt-export\src\sldprt tools\vendor\sldprt_export
```

要求 `tools/vendor/sldprt_export/__init__.py`（或同名包文件）存在。`server.py` 会把 `tools/vendor` 和 `tools/OpenSW/src` 加入 `sys.path`。

## 4. OpenSW（AGPL-3.0）

- 仓库：<https://github.com/cehaho/OpenSW>
- 作用：把 `.SLDDRW` 工程图转成 SVG 矢量图；`server.py` 只调用其 `src/sldprt/drawing.py`，不需要启动 OpenSW 自己的服务。

```powershell
git clone https://github.com/cehaho/OpenSW.git tools\OpenSW
```

## 5. sld2step（AGPL-3.0）+ 集成脚本

- 仓库：<https://github.com/dsandall/sld2step>
- 作用：把无显示网格的 SLDPRT/SLDASM、以及 STEP/STP 转为 GLB，或把零件摆成 XCAF 装配 STEP。
- 依赖：`requirements.txt` 中 `sldprt2xt==1.2.0`、`cadquery-ocp-novtk>=7.9.3,<7.10`；`npm ci` 安装 `gltfpack` 等 Node 包。

```powershell
git clone https://github.com/dsandall/sld2step.git tools\sld2step
Push-Location tools\sld2step
npm ci --no-fund --no-audit

# server.py 固定查找 tools/venv312（Windows 下是 Scripts\python.exe）
python -m venv ..\venv312
..\venv312\Scripts\python.exe -m pip install -r requirements.txt

# 复制本仓库的桥接脚本和 Windows 补丁
Copy-Item <仓库>\integrations\sld2step\step_glb.py .
Copy-Item <仓库>\integrations\sld2step\assembly_step.py .
git apply <仓库>\integrations\sld2step\sld2glb-windows.patch

Pop-Location
```

说明：

- `sld2glb-windows.patch` 修正 Windows 下 `node_modules/.bin/gltfpack` 是 POSIX shim 无法直接 `CreateProcess` 的问题：改为 `node node_modules/gltfpack/cli.js`。
- `step_glb.py`：程序入口 `read_step_shape() → OCP.STEPControl.STEPControl_Reader`，再调用 `sld2step.write_glb([shape], out, name, budget_mb)`；整个 STEP 作为一个 compound 网格。
- `assembly_step.py`：读取工作台提交的 parts JSON（`file/name/position[mm]/quaternion[x,y,z,w]/center[mm]`），逐个用 `sld2step` 读取并转 B-rep，经 `gp_Trsf` 按四元数+平移变换后加入 XCAF 文档，最后用 `STEPCAFControl_Writer` 写 AP214 STEP（mm）。
- 父仓库上游的 `setup.sh` 里还有 `sldprt2xt` 的 `legal_owners` 补丁（SolidWorks 2025 文件）；如果转换时报尺寸/owner 相关错误，请按上游 README 执行其 patch，或改用上游 `setup.sh` 建出的 `.venv` 并把 `tools/venv312` 指向它。

## 6. ffmpeg 与录屏依赖

- 演示/工作台录屏由浏览器 `MediaRecorder` 生成 WebM（演示画布优先 VP9；WebGL 画布回退 VP8），上传后服务端转成 MP4：`libx264 -preset veryfast -crf 22 -pix_fmt yuv420p -r 30 -movflags +faststart`。
- 服务端按以下顺序找 ffmpeg：`tools/bin/ffmpeg.exe` → `sld-preview/bin/ffmpeg.exe` → `系统 Python 同目录 ffmpeg.exe` → `imageio_ffmpeg.get_ffmpeg_exe()` → `PATH`。
- 由于 ffmpeg 在中文/桌面路径直接写出文件可能 `Permission denied`，服务端先把 MP4 写到 `tools/../.sld-preview-tmp/` 再复制到 `_装配输出`；保留该临时目录写权限。
- 浏览器建议 Chrome/Edge 最新版，并在 `chrome://gpu` 确认 **WebGL: Hardware accelerated**。软件渲染下 WebGL 每帧变化极少，录制会卡顿或编码帧率虚高。

## 7. 重新打包 vendor/assembly.js（可选）

仓库已带预编译的 `sld-preview/vendor/assembly.js`（three 0.180.0 + OrbitControls + TransformControls + GLTFLoader + MeshoptDecoder + GLTFExporter + STLExporter）。修改前端依赖后重新打包：

```powershell
Push-Location integrations
npm install
npm run build:assembly
Pop-Location
```

`sld-preview/vendor/model-viewer.js` 为另一份离线打包（three.js + GLTFLoader + meshopt），未包含在 integrations 的构建脚本中；仅当你要升级模型查看器时再替换。

## 8. 启动与自检

```powershell
# 指定任意本机模型目录
python sld-preview\server.py "D:\models" --port 8765 --open
```

服务只监听 `127.0.0.1`。打开 `http://127.0.0.1:8765/api/status`，应看到：

```json
{
  "engines": {
    "sldprtExport": true,
    "openSW": true,
    "sld2step": true,
    "gltfpack": true,
    "node": "C:\\Program Files\\nodejs\\node.exe"
  },
  "sld2stepReady": true,
  "base": "D:\\models"
}
```

如果缺少引擎：`/api/status` 对应项为 false；界面转换时会返回中文错误信息。

## 9. 常见问题

| 现象 | 排查 |
|---|---|
| 首页只能看到文件，3D 预览提示缺 sldprt-export/OpenSW | 检查 `tools/vendor/sldprt_export` 与 `tools/OpenSW/src/sldprt/drawing.py` 是否存在；设置 `SLD_PREVIEW_TOOLS` |
| 无网格模型/STEP 转换失败 | 检查 `tools/venv312`、`tools/sld2step/node_modules/gltfpack/cli.js`、`node`；Windows 下确认已应用 `sld2glb-windows.patch` |
| Linux 下找不到 venv | `server.py` 的 `_venv_python()` 当前硬编码 `Scripts/python.exe`，改成 `bin/python` 或建符号链接 |
| 浏览器里模型加载很慢 | 第一次会转 GLB 并缓存到 `sld-preview/_cache/glb/`；大装配在界面显示转换中，超时 240 s（STEP 预览 300 s） |
| 录出的视频卡顿/帧率低 | 开启 Chrome 硬件加速；关闭其他占用 GPU/CPU 的页面；录屏前等模型和缓存加载完成 |
| 录屏导出提示"导出内容为空" | WebGL 画布或 MediaRecorder 代码不支持，工作台会自动用 VP8-first；请用 Chrome/Edge 最新版，录屏至少 2–4 s |
| `%TSD-Header-###%` 开头的文件打不开 | 这是企业透明加密密文，无法离线解析；需在授权环境用 SolidWorks 打开并另存未加密文件 |
| STEP 导出遇到 SLDASM 返回 422 | 装配台 STEP 导出只支持单个 SLDPRT 或 STEP 零件；SLDASM 请导出 GLB/STL，或先将装配拆成零件 |
