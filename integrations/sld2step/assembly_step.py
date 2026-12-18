#!/usr/bin/env python3
"""Build an AP214 STEP assembly from user-placed SLDPRT parts.

The browser assembly workbench sends a job JSON:
  {"parts": [{"file": "...", "name": "...", "position": [x,y,z] (mm),
              "quaternion": [x,y,z,w], "center": [cx,cy,cz] (mm), "visible": true}],
   "name": "..."}
Each part shape is converted from its embedded Parasolid body with sld2step,
shifted so its bounding-box center is the local origin (matching the editor),
rotated by the quaternion and translated to the editor position.  Output is an
XCAF assembly STEP with one named component per placed part.
"""
import argparse
import json
import math
import os
import shutil
import sys
import tempfile
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import sld2step  # noqa: E402
from sldload import load_transmits  # noqa: E402

from OCP.BRep import BRep_Builder  # noqa: E402
from OCP.Interface import Interface_Static  # noqa: E402
from OCP.STEPCAFControl import STEPCAFControl_Writer  # noqa: E402
from OCP.STEPControl import STEPControl_AsIs  # noqa: E402
from OCP.TCollection import TCollection_ExtendedString  # noqa: E402
from OCP.TDataStd import TDataStd_Name  # noqa: E402
from OCP.TDocStd import TDocStd_Document  # noqa: E402
from OCP.TopLoc import TopLoc_Location  # noqa: E402
from OCP.TopoDS import TopoDS_Compound  # noqa: E402
from OCP.XCAFApp import XCAFApp_Application  # noqa: E402
from OCP.XCAFDoc import XCAFDoc_DocumentTool  # noqa: E402
from OCP.gp import gp_Trsf  # noqa: E402


def log(msg):
    print(f"[assembly_step] {msg}", file=sys.stderr, flush=True)


def _num(v, default=0.0):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return default
    return x if math.isfinite(x) else default


def _vec(v, n, default=0.0):
    if not isinstance(v, (list, tuple)) or len(v) != n:
        return [default] * n
    return [_num(x, default) for x in v]


def load_part_shape(path: Path):
    if path.suffix.lower() in (".step", ".stp"):
        from step_glb import read_step_shape
        return read_step_shape(path)
    transmits = load_transmits(path)
    if not transmits:
        raise RuntimeError("no Parasolid body in file")
    shapes = []
    errors = []
    for stream, _t, nodes in transmits:
        try:
            shape, _rep = sld2step.convert_nodes(nodes, path.stem)
            shapes.append(shape)
        except Exception as ex:  # noqa: BLE001
            errors.append(f"{stream}: {ex}")
    if not shapes:
        raise RuntimeError("no body converted: " + "; ".join(errors)[:300])
    if len(shapes) == 1:
        return shapes[0]
    comp = TopoDS_Compound()
    builder = BRep_Builder()
    builder.MakeCompound(comp)
    for s in shapes:
        builder.Add(comp, s)
    return comp


def make_trsf(part):
    x, y, z, w = _vec(part.get("quaternion"), 4, 0.0)
    if (x, y, z, w) == (0.0, 0.0, 0.0, 0.0):
        w = 1.0
    norm = math.sqrt(x * x + y * y + z * z + w * w)
    if norm < 1e-12:
        x, y, z, w = 0.0, 0.0, 0.0, 1.0
    else:
        x, y, z, w = x / norm, y / norm, z / norm, w / norm
    r00 = 1 - 2 * (y * y + z * z)
    r01 = 2 * (x * y - z * w)
    r02 = 2 * (x * z + y * w)
    r10 = 2 * (x * y + z * w)
    r11 = 1 - 2 * (x * x + z * z)
    r12 = 2 * (y * z - x * w)
    r20 = 2 * (x * z - y * w)
    r21 = 2 * (y * z + x * w)
    r22 = 1 - 2 * (x * x + y * y)
    pos = _vec(part.get("position"), 3, 0.0)
    cen = _vec(part.get("center"), 3, 0.0)
    tx = pos[0] - (r00 * cen[0] + r01 * cen[1] + r02 * cen[2])
    ty = pos[1] - (r10 * cen[0] + r11 * cen[1] + r12 * cen[2])
    tz = pos[2] - (r20 * cen[0] + r21 * cen[1] + r22 * cen[2])
    trsf = gp_Trsf()
    trsf.SetValues(
        r00, r01, r02, tx,
        r10, r11, r12, ty,
        r20, r21, r22, tz,
    )
    return trsf


