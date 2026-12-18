# -*- coding: utf-8 -*-
"""模型文件预览台 - 本地 HTTP 服务。

只依赖 Python 标准库即可启动；解析 SolidWorks 文件时调用本机安装的开源引擎：
  * sldprt-export（MIT）  : SLDPRT / SLDASM 内嵌显示网格、内嵌预览图、属性
  * OpenSW（AGPL-3.0）    : SLDDRW 工程图 → SVG
  * sld2step（AGPL-3.0）  : 无显示网格的 SLDPRT / SLDASM → GLB（OpenCASCADE 精确转换）

用法:
    python server.py [目录] [--port 8765] [--open]
"""
import argparse
import array
import hashlib
import io
import itertools
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent

TYPE_MAP = {
    ".sldprt": ("part", "零件", "SLDPRT"),
    ".sldasm": ("assembly", "装配体", "SLDASM"),
    ".slddrw": ("drawing", "工程图", "SLDDRW"),
    ".stl": ("mesh", "网格模型", "STL"),
    ".glb": ("mesh", "网格模型", "GLB"),
    ".gltf": ("mesh", "网格模型", "GLTF"),
    ".step": ("cad", "STEP", "STEP"),
    ".stp": ("cad", "STEP", "STEP"),
    ".png": ("image", "图片", "PNG"),
    ".jpg": ("image", "图片", "JPG"),
    ".jpeg": ("image", "图片", "JPG"),
    ".webp": ("image", "图片", "WEBP"),
    ".gif": ("image", "图片", "GIF"),
    ".bmp": ("image", "图片", "BMP"),
    ".svg": ("image", "图片", "SVG"),
    ".pdf": ("pdf", "PDF", "PDF"),
}
DEFAULT_TYPES = {".sldprt", ".sldasm", ".slddrw"}
SW_SUFFIXES = {".sldprt", ".sldasm", ".slddrw"}
MODEL_SUFFIXES = {".sldprt", ".sldasm"}
CAD_SUFFIXES = {".step", ".stp"}
VIEW_SUFFIXES = MODEL_SUFFIXES | CAD_SUFFIXES

# 企业透明加密软件给密文文件加的文件头（开源解析器无法解密）
TSD_HEADER = b"%TSD-Header-###%"

_DESKTOP_DIR = os.path.join(os.path.expanduser("~"), "Desktop")
_NEW_FOLDER_DIR = r"C:\Users\HUAWEI\Desktop\新建文件夹"
_FINAL_MODEL_DIR = os.path.join(_NEW_FOLDER_DIR, "新版模型3D-最终版")
_OLD_MODEL_DIR = os.path.join(_NEW_FOLDER_DIR, "新版模型3D-2")
if os.path.isdir(_FINAL_MODEL_DIR):
    _START_DIR = _FINAL_MODEL_DIR
elif os.path.isdir(_NEW_FOLDER_DIR):
    _START_DIR = _NEW_FOLDER_DIR
elif os.path.isdir(_DESKTOP_DIR):
    _START_DIR = _DESKTOP_DIR
else:
    _START_DIR = os.path.expanduser("~")
BASE_DIR = os.path.abspath(_START_DIR)

# ---------------------------------------------------------------------------
# 引擎目录发现：优先环境变量，其次随程序放置的 engine、上一级的 tools，
# 最后是本机工作区里的 tools（桌面版 server.py 副本可直接复用这套环境）。
# ---------------------------------------------------------------------------
def _find_tools_dir():
    candidates = []
    env = os.environ.get("SLD_PREVIEW_TOOLS")
    if env:
        candidates.append(Path(env))
    candidates += [
        APP_DIR / "engine",
        APP_DIR.parent / "tools",
        Path(r"C:\Users\HUAWEI\Documents\deepseek-harness\default-workspace\tools"),
    ]
    for cand in candidates:
        if (cand / "vendor" / "sldprt_export").is_dir() or (cand / "OpenSW" / "src").is_dir():
            return cand.resolve()
    return candidates[0].resolve()


TOOLS_DIR = _find_tools_dir()
CACHE_DIR = APP_DIR / "_cache"


def _add_engine_paths():
    """把两个开源解析库挂进 sys.path（包名不冲突：sldprt / sldprt_export）。"""
    for p in (TOOLS_DIR / "vendor", TOOLS_DIR / "OpenSW" / "src"):
        if p.is_dir() and str(p) not in sys.path:
            sys.path.insert(0, str(p))


def _venv_python():
    return TOOLS_DIR / "venv312" / "Scripts" / "python.exe"


def _ffmpeg_exe():
    """本机 ffmpeg（用于把浏览器 MediaRecorder 录下的 WebM 转成兼容 PPT 的 MP4）。"""
    cands = [TOOLS_DIR / "bin" / "ffmpeg.exe", APP_DIR / "bin" / "ffmpeg.exe",
             Path(sys.executable).with_name("ffmpeg.exe")]
    for p in cands:
        if p.is_file():
            return str(p)
    try:
        import imageio_ffmpeg
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and os.path.isfile(exe):
            return exe
    except Exception:
        pass
    return shutil.which("ffmpeg")


