# 产品演示视频流水线

`demo.js` 把一次产品演示做成**可重复的脚本化时间线**：固定 38 s、1920×1080、30 fps，镜头、模型透明度、光路光束、HUD 面板和录制全部在浏览器里完成，服务端只负责把录下的 WebM 转成兼容 PPT 的 MP4。

## 1. 成片规格

| 项 | 值 |
|---|---|
| 分辨率 | 1920 × 1080（16:9） |
| 帧率（标称/输出） | 30 fps（`FPS = 30`，演示合成与录制均固定） |
| 时长 | 38.0 s（`DURATION = 38.0`） |
| 编码 | H.264 High、yuv420p、MP4、`+faststart`（服务端 ffmpeg 转出） |
| 音频 | 无（`-an`） |
| 录制方式 | `canvas.captureStream(30)` → `MediaRecorder(webm)` → 上传 → ffmpeg |
| 建议浏览器 | Chrome / Edge 最新版，开启硬件加速 |
| HUD 风格 | 深蓝背景 + 青/橙色光路 + 右侧深色玻璃拟态面板 + 标注气泡；无顶部常驻标题栏和时间轴（可按需从 `demo.js` 恢复对应 draw 调用） |

## 2. 五章结构与时间线

| 时间（s） | 章节 | 画面 | 右侧面板 |
|---|---|---|---|
| 0 – 4.5 | 开场 | 模型全景缓慢推近，黑淡入；无标题大字（片头/片尾文字已按需求删除） | 无 |
| 4.5 – 9.5 | 01 激光入射 `LASER INPUT` | 沿 +X 方向看底座入射窗口，红色激光从右向左（世界坐标 +X→−X）水平射入 | 隐藏（按钮/说明由标注气泡承担） |
| 9.5 – 15.5 | 02 45° 分光 `BEAM SPLIT` | 外壳透明剖视；光束在 45° 镜面处分成 **1% 细反射束**（向上）与 **99% 粗透射束**（沿 X 继续）；主光路带移动光斑 | 45° 分光示意（X 轴入射、垂直反射、45° 镜面、1% 反射与 99% 透射箭头） |
| 15.5 – 23.5 | 03 匀化整形 `BEAM SHAPING` | 透明外壳内两片同轴 DGUV10-120 匀化片被 1% 反射取样光照亮，展示光斑整形；99% 透射束仍贯穿 | 入射高斯光斑 → 反射后平顶光斑；光强分布曲线（高斯 vs 平顶）；文字说明「两片 DGUV10-120 匀化片」 |
| 23.5 – 30.0 | 04 实时监测 `REAL-TIME PD` | 镜头升至顶部功率检测模块；取样光从 PD 窗口垂直入射，PD 处强光斑；面板右上示意图为运放三角形 | **三角形运算放大器**（反相输入带 `−`、同相输入接地、反馈电阻 `RF`、输出 `电信号 OUT`，标「光信号 IN」「运放」）；下方实时采样波形；文字「光电探测 → 电信号转换」 |
| 30.0 – 33.6 | 05 装配全景 `FULL ASSEMBLY` | 8 个核心零件完整装配 + 透明剖视 + 光路叠加，镜头拉远收尾 | **无面板**（按要求删除；保留场景/镜头） |
| 33.6 – 38.0 | 收尾 | 模型缓慢淡出/黑场，无结尾大字 | 无 |

章节配置位于 `demo.js` 的 `CHAPTERS`：`{ n, key, cn, en, t0, t1, sub }`；所有淡入淡出、章节面板、标注按时间 `t` 计算。

## 3. 光路几何（修改前必看）

演示中的坐标单位 mm，世界坐标约定 **Y 向上、X 为入射水平轴、Z 为景深**。

