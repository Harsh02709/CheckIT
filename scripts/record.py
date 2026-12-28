"""Replace the public demo only after all four bundled comparisons finish."""
import json
from pathlib import Path
import subprocess
import tempfile


def record(state, kind, scenario):
    expected = ("PASS", 0) if scenario == "control" else ("FAIL", 1)
    result = subprocess.run(["./build/checkit", "compare", kind, scenario, "--state", state],
                            capture_output=True, text=True, timeout=125)
    if not result.stdout:
        raise RuntimeError(result.stderr)
    report = json.loads(result.stdout)
    if (report["status"], result.returncode) != expected:
        raise RuntimeError(f"{kind} {scenario} gave an unexpected decision\n{result.stderr}")
    failed = {check["category"] for check in report["checks"] if check["status"] == "FAIL"}
    required = {"api", "contract"} if kind == "api" else {"browser", "visual"}
    if scenario == "regression" and not required <= failed:
        raise RuntimeError(f"Missing failure evidence for {required - failed}")
    print(kind, scenario, report["status"], report["durationMs"], "ms", flush=True)
    return report


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        runs = [record(directory, kind, scenario)
                for scenario in ("control", "regression") for kind in ("api", "web")]
    out = Path("reports")
    out.mkdir(exist_ok=True)
    (out / "runs.json").write_text(json.dumps(runs[::-1], separators=(",", ":")) + "\n")