def _convert_webm_to_mp4(webm_full):
    """把上传的 WebM 转成 H.264/MP4（yuv420p + faststart）；成功返回 mp4 路径，失败返回 None。"""
    exe = _ffmpeg_exe()
    if not exe or not os.path.isfile(webm_full):
        return None
    stem, _ = os.path.splitext(webm_full)
    out = stem + ".mp4"
    n = 2
    while os.path.exists(out):
        out = "%s_%d.mp4" % (stem, n)
        n += 1
    # ffmpeg 子进程在中文/桌面路径写文件会被拒绝（Permission denied）：
    # 先输出到 ASCII 工作目录，再由 Python 复制到目标目录。
    tmp_dir = TOOLS_DIR.parent / ".sld-preview-tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp_out = tmp_dir / ("video_%s.mp4" % uuid.uuid4().hex[:10])
    cmd = [exe, "-y", "-hide_banner", "-loglevel", "error", "-i", webm_full, "-an",
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p",
           "-r", "30", "-movflags", "+faststart", str(tmp_out)]
    kw = {}
    if os.name == "nt":
        kw["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=600, **kw)
        if r.returncode == 0 and tmp_out.is_file() and tmp_out.stat().st_size > 0:
            shutil.copyfile(str(tmp_out), out)
            try:
                tmp_out.unlink()
            except OSError:
                pass
            return out
        sys.stderr.write("[ffmpeg] rc=%s %s\n" % (r.returncode, (r.stderr or b"").decode("utf-8", "replace")[-400:]))
    except Exception as exc:
        sys.stderr.write("[ffmpeg] %s\n" % exc)
    try:
        if tmp_out.exists():
            tmp_out.unlink()
    except OSError:
        pass
    return None


def _engine_status():
    vendor = TOOLS_DIR / "vendor" / "sldprt_export"
    opensw = TOOLS_DIR / "OpenSW" / "src" / "sldprt" / "drawing.py"
    sld2step_dir = TOOLS_DIR / "sld2step"
    node = shutil.which("node")
    return {
        "toolsDir": str(TOOLS_DIR),
        "sldprtExport": vendor.is_dir(),
        "openSW": opensw.is_file(),
        "sld2step": sld2step_dir.is_dir() and _venv_python().is_file(),
        "gltfpack": (sld2step_dir / "node_modules" / "gltfpack" / "cli.js").is_file(),
        "node": node,
    }


def _sld2step_ready():
    st = _engine_status()
    return bool(st["sld2step"] and st["gltfpack"] and st["node"])


# ---------------------------------------------------------------------------
# 通用工具
# ---------------------------------------------------------------------------
def safe_join(base, rel):
    """把前端传来的相对路径限制在 base 目录内。"""
    full = os.path.abspath(os.path.join(base, rel))
    if os.path.commonpath([base, full]) != base:
        raise ValueError("path outside base")
    return full


def _resolve(rel):
    return safe_join(BASE_DIR, rel)


def _stat_key(rel, full):
    st = os.stat(full)
    # 加入绝对路径：切换根目录后，同名相对路径不会误用另一个目录的缓存。
    return (os.path.normcase(os.path.abspath(full)), st.st_mtime_ns, st.st_size)


def _is_tsd_file(full):
    """判断是否为被企业透明加密软件包了一层文件头的文件。"""
    try:
        with open(full, "rb") as fh:
            return fh.read(len(TSD_HEADER)) == TSD_HEADER
    except OSError:
        return False


def _encrypted_message():
    return (
        "该文件带有企业透明加密文件头（%TSD-Header-###%），不是明文 SolidWorks 文件，"
        "开源解析引擎读到的只是密文，无法预览。请在有解密权限的环境里用 SolidWorks 打开，"
        "或先另存 / 导出为未加密的 SLDPRT、SLDASM、SLDDRW 后再放入目录。"
    )


def _find_plain_twin(full):
    """最终版目录里的文件被加密时，在「新版模型3D-2」中找同名未加密旧版。"""
    try:
        final_abs = os.path.abspath(_FINAL_MODEL_DIR)
        full_abs = os.path.abspath(full)
        if os.path.commonpath([os.path.normcase(final_abs), os.path.normcase(full_abs)]) != os.path.normcase(final_abs):
            return None
        rel_from_final = os.path.relpath(full_abs, final_abs).replace("\\", "/")
        old_base = os.path.abspath(_OLD_MODEL_DIR)
        candidate = safe_join(old_base, rel_from_final)
    except ValueError:
        return None
    if not os.path.isfile(candidate) or _is_tsd_file(candidate):
        return None
    if os.path.splitext(candidate)[1].lower() not in SW_SUFFIXES:
        return None
    return {
        "dir": old_base,
        "dirName": os.path.basename(old_base),
        "rel": os.path.relpath(candidate, old_base).replace("\\", "/"),
        "label": "新版模型3D-2 中的同名旧版（未加密）",
    }


_LOCK_GUARD = threading.Lock()
_LOCK_MAP = {}


def _lock_for(key):
    with _LOCK_GUARD:
        lock = _LOCK_MAP.get(key)
        if lock is None:
            lock = _LOCK_MAP[key] = threading.Lock()
        return lock


def scan_files(base):
    files = []
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = [
            d for d in dirnames
            if d not in ("sld-preview", "预览工具", "node_modules", ".git", "__pycache__", "_cache", "_装配输出")
            and not d.startswith(".")
        ]
        for fn in filenames:
            ext = os.path.splitext(fn)[1].lower()
            if ext not in TYPE_MAP:
                continue
            full = os.path.join(dirpath, fn)
            try:
                st = os.stat(full)
            except OSError:
                continue
            rel = os.path.relpath(full, base).replace("\\", "/")
            folder = os.path.dirname(rel)
            kind, label, badge = TYPE_MAP[ext]
            files.append({
                "name": fn,
                "rel": rel,
                "folder": folder if folder else "根目录",
                "folderPath": folder,
                "ext": ext.lstrip(".").upper(),
                "kind": kind,
                "typeLabel": label,
                "badge": badge,
                "size": st.st_size,
                "mtime": int(st.st_mtime),
                "encrypted": bool(_is_tsd_file(full)) if ext in SW_SUFFIXES else False,
            })
    files.sort(key=lambda f: (f["folderPath"].lower(), f["name"].lower()))
    folders = {}
    for f in files:
        key = f["folderPath"] or "根目录"
        folders[key] = folders.get(key, 0) + 1
    return {
        "base": base,
        "baseName": os.path.basename(base.rstrip("\\/")) or base,
        "generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "totalBytes": sum(f["size"] for f in files),
        "folders": [{"key": k, "label": k if k != "" else "根目录", "count": v}
                    for k, v in sorted(folders.items())],
        "files": files,
    }


# ---------------------------------------------------------------------------
# 目录选择：列子目录、快捷位置、切换当前预览根目录
# ---------------------------------------------------------------------------
def _list_drives():
    out = []
    for letter in "CDEFGHIJKLMNOPQRSTUVWXYZ":
        root = letter + ":\\"
        if os.path.isdir(root):
            out.append({"label": letter + ":", "path": root})
    return out


def _quick_dirs():
    cands = [
        ("最终版（新版模型3D-最终版）", _FINAL_MODEL_DIR),
        ("旧版（新版模型3D-2）", _OLD_MODEL_DIR),
        ("整个新建文件夹", _NEW_FOLDER_DIR),
        ("桌面", _DESKTOP_DIR),
        ("文档", os.path.join(os.path.expanduser("~"), "Documents")),
    ]
    out = []
    seen = set()
    for label, path in cands:
        p = os.path.abspath(path)
        key = os.path.normcase(p)
        if os.path.isdir(p) and key not in seen:
            seen.add(key)
            out.append({"label": label, "path": p})
    return out


def browse_dirs(raw_path=""):
    raw = (raw_path or "").strip().strip('"')
    if raw:
        expanded = os.path.expandvars(os.path.expanduser(raw))
        if not os.path.isabs(expanded):
            expanded = os.path.join(BASE_DIR, expanded)
        cur = os.path.abspath(expanded)
    else:
        cur = os.path.abspath(BASE_DIR)
    if os.path.isfile(cur):
        cur = os.path.dirname(cur)
    if not os.path.isdir(cur):
        raise ValueError("目录不存在：%s" % cur)
    dirs = []
    try:
        with os.scandir(cur) as it:
            for entry in it:
                try:
                    if entry.name.startswith(".") or entry.name in ("$RECYCLE.BIN", "System Volume Information"):
                        continue
                    if entry.is_dir(follow_symlinks=False):
                        dirs.append({"name": entry.name, "path": os.path.abspath(entry.path)})
                except OSError:
                    continue
    except PermissionError:
        raise ValueError("没有权限读取该目录：%s" % cur)
    except OSError as exc:
        raise ValueError("无法读取该目录：%s" % exc)
    dirs.sort(key=lambda d: d["name"].lower())
    truncated = len(dirs) > 500
    dirs = dirs[:500]
    parent = os.path.dirname(cur)
    if not parent or os.path.normcase(parent) == os.path.normcase(cur):
        parent = None
    return {
        "path": cur,
        "parent": parent,
        "dirs": dirs,
        "truncated": truncated,
        "drives": _list_drives(),
        "shortcuts": _quick_dirs(),
        "currentBase": BASE_DIR,
        "isCurrent": os.path.normcase(os.path.abspath(cur)) == os.path.normcase(os.path.abspath(BASE_DIR)),
    }


def set_base_dir(raw_path):
    global BASE_DIR
    raw = (raw_path or "").strip().strip('"')
    if not raw:
        raise ValueError("请输入文件夹路径")
    p = os.path.abspath(os.path.expandvars(os.path.expanduser(raw)))
    if not os.path.isdir(p):
        raise ValueError("目录不存在：%s" % p)
    BASE_DIR = p
    return p


# ---------------------------------------------------------------------------
# 内嵌预览图（SLDPRT / SLDASM / SLDDRW 的 PreviewPNG）
# ---------------------------------------------------------------------------
_PREVIEW_MEMO = {}


def _is_blank_png(data):
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(data)).convert("L")
        # 纯白/近白视为空白（大量 ECAD 占位文件存的是空白预览）
        nonwhite = 0
        pixels = im.getdata()
        for p in pixels:
            if p < 240:
                nonwhite += 1
                if nonwhite > 24:
                    return False
        return True
    except Exception:
        return False


