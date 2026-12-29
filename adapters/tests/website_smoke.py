"""End-to-end website checks. Only reviewed CheckIT fixtures are used."""

import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile

from build_recovery import check_recovery
from docker_smoke import GITHUB, compare


def snapshot(root, version):
    path = root / f"{version}.zip"
    with zipfile.ZipFile(path, "w") as archive:
        archive.write(Path(f"examples/web-{version}/index.html"), "index.html")
    return str(path)


def typed_site(root):
    fixture = Path("examples/typed-site")
    plan = json.loads((fixture / "checkit.json").read_text())
    good, broken = root / "typed.zip", root / "broken.zip"
    for path in (good, broken):
        with zipfile.ZipFile(path, "w") as archive:
            archive.write(fixture / "index.html", "index.html")
            if path == good:
                archive.write(fixture / "app.ts", "app.ts")
            else:
                archive.writestr("app.ts", "const price: number = ;")

    sources = {"scenario": "zip", "baselinePath": str(good), "candidatePath": str(good)}
    run = compare("./build/checkit", root, sources, plan, expected=0)
    build = next(stage for stage in run["stages"] if stage["name"] == "Build")
    journeys = [check for check in run["checks"] if check["category"] == "browser"]
    if run["status"] != "PASS" or build["status"] != "PASS" or len(journeys) != 1:
        raise RuntimeError("Expected a successful TypeScript build and one browser journey")
    digests = dict(re.findall(r"(baseline|candidate) SHA-256 ([0-9a-f]{64})\b", build["message"]))
    if len(digests) != 2 or digests != build["outputDigests"] or digests["baseline"] != digests["candidate"]:
        raise RuntimeError("Identical TypeScript inputs should have matching build digests")
    expected_total = plan["journey"]["steps"][-1]["text"]
    for side in ("baseline", "candidate"):
        evidence = journeys[0][side]
        if (evidence.get("compiledScriptLoaded") is not True or
                evidence.get("executedSha256") != digests[side] or
                evidence["steps"][-1]["actual"] != expected_total):
            raise RuntimeError(f"Missing {side} compiled script or rental total")

    sources["candidatePath"] = str(broken)
    run = compare("./build/checkit", root, sources, plan, expected=2)
    stages = {stage["name"]: stage["status"] for stage in run["stages"]}
    if run["status"] != "ERROR" or stages.get("Build") != "ERROR" or run["checks"]:
        raise RuntimeError("Malformed TypeScript should stop at the build stage")
    if list((root / "state/jobs").iterdir()):
        raise RuntimeError("Unexpected job files left behind")
    print("Website TypeScript control passed and malformed candidate stopped at Build")
    check_recovery(root / "recovery", good, plan)


def smoke():
    subprocess.run([sys.executable, "adapters/run.py", "--probe-web"], check=True)
    plan = json.loads(Path("examples/web-baseline/checkit.json").read_text())
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        typed_site(root)
        a, b = snapshot(root, "baseline"), snapshot(root, "candidate")
        for sources, expected in [
            ({"scenario": "zip", "baselinePath": a, "candidatePath": a}, 0),
            ({"scenario": "zip", "baselinePath": a, "candidatePath": b}, 1),
            ({**GITHUB, "baselineRoot": "examples/web-baseline",
              "candidateRoot": "examples/web-candidate"}, 1),
        ]:
            run = compare("./build/checkit", root, sources, plan, expected)
            for category in ("browser", "accessibility", "visual"):
                checks = [c for c in run["checks"] if c["category"] == category]
                if len(checks) != 2 or any(c["status"] != run["status"] for c in checks):
                    raise RuntimeError(f"Unexpected {category} evidence for {sources['scenario']}")
                if category == "visual" and any(c["blocking"] for c in checks):
                    raise RuntimeError("Screenshot differences should be advisory")
                if category == "browser" and expected:
                    for check in checks:
                        if check["candidate"]["errors"] != ["Unexpected text at #receipt"]:
                            raise RuntimeError("Expected the booking regression")
            if list((root / "state/jobs").iterdir()):
                raise RuntimeError("Unexpected job files left behind")
            print(f"Website {sources['scenario']} {run['status']} with evidence at both viewports")


if __name__ == "__main__":
    smoke()