| 常量 | 值 | 说明 |
|---|---|---|
| `SOURCE` | `[-62, 31, 0]` | 入射光起点，沿 **+X** 方向进入（从右向左穿过底座窗口） |
| `MIRROR` | `[1, 31, 0]` | X 轴中心线与垂直光轴 `x=1,z=0` 的 45° 反射交点 |
| `MIRROR_SURFACE` | `[0.51, 30.51, 0]` | 镜面中心；镜面平面内法线为 `(-0.707, 0.707, 0)`（45°），演示布局对镜片沿法线作了小幅平移以对准入射孔中心线 |
| 入射窗口中心线 | `y=31, z=0` | 光轴必须经过底座入射孔中心 |
| `PLATE_MID` | `[1, 77.5, 0]` | 两片匀化片中心区域（布局里片高位置 y=84 和 y=71），轴线 `x=1,z=0` |
| `PD_POINT` | `[1, 102, 0]` | 顶部探测器受光点 |

**自洽规则（改动后必须同时满足）**

1. 入射光起点到窗口、直到镜面交点，方向始终为 +X，且 `(y,z) = (31,0)`；
2. 反射光沿 +Y，轴线为 `x=1,z=0`，依次穿过两片匀化片中心和 PD 受光点；
3. 两片匀化片几何中心在 `x=1,z=0`，绕 X 轴按 90°（四元数 `[0.70710678, 0, 0, 0.70710678]`）摆放；
4. 分光比为 **1% 反射 / 99% 透射**：反射取样光用 `vBeam` 细束（画面上更细、较暗，进匀化/PD 路径）；透射主光用 `tBeam` 粗亮束，沿 +X 贯穿分光镜并继续向右（`SOURCE` 反向 / 从镜面到 `+35` 方向），带 `pulseT` 沿传播方向移动的光斑；
5. 注意布局 JSON 若来自旧版本装配台，其中镜片/镜架的基准位置可能与本演示的校准坐标不同，照搬会造成同心度偏差；改布局后需同步 `DEMO_LAYOUT` 并重查轴线。

## 4. 演示用的 8 个零件

`demo.js` 顶部 `DEMO_LAYOUT` 定义了演示固定的 8 个零件（每个含 `name / rel / position / quaternion`）。角色从下到上：

| 数量 | 角色 | 备注 |
|---|---|---|
| 1 | 装配基座（`装配.SLDASM`） | 剖视时做透明外壳，保留边框/轮廓；包含竖直光轴与 45° 镜室 |
| 1 | 匀化衰减主体 | 位于基座上方，内部容纳两片匀化片 |
| 1 | 功率检测模块（顶部装配） | 顶部螺纹接口与内部探测器；第 04 章主角 |
| 1 | 采样镜片镜架 | 支撑 45° 分光片；剖视中保持局部可见/半透明 |
| 1 | 采样镜片装配 | 45° 分光镜片本体（沿用校准后的位置 `[-0.91, 31.91, 0]`） |
| 2 | DGUV10-120 匀化片 | 位于 `y=84` 与 `y=71`，同轴、同朝向 |
| 1 | 散热片连接件 | 装配布局新增件，位置 `[12, 26, 0]` |

模型来源须放在当前 base（演示中为模型目录，文件名沿用 `DEMO_LAYOUT.rel`）。第一次进入演示前若 SLDPRT/SLDASM 无内嵌显示网格，会现场调用 sld2step 转换（大装配可能耗时几十秒），结果缓存到 `_cache/glb`，后续秒开。装配台存储的布局里保存的是另外的摆放（可不同于演示坐标）；演示进入时会重置为 `DEMO_LAYOUT` 的 8 个零件，退出后不恢复旧场景。

## 5. 渲染合成原理

`demo.js` 是一个立即执行函数，在 `/assembly.html` 加载后初始化：