def _preview_bytes(rel, full):
    key = _stat_key(rel, full)
    with _LOCK_GUARD:
        if key in _PREVIEW_MEMO:
            return _PREVIEW_MEMO[key]
    data = None
    try:
        _add_engine_paths()
        from sldprt_export.blocks import read_file, find_block
        blocks = read_file(Path(full))
        for name in ("PreviewPNG", "Preview"):
            block = find_block(blocks, name)
            if block is None:
                continue
            raw = block.inflate()
            if raw.startswith(b"\x89PNG\r\n\x1a\n"):
                data = raw
                break
        if data is not None and _is_blank_png(data):
            data = None
    except Exception:
        data = None
    with _LOCK_GUARD:
        if len(_PREVIEW_MEMO) > 400:
            _PREVIEW_MEMO.clear()
        _PREVIEW_MEMO[key] = data
    return data


# ---------------------------------------------------------------------------
# SLDPRT / SLDASM 属性与显示网格（sldprt-export）
# ---------------------------------------------------------------------------
def _inspect_model(full):
    _add_engine_paths()
    from sldprt_export.inspect import inspect
    return inspect(Path(full))


def _model_info(rel, full):
    ins = _inspect_model(full)
    d = ins.to_dict()
    feats = d.get("features") or []
    comps = d.get("components") or []
    d["featureCount"] = len(feats)
    d["componentCount"] = len(comps)
    d["features"] = feats[:24]
    d["components"] = comps[:24]
    preview_ok = _preview_bytes(rel, full) is not None
    cached_glb = _glb_cache_path(rel, full).is_file()
    return {
        "kind": "model",
        "savedMesh": bool(ins.has_saved_mesh),
        "preview": bool(preview_ok),
        "glbCached": bool(cached_glb),
        "glbReady": bool(cached_glb or _sld2step_ready()),
        "info": d,
    }


