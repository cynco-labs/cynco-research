"""Replay the published cohort from trusted local files, without model calls."""

import json
import os
import subprocess
import tempfile
from pathlib import Path

os.umask(0o077)
root = Path(__file__).resolve().parents[1]
private = Path(os.environ.get("BENCH_DIR", Path.home() / "Cynco-Model-Bench")).resolve()
expected = json.loads((root / "site/data/results.final.json").read_bytes())
with tempfile.TemporaryDirectory() as scratch:
    frozen = Path(scratch)
    (frozen / "runs").mkdir()
    for name in ("config.json", "labels", "manifests"):
        (frozen / name).symlink_to(private / name)
    for task in ("bank-classify", "bank-scan", "bill-read"):
        allowed = {row["arm"] for row in expected[task]["summary"]}
        run = Path("runs") / (task + ".jsonl")
        # Freeze the cohort before deriving consensus labels or applying Holm.
        with (private / run).open("rb") as src, (frozen / run).open("wb") as dst:
            for line in src:
                if line.strip() and json.loads(line)["arm"] in allowed:
                    dst.write(line.rstrip() + b"\n")
    result = subprocess.run(
        ["node", str(root / "benchmarks/report.ts"), "--json"],
        env={**os.environ, "BENCH_DIR": str(frozen)},
        capture_output=True,
    )
    if result.returncode:
        raise SystemExit(
            "Offline report failed. Check the local manifests, purchase files and labels."
        )
    actual = json.loads(result.stdout)
    if actual != expected:
        raise SystemExit(
            "Replay differs for "
            + ", ".join(k for k in expected if expected[k] != actual.get(k))
        )
    print("Published summary and variance match for all", len(expected), "tasks.")
