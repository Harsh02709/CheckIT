"""Explicit integration test for a local Docker Engine with cgroups enabled."""

import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile


GITHUB = {
    "scenario": "github", "repository": "Harsh02709/CheckIT",
    "baselineRef": "3cd3c5eca0061cbdf4fce64765622af35bb5f6f1",
    "candidateRef": "6e6d9d37d4d4638bc8c79355a5181ec63434384a",
    "baselineRoot": "examples/api-baseline", "candidateRoot": "examples/api-candidate",
}


def bundle(kind, work):
    source = Path("examples") / ("api-" + kind)
    path = work / (kind + ".zip")
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.write(source / "server.mjs", arcname="server.mjs")
    return path


def smoke(binary, github):
    subprocess.run([sys.executable, "adapters/run.py", "--probe"], check=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        request = work / "request.json"
        sources = GITHUB if github else {
            "scenario": "zip",
            "baselinePath": str(bundle("baseline", work)),
            "candidatePath": str(bundle("candidate", work)),
        }
        manifest = json.loads(Path("examples/api-baseline/checkit.json").read_text())
        request.write_text(json.dumps({
            "kind": "api", "project": "Import smoke", "manifest": manifest, **sources
        }))
        comparison = subprocess.run([
            binary, "compare", "--request", str(request),
            "--trusted-imports", "--state", str(work / "state")
        ], capture_output=True, text=True, timeout=210)
        if comparison.returncode != 1:
            raise RuntimeError(f"Expected a real regression: {comparison.stderr} {comparison.stdout}")
        run = json.loads(comparison.stdout)
        stages = {stage["name"]: stage["status"] for stage in run["stages"]}
        for name in ("Import configuration", "Source intake", "Archive extraction", "Isolated startup"):
            if stages.get(name) != "PASS":
                raise RuntimeError(f"Import stage {name} failed: {stages}")
        if github:
            message = next(stage["message"] for stage in run["stages"]
                           if stage["name"] == "Archive extraction")
            for side in ("baseline", "candidate"):
                expected = f"{side} {GITHUB[side + 'Ref']} /{GITHUB[side + 'Root']}"
                if expected not in message:
                    raise RuntimeError(f"Unexpected {side} snapshot: {message}")
        if run["status"] != "FAIL" or not any(
            c["status"] == "FAIL" and c["category"] == "api"
            and c["baseline"].get("status") == c["candidate"].get("status") == 200
            and c["baseline"].get("body", {}).get("id") == 42
            and c["candidate"].get("body", {}).get("id") == "42"
            for c in run["checks"]
        ):
            raise RuntimeError("Missing API regression evidence")
        print(f"Imported {sources['scenario']} sources and detected the API regression.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", default="./build/checkit")
    parser.add_argument("--github", action="store_true",
                        help="Use two pinned public GitHub snapshots instead of local ZIPs")
    args = parser.parse_args()
    smoke(args.binary, args.github)