1. 等待 `window.__assembly.ctx` 出现，拿到工作台的 `THREE、scene、camera、renderer、orbit、transform、selBox` 等；
2. 创建一个屏幕居中的 1920×1080 2D `<canvas>`（CSS 等比缩放），上下文 `ctx2d`；
3. `drawFrame(t)` 的固定顺序：
   - `drawBackdrop(ctx, t)`：暗色径向渐变 + 网格地平线 + 环形光晕；
   - `applyCamera(t)`：按 `CAM` 关键帧对相机位置 `p`、观察点 `l`、视野 `f` 插值（`smooth`/`smoother` 缓动），并设置工作台相机；
   - `updateParts(t)`：按章节调整 `entry.root` 的透明度/材质（剖视时外壳透明化、内部件/光路件高亮），隐藏不需要的装配；
   - `updateFx(t)`：更新激光光束（1% `vBeam` 细束、99% `tBeam` 粗束、`pulseT` 移动光斑）、镜面/匀化片/PD 发光 sprites、粒子等；
   - `C.renderer.render(C.scene, C.camera)` 然后 `ctx.drawImage(renderer.domElement, 0, 0, 1920, 1080)` 把 WebGL 画面贴到 2D 画布；
   - `drawAtmosphere`、`drawChapterPanel`、`drawCallouts`、`drawGrain` 叠加上去；
   - 黑场淡入（0–1 s）与淡出（37.25–38 s）。
4. 每帧通过 `requestAnimationFrame` 驱动；播放时间由墙体时钟映射到 `S.time`，暂停/跳转用 `seek(t)`；
5. 面板中所有文字用 Canvas 2D 绘制（`Microsoft YaHei` 为主、`Bahnschrift` 数字/大写、`Consolas` 等宽）；矢量图形不依赖 DOM，因此录制画布是纯净的。

`CHAPTERS` 的 t0/t1 控制章节面板淡入淡出与标注是否可见；第 05 章 `key === 'all'` 在 `drawChapterPanel` 中提前返回，所以没有右侧面板。

## 6. 录制流程

### 6.1 演示画布录制（推荐，成片用）

1. 启动 `server.py` 并打开装配工作台 `/assembly.html`；点击 **▶ 产品演示**（或调用 `__demo.enter()`）。首次进入会确认「重置装配台为演示用 8 个零件」；8 个模型加载完成后自动播放。
2. 演示顶部工具条的 **● 开始录制**（或 `__demo.record()`）：开始从当前时间录制到 38 s 结束（可中途点「停止并保存」提前结束，或 `__demo.pause()` 暂停再 `record()` 控制起点）。
3. 录制使用 `S.canvas.captureStream(30)`；MediaRecorder 按浏览器支持优先选 `video/webm;codecs=vp9`，再 `vp8`、`video/webm`。每 250 ms 收一块数据到 `R.demo.chunks`。
4. 停止时 `new Blob(chunks, {type: mime.split(';')[0]})`，通过 `FormData` 上传到：

   ```
   POST /api/assembly/export?format=webm&name=演示视频
   ```

5. 服务端保存 `_装配输出/演示视频_<时间戳>.webm` 后调用 ffmpeg：

   ```
   ffmpeg -y -i input.webm -an -c:v libx264 -preset veryfast -crf 22 \
          -pix_fmt yuv420p -r 30 -movflags +faststart tmp_out.mp4
   ```

   再复制为 `_装配输出/产品演示_YYYYMMDD_HHMMSS.mp4`，删除临时 WebM。
6. 服务端返回 JSON（`ok/name/path/rel/bytes`），界面底部显示导出路径并提供「在资源管理器中显示」「复制路径」。

**实测**：GPU 硬件加速的 Chrome 下 38 s 演示输出 1920×1080、H.264、30 fps、约 37.9 s、9 MB 左右；用 ffmpeg 抽相邻帧算像素差，12 s 附近逐帧差约 1.0（变化连续，非重复帧）。

### 6.2 装配工作台录屏（不局限于演示脚本）

顶部 **● 录屏**：

| 模式 | 来源 | 用途 |
|---|---|---|
| 录三维画面 | `renderer.domElement.captureStream(30)` | 只录当前工作台 3D 视图（不带左侧面板/按钮），适合自己手动摆件讲解 |
| 整页录屏 | `navigator.mediaDevices.getDisplayMedia(...)` | 浏览器弹出共享选择器，选当前标签页/窗口/屏幕，带操作界面，适合教程/演示操作 |