def _step_info(rel, full):
    """STEP / STP 的预览信息：按需读取并转成 GLB 后缓存。"""
    cached = _glb_cache_path(rel, full).is_file()
    converter = TOOLS_DIR / "sld2step" / "step_glb.py"
    return {
        "kind": "model",
        "savedMesh": False,
        "preview": False,
        "glbCached": bool(cached),
        "glbReady": bool(cached or (_sld2step_ready() and converter.is_file())),
        "step": True,
        "info": {
            "name": os.path.basename(full),
            "format": "STEP",
            "featureCount": 0,
            "componentCount": 0,
            "features": [],
            "components": [],
        },
    }


def _encrypted_info(full):
    return {
        "kind": "encrypted",
        "encrypted": True,
        "preview": False,
        "message": _encrypted_message(),
        "header": "%TSD-Header-###%",
        "alternate": _find_plain_twin(full),
    }


# ---------------------------------------------------------------------------
# SLDDRW 工程图（OpenSW → SVG）
# ---------------------------------------------------------------------------
def _drawing_key(rel, full):
    h = hashlib.sha1(("|".join(map(str, _stat_key(rel, full)))).encode("utf-8")).hexdigest()
    return h[:20]


def _drawing_dir():
    d = CACHE_DIR / "drawing"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _drawing_build(rel, full):
    """解析一张工程图并生成全部图纸页的 SVG，结果缓存到 _cache/drawing。"""
    key = _drawing_key(rel, full)
    out_dir = _drawing_dir()
    meta_path = out_dir / (key + ".json")
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            if all((out_dir / s["file"]).is_file() for s in meta["sheets"]):
                return meta
        except Exception:
            pass
    lock = _lock_for("drawing:" + key)
    with lock:
        if meta_path.is_file():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                if all((out_dir / s["file"]).is_file() for s in meta["sheets"]):
                    return meta
            except Exception:
                pass
        _add_engine_paths()
        from sldprt.drawing import read_drawing, to_svg
        drawing = read_drawing(Path(full))
        sheets = []
        for i, sheet in enumerate(drawing.feuilles):
            svg = to_svg(sheet)
            fname = "%s_s%d.svg" % (key, i)
            (out_dir / fname).write_text(svg, encoding="utf-8")
            sheets.append({
                "index": i,
                "name": getattr(sheet, "nom", None) or ("图纸 %d" % (i + 1)),
                "active": bool(getattr(sheet, "active", False)),
                "width": round(float(getattr(sheet, "largeur", 0) or 0), 1),
                "height": round(float(getattr(sheet, "hauteur", 0) or 0), 1),
                "elements": len(getattr(sheet, "elements", []) or []),
                "views": len(getattr(sheet, "vues", []) or []),
                "file": fname,
            })
        meta = {"key": key, "sheets": sheets}
        meta_path.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        return meta


def _drawing_info(rel, full):
    meta = _drawing_build(rel, full)
    q = urllib.parse.quote(rel, safe="")
    sheets = []
    for s in meta["sheets"]:
        item = dict(s)
        item.pop("file", None)
        item["svgUrl"] = "/api/drawing?rel=%s&sheet=%d&k=%s" % (q, s["index"], meta["key"])
        sheets.append(item)
    return {
        "kind": "drawing",
        "preview": _preview_bytes(rel, full) is not None,
        "sheets": sheets,
        "cacheKey": meta["key"],
    }


# ---------------------------------------------------------------------------
# 无显示网格模型的精确转换：sld2step / sldasm2step → GLB
# ---------------------------------------------------------------------------
def _glb_cache_path(rel, full):
    d = CACHE_DIR / "glb"
    d.mkdir(parents=True, exist_ok=True)
    return d / ("%s.glb" % _drawing_key(rel, full))


def _extract_report(out):
    lines = [ln.strip() for ln in out.replace("\r", "\n").split("\n") if ln.strip()]
    picked = [ln for ln in lines if ln.startswith(("OK ", "WARN ", "FAIL ", "FAIL:", "ERROR", "Error"))]
    if not picked:
        noisy = ("Transfer Statistics", "***", "Traceback (most recent call last)")
        picked = [ln for ln in lines if not ln.startswith(noisy) and "File \"" not in ln][-8:]
    return "\n".join(picked[-8:])[:1500]


def _kill_tree(proc):
    """终止转换进程及其子进程（Windows 下 sld2step 会再派生一个 python 进程）。"""
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
            capture_output=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    try:
        proc.kill()
    except Exception:
        pass
    try:
        proc.wait(timeout=5)
    except Exception:
        pass