def build(job, out: Path):
    t0 = time.time()
    parts = [p for p in (job.get("parts") or []) if p.get("visible", True)]
    if not parts:
        raise RuntimeError("job has no visible parts")
    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
    app.NewDocument(TCollection_ExtendedString("MDTV-XCAF"), doc)
    st = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())

    root = st.NewShape()
    title = str(job.get("name") or "Assembly")
    TDataStd_Name.Set_s(root, TCollection_ExtendedString(title))

    labels = {}
    converted = 0
    for i, part in enumerate(parts, 1):
        file = str(part.get("file") or "")
        path = Path(file)
        if not path.is_file():
            raise RuntimeError(f"part {i}: file not found: {file}")
        if path.suffix.lower() not in (".sldprt", ".step", ".stp"):
            raise RuntimeError(
                f"part {i}: {path.name} is not a single SLDPRT or STEP part; "
                "STEP export supports SLDPRT/STEP only (use GLB/STL for SLDASM)"
            )
        key = str(path.resolve())
        if key not in labels:
            log(f"converting part {i}: {path.name}")
            shape = load_part_shape(path)
            lab = st.AddShape(shape, False)
            TDataStd_Name.Set_s(lab, TCollection_ExtendedString(path.stem))
            labels[key] = lab
            converted += 1
        comp = st.AddComponent(root, labels[key], TopLoc_Location(make_trsf(part)))
        TDataStd_Name.Set_s(comp, TCollection_ExtendedString(
            str(part.get("name") or path.name).rsplit(".", 1)[0] or path.stem
        ))
    st.UpdateAssemblies()

    Interface_Static.SetCVal_s("write.step.schema", "AP214")
    Interface_Static.SetCVal_s("write.step.unit", "MM")
    w = STEPCAFControl_Writer()
    w.SetNameMode(True)
    log("writing STEP")
    if not w.Transfer(doc, STEPControl_AsIs):
        raise RuntimeError("STEP transfer failed")
    out.parent.mkdir(parents=True, exist_ok=True)
    # OCCT's STEP writer uses the C locale on Windows and fails on non-ASCII paths
    # (e.g. a Desktop folder with Chinese characters). Write to an ASCII temp file
    # first, then copy to the requested path.
    tmp_ascii = None
    write_target = out
    if not str(out).isascii():
        fd, tmp_name = tempfile.mkstemp(prefix="sldstep_", suffix=".step")
        os.close(fd)
        tmp_ascii = Path(tmp_name)
        write_target = tmp_ascii
    try:
        if w.Write(str(write_target)) != 1:  # IFSelect_RetDone == 1
            raise RuntimeError("STEP write failed")
        if tmp_ascii is not None:
            shutil.copyfile(tmp_ascii, out)
    finally:
        if tmp_ascii is not None:
            try:
                tmp_ascii.unlink()
            except OSError:
                pass
    log(f"done: {len(parts)} components, {converted} unique parts, {out.stat().st_size} B, "
        f"{time.time() - t0:.1f}s")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Assembly of placed SLDPRT parts -> STEP")
    ap.add_argument("--job", required=True, help="job JSON path")
    ap.add_argument("--out", required=True, help="output STEP path")
    a = ap.parse_args(argv)
    try:
        job = json.loads(Path(a.job).read_text(encoding="utf-8"))
        build(job, Path(a.out))
    except Exception as ex:  # noqa: BLE001
        traceback.print_exc()
        print(f"FAIL {ex}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