- WebGL 画布在 Chrome/ANGLE 下 **VP9 可能生成 0 字节**；`startWorkbenchRecording` 使用 `vp8-first`（`video/webm;codecs=vp8` 优先，其次 mp4/vp9），若仍为空则提示「录屏内容为空（浏览器的视频编码器没有产生画面），请重试或换用 Chrome/Edge 最新版」。
- 建议至少录制 **2–4 s**，过短（如 1.5 s 内）Chrome 可能还没有提交关键帧，导致空数据。
- 服务端转换和保存路径与演示相同，文件名前缀为 `三维画面_` / `屏幕录制_`。

### 6.3 帧率保证

| 要点 | 原因 / 检查 |
|---|---|
| 使用 GPU 加速的 Chrome/Edge | 软件渲染（SwiftShader）下 WebGL 每帧场景几乎不变，编码器会把少量新帧重复成 30 fps 的「假 30 帧」，看起来卡顿/抽帧 |
| 检查 `chrome://gpu` | 确认 WebGL 为 Hardware accelerated；Windows 可用 ANGLE (D3D11) 或桌面 GL |
| 等模型与缓存就绪再录 | 首次进入演示时 8 个模型可能要转换；模型加载/转换期间会掉帧 |
| 录制时减少其他重负载 | 避免并行跑批量 STEP/OCR/多个浏览器窗口；关注任务管理器 CPU/内存 |
| 验证成片 | `ffmpeg -hide_banner -i out.mp4` 看 `Duration`、`30 fps`、`h264 (High)`、`1920x1080`；抽相邻帧比差，不能长时间完全相同 |
| 浏览器对 MP4 录制支持不稳定 | 不要在浏览器里直接选 MP4 录演示；统一录 WebM 再由服务端 ffmpeg 转 MP4，时间轴与 faststart 更可靠 |

## 7. 自动化接口

演示状态挂在 `window.__demo`，用于手工调试或自动化录屏：

| 成员 | 说明 |
|---|---|
| `isActive()` | 是否处于演示模式 |
| `enter(opts)` | 进入演示并加载 `DEMO_LAYOUT` 零件（异步）；`opts` 可传 `{skipConfirm}` 等开关 |
| `exit()` | 退出演示，恢复工作台 |
| `play()` / `pause()` | 播放/暂停演示时间线 |
| `seek(t)` | 跳到时间 t 秒并立即重绘一帧（暂停状态） |
| `getState()` | `{ active, time, playing, recording, wbRecording, duration }` |
| `record()` | 开始录制演示画布（从当前时间到结尾；返回 Promise/状态） |
| `startWorkbenchRecording(mode)` / `stopWorkbenchRecording()` | 工作台录屏；mode 为 `canvas` 或 `screen` |
| `timeline` / `chapters` | 相机关键帧、章节配置只读副本 |
| `_S` / `_R` | 内部状态与记录器（调试用，不要依赖其结构） |

`window.__assembly` 同样暴露 `addRel`、`select`、`exportGlb/Stl/Step`、`snapshot` 等；自动化示例（无头 Chrome/CDP 的测试脚手架）：

```js
// 页面内
await window.__demo.enter({ skipConfirm: true });
window.__demo.pause();
window.__demo.record();          // 录制开始
window.__demo.play();            // 从头播放 38 s
// 录制在时间线结束时自动停止并上传
await new Promise(r => setTimeout(r, 40000));
const state = window.__demo.getState();
```

若用无头 Chrome 自动录制：用带 GPU 的普通 Chrome (`--headless=new` + 硬件加速可用)，不要加 `--disable-gpu`。服务端需先启动，页面地址默认 `http://127.0.0.1:8765/assembly.html`。

## 8. 修改/复用指南