def _run_glb(rel, full):
    target = _glb_cache_path(rel, full)
    if target.is_file() and target.stat().st_size > 0:
        return target.read_bytes(), "cached"
    if not _sld2step_ready():
        raise RuntimeError(
            "本机缺少 sld2step 转换环境（需要 tools/venv312 的 OpenCASCADE、"
            "tools/sld2step 的 node_modules 以及 node）。请先按 README 安装。"
        )
    ext = os.path.splitext(full)[1].lower()
    script = TOOLS_DIR / "sld2step" / ("sld2step.py" if ext == ".sldprt" else "sldasm2step.py")
    if not script.is_file():
        raise RuntimeError("找不到转换脚本: %s" % script)
    lock = _lock_for("glb:" + _drawing_key(rel, full))
    with lock:
        if target.is_file() and target.stat().st_size > 0:
            return target.read_bytes(), "cached"
        tmp_root = CACHE_DIR / "tmp"
        tmp_dir = tmp_root / ("%s_%d" % (_drawing_key(rel, full), threading.get_ident()))
        shutil.rmtree(tmp_dir, ignore_errors=True)
        tmp_dir.mkdir(parents=True, exist_ok=True)
        args = [
            str(_venv_python()), "-X", "utf8", str(script), full,
            "-o", str(tmp_dir), "--glb", "--no-step",
        ]
        if ext == ".sldasm":
            args += ["--cache", str(CACHE_DIR / "brep")]
        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUTF8"] = "1"
        proc = None
        try:
            proc = subprocess.Popen(
                args,
                cwd=str(TOOLS_DIR / "sld2step"),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            try:
                stdout, stderr = proc.communicate(timeout=240)
            except subprocess.TimeoutExpired:
                _kill_tree(proc)
                raise RuntimeError("精确转换超时（>240 秒）。该文件可能包含大量实体或引用了目录外的零件。")
            out = (stdout or "") + "\n" + (stderr or "")
            glbs = [p for p in tmp_dir.glob("*.glb") if p.stat().st_size > 0]
            report = _extract_report(out)
            if proc.returncode != 0 or not glbs:
                raise RuntimeError("精确转换失败：\n" + (report or ("退出码 %s（没有生成 GLB）" % proc.returncode)))
            data = glbs[0].read_bytes()
            tmp_target = target.with_name(target.name + ".%d.tmp" % threading.get_ident())
            tmp_target.write_bytes(data)
            os.replace(tmp_target, target)
            try:
                (target.with_suffix(".txt")).write_text(report or "ok", encoding="utf-8")
            except Exception:
                pass
            return data, report
        except RuntimeError:
            raise
        finally:
            if proc is not None and proc.poll() is None:
                _kill_tree(proc)
            shutil.rmtree(tmp_dir, ignore_errors=True)


def _run_step_glb(rel, full):
    """STEP / STP -> GLB（OpenCASCADE 读取 + sld2glb 写出），带磁盘缓存。

    venv 里的 OpenCASCADE 写中文路径不稳定，所以先复制到工作区 ASCII 临时
    目录转换，再由系统 Python 把 GLB 写进桌面缓存目录。
    """
    target = _glb_cache_path(rel, full)
    if target.is_file() and target.stat().st_size > 0:
        return target.read_bytes(), "cached"
    script = TOOLS_DIR / "sld2step" / "step_glb.py"
    if not _sld2step_ready() or not script.is_file():
        raise RuntimeError(
            "本机缺少 OpenCASCADE STEP 预览环境（需要 tools/venv312、tools/sld2step、gltfpack 和 node）。"
        )
    lock = _lock_for("glb:" + _drawing_key(rel, full))
    with lock:
        if target.is_file() and target.stat().st_size > 0:
            return target.read_bytes(), "cached"
        tmp_root = TOOLS_DIR.parent / ".sld-preview-tmp"
        tmp_root.mkdir(parents=True, exist_ok=True)
        tmp_dir = tmp_root / ("step_%s_%d" % (_drawing_key(rel, full), threading.get_ident()))
        shutil.rmtree(tmp_dir, ignore_errors=True)
        tmp_dir.mkdir(parents=True, exist_ok=True)
        proc = None
        try:
            src = tmp_dir / ("input" + os.path.splitext(full)[1].lower())
            shutil.copyfile(full, src)
            out = tmp_dir / "preview.glb"
            env = os.environ.copy()
            env["PYTHONIOENCODING"] = "utf-8"
            env["PYTHONUTF8"] = "1"
            proc = subprocess.Popen(
                [str(_venv_python()), "-X", "utf8", str(script), str(src), str(out)],
                cwd=str(TOOLS_DIR / "sld2step"),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            try:
                stdout, stderr = proc.communicate(timeout=300)
            except subprocess.TimeoutExpired:
                _kill_tree(proc)
                raise RuntimeError("STEP 预览转换超时（300 秒）。该文件可能过大或几何过于复杂。")
            output = (stdout or "") + "\n" + (stderr or "")
            report = _extract_report(output)
            if proc.returncode != 0 or not out.is_file() or out.stat().st_size == 0:
                raise RuntimeError("STEP 预览转换失败：\n" + (report or ("退出码 %s（没有生成 GLB）" % proc.returncode)))
            data = out.read_bytes()
            tmp_target = target.with_name(target.name + ".%d.tmp" % threading.get_ident())
            tmp_target.write_bytes(data)
            os.replace(tmp_target, target)
            try:
                (target.with_suffix(".txt")).write_text(report or "ok", encoding="utf-8")
            except Exception:
                pass
            return data, report
        finally:
            if proc is not None and proc.poll() is None:
                _kill_tree(proc)
            shutil.rmtree(tmp_dir, ignore_errors=True)


# ---------------------------------------------------------------------------
# 显示网格二进制：4B 小端头长度 + JSON 头 + float32 顶点 + uint32 三角索引
# ---------------------------------------------------------------------------
def _mesh_binary(ins):
    mesh = ins.mesh
    if mesh is None or not mesh.triangles:
        return None
    verts = array.array("f")
    verts.extend(itertools.chain.from_iterable(mesh.vertices))
    tris = array.array("I")
    tris.extend(itertools.chain.from_iterable(mesh.triangles))
    if verts.itemsize != 4 or tris.itemsize != 4:
        raise RuntimeError("unexpected array itemsize")
    if sys.byteorder != "little":
        verts.byteswap()
        tris.byteswap()
    header = json.dumps(
        {"vertices": len(mesh.vertices), "triangles": len(mesh.triangles)},
        separators=(",", ":"),
    ).encode("utf-8")
    header += b" " * ((-len(header)) % 4)
    return struct.pack("<I", len(header)) + header + verts.tobytes() + tris.tobytes()


class Handler(BaseHTTPRequestHandler):
    server_version = "SldPreview/2.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (time.strftime("%H:%M:%S"), fmt % args))

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None, cache="no-store"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        if extra:
            for k, v in extra.items():
                self.send_header(k, v)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _json_body(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b"{}"
        return json.loads(raw.decode("utf-8"))

    def _query(self, parsed):
        qs = urllib.parse.parse_qs(parsed.query)
        return qs, qs.get("rel", [""])[0]

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        try:
            if path in ("/", "/index.html"):
                with open(APP_DIR / "index.html", "rb") as fh:
                    return self._send(200, fh.read(), "text/html; charset=utf-8")
            if path in ("/assembly", "/assembly.html"):
                with open(APP_DIR / "assembly.html", "rb") as fh:
                    return self._send(200, fh.read(), "text/html; charset=utf-8")
            if path in ("/demo.js", "/demo.js"):
                with open(APP_DIR / "demo.js", "rb") as fh:
                    return self._send(200, fh.read(), "application/javascript; charset=utf-8", cache="no-store")
            if path.startswith("/vendor/"):
                name = path[len("/vendor/"):]
                if "/" in name or "\\" in name or name.startswith("."):
                    return self._send(404, {"error": "not found"})
                file_path = (APP_DIR / "vendor" / name).resolve()
                if file_path.is_file() and str(file_path).startswith(str((APP_DIR / "vendor").resolve())):
                    ctype = "application/javascript; charset=utf-8" if name.endswith(".js") else "application/octet-stream"
                    with open(file_path, "rb") as fh:
                        return self._send(200, fh.read(), ctype, cache="private, max-age=600")
                return self._send(404, {"error": "not found"})
            if path == "/api/scan":
                return self._send(200, scan_files(BASE_DIR))
            if path == "/api/browse":
                qs = urllib.parse.parse_qs(parsed.query)
                try:
                    return self._send(200, browse_dirs(qs.get("path", [""])[0]))
                except ValueError as exc:
                    return self._send(400, {"error": str(exc)})
            if path == "/api/status":
                return self._send(200, {"engines": _engine_status(), "sld2stepReady": _sld2step_ready(), "base": BASE_DIR})
            if path == "/api/file":
                qs, rel = self._query(parsed)
                try:
                    full = _resolve(rel)
                except ValueError:
                    return self._send(403, {"error": "forbidden"})
                if os.path.isfile(full):
                    ext = os.path.splitext(full)[1].lower()
                    ctype = {
                        ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
                        ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp",
                        ".svg": "image/svg+xml", ".pdf": "application/pdf",
                        ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
                    }.get(ext, "application/octet-stream")
                    with open(full, "rb") as fh:
                        return self._send(200, fh.read(), ctype)
                return self._send(404, {"error": "not found"})
            if path == "/api/preview":
                qs, rel = self._query(parsed)
                try:
                    full = _resolve(rel)
                except ValueError:
                    return self._send(403, {"error": "forbidden"})
                if not os.path.isfile(full):
                    return self._send(404, {"error": "文件不存在"})
                ext = os.path.splitext(full)[1].lower()
                if ext not in SW_SUFFIXES:
                    return self._send(404, {"error": "没有内嵌预览"})
                if _is_tsd_file(full):
                    return self._send(204, b"", "image/png")
                data = _preview_bytes(rel, full)
                if not data:
                    return self._send(204, b"", "image/png")
                return self._send(200, data, "image/png", cache="private, max-age=300")
            if path == "/api/info":
                qs, rel = self._query(parsed)
                try:
                    full = _resolve(rel)
                except ValueError:
                    return self._send(403, {"error": "forbidden"})
                if not os.path.isfile(full):
                    return self._send(404, {"error": "文件不存在"})
                ext = os.path.splitext(full)[1].lower()
                if ext in SW_SUFFIXES and _is_tsd_file(full):
                    return self._send(200, _encrypted_info(full))
                if ext in MODEL_SUFFIXES:
                    return self._send(200, _model_info(rel, full))
                if ext in CAD_SUFFIXES:
                    return self._send(200, _step_info(rel, full))
                if ext == ".slddrw":
                    return self._send(200, _drawing_info(rel, full))
                return self._send(200, {"kind": "simple", "preview": False})
            if path == "/api/mesh":
                qs, rel = self._query(parsed)
                try:
                    full = _resolve(rel)
                except ValueError:
                    return self._send(403, {"error": "forbidden"})
                if not os.path.isfile(full) or os.path.splitext(full)[1].lower() not in MODEL_SUFFIXES:
                    return self._send(404, {"error": "文件不存在"})
                if _is_tsd_file(full):
                    return self._send(422, {"error": _encrypted_message(), "encrypted": True,
                                            "alternate": _find_plain_twin(full)})
                ins = _inspect_model(full)
                data = _mesh_binary(ins)
                if data is None:
                    return self._send(404, {"error": "该文件没有保存的显示网格"})
                return self._send(200, data, "application/octet-stream")
            if path == "/api/glb":
                qs, rel = self._query(parsed)
                try:
                    full = _resolve(rel)
                except ValueError:
                    return self._send(403, {"error": "forbidden"})
                if not os.path.isfile(full) or os.path.splitext(full)[1].lower() not in VIEW_SUFFIXES:
                    return self._send(404, {"error": "文件不存在"})
                if _is_tsd_file(full):
                    return self._send(422, {"error": _encrypted_message(), "encrypted": True,
                                            "alternate": _find_plain_twin(full)})
                try:
                    if os.path.splitext(full)[1].lower() in CAD_SUFFIXES:
                        data, report = _run_step_glb(rel, full)
                    else:
                        data, report = _run_glb(rel, full)
                except Exception as exc:
                    return self._send(422, {"error": str(exc)})
                return self._send(200, data, "model/gltf-binary", cache="no-store")
            if path == "/api/drawing":
                qs, rel = self._query(parsed)
                try:
                    full = _resolve(rel)
                except ValueError:
                    return self._send(403, {"error": "forbidden"})
                if not os.path.isfile(full) or os.path.splitext(full)[1].lower() != ".slddrw":
                    return self._send(404, {"error": "文件不存在"})
                if _is_tsd_file(full):
                    return self._send(422, {"error": _encrypted_message(), "encrypted": True,
                                            "alternate": _find_plain_twin(full)})
                try:
                    sheet_no = int(qs.get("sheet", ["0"])[0])
                except ValueError:
                    sheet_no = 0
                try:
                    meta = _drawing_build(rel, full)
                    target = next((s for s in meta["sheets"] if s["index"] == sheet_no), None)
                    if target is None:
                        return self._send(404, {"error": "没有这张图纸"})
                    svg = (_drawing_dir() / target["file"]).read_bytes()
                except Exception as exc:
                    return self._send(422, {"error": "图纸解析失败：" + str(exc)})
                return self._send(200, svg, "image/svg+xml; charset=utf-8", cache="private, max-age=300")
        except Exception as exc:
            sys.stderr.write("[error] %s: %s\n" % (path, exc))
            return self._send(500, {"error": "服务器内部错误：" + str(exc)})
        return self._send(404, {"error": "not found"})

    def _assembly_export_step(self, out_dir, name, length):
        """读取前端的零件摆放 JSON，在本机用 sld2step 生成未加密的 STEP 装配。"""
        if length > 50 * 1024 * 1024:
            return self._send(413, {"error": "STEP 导出请求超过 50 MB 限制"})
        chunks = []
        left = length
        try:
            while left > 0:
                chunk = self.rfile.read(min(1 << 20, left))
                if not chunk:
                    break
                chunks.append(chunk)
                left -= len(chunk)
        except Exception as exc:
            return self._send(400, {"error": "读取导出请求失败：" + str(exc)})
        if left > 0:
            return self._send(400, {"error": "上传中断"})
        try:
            job = json.loads(b"".join(chunks).decode("utf-8"))
        except Exception:
            return self._send(400, {"error": "STEP 导出请求不是有效的 JSON"})
        raw_parts = job.get("parts") if isinstance(job, dict) else None
        if not isinstance(raw_parts, list):
            return self._send(400, {"error": "STEP 导出请求缺少 parts"})
        if not _sld2step_ready() or not (TOOLS_DIR / "sld2step" / "assembly_step.py").is_file():
            return self._send(422, {"error": "本机缺少 STEP 转换环境（tools/venv312 + tools/sld2step）。"})
        parts = []
        for i, p in enumerate(raw_parts, 1):
            if not isinstance(p, dict) or p.get("visible", True) is False:
                continue
            rel = str(p.get("rel") or p.get("file") or "")
            try:
                full_part = safe_join(BASE_DIR, rel)
            except Exception as exc:
                return self._send(400, {"error": "零件 %d 路径无效：%s" % (i, exc)})
            if not os.path.isfile(full_part):
                return self._send(400, {"error": "零件 %d 不存在：%s" % (i, rel)})
            if not full_part.lower().endswith((".sldprt", ".step", ".stp")):
                return self._send(422, {
                    "error": "STEP 装配导出目前只支持单个 SLDPRT 或 STEP 模型；%s 是 SLDASM 装配体或工程图，请改用 GLB / STL 导出。" % os.path.basename(full_part)
                })
            if _is_tsd_file(full_part):
                return self._send(422, {"error": "零件 %s 带企业透明加密头（%TSD-Header-###%），无法转换。" % os.path.basename(full_part)})
            parts.append({
                "file": full_part,
                "name": str(p.get("name") or os.path.basename(full_part)),
                "position": p.get("position") or [0, 0, 0],
                "quaternion": p.get("quaternion") or [0, 0, 0, 1],
                "center": p.get("center") or [0, 0, 0],
                "visible": True,
            })
        if not parts:
            return self._send(400, {"error": "没有可见的 STEP 可导出零件"})
        os.makedirs(out_dir, exist_ok=True)
        full = os.path.join(out_dir, name)
        stem, suffix = os.path.splitext(full)
        n = 2
        while os.path.exists(full):
            full = "%s_%d%s" % (stem, n, suffix)
            n += 1
        tmp_dir = CACHE_DIR / "tmp" / ("step_" + uuid.uuid4().hex)
        tmp_dir.mkdir(parents=True, exist_ok=True)
        job_path = tmp_dir / "job.json"
        # 先把 STEP 写到工作区内的临时目录（纯 ASCII 路径；本机的 venv312 子进程
        # 只能可靠写工作区），再由本服务复制到可能含中文的 _装配输出 目录。
        step_tmp_dir = TOOLS_DIR.parent / ".sld-preview-tmp"
        step_tmp_dir.mkdir(parents=True, exist_ok=True)
        step_path = step_tmp_dir / ("sldpreview_step_" + uuid.uuid4().hex + ".step")
        job_path.write_text(json.dumps({
            "name": os.path.splitext(os.path.basename(full))[0],
            "parts": parts,
        }, ensure_ascii=False), encoding="utf-8")
        args = [
            str(_venv_python()), "-X", "utf8",
            str(TOOLS_DIR / "sld2step" / "assembly_step.py"),
            "--job", str(job_path), "--out", str(step_path),
        ]
        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUTF8"] = "1"
        proc = None
        try:
            proc = subprocess.Popen(
                args, cwd=str(TOOLS_DIR / "sld2step"), env=env,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                encoding="utf-8", errors="replace",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            try:
                stdout, stderr = proc.communicate(timeout=600)
            except subprocess.TimeoutExpired:
                _kill_tree(proc)
                raise RuntimeError("STEP 装配导出超时（>600 秒）。请减少零件数量或改用 GLB / STL。")
            out = (stdout or "") + "\n" + (stderr or "")
            if proc.returncode != 0 or not step_path.is_file() or step_path.stat().st_size == 0:
                report = _extract_report(out)
                raise RuntimeError("STEP 装配导出失败：\n" + (report or ("退出码 %s（没有生成 STEP）" % proc.returncode)))
            size = step_path.stat().st_size
            tmp_target = full + ".%s.tmp" % uuid.uuid4().hex[:8]
            shutil.copyfile(step_path, tmp_target)
            os.replace(tmp_target, full)
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            try:
                step_path.unlink()
            except OSError:
                pass
        rel = os.path.relpath(full, BASE_DIR).replace("\\", "/")
        return self._send(200, {
            "ok": True, "format": "step", "name": os.path.basename(full),
            "path": full, "rel": rel, "bytes": size,
        })

    def _assembly_export(self, parsed):
        """把前端装配台导出的 GLB / STL / STEP / 布局 JSON / 录屏视频保存到 BASE_DIR/_装配输出。"""
        qs = urllib.parse.parse_qs(parsed.query)
        fmt = (qs.get("format", ["glb"])[0] or "glb").lower()
        if fmt not in ("glb", "stl", "json", "step", "mp4", "webm"):
            return self._send(400, {"error": "不支持的导出格式：" + fmt})
        raw_name = (qs.get("name", [""])[0] or "").strip()
        if not raw_name:
            raw_name = "装配_" + time.strftime("%Y%m%d_%H%M%S")
        name = os.path.basename(raw_name.replace("\\", "/"))
        name = "".join(ch for ch in name if ch not in '<>:"/\\|?*' and ord(ch) >= 32).strip(". ")
        if not name:
            name = "装配_" + time.strftime("%Y%m%d_%H%M%S")
        name = name[:80]
        ext = {"glb": ".glb", "stl": ".stl", "json": ".json", "step": ".step", "mp4": ".mp4", "webm": ".webm"}[fmt]
        if not name.lower().endswith(ext):
            name += ext
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return self._send(400, {"error": "导出内容为空"})
        if length > 300 * 1024 * 1024:
            return self._send(413, {"error": "导出文件超过 300 MB 限制"})
        out_dir = os.path.join(BASE_DIR, "_装配输出")
        if fmt == "step":
            return self._assembly_export_step(out_dir, name, length)
        os.makedirs(out_dir, exist_ok=True)
        full = os.path.join(out_dir, name)
        stem, suffix = os.path.splitext(full)
        n = 2
        while os.path.exists(full):
            full = "%s_%d%s" % (stem, n, suffix)
            n += 1
        tmp = full + ".part"
        left = length
        try:
            with open(tmp, "wb") as fh:
                while left > 0:
                    chunk = self.rfile.read(min(1 << 20, left))
                    if not chunk:
                        break
                    fh.write(chunk)
                    left -= len(chunk)
            if left > 0:
                try:
                    os.remove(tmp)
                except OSError:
                    pass
                return self._send(400, {"error": "上传中断"})
            os.replace(tmp, full)
        except Exception as exc:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except OSError:
                pass
            raise exc
        rel = os.path.relpath(full, BASE_DIR).replace("\\", "/")
        if fmt == "webm":
            mp4 = _convert_webm_to_mp4(full)
            if mp4:
                try:
                    os.remove(full)
                except OSError:
                    pass
                rel2 = os.path.relpath(mp4, BASE_DIR).replace("\\", "/")
                return self._send(200, {
                    "ok": True, "format": "mp4", "name": os.path.basename(mp4),
                    "path": mp4, "rel": rel2, "bytes": os.path.getsize(mp4), "convertedFrom": "webm",
                })
        return self._send(200, {
            "ok": True, "format": fmt, "name": os.path.basename(full),
            "path": full, "rel": rel, "bytes": length,
        })

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/assembly/export":
            try:
                return self._assembly_export(parsed)
            except Exception as exc:
                sys.stderr.write("[export error] %s\n" % exc)
                return self._send(500, {"error": "导出保存失败：" + str(exc)})
        if parsed.path not in ("/api/reveal", "/api/open", "/api/set-dir"):
            return self._send(404, {"error": "not found"})
        try:
            data = self._json_body()
        except Exception as exc:
            return self._send(400, {"error": str(exc)})
        if parsed.path == "/api/set-dir":
            try:
                p = set_base_dir(data.get("path", ""))
            except Exception as exc:
                return self._send(400, {"error": str(exc)})
            return self._send(200, {
                "ok": True,
                "base": p,
                "baseName": os.path.basename(p.rstrip("\\/")) or p,
            })
        try:
            full = safe_join(BASE_DIR, data.get("rel", ""))
        except Exception as exc:
            return self._send(400, {"error": str(exc)})
        if not os.path.isfile(full):
            return self._send(404, {"error": "文件不存在"})
        try:
            if parsed.path == "/api/reveal":
                subprocess.Popen(["explorer", "/select,", full])
            else:
                os.startfile(full)  # noqa: S606 - 本地工具，按用户点击打开文件
            return self._send(200, {"ok": True})
        except Exception as exc:
            return self._send(500, {"error": str(exc)})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    global BASE_DIR
    ap = argparse.ArgumentParser(description="模型文件预览台（SolidWorks 文件开源解析版）")
    ap.add_argument("dir", nargs="?", default=None, help="要预览的根目录（缺省为 新版模型3D-最终版）")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    args = ap.parse_args()
    if args.dir:
        BASE_DIR = os.path.abspath(args.dir)
    if not os.path.isdir(BASE_DIR):
        sys.exit("目录不存在: " + BASE_DIR)

    port = args.port
    for _ in range(20):
        try:
            httpd = Server(("127.0.0.1", port), Handler)
            break
        except OSError:
            port += 1
    else:
        sys.exit("没有可用端口")
    url = "http://127.0.0.1:%d/" % port
    st = _engine_status()
    print("预览服务已启动:", url)
    print("目录:", BASE_DIR)
    print("解析引擎目录:", st["toolsDir"])
    print("  sldprt-export:", "OK" if st["sldprtExport"] else "缺失",
          "| OpenSW:", "OK" if st["openSW"] else "缺失",
          "| sld2step:", "OK" if _sld2step_ready() else "不可用（无网格模型将只显示内嵌预览图）")
    if args.open:
        threading.Timer(0.3, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")


if __name__ == "__main__":
    main()
