# 第三方组件与使用说明

本仓库的 `sld-preview/`、`integrations/` 与 `docs/` 为项目自有整理代码；发布时**未附带统一开源许可证**，默认保留全部权利。如需公开仓库，请先确认公司/客户保密要求并为自有代码选择合适许可证。

## 运行依赖（不随仓库分发）

| 组件 | 用途 | 许可证 / 链接 |
|---|---|---|
| sldprt-export | 解析 SLDPRT/SLDASM 容器、内嵌显示网格与 PNG | MIT · <https://github.com/XRTC5/sldprt-export> |
| OpenSW | SLDDRW → SVG 矢量工程图 | AGPL-3.0 · <https://github.com/cehaho/OpenSW> |
| sld2step | 无网格 SLDPRT/SLDASM → GLB（OpenCASCADE），装配 STEP 生成底层库 | AGPL-3.0 · <https://github.com/dsandall/sld2step> |
| Open CASCADE Technology | STEP/B-rep/网格 tessellation | LGPL-2.1 with exception · <https://dev.opencascade.org> |
| sldprt2xt | SolidWorks Parasolid 读取 | AGPL-3.0（以 PyPI / sld2step 依赖作者说明为准） |
| gltfpack / meshoptimizer | GLB 压缩 | MIT · <https://github.com/zeux/meshoptimizer> |
| Node.js | 运行 gltfpack、esbuild | MIT · <https://nodejs.org> |
| FFmpeg（imageio-ffmpeg 或自备） | 录屏 WebM → MP4（libx264，H.264） | LGPL/GPL，取决于 ffmpeg 构建；项目自身不包含 ffmpeg 二进制 |

安装方式见 [docs/SETUP.md](docs/SETUP.md)。sld2step / OpenSW 均从其官方仓库独立获取，不由本仓库再分发。

## 随仓库/前端分发的打包文件

`sld-preview/vendor/model-viewer.js` 与 `sld-preview/vendor/assembly.js` 是离线打包的浏览器端 JavaScript，内含：

- **three.js 0.180.0**（MIT License，Copyright © 2010-2025 three.js authors）：<https://github.com/mrdoob/three.js>
  - examples 模块：`OrbitControls`、`TransformControls`、`GLTFLoader`、`GLTFExporter`、`STLExporter`、`meshopt_decoder`
- **meshoptimizer / meshopt decoder**（MIT License）
- `sld-preview/vendor/model-viewer.js` 为 three.js + GLTFLoader + meshopt 解码器的离线打包封装（文件内标注 Copyright 2010-2025 Three.js Authors）；不包含 `@google/model-viewer` 组件。

重新打包 `assembly.js` 的入口与依赖见 `integrations/assembly-entry.js` 和 `integrations/package.json`。第三方许可文本请从上述项目获取。

## 演示脚本与内容

- `sld-preview/demo.js` 中的 5 章演示、HUD、光路特效、镜头与录屏逻辑为本项目编写。
- `demo.js` 的 `DEMO_LAYOUT`、光路坐标与面板文案面向某型激光功率检测模块演示场景，包含原项目的零件文件名/位号命名；复用或公开发布前请根据你的项目替换这些名称、坐标与图示，或确认已获授权。
- 仓库**不包含**任何 SolidWorks 模型（`.SLDPRT/.SLDASM/.SLDDRW`）、STEP/GLB 导出、参考视频、PPT 或客户工程图；`_cache` 与 `_装配输出` 也被 `.gitignore` 排除。
- 企业透明加密文件（文件头 `%TSD-Header-###%`）不作为可预览对象；本项目不包含任何解密手段。

## 安全与数据

- `server.py` 只监听 `127.0.0.1`，没有登录认证和 TLS；它是本机个人/团队内部工具，不要直接暴露到公网。
- 目录浏览/切换接口可按本机用户权限访问本机文件夹（供选择模型目录），请只在可信本机环境使用。
- 所有模型转换均在本机执行；除用户主动上传到本机 HTTP 服务外，不上传云端。录屏上传也是发送给本机服务。

## 引用与致谢

- sld2step 作者整理的 SolidWorks Parasolid 读取与 OpenCASCADE 转换实现及其 `CLAUDE.md` 中的硬坑记录（锥面参数轴符号、ShapeFix 整 shape 修复、边方向等）为本项目使用的外部依赖提供重要参考。
- OpenSW 提供纯 Python 的 SLDDRW 矢量解析。
- three.js / meshoptimizer / ffmpeg 社区提供前端渲染与视频转码基础。
