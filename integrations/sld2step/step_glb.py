"""STEP / STP -> GLB preview, using OpenCASCADE only (no SolidWorks).

The whole STEP model is read as one compound and tessellated into a single
glTF body.  This keeps the web preview and the assembly workbench simple:
a STEP file is one rigid item, just like a saved-mesh part.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))


def read_step_shape(src: Path):
    from OCP.STEPControl import STEPControl_Reader
    from OCP.IFSelect import IFSelect_RetDone

    reader = STEPControl_Reader()
    status = reader.ReadFile(str(src))
    if status != IFSelect_RetDone:
        raise RuntimeError(f"STEP read failed (status {status})")
    reader.TransferRoots()
    shape = reader.OneShape()
    if shape.IsNull():
        raise RuntimeError("STEP file contains no shape")
    return shape


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="STEP -> GLB preview")
    ap.add_argument("src")
    ap.add_argument("out")
    ap.add_argument("--budget-mb", type=float, default=None)
    a = ap.parse_args(argv)
    import sld2step

    t0 = __import__("time").time()
    shape = read_step_shape(Path(a.src))
    rep = sld2step.write_glb([shape], Path(a.out), Path(a.src).stem, a.budget_mb)
    secs = __import__("time").time() - t0
    print(f"OK {Path(a.src).name}: {secs:.1f}s")
    for line in rep.lines():
        print("    " + line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
