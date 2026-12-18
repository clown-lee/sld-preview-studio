/* sld-preview · 产品演示镜头 + 录屏
 * 在装配工作台里调用（依赖 window.__assembly）。演示画面合成在 1920×1080 的 2D 画布上：
 * 背景 + WebGL 模型实时画面 + 光路粒子特效 + 信息图 HUD。录屏直接录这张画布，确保 PPT 里清晰。
 */
(function () {
  'use strict';

  const W = 1920, H = 1080, DURATION = 38.0, FPS = 30;
  const DEMO_BASE = 'C:\\Users\\HUAWEI\\Desktop\\新建文件夹\\新版模型3D-2';
  const DEMO_LAYOUT = [
    { name: '装配.SLDASM', rel: '装配.SLDASM', position: [0, 31, 0], quaternion: [0, 0, 0, 1] },
    { name: '(A)LPDM02-01-07-V12 匀化衰减主体.SLDPRT', rel: '(A)LPDM02-01-07-V12 匀化衰减主体.SLDPRT', position: [1, 79, 0], quaternion: [0.70710678, 0, 0, 0.70710678] },
    { name: '功率检测部分3D.SLDASM', rel: '功率检测部分3D.SLDASM', position: [1, 126, 0], quaternion: [0.70710678, 0, 0, 0.70710678] },
    { name: '(A)LPDM02-01-06 采样镜片镜架.SLDPRT', rel: '(A)LPDM02-01-06 采样镜片镜架.SLDPRT', position: [1, 30, 0], quaternion: [0.27059805, 0.65328148, -0.27059805, 0.65328148] },
    // 为让水平入射光同时穿过基座入射孔中心 (y=31,z=0) 并与竖直光轴 x=1 的 45° 反射点重合，镜面位置沿法线微调 4.1mm
    { name: '采样镜片装配.SLDASM', rel: '采样镜片装配.SLDASM', position: [-0.91, 31.91, 0], quaternion: [0, 0, 0, 1] },
    { name: 'DGUV10-120.SLDPRT', rel: 'DGUV10-120.SLDPRT', position: [1, 84, 0], quaternion: [0.70710678, 0, 0, 0.70710678] },
    { name: 'DGUV10-120.SLDPRT', rel: 'DGUV10-120.SLDPRT', position: [1, 71, 0], quaternion: [0.70710678, 0, 0, 0.70710678] },
    // 装配布局_20261218_140832.json 新增的散热片连接件（位置/朝向按该布局）
    { name: '(A)LPDM02-01-03 散热片连接件.SLDPRT', rel: '(A)LPDM02-01-03 散热片连接件.SLDPRT', position: [12, 26, 0], quaternion: [0, 0, 0, 1] },
  ];

  // 光路坐标（与装配台里的零件布局一致，单位 mm）：
  // 采样镜片是 XY 平面内的 45° 镜面，法线约 (-0.707, 0.707, 0)，
  // 所以入射光沿 +X 方向水平射入，经镜面反射后沿 +Y 垂直向上；
  // 基座入射孔中心位于 (x=-30, y=31, z=0)，匀化片与探测器窗口都在 x=1, z=0 这条垂直光轴上。
  const MIRROR_SURFACE = [0.51, 30.51, 0];       // 45° 反射面中心（已微调，使入射孔中心线与竖直光轴在反射点相交）
  const MIRROR = [1, 31, 0];                     // 入射孔中心线与竖直光轴 x=1 的镜面反射交点
  const SOURCE = [-62, 31, 0];                   // 沿 +X 方向、与入射孔同轴的光源起点
  const PLATE_MID = [1, 77.5, 0];
  const PD_POINT = [1, 102, 0];

  const CAM = [
    { t: 0.0, p: [260, 175, -430], l: [1, 74, 0], f: 30 },
    { t: 4.3, p: [175, 130, -330], l: [1, 74, 0], f: 30 },
    { t: 5.6, p: [-74, 54, -160], l: [0, 31, 0], f: 31 },
    { t: 8.4, p: [-42, 52, -155], l: [0, 31, 0], f: 31 },
    { t: 9.6, p: [-8, 54, -168], l: [0, 31, 0], f: 32 },
    { t: 12.2, p: [84, 66, -178], l: [1, 33, 0], f: 33 },
    { t: 15.5, p: [86, 92, -175], l: [1, 52, 0], f: 34 },
    { t: 17.4, p: [-82, 84, -172], l: [1, 75, 0], f: 32 },
    { t: 20.6, p: [-102, 92, -146], l: [1, 82, 0], f: 30 },
    { t: 23.5, p: [-74, 112, -174], l: [1, 96, 0], f: 32 },
    { t: 26.2, p: [74, 128, -188], l: [1, 113, 0], f: 31 },
    { t: 29.9, p: [112, 136, -208], l: [1, 116, 0], f: 31 },
    { t: 33.6, p: [172, 132, -290], l: [1, 78, 0], f: 32 },
    { t: 38.0, p: [212, 140, -338], l: [1, 76, 0], f: 32 },
  ];
  const CAM_T = CAM.map((k) => k.t);

  const CHAPTERS = [
    { n: '01', key: 'in', cn: '激光入射', en: 'LASER INPUT', t0: 4.5, t1: 9.5, sub: '红色激光沿 X 轴从入射窗口水平进入检测模块' },
    { n: '02', key: 'split', cn: '45° 分光', en: 'BEAM SPLIT', t0: 9.5, t1: 15.5, sub: '1% 反射向上进入测量光路，99% 沿 X 轴透射继续' },
    { n: '03', key: 'shape', cn: '匀化整形', en: 'BEAM SHAPING', t0: 15.5, t1: 23.5, sub: '1% 反射取样光经两片匀化片整形为平顶光斑' },
    { n: '04', key: 'pd', cn: '实时监测', en: 'REAL-TIME PD', t0: 23.5, t1: 30.0, sub: '1% 反射取样光垂直入射探测器，转换为电信号实时监测' },
    { n: '05', key: 'all', cn: '装配全景', en: 'FULL ASSEMBLY', t0: 30.0, t1: 33.6, sub: '透明剖视与光路叠加，一览模块整体结构' },
  ];
  const CH_DURATION = 38.0;

  const FONT = '"Microsoft YaHei", "Segoe UI", "PingFang SC", sans-serif';
  const FONT_NUM = '"Bahnschrift", "Segoe UI", "Microsoft YaHei", sans-serif';
  const FONT_MONO = '"Consolas", "Cascadia Mono", monospace';

  let S = null, R = null; // state / recorder
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, u) => a + (b - a) * u;
  function smooth(a, b, t) { const u = clamp((t - a) / (b - a || 1e-6), 0, 1); return u * u * (3 - 2 * u); }
  function smoother(a, b, t) { const u = clamp((t - a) / (b - a || 1e-6), 0, 1); return u * u * u * (u * (u * 6 - 15) + 10); }
  function fadeIO(t, a, b, fi, fo) { if (t <= a || t >= b) return 0; return Math.min(smooth(a, a + fi, t), 1 - smooth(b - fo, b, t)); }
  function fmtTime(sec) { sec = Math.max(0, Math.round(sec)); return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0'); }
  function stamp() {
    const d = new Date(); const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  function normPath(p) { return String(p || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase(); }
  function fontStr(weight, size, family) { return `${weight} ${size}px ${family || FONT}`; }
  function tracked(ctx, text, x, y, spacing, align) {
    spacing = spacing == null ? 0 : spacing;
    let total = 0; for (const ch of text) total += ctx.measureText(ch).width + spacing; total = Math.max(0, total - spacing);
    let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
    for (const ch of text) { ctx.fillText(ch, cx, y); cx += ctx.measureText(ch).width + spacing; }
    return total;
  }
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  function hexA(hex, a) {
    const n = parseInt(hex.replace('#', ''), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  // ---------------------------------------------------------------- init & DOM
  function injectStyles() {
    if (document.getElementById('demoStyles')) return;
    const st = document.createElement('style'); st.id = 'demoStyles';
    st.textContent = `
      .demo-overlay{position:fixed;inset:0;z-index:9500;background:#02060c;display:flex;align-items:center;justify-content:center;color:#e8f2ff;font-family:${FONT.replace(/"/g, '"')};overflow:hidden}
      .demo-overlay.hidden{display:none}
      #demoCanvas{width:min(100vw,177.7778vh);height:min(56.25vw,100vh);display:block;background:#02060c;box-shadow:0 0 140px rgba(0,0,0,.85)}
      .demo-bar{position:absolute;top:12px;left:50%;transform:translateX(-50%);z-index:6;display:flex;align-items:center;gap:7px;padding:6px 9px;border-radius:999px;background:rgba(6,16,30,.64);border:1px solid rgba(120,190,255,.25);backdrop-filter:blur(10px)}
      .demo-pill{border:1px solid rgba(140,200,255,.3);background:rgba(20,40,66,.75);color:#dfeeff;border-radius:999px;padding:5px 11px;font-size:12.5px;cursor:pointer;font-family:${FONT.replace(/"/g, '"')};white-space:nowrap}
      .demo-pill:hover{background:rgba(36,70,110,.9)}
      .demo-pill.primary{background:linear-gradient(135deg,#6d5dfc,#24b7ff);border-color:transparent;color:#fff;font-weight:600}
      .demo-pill:disabled{opacity:.8;cursor:default}
      .demo-rec-badge{display:none;align-items:center;gap:5px;color:#ffe7e7;font-size:12px;font-weight:700;letter-spacing:.6px;padding:0 5px 0 2px}
      .demo-rec-badge.on{display:inline-flex}
      .demo-rec-badge i{display:inline-block;width:8px;height:8px;border-radius:50%;background:#ff3b30;box-shadow:0 0 8px #ff3b30;animation:demoPulse 1s infinite}
      @keyframes demoPulse{0%,100%{opacity:1}50%{opacity:.35}}
      .demo-msg{position:absolute;bottom:20px;left:50%;transform:translateX(-50%);z-index:7;max-width:88vw;padding:8px 16px;border-radius:10px;background:rgba(6,16,30,.86);border:1px solid rgba(120,190,255,.3);font-size:13px;text-align:center;opacity:0;transition:opacity .25s;pointer-events:none}
      .demo-msg.show{opacity:1}
      .demo-prep{position:absolute;inset:0;z-index:9;background:rgba(2,6,12,.93);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;color:#cfe6ff;font-size:14px}
      .demo-prep.hidden{display:none}
      .demo-spinner{width:38px;height:38px;border-radius:50%;border:3px solid rgba(110,190,255,.18);border-top-color:#5bd6ff;animation:demoSpin .9s linear infinite}
      @keyframes demoSpin{to{transform:rotate(360deg)}}
      .rec-back{position:fixed;inset:0;z-index:9600;background:rgba(2,8,16,.6);display:flex;align-items:center;justify-content:center;backdrop-filter:blur(4px)}
      .rec-back.hidden{display:none}
      .rec-menu{width:440px;max-width:92vw;background:#0b1727;border:1px solid rgba(120,190,255,.3);border-radius:16px;padding:22px;color:#e8f2ff;box-shadow:0 24px 80px rgba(0,0,0,.55);font-family:${FONT.replace(/"/g, '"')}}
      .rec-menu h3{margin:0 0 4px;font-size:19px}
      .rec-menu p{margin:0 0 16px;color:rgba(190,215,240,.72);font-size:13px;line-height:1.6}
      .rec-choice{width:100%;text-align:left;margin:8px 0;padding:12px 14px;border-radius:12px;border:1px solid rgba(120,190,255,.24);background:rgba(18,38,64,.7);color:#e8f2ff;cursor:pointer;font-size:14px;font-family:inherit}
      .rec-choice:hover{border-color:rgba(110,220,255,.55);background:rgba(25,55,92,.9)}
      .rec-choice small{display:block;margin-top:3px;color:rgba(180,210,235,.65);font-size:12px}
      .rec-cancel{float:right;background:none;border:none;color:rgba(180,210,235,.7);cursor:pointer;font-size:13px;padding:6px 4px}
    `;
    document.head.appendChild(st);
  }

  function buildDom() {
    if (document.getElementById('demoOverlay')) return;
    const box = document.createElement('div'); box.id = 'demoOverlay'; box.className = 'demo-overlay hidden';
    box.innerHTML = `
      <canvas id="demoCanvas" width="${W}" height="${H}"></canvas>
      <div class="demo-bar">
        <button class="demo-pill primary" id="demoPlayBtn">▶ 从头播放</button>
        <button class="demo-pill" id="demoRecBtn">● 录制 MP4</button>
        <span class="demo-rec-badge" id="demoRecBadge"><i></i> REC <b id="demoRecTime">00:00</b></span>
        <button class="demo-pill" id="demoExitBtn">✕ 退出</button>
      </div>
      <div class="demo-msg" id="demoMsg"></div>
      <div class="demo-prep" id="demoPrep"><div class="demo-spinner"></div><div id="demoPrepText">正在准备演示场景…</div></div>`;
    document.body.appendChild(box);
    const back = document.createElement('div'); back.id = 'recMenuBack'; back.className = 'rec-back hidden';
    back.innerHTML = `<div class="rec-menu">
      <button class="rec-cancel" id="recMenuCancel">取消</button>
      <h3>开始录屏</h3>
      <p>视频会以未加密文件保存到当前目录的 _装配输出 文件夹。<br>“整页录屏”可录下侧栏与工具栏，第一次使用需在浏览器弹窗里选择当前标签页。</p>
      <button class="rec-choice" id="recModeScreen">整页录屏（含界面与工具栏）<small>使用浏览器屏幕录制 · 可看到面板、操作与输出记录</small></button>
      <button class="rec-choice" id="recModeCanvas">仅三维画面（无界面）<small>只录中央 3D 视口，适合放进 PPT 的干净产品画面</small></button>
    </div>`;
    document.body.appendChild(back);
  }

  function bindControls() {
    const A = window.__assembly, C = A.ctx;
    $('demoBtn').addEventListener('click', () => { enterDemo(); });
    $('recBtn').addEventListener('click', () => {
      if (R.wb) { stopWorkbenchRecording(); return; }
      if (window.__demo.isActive()) { C.showToast('演示模式里请点顶部的「录制 MP4」'); return; }
      openRecMenu();
    });
    $('demoPlayBtn').addEventListener('click', () => { if (S.active) { if (S.playing) { S.playing = false; S.time = S.curTime; } else { if (S.time >= DURATION - 0.05) S.time = 0; S.startWall = performance.now() - S.time * 1000; S.playing = true; } } });
    $('demoRecBtn').addEventListener('click', () => {
      if (!S.active) return;
      if (R.demo) return;
      recordDemo().catch((err) => showDemoMsg('录制失败：' + (err.message || err), 7000));
    });
    $('demoExitBtn').addEventListener('click', () => exitDemo());
    const back = $('recMenuBack');
    back.addEventListener('mousedown', (ev) => { if (ev.target === back) closeRecMenu(); });
    $('recMenuCancel').addEventListener('click', closeRecMenu);
    $('recModeScreen').addEventListener('click', () => {
      closeRecMenu();
      startWorkbenchRecording('screen').catch((err) => {
        if (err && err.name === 'NotAllowedError') C.showToast('已取消屏幕录制', 3000);
        else C.showToast('无法开始整页录屏：' + (err.message || err) + '（可改用「仅三维画面」）', 7000);
      });
    });
    $('recModeCanvas').addEventListener('click', () => {
      closeRecMenu();
      startWorkbenchRecording('canvas').catch((err) => C.showToast('无法开始录屏：' + (err.message || err), 6000));
    });
  }
  function openRecMenu() { $('recMenuBack').classList.remove('hidden'); }
  function closeRecMenu() { $('recMenuBack').classList.add('hidden'); }

  // ---------------------------------------------------------------- geometry helpers
  function quatRotate(q, v) {
    const [x, y, z, w] = q, [vx, vy, vz] = v;
    const ix = w * vx + y * vz - z * vy, iy = w * vy + z * vx - x * vz, iz = w * vz + x * vy - y * vx, iw = -x * vx - y * vy - z * vz;
    return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
  }
  function bboxOfGeometry(geom) {
    geom.computeBoundingBox();
    const b = geom.boundingBox;
    return { min: b.min.toArray(), max: b.max.toArray() };
  }
  function worldAabbOfEntry(e) {
    // entry.center 是 loader 时算好的几何局部中心的模型坐标偏移（有符号），但我们这里只用于演示布局的已知定位：
    // 用 root 位置 + 几何包围盒（中心对齐后的）估算。对演示布局的 8 个零件，直接用 THREE.Box3 从对象计算。
    const A = window.__assembly, THREE = A.ctx.THREE;
    const box = new THREE.Box3().setFromObject(e.root);
    return box;
  }

  // 演示布局里 8 个零件各帧的 AABB 已经在调试阶段实测，直接在渲染阶段基于运行时对象算一次即可（避免偏差）。

  // ---------------------------------------------------------------- demo scene prep
  function findRoles(entries) {
    const base = entries.find((e) => /^装配\.SLDASM$/i.test(e.name));
    const body = entries.find((e) => /匀化衰减主体\.SLDPRT$/i.test(e.name));
    const det = entries.find((e) => /功率检测部分3D\.SLDASM$/i.test(e.name));
    const mount = entries.find((e) => /采样镜片镜架\.SLDPRT$/i.test(e.name));
    const sampling = entries.find((e) => /采样镜片装配\.SLDASM$/i.test(e.name));
    const plates = entries.filter((e) => /^DGUV10-120\.SLDPRT$/i.test(e.name));
    const connector = entries.find((e) => /散热片连接件\.SLDPRT$/i.test(e.name));
    const missing = [];
    if (!base) missing.push('装配.SLDASM'); if (!body) missing.push('匀化衰减主体'); if (!det) missing.push('功率检测部分3D');
    if (!mount) missing.push('采样镜片镜架'); if (!sampling) missing.push('采样镜片装配'); if (plates.length < 2) missing.push('DGUV10-120 ×2');
    if (!connector) missing.push('散热片连接件');
    if (missing.length) throw new Error('演示布局不完整，缺少：' + missing.join('、'));
    return { base, body, det, mount, sampling, connector, plates: plates.slice(0, 2), all: entries };
  }

  async function prepareDemoScene() {
    const A = window.__assembly, C = A.ctx;
    let st = null;
    try { const r = await fetch('/api/status', { cache: 'no-store' }); st = await r.json(); } catch (e) { st = null; }
    if (!st || normPath(st.base) !== normPath(DEMO_BASE)) {
      const res = await fetch('/api/set-dir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: DEMO_BASE }) });
      if (!res.ok) { let msg = ''; try { const j = await res.json(); msg = j.error || ''; } catch (e) {} throw new Error('无法切换到演示目录：' + (msg || ('HTTP ' + res.status))); }
      await C.refreshScan();
    }
    C.clearAll(true);
    const files = DEMO_LAYOUT.map((p) => ({
      rel: p.rel, name: p.name, kind: /\.SLDPRT$/i.test(p.name) ? 'part' : 'assembly',
      layout: { position: p.position, quaternion: p.quaternion, visible: true },
    }));
    await A.addFiles(files);
    const es = A.state.entries;
    if (es.length !== DEMO_LAYOUT.length) throw new Error('演示布局加载不完整：成功 ' + es.length + '/' + DEMO_LAYOUT.length + ' 个');
    for (const e of es) { e.visible = true; e.root.visible = true; }
    A.deselect(); C.renderPartList();
    return findRoles(es);
  }

  async function enterDemo(opts) {
    opts = opts || {};
    if (S.active) return false;
    const A = window.__assembly, C = A.ctx;
    if (!opts.skipConfirm && A.state.entries.length && !window.confirm('进入产品演示会重置装配台为演示用的 8 个零件（不会修改已保存的布局文件），是否继续？')) return false;
    if (R.wb) { C.showToast('请先停止当前录屏，再进入产品演示', 4000); return false; }
    const overlay = $('demoOverlay'), prep = $('demoPrep'), prepText = $('demoPrepText');
    overlay.classList.remove('hidden'); prep.classList.remove('hidden');
    prepText.textContent = '正在准备演示场景（8 个零件，首次加载大装配可能需要数十秒）…';
    try {
      const roles = await prepareDemoScene();
      prepText.textContent = '正在搭建镜头与光路特效…';
      await new Promise((r) => setTimeout(r, 30));
      S.roles = roles;
      beginDemo();
      prep.classList.add('hidden');
      return true;
    } catch (err) {
      prep.classList.add('hidden'); overlay.classList.add('hidden');
      C.showToast('无法启动产品演示：' + (err.message || err), 8000);
      return false;
    }
  }

  // ---------------------------------------------------------------- camera / timing
  function hermite(times, values, t) {
    const n = times.length; let i = 0; while (i < n - 2 && t > times[i + 1]) i++;
    const t0 = times[i], t1 = times[i + 1], h = t1 - t0, s = clamp((t - t0) / h, 0, 1);
    const tm = times[Math.max(0, i - 1)], tp = times[Math.min(n - 1, i + 2)];
    const v0 = values[i], v1 = values[i + 1], vm = values[Math.max(0, i - 1)], vp = values[Math.min(n - 1, i + 2)];
    const s2 = s * s, s3 = s2 * s, h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
    if (typeof v0 === 'number') {
      const m0 = (v1 - vm) / (t1 - tm || 1), m1 = (vp - v0) / (tp - t0 || 1);
      return h00 * v0 + h10 * h * m0 + h01 * v1 + h11 * h * m1;
    }
    return v0.map((_, k) => {
      const m0 = (v1[k] - vm[k]) / (t1 - tm || 1), m1 = (vp[k] - v0[k]) / (tp - t0 || 1);
      return h00 * v0[k] + h10 * h * m0 + h01 * v1[k] + h11 * h * m1;
    });
  }
  function applyCamera(t) {
    const p = hermite(CAM_T, CAM.map((k) => k.p), t), l = hermite(CAM_T, CAM.map((k) => k.l), t), f = hermite(CAM_T, CAM.map((k) => k.f), t);
    const cam = S.ctxObj.camera;
    // 轻微呼吸感，避免画面完全僵死
    const drift = Math.sin(t * 0.42) * 3.2;
    cam.position.set(p[0] + drift, p[1] + Math.sin(t * 0.33 + 1) * 2.0, p[2]);
    cam.up.set(0, 1, 0);
    cam.lookAt(l[0], l[1], l[2]);
    cam.fov = clamp(f, 20, 60); cam.aspect = W / H;
    cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  }

  // ---------------------------------------------------------------- save / restore scene state
  function saveSceneState() {
    const C = S.ctxObj, THREE = C.THREE;
    const lights = []; C.scene.traverse((o) => { if (o.isLight) lights.push(o); });
    const old = {
      camPos: C.camera.position.clone(), camQuat: C.camera.quaternion.clone(), camUp: C.camera.up.clone(),
      fov: C.camera.fov, aspect: C.camera.aspect,
      orbitTarget: C.orbit.target.clone(), orbitEnabled: C.orbit.enabled,
      transformEnabled: C.transform.enabled, helperVisible: true, selBoxVisible: C.selBox.visible,
      gridVisible: C.grid.visible, axesVisible: C.axes.visible,
      bg: C.scene.background, fog: C.scene.fog, exposure: C.renderer.toneMappingExposure,
      lights: lights.map((l) => ({ l, v: l.visible })),
      clearColor: C.renderer.getClearColor(new THREE.Color()), clearAlpha: C.renderer.getClearAlpha(),
      pixelRatio: C.renderer.getPixelRatio(),
      size: C.renderer.getSize(new THREE.Vector2()),
    };
    try { old.helperVisible = C.transform.getHelper().visible; } catch (e) {}
    return old;
  }
  function restoreSceneState() {
    const C = S.ctxObj, THREE = C.THREE, old = S.old;
    if (!old) return;
    for (const { l, v } of old.lights) l.visible = v;
    C.scene.background = old.bg; C.scene.fog = old.fog;
    C.renderer.toneMappingExposure = old.exposure;
    C.renderer.setClearColor(old.clearColor, old.clearAlpha);
    C.renderer.setPixelRatio(old.pixelRatio);
    C.camera.position.copy(old.camPos); C.camera.quaternion.copy(old.camQuat); C.camera.up.copy(old.camUp);
    C.camera.fov = old.fov; C.camera.aspect = old.aspect; C.camera.updateProjectionMatrix();
    C.orbit.target.copy(old.orbitTarget); C.orbit.enabled = old.orbitEnabled; C.orbit.update();
    C.transform.enabled = old.transformEnabled;
    try { C.transform.getHelper().visible = old.helperVisible; } catch (e) {}
    C.selBox.visible = old.selBoxVisible;
    C.grid.visible = old.gridVisible; C.axes.visible = old.axesVisible;
    C.resizeRenderer();
  }

  // ---------------------------------------------------------------- demo objects & FX
  function disposeObj(root) {
    root.traverse((o) => {
      if (o.geometry && o.geometry.dispose) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) { if (m.map && m.map.isCanvasTexture) m.map.dispose(); if (m.dispose) m.dispose(); }
    });
  }

  function makeGlowTexture(THREE) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.22, 'rgba(255,255,255,.65)');
    grd.addColorStop(0.5, 'rgba(255,255,255,.18)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; return tex;
  }
  function makeSprite(THREE, tex, color, size, opacity) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, opacity: opacity == null ? 0 : opacity, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    sp.scale.set(size, size, 1); return sp;
  }
  function makeBeam(THREE) {
    const grp = new THREE.Group();
    const geo = new THREE.CylinderGeometry(1, 1, 1, 18, 1, true);
    const core = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xff5738, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    const halo = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xff2a12, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    core.renderOrder = 60; halo.renderOrder = 59; grp.add(core, halo);
    const tmpDir = new THREE.Vector3(), tmpMid = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    grp.userData.setSeg = function (ax, ay, az, bx, by, bz, radius, opacity) {
      tmpDir.set(bx - ax, by - ay, bz - az); const len = tmpDir.length();
      if (len < 0.05 || opacity <= 0.002) { grp.visible = false; return; }
      grp.visible = true; tmpMid.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2); grp.position.copy(tmpMid);
      grp.quaternion.setFromUnitVectors(up, tmpDir.normalize());
      core.scale.set(radius * 0.75, len, radius * 0.75); halo.scale.set(radius * 2.6, len, radius * 2.6);
      core.material.opacity = 0.95 * opacity; halo.material.opacity = 0.14 * opacity;
    };
    grp.visible = false; return grp;
  }

  function buildDemoScene() {
    const C = S.ctxObj, THREE = C.THREE;
    const root = new THREE.Group(); root.name = '__demoRoot'; C.scene.add(root); S.demoRoot = root;
    const glowTex = makeGlowTexture(THREE); S.glowTex = glowTex;

    const grid = new THREE.GridHelper(980, 98, 0x1d5a88, 0x0b2236);
    grid.position.y = -0.05; grid.material.transparent = true; grid.material.opacity = 0.55; grid.material.depthWrite = false;
    root.add(grid);
    // 背景环形刻度（很淡的圆环，增加“工位”感）
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x1f78a8, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    const ringGeo = new THREE.RingGeometry(178, 180, 128);
    const ring = new THREE.Mesh(ringGeo, ringMat); ring.rotation.x = -Math.PI / 2; ring.position.set(1, -0.02, 0); root.add(ring);

    const lights = [
      new THREE.HemisphereLight(0xd6ecff, 0x07121f, 1.15),
      new THREE.DirectionalLight(0xffffff, 3.1),
      new THREE.DirectionalLight(0x63d8ff, 2.2),
      new THREE.DirectionalLight(0xffa46a, 1.6),
    ];
    lights[1].position.set(160, 260, -220); lights[2].position.set(-190, 150, 180); lights[3].position.set(80, 50, -250);
    for (const l of lights) root.add(l);

    // 光束
    const hBeam = makeBeam(THREE), tBeam = makeBeam(THREE), vBeam = makeBeam(THREE); root.add(hBeam, tBeam, vBeam);
    // 45° 分光平面（半透明琥珀色）
    const mirrorPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(27, 27),
      new THREE.MeshBasicMaterial({ color: 0xffc46a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending })
    );
    mirrorPlane.position.set(...MIRROR_SURFACE);
    // 默认平面法线是 +Z；转到实际 45° 镜面的法线 (0.707, -0.707, 0)，
    // 这样镜面同时与 XY 平面垂直、与 X/Y 轴成 45°（X 入射 → Y 反射）。
    mirrorPlane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0.70710678, -0.70710678, 0));
    mirrorPlane.renderOrder = 55; root.add(mirrorPlane);
    // 装配基座的轮廓线，透明时显出边界
    const edgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(60.8, 62.8, 60.8));
    const edge = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ color: 0x72dcff, transparent: true, opacity: 0, depthWrite: false }));
    edge.position.set(0, 31, 0); edge.renderOrder = 54; root.add(edge);

    // 发光点
    const spSrc = makeSprite(THREE, glowTex, 0xff8a55, 18, 0); spSrc.position.set(...SOURCE); root.add(spSrc);
    const spMirror = makeSprite(THREE, glowTex, 0xffb35c, 40, 0); spMirror.position.set(...MIRROR); root.add(spMirror);
    const spPlateA = makeSprite(THREE, glowTex, 0x72e4ff, 22, 0); spPlateA.position.set(...S.roles.plates[0].root.position.toArray()); root.add(spPlateA);
    const spPlateB = makeSprite(THREE, glowTex, 0x72e4ff, 18, 0); spPlateB.position.set(...S.roles.plates[1].root.position.toArray()); root.add(spPlateB);
    const spPd = makeSprite(THREE, glowTex, 0x7ee7ff, 56, 0); spPd.position.set(...PD_POINT); root.add(spPd);
    const spPdCore = makeSprite(THREE, glowTex, 0xffffff, 18, 0); spPdCore.position.set(...PD_POINT); root.add(spPdCore);
    const pulseH = makeSprite(THREE, glowTex, 0xffd0a0, 9, 0); root.add(pulseH);
    const pulseT = makeSprite(THREE, glowTex, 0xffc690, 12, 0); root.add(pulseT);
    const pulseV = makeSprite(THREE, glowTex, 0xffd0a0, 6, 0); root.add(pulseV);

    S.fx = { grid, ring, hBeam, tBeam, vBeam, mirrorPlane, edge, spSrc, spMirror, spPlateA, spPlateB, spPd, spPdCore, pulseH, pulseT, pulseV, glowTex };
  }

  function applyPalette() {
    const S_ = S, C = S.ctxObj, THREE = C.THREE, r = S.roles;
    S.origMats = new Map();
    function remember(e) {
      if (!e || !e.material || S.origMats.has(e.id)) return; const m = e.material;
      S.origMats.set(e.id, { color: m.color ? m.color.getHex() : 0xffffff, emissive: m.emissive ? m.emissive.getHex() : 0, ei: m.emissiveIntensity || 0, opacity: m.opacity, transparent: m.transparent, side: m.side, depthWrite: m.depthWrite, roughness: m.roughness, metalness: m.metalness });
    }
    for (const e of r.all) remember(e);
    function paint(e, hex, rough, metal) { if (!e || !e.material) return; const m = e.material; if (m.color) m.color.setHex(hex); if (m.roughness !== undefined) m.roughness = rough; if (m.metalness !== undefined) m.metalness = metal; m.needsUpdate = true; }
    paint(r.base, 0x6f88a8, 0.34, 0.45);
    paint(r.body, 0x8fa7bd, 0.32, 0.42);
    paint(r.det, 0x86b8ae, 0.30, 0.42);
    paint(r.mount, 0x7e99b8, 0.36, 0.40);
    paint(r.sampling, 0x83d0ee, 0.22, 0.30);
    paint(r.plates[0], 0x79dcf5, 0.20, 0.25); paint(r.plates[1], 0x79dcf5, 0.20, 0.25);
    paint(r.connector, 0x627c9c, 0.34, 0.42);
  }
  function restorePalette() {
    if (!S.origMats) return;
    for (const e of S.roles.all) {
      const b = S.origMats.get(e.id); if (!b || !e.material) continue; const m = e.material;
      if (m.color) m.color.setHex(b.color); if (m.emissive) m.emissive.setHex(b.emissive); if ('emissiveIntensity' in m) m.emissiveIntensity = b.ei;
      m.opacity = b.opacity; m.transparent = b.transparent; m.side = b.side; m.depthWrite = b.depthWrite;
      if (b.roughness !== undefined) m.roughness = b.roughness; if (b.metalness !== undefined) m.metalness = b.metalness;
      m.needsUpdate = true;
    }
    S.origMats = null;
  }
  function setFade(e, op) {
    if (!e || !e.material) return; const m = e.material, THREE = S.ctxObj.THREE; const tr = op < 0.995;
    if (tr) {
      if (!m.transparent) { m.transparent = true; m.needsUpdate = true; }
      if (m.depthWrite) m.depthWrite = false;
      if (m.side !== THREE.DoubleSide) { m.side = THREE.DoubleSide; m.needsUpdate = true; }
    } else {
      if (m.transparent) { m.transparent = false; m.needsUpdate = true; }
      if (!m.depthWrite) m.depthWrite = true;
      if (m.side !== THREE.FrontSide) { m.side = THREE.FrontSide; m.needsUpdate = true; }
    }
    m.opacity = op;
  }
  function setGlow(e, hex, intensity) {
    if (!e || !e.material || !e.material.emissive) return; e.material.emissive.setHex(hex); e.material.emissiveIntensity = Math.max(0, intensity);
  }

  function updateParts(t) {
    const r = S.roles;
    const baseFade = smooth(9.3, 10.9, t) * (1 - smooth(29.2, 31.1, t));
    const bodyFade = smooth(15.0, 16.8, t) * (1 - smooth(22.4, 24.2, t));
    const detHot = smooth(23.5, 25.4, t) * (1 - smooth(29.4, 31.2, t));
    const mirrorOn = smooth(9.5, 10.8, t) * (1 - smooth(29.4, 31.1, t));
    setFade(r.base, 1 - 0.82 * baseFade);
    setFade(r.connector, 1 - 0.82 * baseFade);
    setFade(r.body, 1 - 0.74 * bodyFade);
    setFade(r.det, 1 - 0.10 * detHot);
    setFade(r.mount, 1); setFade(r.sampling, 1); setFade(r.plates[0], 1); setFade(r.plates[1], 1);
    setGlow(r.base, 0x000000, 0); setGlow(r.body, 0x000000, 0);
    setGlow(r.det, 0x2bc8ff, 0.38 * detHot);
    setGlow(r.mount, 0x2c8fff, 0.20 * mirrorOn);
    setGlow(r.sampling, 0x2ed6ff, 0.34 * mirrorOn);
    const plateGlow = 0.42 * smooth(16.0, 18.0, t) * (1 - smooth(23.4, 25.2, t));
    setGlow(r.plates[0], 0x34d8ff, plateGlow); setGlow(r.plates[1], 0x34d8ff, plateGlow * 0.8);
  }

  function updateFx(t) {
    const fx = S.fx; if (!fx) return;
    const inU = smooth(4.6, 7.2, t);
    const v1 = smooth(9.8, 12.5, t);
    const v2 = smooth(16.1, 19.0, t);
    const yTop = MIRROR[1] + 37 * v1 + (PD_POINT[1] - MIRROR[1] - 37) * v2;
    const beamGlobal = 1 - 0.35 * smooth(29.5, 31.0, t) - 0.18 * smooth(33.4, 35.2, t);
    const p1 = 0.80 + 0.20 * Math.sin(t * 5.2), p2 = 0.80 + 0.20 * Math.sin(t * 4.4 + 1.2);

    const hx = lerp(SOURCE[0], MIRROR[0], inU);
    fx.hBeam.userData.setSeg(SOURCE[0], MIRROR[1], 0, hx, MIRROR[1], 0, 1.25, beamGlobal * (0.25 + 0.75 * inU));
    fx.hBeam.visible = inU > 0.002;
    const vLen = yTop - MIRROR[1];
    // 45° 分光镜只把 1% 反射向上（进入测量光路），所以竖直取样光束更细、更暗
    fx.vBeam.userData.setSeg(MIRROR[0], MIRROR[1], 0, MIRROR[0], yTop, 0, 0.62, beamGlobal * (0.25 + 0.75 * Math.min(1, v1 + v2)) * 0.88);
    fx.vBeam.visible = vLen > 0.2;
    // 99% 透射光沿 X 轴继续前进，穿过分光镜后从 +X 侧出射
    const tU = smooth(9.6, 11.2, t);
    const tEnd = MIRROR[0] + 61 * tU;
    fx.tBeam.userData.setSeg(MIRROR[0], MIRROR[1], 0, tEnd, MIRROR[1], 0, 1.25, beamGlobal * 0.99 * (0.25 + 0.75 * tU));
    fx.tBeam.visible = tU > 0.002;

    fx.mirrorPlane.material.opacity = 0.34 * smooth(9.5, 10.8, t) * (1 - smooth(29.4, 31.1, t)) * (0.85 + 0.15 * p2);
    fx.mirrorPlane.visible = fx.mirrorPlane.material.opacity > 0.002;
    fx.edge.material.opacity = 0.5 * smooth(9.5, 10.8, t) * (1 - smooth(29.4, 31.1, t));
    fx.edge.visible = fx.edge.material.opacity > 0.002;

    const srcA = smooth(4.3, 5.0, t) * beamGlobal * (0.8 + 0.2 * Math.sin(t * 5.0));
    fx.spSrc.material.opacity = srcA; fx.spSrc.scale.set(16 + 2 * p1, 16 + 2 * p1, 1); fx.spSrc.visible = t > 4.2;
    const mirA = smooth(9.3, 10.4, t) * (0.78 + 0.22 * p2) * (1 - 0.55 * smooth(29.4, 31.0, t));
    fx.spMirror.material.opacity = mirA; fx.spMirror.scale.set(40 + 6 * p2, 40 + 6 * p2, 1); fx.spMirror.visible = t > 9.2;
    const plA = smooth(15.8, 17.0, t) * (1 - smooth(29.4, 31.0, t));
    fx.spPlateA.material.opacity = plA * (0.68 + 0.32 * p1); fx.spPlateA.scale.set(20 + 3 * p1, 20 + 3 * p1, 1);
    fx.spPlateB.material.opacity = plA * (0.68 + 0.32 * Math.sin(t * 6.1 + 1.7)); fx.spPlateB.scale.set(15 + 2.5 * p2, 15 + 2.5 * p2, 1);
    fx.spPlateA.visible = fx.spPlateB.visible = t > 15.7;
    const pdA = smooth(24.0, 25.5, t) * (1 - 0.5 * smooth(29.8, 31.0, t) - 0.35 * smooth(33.6, 35.0, t));
    fx.spPd.material.opacity = pdA * (0.78 + 0.22 * Math.sin(t * 5.5)); fx.spPd.scale.set(48 + 8 * p1, 48 + 8 * p1, 1);
    fx.spPdCore.material.opacity = pdA * (0.75 + 0.25 * p2); fx.spPdCore.scale.set(14 + 4 * p1, 14 + 4 * p1, 1);
    fx.spPd.visible = fx.spPdCore.visible = t > 23.9;

    // 光脉冲沿线前进
    const showH = inU >= 0.995 && beamGlobal > 0.2;
    if (showH) { const u = (t * 0.30) % 1; fx.pulseH.position.set(lerp(SOURCE[0], MIRROR[0], u), MIRROR[1], 0); fx.pulseH.material.opacity = 0.9 * beamGlobal; fx.pulseH.visible = true; } else fx.pulseH.visible = false;
    const showT = tU >= 0.995 && beamGlobal > 0.2;
    if (showT) { const u = (t * 0.34 + 0.12) % 1; fx.pulseT.position.set(lerp(MIRROR[0], 62, u), MIRROR[1], 0); fx.pulseT.material.opacity = 0.8 * beamGlobal; fx.pulseT.visible = true; } else fx.pulseT.visible = false;
    const showV = vLen > 1 && beamGlobal > 0.2;
    if (showV) { const u = (t * 0.26 + 0.35) % 1; fx.pulseV.position.set(MIRROR[0], lerp(MIRROR[1], yTop, u), 0); fx.pulseV.material.opacity = 0.55 * beamGlobal; fx.pulseV.visible = true; } else fx.pulseV.visible = false;

    if (fx.grid) { fx.grid.material.opacity = 0.45; }
  }

  // ---------------------------------------------------------------- begin / tick / exit
  function beginDemo() {
    const A = window.__assembly, C = A.ctx, THREE = C.THREE;
    S.ctxObj = C; S.A = A; S.THREE = THREE;
    S.canvas = $('demoCanvas'); S.ctx2d = S.canvas.getContext('2d', { alpha: false });
    S.overlay = $('demoOverlay');
    if (!S.stars) initStars();
    S.active = true;
    S.old = saveSceneState();
    for (const { l } of S.old.lights) l.visible = false;
    S.old.helperVisibleNow = true;
    C.orbit.enabled = false; C.transform.enabled = false;
    try { C.transform.getHelper().visible = false; } catch (e) {}
    C.selBox.visible = false; C.grid.visible = false; C.axes.visible = false;
    C.renderer.setPixelRatio(1); C.renderer.setSize(W, H, false);
    C.renderer.setClearColor(0x000000, 0); C.renderer.toneMappingExposure = 1.12;
    C.scene.background = null; C.scene.fog = new THREE.Fog(0x04101e, 430, 1100);
    applyPalette();
    buildDemoScene();
    S.time = 0; S.curTime = 0; S.playing = true; S.startWall = performance.now();
    S.overlay.classList.remove('hidden');
    S.overlay.classList.add('demo-running');
    window.addEventListener('keydown', onKey, true);
    S.raf = requestAnimationFrame(tick);
    drawFrame(0);
    updateDemoRecUI();
  }

  function tick(now) {
    if (!S.active) return;
    S.raf = requestAnimationFrame(tick);
    if (S.playing) {
      const t = (now - S.startWall) / 1000;
      if (t >= DURATION) { S.time = DURATION; S.curTime = DURATION; S.playing = false; if (R.demo && !R.demo.stopping) stopDemoRecorder(); }
      else { S.time = t; S.curTime = t; }
    }
    if (R.demo) updateDemoRecUI();
    drawFrame(S.time);
  }

  function exitDemo() {
    if (!S.active) return;
    if (R.demo) { try { stopDemoRecorder(); } catch (e) {} }
    S.active = false;
    if (S.raf) cancelAnimationFrame(S.raf); S.raf = 0;
    window.removeEventListener('keydown', onKey, true);
    if (S.demoRoot) { S.ctxObj.scene.remove(S.demoRoot); disposeObj(S.demoRoot); S.demoRoot = null; }
    S.fx = null; if (S.glowTex) { S.glowTex.dispose(); S.glowTex = null; }
    restorePalette();
    restoreSceneState();
    S.old = null;
    if (S.overlay) { S.overlay.classList.add('hidden'); S.overlay.classList.remove('demo-running'); }
    const msg = $('demoMsg'); if (msg) { msg.classList.remove('show'); msg.textContent = ''; }
    updateDemoRecUI();
    S.time = 0; S.playing = false; S.curTime = 0;
    window.__assembly.ctx.showToast('演示已退出，已恢复你的装配场景', 2800);
  }

  function onKey(ev) {
    if (!S.active) return;
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); exitDemo(); }
    else if (ev.code === 'Space') { ev.preventDefault(); ev.stopPropagation(); $('demoPlayBtn').click(); }
    else if (ev.key === 'r' || ev.key === 'R') { ev.preventDefault(); S.time = 0; S.startWall = performance.now(); S.playing = true; }
  }

  // ---------------------------------------------------------------- demo recording
  function makeRecorder(stream, bps, webgl) {
    // 优先 WebM（Chrome 的 MediaRecorder 对 WebM 时间戳更可靠），保存时服务端再用 ffmpeg 转成 MP4
    // WebGL canvas 捕获流在部分 Chrome/驱动上 VP9 编码器不产帧（录出 0 字节），工作台改为优先 VP8
    const vp9First = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1.640028', 'video/mp4'];
    const vp8First = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9'];
    const cands = webgl ? vp8First : vp9First;
    if (!window.MediaRecorder) return null;
    for (const m of cands) {
      try { if (MediaRecorder.isTypeSupported(m)) return new MediaRecorder(stream, { mimeType: m, videoBitsPerSecond: bps }); } catch (e) {}
    }
    try { return new MediaRecorder(stream); } catch (e) { return null; }
  }
  async function uploadVideo(blob, ext, name) {
    const res = await fetch('/api/assembly/export?format=' + encodeURIComponent(ext) + '&name=' + encodeURIComponent(name), { method: 'POST', headers: { 'Content-Type': blob.type || 'application/octet-stream' }, body: blob });
    let j = null; try { j = await res.json(); } catch (e) {}
    if (!res.ok || !j || !j.ok) throw new Error((j && j.error) || ('HTTP ' + res.status));
    return j;
  }
  function showDemoMsg(text, ms) {
    const m = $('demoMsg'); if (!m) return; m.textContent = text; m.classList.add('show');
    clearTimeout(S._msgT); S._msgT = setTimeout(() => m.classList.remove('show'), ms || 5000);
  }
  function updateDemoRecUI() {
    const active = !!(R.demo && !R.demo.stopping);
    const badge = $('demoRecBadge'); if (badge) { badge.classList.toggle('on', active); if ($('demoRecTime')) $('demoRecTime').textContent = fmtTime(S.time); }
    const btn = $('demoRecBtn'); if (btn) { btn.textContent = active ? '● 录制中…' : '● 录制 MP4'; btn.disabled = active; }
  }
  function recordDemo() {
    if (!S.active) return Promise.reject(new Error('请先进入演示模式'));
    if (R.demo) return Promise.reject(new Error('正在录制中'));
    return new Promise((resolve, reject) => {
      let stream;
      try { stream = S.canvas.captureStream(FPS); } catch (e) { reject(e); return; }
      const rec = makeRecorder(stream, 10_000_000);
      if (!rec) { stream.getTracks().forEach((t) => { try { t.stop(); } catch (e) {} }); reject(new Error('当前浏览器不支持 MediaRecorder')); return; }
      const d = { recorder: rec, stream, chunks: [], mime: rec.mimeType || 'video/webm', stopping: false, resolve, reject };
      R.demo = d;
      rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) d.chunks.push(ev.data); };
      rec.onerror = (ev) => { showDemoMsg('录制出现错误：' + ((ev.error && ev.error.message) || '未知'), 6000); };
      rec.onstop = async () => {
        if (R.demo === d) R.demo = null;
        try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
        const type = (d.mime || 'video/webm').split(';')[0] || 'video/webm';
        const ext = /mp4/i.test(type) ? 'mp4' : 'webm';
        const blob = new Blob(d.chunks, { type });
        try {
          const j = await uploadVideo(blob, ext, '产品演示_' + stamp());
          S.ctxObj.showExportResult(j);
          if (S.active) showDemoMsg('演示视频已保存：' + j.path, 8000); else S.ctxObj.showToast('演示视频已保存：' + j.path, 7000);
          d.resolve({ ok: true, path: j.path, bytes: j.bytes, ext, mime: type });
        } catch (err) {
          const msg = err.message || String(err);
          if (S.active) showDemoMsg('保存演示视频失败：' + msg, 8000); else S.ctxObj.showToast('保存演示视频失败：' + msg, 7000);
          d.reject(err);
        }
        updateDemoRecUI();
      };
      try { rec.start(250); } catch (e) { R.demo = null; reject(e); return; }
      S.time = 0; S.curTime = 0; S.startWall = performance.now(); S.playing = true;
      updateDemoRecUI();
    });
  }
  function stopDemoRecorder() {
    const d = R.demo; if (!d || d.stopping) return;
    d.stopping = true; S.playing = false; updateDemoRecUI();
    try { d.recorder.stop(); } catch (e) { R.demo = null; updateDemoRecUI(); try { d.reject(e); } catch (x) {} }
  }

  function updateWbRecUI() {
    const b = $('recBtn'); if (!b) return;
    if (R.wb) { const el = (performance.now() - R.wb.wbStart) / 1000; b.textContent = '■ 停止录制 ' + fmtTime(el); b.classList.add('rec-on'); }
    else { b.textContent = '● 录屏'; b.classList.remove('rec-on'); }
  }
  function stopWorkbenchRecording() {
    const wb = R.wb; if (!wb || wb.stopping) return;
    wb.stopping = true; try { wb.recorder.stop(); } catch (e) {}
  }
  function startWorkbenchRecording(mode) {
    if (window.__demo.isActive()) return Promise.reject(new Error('演示模式请使用顶部的「录制 MP4」'));
    if (R.wb) return R.wb.promise;
    const C = window.__assembly.ctx;
    let resolveP, rejectP; const promise = new Promise((res, rej) => { resolveP = res; rejectP = rej; });
    const wb = { mode, recorder: null, stream: null, chunks: [], mime: 'video/webm', stopping: false, promise, wbStart: performance.now(), timer: 0 };
    (async () => {
      let stream;
      try {
        if (mode === 'screen') {
          if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) throw new Error('当前浏览器不支持整页录屏，请改用「仅三维画面」');
          stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 } }, audio: false, preferCurrentTab: true });
        } else {
          stream = C.renderer.domElement.captureStream(30);
        }
      } catch (err) { rejectP(err); return; }
      const rec = makeRecorder(stream, 12_000_000, true);
      if (!rec) { try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {} rejectP(new Error('无法创建录制器')); return; }
      wb.recorder = rec; wb.stream = stream; wb.mime = rec.mimeType || 'video/webm'; wb.wbStart = performance.now();
      R.wb = wb;
      rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) wb.chunks.push(ev.data); };
      rec.onerror = (ev) => { C.showToast('录屏错误：' + ((ev.error && ev.error.message) || '未知'), 6000); };
      rec.onstop = async () => {
        clearInterval(wb.timer); if (R.wb === wb) R.wb = null; updateWbRecUI();
        try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
        const type = (wb.mime || 'video/webm').split(';')[0] || 'video/webm';
        const ext = /mp4/i.test(type) ? 'mp4' : 'webm';
        const blob = new Blob(wb.chunks, { type });
        if (!blob.size) {
          C.showToast('录屏内容为空（浏览器的视频编码器没有产生画面），请重试或换用 Chrome/Edge 最新版', 7000);
          rejectP(new Error('录屏内容为空'));
          return;
        }
        try {
          const j = await uploadVideo(blob, ext, (mode === 'screen' ? '工作台录屏_' : '三维画面_') + stamp());
          C.showExportResult(j); C.showToast('录屏已保存：' + j.path, 7000);
          resolveP({ ok: true, path: j.path, bytes: j.bytes, ext, mime: type });
        } catch (err) { C.showToast('保存录屏失败：' + (err.message || err), 7000); rejectP(err); }
      };
      if (mode === 'screen') {
        const vt = stream.getVideoTracks()[0];
        if (vt) vt.addEventListener('ended', () => { if (R.wb === wb && !wb.stopping) stopWorkbenchRecording(); });
      }
      try { rec.start(250); } catch (e) { R.wb = null; try { stream.getTracks().forEach((t) => t.stop()); } catch (x) {} rejectP(e); return; }
      R.wb = wb; wb.timer = setInterval(() => { if (R.wb === wb) updateWbRecUI(); }, 300); updateWbRecUI();
      C.showToast(mode === 'screen' ? '开始整页录屏，点击左上「■ 停止录制」结束' : '开始录制三维画面，点击左上「■ 停止录制」结束', 4000);
    })();
    return promise;
  }

  // ---------------------------------------------------------------- 2D HUD drawing
  const STARS = [];
  function initStars() {
    let seed = 20261218; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < 110; i++) STARS.push({ x: rnd() * W, y: rnd() * H * 0.88, r: 0.5 + rnd() * 1.1, ph: rnd() * 6.283, sp: 0.35 + rnd() * 1.1, a: 0.06 + rnd() * 0.22 });
  }
  function projectWorld(point) {
    const cam = S.ctxObj.camera, THREE = S.ctxObj.THREE;
    const v = new THREE.Vector3(point[0], point[1], point[2]).project(cam);
    return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H, z: v.z };
  }

  function drawBackdrop(ctx, t) {
    const g = ctx.createLinearGradient(0, 0, W * 0.35, H);
    g.addColorStop(0, '#02060c'); g.addColorStop(0.46, '#061220'); g.addColorStop(1, '#030a13');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // 冷色径向主光源（偏右下，让产品居中偏右更亮）
    const rg = ctx.createRadialGradient(W * 0.60, H * 0.47, 30, W * 0.60, H * 0.47, 920);
    rg.addColorStop(0, 'rgba(17,81,122,.50)'); rg.addColorStop(0.42, 'rgba(8,40,66,.25)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
    // 地平线雾光
    const hg = ctx.createLinearGradient(0, H * 0.60, 0, H * 0.88);
    hg.addColorStop(0, 'rgba(0,0,0,0)'); hg.addColorStop(0.45, 'rgba(22,96,140,.10)'); hg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hg; ctx.fillRect(0, H * 0.58, W, H * 0.32);
    // 星点 / 光尘
    for (const s of STARS) {
      const a = s.a * (0.55 + 0.45 * Math.sin(t * s.sp + s.ph));
      ctx.fillStyle = `rgba(180,225,255,${a.toFixed(3)})`;
      ctx.beginPath(); ctx.arc(s.x + Math.sin(t * 0.08 + s.ph) * 4, s.y, s.r, 0, 6.2832); ctx.fill();
    }
    // 摄影机暗角
    const vg = ctx.createRadialGradient(W / 2, H * 0.5, H * 0.36, W / 2, H * 0.5, H * 0.95);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(0.7, 'rgba(0,0,0,.12)'); vg.addColorStop(1, 'rgba(0,0,0,.72)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  }

  function drawTopBar(ctx, t) {
    const a = smooth(0.5, 1.3, t) * (1 - smooth(33.5, 34.2, t));
    if (a <= 0.002) return;
    ctx.save(); ctx.globalAlpha = a;
    // 品牌图标：线框立方体
    const bx = 88, by = 54;
    ctx.save(); ctx.translate(bx, by); ctx.strokeStyle = 'rgba(118,220,255,.95)'; ctx.lineWidth = 1.8;
    ctx.beginPath();
    const pts = [[0, -17], [15, -8], [15, 9], [0, 18], [-15, 9], [-15, -8]];
    pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
    ctx.moveTo(0, -17); ctx.lineTo(0, 1); ctx.lineTo(15, 9); ctx.moveTo(0, 1); ctx.lineTo(-15, 9); ctx.stroke();
    ctx.restore();
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(235,247,255,.97)'; ctx.font = fontStr(700, 27, FONT_NUM);
    tracked(ctx, 'LPDM', 116, 58, 2.6);
    ctx.fillStyle = 'rgba(170,205,232,.68)'; ctx.font = fontStr(500, 13, FONT);
    tracked(ctx, '光功率检测模块 · 产品演示', 117, 82, 1.4);
    // 右上章节号
    const ch = CHAPTERS.find((c) => t >= c.t0 && t < c.t1);
    const rightX = W - 92, rightY = 56;
    ctx.textAlign = 'right';
    if (ch) {
      ctx.fillStyle = 'rgba(120,225,255,.95)'; ctx.font = fontStr(600, 23, FONT_NUM);
      tracked(ctx, `${ch.n} / 0${CHAPTERS.length}`, rightX, rightY, 2.2, 'right');
      ctx.fillStyle = 'rgba(185,214,240,.7)'; ctx.font = fontStr(600, 11.5, FONT);
      tracked(ctx, ch.en, rightX, rightY + 24, 2.0, 'right');
    } else if (t < 4.5) {
      ctx.fillStyle = 'rgba(120,225,255,.8)'; ctx.font = fontStr(600, 12, FONT); tracked(ctx, 'PRODUCT DEMO  ·  2026', rightX, rightY, 2.6, 'right');
    }
    // 顶部一条极细刻度线
    ctx.strokeStyle = 'rgba(130,190,225,.14)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(88, 108); ctx.lineTo(W - 92, 108); ctx.stroke();
    // 当前进度小点
    const px = lerp(88, W - 92, clamp(t / CH_DURATION, 0, 1)); ctx.fillStyle = 'rgba(110,220,255,.7)'; ctx.fillRect(px - 22, 107, 44, 2);
    ctx.restore();
  }

  function glassPanel(ctx, x, y, w, h, r, alpha) {
    ctx.save(); ctx.globalAlpha = alpha == null ? 1 : alpha;
    roundRect(ctx, x, y, w, h, r == null ? 16 : r);
    const g = ctx.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, 'rgba(9,25,42,.78)'); g.addColorStop(1, 'rgba(4,13,24,.60)');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(124,198,255,.22)'; ctx.lineWidth = 1; ctx.stroke();
    // 顶部高光
    ctx.beginPath(); ctx.moveTo(x + 18, y + 0.5); ctx.lineTo(x + Math.min(w * 0.45, 150), y + 0.5);
    ctx.strokeStyle = 'rgba(116,225,255,.7)'; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.restore();
  }

  function drawIntro(ctx, t) {
    const a = fadeIO(t, 0.55, 4.35, 0.85, 0.45); if (a <= 0.002) return;
    ctx.save(); ctx.globalAlpha = a;
    const x = 112, y = 846;
    const tg = ctx.createLinearGradient(x, y + 25, x + 880, y + 120);
    tg.addColorStop(0, '#ffffff'); tg.addColorStop(0.7, '#dcefff'); tg.addColorStop(1, '#8ecbff');
    ctx.fillStyle = tg; ctx.font = fontStr(800, 78, FONT); ctx.textAlign = 'left';
    tracked(ctx, '从一束光，到一组数据', x, y + 92, 2.2);
    ctx.fillStyle = 'rgba(184,214,240,.88)'; ctx.font = fontStr(500, 25, FONT);
    ctx.fillText('LPDM 光功率检测模块  ·  年终产品演示', x + 3, y + 144);
    ctx.strokeStyle = 'rgba(110,220,255,.32)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x + 3, y + 162); ctx.lineTo(x + 760, y + 162); ctx.stroke();
    ctx.restore();
  }

  function drawChapterTitle(ctx, c, t) {
    const a = fadeIO(t, c.t0 + 0.28, c.t1 - 0.08, 0.45, 0.36); if (a <= 0.002) return;
    ctx.save(); ctx.globalAlpha = a; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const x = 108;
    ctx.fillStyle = 'rgba(118,225,255,.95)'; ctx.font = fontStr(600, 17, FONT_NUM);
    tracked(ctx, `${c.n}  /  ${c.en}`, x, 824, 3.0);
    const tg = ctx.createLinearGradient(x, 840, x + 720, 940); tg.addColorStop(0, '#ffffff'); tg.addColorStop(1, '#b8ddff');
    ctx.fillStyle = tg; ctx.font = fontStr(800, 62, FONT);
    tracked(ctx, c.cn, x - 2, 895, 3.2);
    ctx.fillStyle = 'rgba(182,214,240,.86)'; ctx.font = fontStr(500, 22, FONT);
    ctx.fillText(c.sub, x + 2, 940);
    // 左侧小竖线
    ctx.fillStyle = 'rgba(110,220,255,.85)'; ctx.fillRect(x - 26, 826, 3, 116);
    ctx.restore();
  }

  function drawChapterPanel(ctx, t) {
    const c = CHAPTERS.find((x) => x.key !== 'in' && t >= x.t0 && t <= x.t1); if (!c) return;
    if (c.key === 'all') return; // 装配全景章节不再显示右侧面板
    const a = fadeIO(t, c.t0 + 0.34, c.t1 - 0.12, 0.45, 0.36); if (a <= 0.002) return;
    ctx.save(); ctx.globalAlpha = a;
    const x = 1432, y = 190, w = 396, h = 482;
    glassPanel(ctx, x, y, w, h, 16, 1);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(112,225,255,.92)'; ctx.font = fontStr(600, 12, FONT);
    tracked(ctx, `${c.en}  /  ${c.n}`, x + 28, y + 40, 2.2);
    ctx.fillStyle = 'rgba(236,248,255,.97)'; ctx.font = fontStr(700, 27, FONT);
    ctx.fillText(c.cn, x + 28, y + 79);
    const ug = ctx.createLinearGradient(x + 28, 0, x + w - 28, 0); ug.addColorStop(0, 'rgba(112,225,255,.55)'); ug.addColorStop(1, 'rgba(112,225,255,0)');
    ctx.strokeStyle = ug; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x + 28, y + 96); ctx.lineTo(x + w - 28, y + 96); ctx.stroke();
    if (c.key === 'split') drawSplitPanel(ctx, x, y, w, h, t);
    else if (c.key === 'shape') drawShapePanel(ctx, x, y, w, h, t);
    else if (c.key === 'pd') drawPdPanel(ctx, x, y, w, h, t);
    else if (c.key === 'all') drawAllPanel(ctx, x, y, w, h, t);
    ctx.restore();
  }

  function arrowHead(ctx, x, y, ang, size, color) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang); ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-size, -size * 0.46); ctx.lineTo(-size, size * 0.46); ctx.closePath(); ctx.fill(); ctx.restore();
  }

  function drawSplitPanel(ctx, x, y, w, h, t) {
    const cx = x + 196, cy = y + 242;
    // 点阵
    ctx.fillStyle = 'rgba(120,190,235,.13)';
    for (let gx = x + 28; gx <= x + w - 24; gx += 22) for (let gy = y + 122; gy <= y + 352; gy += 22) { ctx.beginPath(); ctx.arc(gx, gy, 0.9, 0, 6.2832); ctx.fill(); }
    const pulse = 0.72 + 0.28 * Math.sin(t * 4.2);
    // 入射光束（沿 X 轴）
    ctx.strokeStyle = 'rgba(255,126,86,.95)'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(x + 44, cy); ctx.lineTo(cx - 5, cy); ctx.stroke();
    arrowHead(ctx, cx - 3, cy, 0, 8, 'rgba(255,150,105,.95)');
    ctx.fillStyle = 'rgba(255,170,128,.9)'; ctx.font = fontStr(500, 13.5, FONT); ctx.textAlign = 'left'; ctx.fillText('X 轴入射', x + 44, cy - 12);
    // 99% 透射光：穿过 45° 分光镜后沿 X 轴继续向前
    ctx.strokeStyle = 'rgba(255,126,86,.98)'; ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(cx + 8, cy); ctx.lineTo(x + w - 46, cy); ctx.stroke();
    arrowHead(ctx, x + w - 42, cy, 0, 10, 'rgba(255,160,112,.98)');
    ctx.fillStyle = 'rgba(255,186,142,.98)'; ctx.font = fontStr(700, 14, FONT); ctx.textAlign = 'right'; ctx.fillText('99% 透射', x + w - 28, cy - 12);
    // 45° 分光面
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(-Math.PI / 4);
    ctx.strokeStyle = `rgba(255,196,106,${(0.55 + 0.35 * pulse).toFixed(3)})`; ctx.lineWidth = 3.2; ctx.beginPath(); ctx.moveTo(-66, 0); ctx.lineTo(66, 0); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,196,106,.25)'; ctx.lineWidth = 10; ctx.beginPath(); ctx.moveTo(-66, 0); ctx.lineTo(66, 0); ctx.stroke();
    ctx.restore();
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(255,220,160,.95)'; ctx.font = fontStr(600, 13.5, FONT); ctx.fillText('45° 分光镜', cx + 12, cy + 70);
    // 1% 反射光：向上进入匀化/探测光路（细束）
    ctx.strokeStyle = 'rgba(112,226,255,.95)'; ctx.lineWidth = 1.9; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, y + 136); ctx.stroke();
    arrowHead(ctx, cx, y + 130, -Math.PI / 2, 8, 'rgba(125,230,255,.95)');
    ctx.fillStyle = 'rgba(145,228,255,.96)'; ctx.font = fontStr(700, 14, FONT); ctx.fillText('1% 反射', cx + 12, y + 154);
    ctx.fillStyle = 'rgba(145,210,240,.72)'; ctx.font = fontStr(500, 12, FONT); ctx.fillText('进入匀化 / 探测', cx + 12, y + 175);
    // 90° 圆弧（反射角）
    ctx.strokeStyle = 'rgba(120,215,255,.55)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(cx, cy, 46, Math.PI, Math.PI * 1.5); ctx.stroke();
    ctx.fillStyle = 'rgba(160,220,250,.9)'; ctx.font = fontStr(600, 13, FONT_NUM); ctx.textAlign = 'center'; ctx.fillText('90°', cx - 34, cy - 22);
    // 底部说明
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(232,244,255,.94)'; ctx.font = fontStr(600, 15.5, FONT);
    ctx.fillText('45° 分光：1% 反射 / 99% 透射', x + 28, y + 410);
    ctx.fillStyle = 'rgba(176,206,234,.82)'; ctx.font = fontStr(500, 14, FONT);
    ctx.fillText('1% 反射向上，进入匀化整形与探测光路；', x + 28, y + 438);
    ctx.fillText('99% 透射光沿 X 轴继续向前传输。', x + 28, y + 460);
  }

  function waveCurve(kind, u) {
    if (kind === 'g') return Math.exp(-(u * u) / (2 * 0.22 * 0.22));
    return 1 / (1 + Math.exp((Math.abs(u) - 0.62) / 0.055));
  }
  function drawShapePanel(ctx, x, y, w, h, t) {
    const p = smooth(18.2, 20.8, t);
    const cy = y + 172, r = 43;
    // 左：高斯光斑
    const lx = x + 104, rx = x + 292;
    const gl = ctx.createRadialGradient(lx, cy, 0, lx, cy, r);
    gl.addColorStop(0, 'rgba(255,220,180,.95)'); gl.addColorStop(0.28, 'rgba(255,150,95,.8)'); gl.addColorStop(0.62, 'rgba(255,96,62,.32)'); gl.addColorStop(1, 'rgba(255,80,40,0)');
    ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(lx, cy, r, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = 'rgba(255,170,120,.28)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(lx, cy, r, 0, 6.2832); ctx.stroke();
    // 右：平顶光斑
    const gr = ctx.createRadialGradient(rx, cy, 0, rx, cy, r);
    gr.addColorStop(0, `rgba(190,247,255,${0.9 * (0.35 + 0.65 * p)})`); gr.addColorStop(0.66, `rgba(112,232,255,${0.8 * (0.35 + 0.65 * p)})`); gr.addColorStop(0.86, `rgba(96,210,255,${0.32 * (0.35 + 0.65 * p)})`); gr.addColorStop(1, 'rgba(90,200,255,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(rx, cy, r * (0.88 + 0.12 * p), 0, 6.2832); ctx.fill();
    ctx.strokeStyle = `rgba(126,235,255,${0.25 + 0.4 * p})`; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(rx, cy, r, 0, 6.2832); ctx.stroke();
    // 中间箭头
    ctx.strokeStyle = 'rgba(150,210,240,.6)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(lx + 54, cy); ctx.lineTo(rx - 56, cy); ctx.stroke();
    arrowHead(ctx, rx - 54, cy, 0, 7, 'rgba(160,225,250,.8)');
    ctx.fillStyle = 'rgba(160,200,228,.8)'; ctx.font = fontStr(500, 12, FONT); ctx.textAlign = 'center'; ctx.fillText('匀化', (lx + rx) / 2, cy - 10);
    // 标签
    ctx.fillStyle = 'rgba(235,244,252,.9)'; ctx.font = fontStr(600, 13.5, FONT); ctx.fillText('入射光斑', lx, cy + r + 24);
    ctx.fillStyle = 'rgba(140,205,235,.72)'; ctx.font = fontStr(500, 10.5, FONT_NUM); tracked(ctx, 'GAUSSIAN', lx, cy + r + 42, 1.6, 'center');
    ctx.fillStyle = `rgba(170,237,255,${0.55 + 0.4 * p})`; ctx.font = fontStr(600, 13.5, FONT); ctx.fillText('匀化后光斑', rx, cy + r + 24);
    ctx.fillStyle = 'rgba(140,205,235,.72)'; ctx.font = fontStr(500, 10.5, FONT_NUM); tracked(ctx, 'FLAT-TOP', rx, cy + r + 42, 1.6, 'center');
    // 强度分布曲线
    const gx0 = x + 40, gx1 = x + w - 40, gy0 = y + 291, gy1 = y + 388;
    ctx.strokeStyle = 'rgba(120,185,225,.14)'; ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) { const gy = lerp(gy0, gy1, i / 3); ctx.beginPath(); ctx.moveTo(gx0, gy); ctx.lineTo(gx1, gy); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(gx0, gy1 + 1); ctx.lineTo(gx1, gy1 + 1); ctx.strokeStyle = 'rgba(150,205,235,.35)'; ctx.stroke();
    function plot(kind, alpha, color, lw, morph) {
      ctx.beginPath();
      for (let i = 0; i <= 120; i++) {
        const u = -1 + (i / 120) * 2; let v = waveCurve(kind, u); if (morph !== undefined) v = lerp(waveCurve('g', u), waveCurve('f', u), morph);
        const px = lerp(gx0, gx1, i / 120), py = gy1 - v * ((gy1 - gy0) * 0.86);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.stroke(); ctx.globalAlpha = 1;
    }
    // 当前整形状态曲线 + 面积填充
    ctx.save(); ctx.beginPath();
    for (let i = 0; i <= 120; i++) {
      const u = -1 + (i / 120) * 2; const v = lerp(waveCurve('g', u), waveCurve('f', u), p);
      const px = lerp(gx0, gx1, i / 120), py = gy1 - v * ((gy1 - gy0) * 0.86);
      if (i === 0) { ctx.moveTo(px, gy1); ctx.lineTo(px, py); } else ctx.lineTo(px, py);
    }
    ctx.lineTo(gx1, gy1); ctx.closePath();
    const ag = ctx.createLinearGradient(0, gy0, 0, gy1); ag.addColorStop(0, 'rgba(96,220,255,.22)'); ag.addColorStop(1, 'rgba(96,220,255,0)');
    ctx.fillStyle = ag; ctx.fill(); ctx.restore();
    plot('g', 0.95 * (1 - 0.55 * p), 'rgba(255,137,92,.9)', 2.0);
    plot('m', 0.95, 'rgba(112,230,255,.95)', 2.3, p);
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(150,198,228,.7)'; ctx.font = fontStr(500, 11, FONT); ctx.fillText('光强分布', gx0, gy0 - 9);
    ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(150,198,228,.55)'; ctx.font = fontStr(500, 10.5, FONT_NUM); tracked(ctx, 'G  →  FLAT', gx1, gy0 - 9, 1.2, 'right');
    // 底部说明
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(236,246,255,.94)'; ctx.font = fontStr(600, 15.5, FONT); ctx.fillText('两片 DGUV10-120 匀化片', x + 28, y + 414);
    ctx.fillStyle = 'rgba(176,206,234,.82)'; ctx.font = fontStr(500, 14, FONT);
    ctx.fillText('1% 反射取样光先经匀化片整形，', x + 28, y + 440);
    ctx.fillText('为后级功率检测提供稳定照明。', x + 28, y + 462);
  }

  function waveSample(u, t) {
    return Math.sin(u * 11.5 + t * 2.2) * 0.34 * Math.sin(u * Math.PI) + Math.sin(u * 23.0 - t * 1.6) * 0.10 * Math.sin(u * Math.PI * 2.0) + Math.sin(u * 5.2 + t * 0.9) * 0.08;
  }
  function drawPdPanel(ctx, x, y, w, h, t) {
    // 运算放大器（三角形）电路符号：光信号 → 运放 → 电信号
    const cx = x + 182, cy = y + 178;
    // 输入/输出导线（上方为反相输入 −，下方为同相输入 +）
    ctx.strokeStyle = 'rgba(150,215,245,.62)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x + 24, cy - 17); ctx.lineTo(cx - 52, cy - 17);
    ctx.moveTo(x + 24, cy + 17); ctx.lineTo(cx - 52, cy + 17);
    ctx.moveTo(cx + 44, cy); ctx.lineTo(cx + 96, cy);
    ctx.stroke();
    // 同相端接地
    const gx = x + 34;
    ctx.beginPath();
    ctx.moveTo(gx, cy + 17); ctx.lineTo(gx, cy + 28);
    ctx.moveTo(gx - 10, cy + 28); ctx.lineTo(gx + 10, cy + 28);
    ctx.moveTo(gx - 6, cy + 34); ctx.lineTo(gx + 6, cy + 34);
    ctx.moveTo(gx - 2, cy + 40); ctx.lineTo(gx + 2, cy + 40);
    ctx.stroke();
    // 反馈电阻（输出 → 反相输入）
    ctx.beginPath();
    ctx.moveTo(cx + 78, cy); ctx.lineTo(cx + 78, cy - 58); ctx.lineTo(cx + 52, cy - 58);
    ctx.moveTo(cx + 18, cy - 58); ctx.lineTo(cx - 20, cy - 58); ctx.lineTo(cx - 20, cy - 17);
    ctx.stroke();
    roundRect(ctx, cx + 17, cy - 65, 36, 14, 3);
    ctx.fillStyle = 'rgba(10,28,46,.94)'; ctx.fill();
    ctx.strokeStyle = 'rgba(140,215,250,.66)'; ctx.lineWidth = 1.3; ctx.stroke();
    ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(170,220,245,.82)'; ctx.font = fontStr(500, 11, FONT_MONO);
    ctx.fillText('Rf', cx + 35, cy - 72);
    // 三角形符号
    const triL = cx - 52, triR = cx + 44, triH = 42;
    const tg = ctx.createLinearGradient(cx - 52, cy - triH, cx + 44, cy + triH);
    tg.addColorStop(0, 'rgba(34,62,92,.96)'); tg.addColorStop(0.55, 'rgba(17,38,60,.98)'); tg.addColorStop(1, 'rgba(10,24,40,.98)');
    ctx.beginPath(); ctx.moveTo(triL, cy - triH); ctx.lineTo(triL, cy + triH); ctx.lineTo(triR, cy); ctx.closePath();
    ctx.fillStyle = tg; ctx.fill(); ctx.strokeStyle = 'rgba(130,225,255,.82)'; ctx.lineWidth = 1.8; ctx.stroke();
    // + / − 端子
    ctx.fillStyle = 'rgba(235,248,255,.95)'; ctx.font = fontStr(700, 18, FONT_NUM); ctx.textAlign = 'center';
    ctx.fillText('−', triL + 18, cy - 9);
    ctx.fillText('+', triL + 18, cy + 29);
    // 运放标识
    ctx.fillStyle = 'rgba(170,225,250,.80)'; ctx.font = fontStr(600, 12, FONT); ctx.fillText('运放', cx + 2, cy + 4);
    // 左右信号标签
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(255,165,120,.92)'; ctx.font = fontStr(500, 12.5, FONT);
    ctx.fillText('光信号 IN', x + 24, cy - 32);
    ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(130,230,255,.92)';
    ctx.fillText('电信号 OUT', x + w - 24, cy - 14);
    // 波形
    const wx = x + 34, wy = y + 266, ww = w - 68, wh = 124, mid = wy + wh / 2;
    ctx.strokeStyle = 'rgba(120,185,225,.14)'; ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) { const gy = lerp(wy, wy + wh, i / 3); ctx.beginPath(); ctx.moveTo(wx, gy); ctx.lineTo(wx + ww, gy); ctx.stroke(); }
    ctx.beginPath();
    for (let i = 0; i <= 160; i++) {
      const u = i / 160; const yv = waveSample(u, t) * Math.sin(u * Math.PI); const px = wx + u * ww, py = mid - yv * wh * 1.25;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = 'rgba(104,226,255,.95)'; ctx.lineWidth = 2.0; ctx.stroke();
    // 扫描线
    const su = (t * 0.33) % 1, sx = wx + su * ww;
    ctx.strokeStyle = 'rgba(130,235,255,.35)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(sx, wy); ctx.lineTo(sx, wy + wh); ctx.stroke();
    const sy = mid - waveSample(su, t) * Math.sin(su * Math.PI) * wh * 1.25;
    ctx.fillStyle = 'rgba(190,248,255,.95)'; ctx.beginPath(); ctx.arc(sx, sy, 3.6, 0, 6.2832); ctx.fill();
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(150,198,228,.7)'; ctx.font = fontStr(500, 11, FONT); ctx.fillText('实时采样波形', wx, wy - 9);
    // 底部
    ctx.fillStyle = 'rgba(236,246,255,.94)'; ctx.font = fontStr(600, 15.5, FONT); ctx.fillText('光电探测 → 电信号转换', x + 28, y + 414);
    ctx.fillStyle = 'rgba(176,206,234,.82)'; ctx.font = fontStr(500, 14, FONT);
    ctx.fillText('1% 反射取样光垂直入射探测器窗口，', x + 28, y + 440);
    ctx.fillText('经运放调理后实时输出，用于连续监测。', x + 28, y + 462);
  }

  function drawAllPanel(ctx, x, y, w, h, t) {
    const cx = x + 198;
    // 三层结构示意图
    const blocks = [
      { y: y + 140, c1: 'rgba(112,226,255,.20)', c2: 'rgba(112,226,255,.75)', label: '功率检测模块' },
      { y: y + 196, c1: 'rgba(255,160,105,.16)', c2: 'rgba(255,160,105,.65)', label: '匀化衰减组件' },
      { y: y + 252, c1: 'rgba(150,175,230,.18)', c2: 'rgba(150,175,230,.7)', label: '装配基座' },
    ];
    for (const b of blocks) {
      roundRect(ctx, x + 112, b.y, 172, 36, 8); ctx.fillStyle = b.c1; ctx.fill(); ctx.strokeStyle = b.c2; ctx.lineWidth = 1.1; ctx.stroke();
      ctx.fillStyle = 'rgba(226,242,255,.9)'; ctx.font = fontStr(600, 12.5, FONT); ctx.textAlign = 'center'; ctx.fillText(b.label, x + 198, b.y + 23);
    }
    ctx.strokeStyle = 'rgba(120,200,240,.4)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x + 302, y + 158); ctx.lineTo(x + 322, y + 158); ctx.lineTo(x + 322, y + 270); ctx.lineTo(x + 302, y + 270); ctx.stroke();
    ctx.fillStyle = 'rgba(160,205,235,.72)'; ctx.font = fontStr(500, 11, FONT); ctx.textAlign = 'center'; ctx.fillText('光路', x + 332, y + 218);
    // 清单
    const items = ['3D 装配结构  ·  8 件核心零件', '光路分配  ·  1% 反射测量 / 99% 透射', '透明剖视  ·  一键复现产品演示'];
    ctx.textAlign = 'left'; ctx.font = fontStr(500, 14.5, FONT); ctx.fillStyle = 'rgba(215,233,250,.9)';
    items.forEach((it, i) => { ctx.fillStyle = 'rgba(110,225,255,.9)'; ctx.fillText('•', x + 28, y + 352 + i * 29); ctx.fillStyle = 'rgba(215,233,250,.9)'; ctx.fillText(it, x + 46, y + 352 + i * 29); });
    ctx.fillStyle = 'rgba(176,206,234,.82)'; ctx.font = fontStr(500, 14, FONT);
    ctx.fillText('从结构到光路，完整呈现检测原理。', x + 28, y + 456);
  }

  function drawCallout(ctx, worldPoint, title, sub, alpha, sidePref) {
    if (alpha <= 0.002) return;
    const p = projectWorld(worldPoint); if (!p || p.z > 1) return;
    ctx.save(); ctx.globalAlpha = alpha;
    const tw = (() => { ctx.font = fontStr(700, 21, FONT); return ctx.measureText(title).width; })();
    ctx.font = fontStr(500, 13, FONT); const sw = ctx.measureText(sub).width;
    const bw = Math.max(tw, sw) + 44, bh = 70;
    const side = sidePref || (p.x > W * 0.55 ? 'left' : 'right');
    let lx = side === 'right' ? p.x + 112 : p.x - 112 - bw;
    let ly = p.y - 104;
    lx = clamp(lx, 486, W - 516); ly = clamp(ly, 150, 900);
    const ex = side === 'right' ? lx : lx + bw, ey = ly + bh / 2;
    // 引导线
    ctx.strokeStyle = 'rgba(120,220,255,.72)'; ctx.lineWidth = 1.4; ctx.beginPath();
    ctx.moveTo(p.x, p.y); ctx.lineTo(lerp(p.x, ex, 0.45), ey); ctx.lineTo(ex, ey); ctx.stroke();
    // 端点圆环
    const pr = 3.2 + 1.6 * (0.5 + 0.5 * Math.sin(S.time * 6));
    ctx.fillStyle = 'rgba(185,245,255,.98)'; ctx.beginPath(); ctx.arc(p.x, p.y, 3.2, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = 'rgba(120,220,255,.42)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(p.x, p.y, 10 + pr, 0, 6.2832); ctx.stroke();
    // 标签框
    roundRect(ctx, lx, ly, bw, bh, 12);
    const bg = ctx.createLinearGradient(lx, ly, lx + bw, ly + bh); bg.addColorStop(0, 'rgba(8,24,40,.90)'); bg.addColorStop(1, 'rgba(5,14,25,.78)');
    ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = 'rgba(124,205,255,.34)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#75e2ff'; ctx.fillRect(lx, ly + 12, 3, bh - 24);
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(240,250,255,.97)'; ctx.font = fontStr(700, 21, FONT); ctx.fillText(title, lx + 20, ly + 31);
    ctx.fillStyle = 'rgba(160,215,242,.86)'; ctx.font = fontStr(500, 13, FONT); ctx.fillText(sub, lx + 20, ly + 53);
    ctx.restore();
  }

  function drawCallouts(ctx, t) {
    drawCallout(ctx, [MIRROR[0] - 18, MIRROR[1], 0], '激光入射', '红色激光 · 沿 X 轴进入检测模块', fadeIO(t, 5.2, 9.3, 0.5, 0.38), 'right');
    drawCallout(ctx, [MIRROR[0], MIRROR[1], 0], '45° 分光', '1% 反射向上 · 99% 透射沿 X 轴', fadeIO(t, 10.6, 15.35, 0.5, 0.38), 'left');
    drawCallout(ctx, [PLATE_MID[0], 77, PLATE_MID[2]], '匀化片 ×2', 'DGUV10-120 · 1% 取样光整形', fadeIO(t, 16.4, 23.3, 0.5, 0.38), 'left');
    drawCallout(ctx, PD_POINT, 'PD 光电探测', '1% 取样光 → 电信号 · 实时监测', fadeIO(t, 24.8, 29.8, 0.5, 0.38), 'right');
  }

  function drawFlare(ctx, worldPoint, strength, color) {
    if (strength <= 0.002) return;
    const p = projectWorld(worldPoint); if (!p || p.z > 1) return;
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = clamp(strength, 0, 1);
    const r = 120 * strength + 40;
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    g.addColorStop(0, hexA(color, 0.55)); g.addColorStop(0.35, hexA(color, 0.16)); g.addColorStop(1, hexA(color, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.2832); ctx.fill();
    // 横向拉伸的星芒
    ctx.save(); ctx.translate(p.x, p.y); ctx.scale(1, 0.035);
    const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, 260);
    sg.addColorStop(0, hexA(color, 0.8 * strength)); sg.addColorStop(0.5, hexA(color, 0.25 * strength)); sg.addColorStop(1, hexA(color, 0));
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(0, 0, 260, 0, 6.2832); ctx.fill(); ctx.restore();
    ctx.restore();
  }

  function drawAtmosphere(ctx, t) {
    drawFlare(ctx, [MIRROR[0], MIRROR[1], 0], 0.55 * smooth(9.8, 10.6, t) * (1 - smooth(13.5, 15.2, t)), '#ffb566');
    drawFlare(ctx, PD_POINT, 0.75 * smooth(24.5, 25.6, t) * (1 - 0.55 * smooth(29.8, 31.2, t)), '#84e8ff');
    drawFlare(ctx, [PLATE_MID[0], 77.5, PLATE_MID[2]], 0.35 * smooth(16.5, 18.4, t) * (1 - smooth(22.8, 24.0, t)), '#79e2ff');
  }

  function drawTimeline(ctx, t) {
    const a = smooth(1.1, 2.0, t) * (1 - smooth(37.0, 37.8, t)); if (a <= 0.002) return;
    ctx.save(); ctx.globalAlpha = a * 0.9;
    const x0 = 136, x1 = W - 136, y = 1028;
    ctx.strokeStyle = 'rgba(140,195,230,.18)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
    const prog = clamp(t / CH_DURATION, 0, 1), px = lerp(x0, x1, prog);
    const pg = ctx.createLinearGradient(x0, 0, x1, 0); pg.addColorStop(0, 'rgba(110,225,255,.25)'); pg.addColorStop(0.65, 'rgba(110,225,255,.9)'); pg.addColorStop(1, 'rgba(170,140,255,.85)');
    ctx.strokeStyle = pg; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(px, y); ctx.stroke();
    ctx.fillStyle = 'rgba(215,245,255,.98)'; ctx.beginPath(); ctx.arc(px, y, 3.4, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = 'rgba(110,225,255,.35)'; ctx.beginPath(); ctx.arc(px, y, 8, 0, 6.2832); ctx.stroke();
    ctx.font = fontStr(500, 12, FONT); ctx.textBaseline = 'alphabetic';
    CHAPTERS.forEach((c, i) => {
      const cx = lerp(x0, x1, c.t0 / CH_DURATION); const active = t >= c.t0 && t < c.t1;
      ctx.fillStyle = active ? 'rgba(130,235,255,.95)' : 'rgba(150,195,225,.44)';
      ctx.beginPath(); ctx.arc(cx, y, active ? 3.2 : 2.2, 0, 6.2832); ctx.fill();
      ctx.textAlign = 'left'; ctx.font = fontStr(active ? 600 : 500, 11.5, FONT);
      ctx.fillText(c.n + '  ' + c.cn, cx + 9, y - 13);
    });
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(150,195,225,.6)'; ctx.font = fontStr(500, 12, FONT_MONO); ctx.fillText(fmtTime(t), x0, y + 26);
    ctx.textAlign = 'right'; ctx.fillText(fmtTime(DURATION), x1, y + 26);
    ctx.restore();
  }

  let noiseCanvas = null;
  function drawGrain(ctx, t) {
    if (!noiseCanvas) {
      noiseCanvas = document.createElement('canvas'); noiseCanvas.width = 160; noiseCanvas.height = 160;
      const g = noiseCanvas.getContext('2d'), id = g.createImageData(160, 160);
      let seed = 1337; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      for (let i = 0; i < 160 * 160; i++) { const v = rnd() < 0.5 ? 0 : 255; id.data[i * 4] = v; id.data[i * 4 + 1] = v; id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = Math.floor(rnd() * 70); }
      g.putImageData(id, 0, 0);
    }
    const pat = ctx.createPattern(noiseCanvas, 'repeat');
    ctx.save(); ctx.globalCompositeOperation = 'soft-light'; ctx.globalAlpha = 0.22;
    const ox = Math.floor((t * 53) % 160), oy = Math.floor((t * 37) % 160);
    ctx.translate(-ox, -oy); ctx.fillStyle = pat; ctx.fillRect(ox, oy, W, H); ctx.restore();
  }

  function drawOutro(ctx, t) {
    const a = fadeIO(t, 33.55, 37.9, 1.25, 0.8); if (a <= 0.002) return;
    ctx.save();
    ctx.fillStyle = `rgba(2,7,13,${(0.52 * a).toFixed(3)})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = a; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(112,225,255,.9)'; ctx.font = fontStr(600, 17, FONT); tracked(ctx, 'THANK YOU FOR WATCHING', W / 2, 396, 6.0, 'center');
    const tg = ctx.createLinearGradient(W / 2 - 520, 430, W / 2 + 520, 560); tg.addColorStop(0, '#ffffff'); tg.addColorStop(1, '#a9d8ff');
    ctx.fillStyle = tg; ctx.font = fontStr(800, 82, FONT); tracked(ctx, 'LPDM 光功率检测模块', W / 2, 512, 2.0, 'center');
    ctx.strokeStyle = 'rgba(120,225,255,.46)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(W / 2 - 250, 552); ctx.lineTo(W / 2 + 250, 552); ctx.stroke();
    ctx.fillStyle = 'rgba(214,235,252,.92)'; ctx.font = fontStr(500, 28, FONT); ctx.fillText('装配 · 光路 · 监测  ·  一体化产品演示', W / 2, 608);
    ctx.fillStyle = 'rgba(150,200,230,.65)'; ctx.font = fontStr(500, 14, FONT); tracked(ctx, '3D ASSEMBLY  /  OPTICAL PATH  /  REAL-TIME PD', W / 2, 668, 2.4, 'center');
    ctx.fillStyle = 'rgba(170,210,238,.55)'; ctx.font = fontStr(500, 14, FONT); tracked(ctx, 'sld-preview  ·  2026', W / 2, 842, 1.8, 'center');
    ctx.restore();
  }

  function drawFrame(t) {
    const ctx = S.ctx2d, C = S.ctxObj, THREE = C.THREE;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    drawBackdrop(ctx, t);
    applyCamera(t);
    updateParts(t);
    updateFx(t);
    C.renderer.render(C.scene, C.camera);
    try { ctx.drawImage(C.renderer.domElement, 0, 0, W, H); } catch (e) {}
    drawAtmosphere(ctx, t);
    drawChapterPanel(ctx, t);
    drawCallouts(ctx, t);
    drawGrain(ctx, t);
    // 开场从黑淡入、结尾淡出
    const blackIn = 1 - smooth(0.0, 1.0, t), blackOut = smooth(37.25, 38.0, t);
    const ba = Math.max(blackIn, blackOut);
    if (ba > 0.001) { ctx.fillStyle = `rgba(0,0,0,${ba.toFixed(3)})`; ctx.fillRect(0, 0, W, H); }
  }

  // ---------------------------------------------------------------- boot
  function init() {
    const A = window.__assembly;
    if (!A || !A.ctx) { setTimeout(init, 40); return; }
    if (S) return;
    S = { active: false, time: 0, curTime: 0, playing: false, startWall: 0, raf: 0, ctxObj: A.ctx, A, roles: null, fx: null, old: null, demoRoot: null, stars: null };
    R = { demo: null, wb: null };
    injectStyles(); buildDom(); bindControls();
    window.__demo = {
      isActive: () => !!(S && S.active),
      enter: (opts) => enterDemo(opts || {}),
      exit: () => exitDemo(),
      record: () => recordDemo(),
      seek: (t) => { if (!S.active) return false; S.playing = false; S.time = clamp(Number(t) || 0, 0, DURATION); S.curTime = S.time; drawFrame(S.time); return true; },
      play: () => { if (!S.active) return false; if (S.time >= DURATION - 0.05) S.time = 0; S.startWall = performance.now() - S.time * 1000; S.playing = true; return true; },
      pause: () => { if (!S.active) return false; S.playing = false; S.curTime = S.time; return true; },
      getState: () => ({ active: !!(S && S.active), time: S ? S.time : 0, playing: !!(S && S.playing), recording: !!(R && R.demo), wbRecording: !!(R && R.wb), duration: DURATION }),
      startWorkbenchRecording: (mode) => startWorkbenchRecording(mode || 'canvas'),
      stopWorkbenchRecording: () => stopWorkbenchRecording(),
      timeline: CAM.map((c) => ({ t: c.t, p: c.p, l: c.l, f: c.f })),
      chapters: CHAPTERS,
      _S: S, _R: R,
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
