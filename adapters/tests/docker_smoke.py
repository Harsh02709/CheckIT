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


def bundle(kind, work, *, protected=False):
    source = (Path(__file__).with_name("protected.mjs") if protected else
              Path("examples") / ("api-" + kind) / "server.mjs")
    path = work / (kind + ".zip")
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.write(source, arcname="server.mjs")
    return path


def compare(binary, work, sources, manifest, expected):
    request = work / "request.json"
    request.write_text(json.dumps({
        "kind": manifest["kind"], "project": "Import smoke", "manifest": manifest, **sources
    }))
    comparison = subprocess.run([
        binary, "compare", "--request", str(request),
        "--trusted-imports" if manifest["kind"] == "api" else "--trusted-web-imports",
        "--state", str(work / "state")
    ], capture_output=True, text=True, timeout=210)
    if comparison.returncode != expected:
        # Never echo raw reports, HTTP responses or subprocess diagnostics.
        failed = "No run"
        if comparison.stdout:
            failed = [(s["name"], s["status"]) for s in json.loads(comparison.stdout)["stages"]]
        raise RuntimeError(f"Expected exit {expected}, received {comparison.returncode}: {failed}")
    run = json.loads(comparison.stdout)
    stages = {stage["name"]: stage["status"] for stage in run["stages"]}
    for name in ("Import configuration", "Source intake", "Archive extraction", "Isolated startup"):
        if stages.get(name) != "PASS":
            raise RuntimeError(f"Import stage {name} failed: {stages}")
    events = {s["name"]: s for s in run["stages"]}
    for side in ("baseline", "candidate"):
        digest = events["Source intake"]["archiveDigests"][side]
        if f"{side} SHA-256 {digest}" not in events["Source intake"]["message"]:
            raise RuntimeError("Archive digest does not match intake event")
        if sources["scenario"] == "github":
            if events["Archive extraction"]["commits"][side] != sources[side + "Ref"]:
                raise RuntimeError("Resolved source differs from the pinned revision")
    return run


def auth_smoke(binary, work, sources):
    for authenticated in (False, True):
        status = 200 if authenticated else 401
        # The anonymous run tests 401 as the expected functional result.
        # Readiness and latency probes must always return 2xx.
        probe = "/protected" if authenticated else "/health"
        manifest = {
            "version": 1, "kind": "api", "readyPath": probe,
            "tests": [{"name": "Private resource", "path": "/protected",
                       "status": status, "body": {"granted": authenticated}}],
            "performance": {"path": probe, "count": 20, "rps": 10, "maxP95IncreaseMs": 1500},
        }
        if authenticated:
            manifest["authentication"] = "job-bearer"
        run = compare(binary, work, sources, manifest, expected=0)
        checks = [c for c in run["checks"] if c["category"] == "api"]
        if run["status"] != "PASS" or len(checks) != 1 or checks[0]["status"] != "PASS":
            raise RuntimeError(f"Missing successful HTTP {status} assertions")
        for side in ("baseline", "candidate"):
            evidence = checks[0][side]
            if evidence["status"] != status or evidence["body"] != {"granted": authenticated}:
                raise RuntimeError(f"{side} did not provide expected authorization evidence")
            if run["metrics"][side]["errors"] or run["metrics"][side]["count"] != 20:
                raise RuntimeError(f"{side} did not complete the protected workload")
    print("Both APIs rejected anonymous requests and accepted the job credential.")


def smoke(binary, github, auth):
    subprocess.run([sys.executable, "adapters/run.py", "--probe"], check=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        sources = GITHUB if github else {
            "scenario": "zip",
            "baselinePath": str(bundle("baseline", work, protected=auth)),
            "candidatePath": str(bundle("candidate", work, protected=auth)),
        }
        if auth:
            return auth_smoke(binary, work, sources)
        manifest = json.loads(Path("examples/api-baseline/checkit.json").read_text())
        run = compare(binary, work, sources, manifest, expected=1)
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
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--github", action="store_true",
                      help="Use two pinned public GitHub snapshots instead of local ZIPs")
    mode.add_argument("--auth", action="store_true",
                      help="Compare private API ZIPs anonymously and with job authentication")
    args = parser.parse_args()
    smoke(args.binary, args.github, args.auth)
