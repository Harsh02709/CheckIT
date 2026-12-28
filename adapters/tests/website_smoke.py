"""End-to-end static website checks. Only reviewed CheckIT fixtures are used."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

from docker_smoke import GITHUB, compare


def snapshot(root, version):
    path = root / f"{version}.zip"
    with zipfile.ZipFile(path, "w") as archive:
        archive.write(Path(f"examples/web-{version}/index.html"), "index.html")
    return str(path)


def smoke():
    subprocess.run([sys.executable, "adapters/run.py", "--probe-web"], check=True)
    plan = json.loads(Path("examples/web-baseline/checkit.json").read_text())
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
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
