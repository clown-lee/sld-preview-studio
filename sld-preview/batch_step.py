#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Batch-convert every SLDPRT / SLDASM below a folder to STEP (AP214).

Runs with the system Python (stdlib only). Each conversion is executed by the
OpenCASCADE virtualenv in a subprocess, writing into an ASCII work directory;
this avoids unreliable non-ASCII / long path handling in the conversion
subprocess. Successful .step files are copied to the requested output folder.

Usage:
  python batch_step.py --src "D:\\models" --out "D:\\STEP输出" --work "<ASCII work dir>" ^
                       --tools "<tools dir>" --workers 3 --timeout 600
"""
from __future__ import annotations

import argparse
import concurrent.futures
import csv
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

EXTS = {".SLDPRT", ".SLDASM"}


def now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def safe_console(text: str):
    try:
        print(text, flush=True)
    except Exception:
        pass


def kill_tree(proc: subprocess.Popen):
    if os.name == "nt":
        try:
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                           capture_output=True,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except Exception:
            pass
    try:
        proc.kill()
    except Exception:
        pass
    try:
        proc.wait(timeout=5)
    except Exception:
        pass


def pick_message(out: str, returncode: int) -> str:
    lines = [ln.strip() for ln in (out or "").splitlines() if ln.strip()]
    # Prefer the CLI's own OK/FAIL line.
    for ln in reversed(lines):
        if ln.startswith(("OK  ", "OK ", "FAIL ")) or "FAIL " in ln:
            return ln[:500]
    noisy = ("Transfer Statistics", "***", "Traceback (most recent call last)")
    picked = [ln for ln in lines if not ln.startswith(noisy) and 'File "' not in ln]
    if picked:
        return picked[-1][:500]
    return "退出码 %s" % returncode


def main() -> int:
    ap = argparse.ArgumentParser(description="Batch convert SolidWorks files to STEP")
    ap.add_argument("--src", required=True, help="source folder (searched recursively)")
    ap.add_argument("--out", required=True, help="output folder for .step files")
    ap.add_argument("--work", required=True, help="ASCII working folder for subprocess temp files")
    ap.add_argument("--tools", default="", help="tools folder (contains sld2step, venv312)")
    ap.add_argument("--workers", type=int, default=3)
    ap.add_argument("--timeout", type=int, default=600, help="per-file timeout in seconds")
    ap.add_argument("--skip-existing", action="store_true", default=True)
    ap.add_argument("--csv-name", default="_转换报告.csv")
    ap.add_argument("--progress-name", default="_转换进度.txt")
    args = ap.parse_args()

    app_dir = Path(__file__).resolve().parent
    if args.tools:
        tools = Path(args.tools).resolve()
    elif os.environ.get("SLD_PREVIEW_TOOLS"):
        tools = Path(os.environ["SLD_PREVIEW_TOOLS"]).resolve()
    else:
        tools = (app_dir.parent / "tools").resolve()
    sld_dir = tools / "sld2step"
    venv_py = tools / "venv312" / "Scripts" / "python.exe"
    if not venv_py.is_file() or not (sld_dir / "sld2step.py").is_file():
        print("缺少转换环境: %s / %s" % (venv_py, sld_dir), flush=True)
        return 2

    src = Path(args.src).resolve()
    out = Path(args.out).resolve()
    work = Path(args.work).resolve()
    out.mkdir(parents=True, exist_ok=True)
    work.mkdir(parents=True, exist_ok=True)
    tmp_root = work / "tmp"
    log_root = work / "logs"
    cache_root = work / "cache"
    for d in (tmp_root, log_root, cache_root):
        d.mkdir(parents=True, exist_ok=True)

    files = [p for p in src.rglob("*") if p.is_file() and p.suffix.upper() in EXTS]
    files.sort(key=lambda p: (0 if p.suffix.upper() == ".SLDPRT" else 1, p.relative_to(src).as_posix().upper()))

    # Build a collision-free flat output name for each source file.
    used = set()
    plan = []
    for i, f in enumerate(files, 1):
        stem = f.stem.strip() or "model_%d" % i
        cand = stem
        n = 2
        while cand.casefold() in used:
            cand = "%s_%d" % (stem, n)
            n += 1
        used.add(cand.casefold())
        target = out / (cand + ".step")
        plan.append({"idx": i, "src": f, "rel": f.relative_to(src).as_posix(),
                     "kind": f.suffix.upper()[1:], "target": target,
                     "tmpdir": tmp_root / ("job_%03d" % i)})

    # Seed per-worker B-rep caches with the preview cache (if present) so parts
    # already converted for the web viewer can be reused.
    seed_cache = app_dir / "_cache" / "brep"
    worker_caches = []
    for i in range(max(1, args.workers)):
        wc = cache_root / ("w%d" % (i + 1))
        wc.mkdir(parents=True, exist_ok=True)
        if seed_cache.is_dir():
            try:
                for item in seed_cache.iterdir():
                    if item.is_file():
                        dst = wc / item.name
                        if not dst.exists():
                            shutil.copy2(item, dst)
            except Exception:
                pass
        worker_caches.append(wc)

    lock = threading.RLock()
    results = []
    state = {"done": 0, "ok": 0, "fail": 0, "skip": 0, "started": time.time()}
    total = len(plan)
    t0 = time.time()

    def write_progress(extra: str = ""):
        with lock:
            done = state["done"]
            ok = state["ok"]; fail = state["fail"]; skip = state["skip"]
            elapsed = time.time() - state["started"]
            lines = [
                "批量转 STEP 进度",
                "源目录: %s" % src,
                "输出目录: %s" % out,
                "总数: %d  已处理: %d  成功: %d  失败: %d  已存在: %d" % (total, done, ok, fail, skip),
                "耗时: %.0f 秒" % elapsed,
            ]
            if extra:
                lines.append(extra)
            active = [r["rel"] for r in results if r.get("_running")]
            # Results don't store running flags; active is tracked separately.
            lines.append("开始时间: %s" % datetime.fromtimestamp(state["started"]).strftime("%Y-%m-%d %H:%M:%S"))
            try:
                (out / args.progress_name).write_text("\n".join(lines) + "\n", encoding="utf-8")
            except Exception:
                pass

    # Write an initial placeholder so the user sees the target even while starting.
    try:
        (out / args.progress_name).write_text(
            "批量转 STEP 进度\n源目录: %s\n输出目录: %s\n总数: %d\n已处理: 0  成功: 0  失败: 0  已存在: 0\n" % (src, out, total),
            encoding="utf-8")
    except Exception:
        pass

    q: "queue.Queue[dict]" = queue.Queue()
    for item in plan:
        q.put(item)

    def worker(wid: int):
        wc = worker_caches[wid - 1]
        while True:
            try:
                item = q.get_nowait()
            except queue.Empty:
                return
            f: Path = item["src"]
            target: Path = item["target"]
            started = time.time()
            status = "ok"; message = ""; size = 0
            tmpdir: Path = item["tmpdir"]
            try:
                if args.skip_existing and target.is_file() and target.stat().st_size > 0:
                    status = "skip"; message = "目标已存在"; size = target.stat().st_size
                else:
                    shutil.rmtree(tmpdir, ignore_errors=True)
                    tmpdir.mkdir(parents=True, exist_ok=True)
                    script = sld_dir / ("sld2step.py" if item["kind"] == "SLDPRT" else "sldasm2step.py")
                    cmd = [str(venv_py), "-X", "utf8", str(script), str(f), "-o", str(tmpdir)]
                    if item["kind"] == "SLDASM":
                        cmd += ["--root", str(src), "--cache", str(wc)]
                    env = os.environ.copy()
                    env["PYTHONIOENCODING"] = "utf-8"
                    env["PYTHONUTF8"] = "1"
                    proc = subprocess.Popen(cmd, cwd=str(sld_dir), env=env,
                                            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                            text=True, encoding="utf-8", errors="replace",
                                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                    try:
                        stdout, stderr = proc.communicate(timeout=args.timeout)
                    except subprocess.TimeoutExpired:
                        kill_tree(proc)
                        status = "timeout"
                        message = "超时（>%d 秒）" % args.timeout
                        stdout, stderr = "", ""
                    else:
                        outtxt = (stdout or "") + "\n" + (stderr or "")
                        try:
                            (log_root / ("%03d_%s.log" % (item["idx"], item["kind"]))).write_text(outtxt, encoding="utf-8")
                        except Exception:
                            pass
                        steps = [p for p in tmpdir.glob("*.step") if p.is_file() and p.stat().st_size > 0]
                        if proc.returncode == 0 and steps:
                            size = steps[0].stat().st_size
                            try:
                                target.parent.mkdir(parents=True, exist_ok=True)
                                shutil.copyfile(steps[0], target)
                            except Exception as ex:
                                status = "error"; message = "复制输出失败: %s" % ex
                            else:
                                status = "ok"; message = pick_message(outtxt, proc.returncode)
                        else:
                            status = "fail"
                            message = pick_message(outtxt, proc.returncode)
                    shutil.rmtree(tmpdir, ignore_errors=True)
            except Exception as ex:
                status = "error"; message = "异常: %s" % ex
            elapsed = time.time() - started
            rec = {"idx": item["idx"], "rel": item["rel"], "kind": item["kind"],
                   "output": target.name, "status": status, "seconds": elapsed,
                   "bytes": size, "message": message}
            with lock:
                results.append(rec)
                state["done"] += 1
                if status == "ok": state["ok"] += 1
                elif status == "skip": state["skip"] += 1
                else: state["fail"] += 1
                write_progress("最近完成: [%s] %s  %.1fs" % (status, item["rel"], elapsed))
            safe_console("[%d/%d] %s %-14s %6.1fs  %s" % (
                state["done"], total, status.upper(), item["rel"], elapsed, message[:140]))
            q.task_done()

    safe_console("批量转 STEP: %d 个模型，%d 个线程，单文件超时 %ds" % (total, args.workers, args.timeout))
    safe_console("源: %s\n输出: %s" % (src, out))
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as ex:
        futs = [ex.submit(worker, i + 1) for i in range(max(1, args.workers))]
        for fut in futs:
            fut.result()

    results.sort(key=lambda r: r["idx"])
    csv_path = out / args.csv_name
    try:
        with open(csv_path, "w", newline="", encoding="utf-8-sig") as fh:
            w = csv.writer(fh)
            w.writerow(["序号", "源文件(相对路径)", "类型", "输出文件", "状态", "耗时(秒)", "大小(KB)", "说明"])
            for r in results:
                w.writerow([r["idx"], r["rel"], r["kind"], r["output"], r["status"],
                            "%.1f" % r["seconds"], "%.1f" % (r["bytes"] / 1024.0), r["message"]])
    except Exception as ex:
        safe_console("写报告失败: %s" % ex)

    ok = sum(1 for r in results if r["status"] == "ok")
    skip = sum(1 for r in results if r["status"] == "skip")
    fail = total - ok - skip
    elapsed = time.time() - t0
    summary = "完成: 共 %d，成功 %d，已存在 %d，失败/超时 %d，总耗时 %.0f 秒" % (total, ok, skip, fail, elapsed)
    with lock:
        try:
            with open(out / args.progress_name, "w", encoding="utf-8") as fh:
                fh.write("批量转 STEP 进度（已完成）\n源目录: %s\n输出目录: %s\n%s\n开始: %s\n结束: %s\n\n" % (
                    src, out, summary, datetime.fromtimestamp(t0).strftime("%Y-%m-%d %H:%M:%S"), now()))
                bad = [r for r in results if r["status"] not in ("ok", "skip")]
                if bad:
                    fh.write("失败列表:\n")
                    for r in bad:
                        fh.write("  %s  [%s]  %s\n" % (r["rel"], r["status"], r["message"]))
                fh.write("\n详细结果见 %s\n" % args.csv_name)
        except Exception:
            pass
    safe_console(summary)
    return 0 if fail == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