1. **换模型**：改 `DEMO_LAYOUT`（名称、相对路径、位置 mm、四元数；四元数为 `[x,y,z,w]`）。`name` 用于匹配 `A.state.entries`，保持唯一或按顺序匹配即可。
2. **换光路**：改 `SOURCE`、`MIRROR`、`MIRROR_SURFACE`、`PLATE_MID`、`PD_POINT` 以及 `updateFx()` 中光束起止坐标/Callout 位置。保持「入射沿 +X（y=31,z=0）→ 45° 镜 → 反射沿 +Y（x=1,z=0）→ 两片匀化片中心 → PD」的一致性。
3. **改章节**：`CHAPTERS` 的 `cn/en/sub` 与时间；面板和标注的文案分别在 `drawChapterPanel`（含 45° 分光示意、匀化光斑/曲线、运放三角形、采样波形）与 `drawCallouts`。
4. **改镜头**：`CAM` 数组 `{t, p:[x,y,z], l:[x,y,z], f:fov}`，用 `smooth`/`smoother` 缓动；保持 t 递增、首尾覆盖 0 与 38 s。
5. **改 HUD 元素**：如果恢复品牌/标题/时间轴，把 `drawTopBar`/`drawTimeline`/`drawIntro`/`drawOutro` 或章节标题调用重新加回 `drawFrame`；当前交付版本为了避免遮挡 3D，按用户要求**没有**这些文字。右侧面板和标注与 2D 合成绑定，不影响 WebGL。
6. **改颜色/材质**：`makeDemoPaint` / `updateFx` 中定义发光 sprite 与光束材质；透明剖视依靠修改材质 `transparent/opacity/depthWrite`，退出演示时恢复原材质。
7. **批量/自动出片**：调用 `__demo` API 或直接用脚本控制；生成 MP4 后如需多段拼接/转场，可在 ffmpeg 层做（浏览器内不处理音频）。

## 9. 常见问题排查

| 现象 | 原因/处理 |
|---|---|
| 录出的 MP4 卡顿、少于 30 个真实帧 | 浏览器未启用 GPU 或录制时机器重负载；按第 6.3 节检查 `chrome://gpu`、关闭软件渲染回退，录前等待模型转换完成 |
| MP4 时长异常（比预期短/长） | 浏览器原生 MP4 MediaRecorder 的时间戳不可靠；本项目已改为浏览器录 WebM → 服务端 ffmpeg 固定 `-r 30` 转 MP4 |
| 工作台「录三维画面」提示内容为空 | Chrome WebGL+VP9 会出现 0 字节输出；代码已用 VP8-first；录制需至少 2–4 s；仍失败可改用「整页录屏」或演示画布录制 |
| 演示停在「演示用模型准备中」 | 模型目录不在当前 base，或某个 SLDPRT/SLDASM 需要现场转换；等待加载完成；看终端 sld2step 日志和 `/api/status` |
| 面板/标注位置偏了 | 改了相机 `CAM` 或模型位置；各章节面板和标注坐标写死为 1920×1080 固定锚点，改镜头后需同步调整 `drawChapterPanel` / `drawCallouts` |
| 光束穿过匀化片但片心偏了 | `DEMO_LAYOUT` 里 DGUV10-120 的 x/z 没在 `1/0`，或旧布局覆盖；按第 3 节核对轴线 |
| 透射束看不到 | 只画了 `vBeam` 反射束或时间窗/透明度不对；检查 `updateFx` 里 `tBeam`/`pulseT` 的 `vis` 与 99% 透射含义（沿 X 继续传播） |
| 导出视频中文路径报 Permission denied | ffmpeg 子进程在中文/桌面路径写文件受限；由服务端先写 `.sld-preview-tmp` 再由 Python 复制；保持该目录可写 |
| 浏览器崩溃/内存上涨 | 38 s 录制每 250 ms 一块 WebM，内存占用随码率上升；录完自动释放；不要无限延长演示 |
