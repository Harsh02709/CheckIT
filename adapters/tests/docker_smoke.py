"""Explicit integration test for a local Docker Engine with cgroups enabled."""

import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile


def bundle(kind, work):
    source = Path("examples") / ("api-" + kind)
    path = work / (kind + ".zip")
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.write(source / "server.mjs", arcname="server.mjs")
    return path


def smoke(binary):
    subprocess.run([sys.executable, "adapters/run.py", "--probe"], check=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        request = work / "request.json"
        baseline = bundle("baseline", work)
        candidate = bundle("candidate", work)
        manifest = json.loads(Path("examples/api-baseline/checkit.json").read_text())
        request.write_text(json.dumps({
            "kind": "api", "scenario": "zip", "project": "Import smoke",
            "manifest": manifest,
            "baselinePath": str(baseline), "candidatePath": str(candidate)
        }))
        comparison = subprocess.run([
            binary, "compare", "--request", str(request),
            "--trusted-imports", "--state", str(work / "state")
        ], capture_output=True, text=True, timeout=150)
        if comparison.returncode != 1:
            raise RuntimeError(f"Expected a real regression: {comparison.stderr} {comparison.stdout}")
        run = json.loads(comparison.stdout)
        stages = {stage["name"]: stage["status"] for stage in run["stages"]}
        for name in ("Import configuration", "Source intake", "Archive extraction", "Isolated startup"):
            if stages.get(name) != "PASS":
                raise RuntimeError(f"Import stage {name} failed: {stages}")
        if run["status"] != "FAIL" or not any(
            c["status"] == "FAIL" and c["category"] == "api"
            and c["baseline"].get("status") == c["candidate"].get("status") == 200
            and c["baseline"].get("body", {}).get("id") == 42
            and c["candidate"].get("body", {}).get("id") == "42"
            for c in run["checks"]
        ):
            raise RuntimeError("Missing API regression evidence")
        print("Imported two ZIPs, started isolated APIs and detected the regression.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", default="./build/checkit")
    smoke(parser.parse_args().binary)
