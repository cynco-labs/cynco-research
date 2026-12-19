"""Offline release checks. No external packages, private inputs or provider calls."""

import csv
import hashlib
import html
import json
import re
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
site = root / "site"
dist = site / "dist"
if not __debug__:
    raise SystemExit("Run with Python assertions enabled")
subprocess.run(
    [sys.executable, "-IB", str(root / "validation/test_versions.py")], check=True
)
subprocess.run(["node", "build/build.mjs"], cwd=site, check=True)
spec = json.loads((site / "studies/001-pipeline-models/study.json").read_bytes())
study = dist / "studies" / spec["slug"]
raw = (site / spec["results"][spec["status"]]).read_bytes()
assert (study / "results.json").read_bytes() == raw
digest = hashlib.sha256(raw).hexdigest()
release = json.loads((study / "study.json").read_bytes())
assert release["resultsSha256"] == digest
assert release["version"] == spec["version"]
expected = {
    (name, arm["arm"]): arm["cases"]
    for name, task in json.loads(raw).items()
    for arm in task["summary"]
}
with (study / "results.csv").open(newline="") as f:
    rows = list(csv.DictReader(f))
assert len(rows) == len(expected)
assert {(r["task"], r["arm"]): int(r["cases"]) for r in rows} == expected
if spec.get("analysis"):
    analysis = (site / spec["analysis"]).read_bytes()
    assert (study / "analysis.json").read_bytes() == analysis
    scans = json.loads(analysis)["bank-scan"]
    overview = (dist / "index.html").read_text()

    choices = [
        json.loads(html.unescape(v))
        for v in re.findall(r'<option value="([^"]+)"', overview)
    ]
    assert len(choices) == len(scans)
    assert {c["id"] for c in choices} == set(scans)
    for choice in choices:
        source = scans[choice["id"]]
        assert choice["total"] == source["statements"]
        assert choice["wrongReads"] == source["wrongReads"]
        assert choice["failedReads"] == source["failedReads"]
        assert (
            choice["exact"]
            == choice["total"] - choice["wrongReads"] - choice["failedReads"]
        )
for page in dist.rglob("*.html"):
    content = page.read_text()
    anchors = re.findall(r'\bid="([^"]+)"', content)
    assert len(anchors) == len(set(anchors)), f"Duplicate anchors on {page.name}"
    assert set(re.findall(r'href="#([^"]+)"', content)) <= set(
        anchors
    ), f"Missing section on {page.name}"
for path in dist.rglob("*.json"):
    json.loads(path.read_bytes())
for path in dist.rglob("*.html"):
    for url in re.findall(r'(?:href|src)="([^"]+)"', path.read_text()):
        if url.startswith(("#", "https:", "http:", "mailto:", "data:", "//")):
            continue
        target = re.split(r"[?#]", url)[0]
        if not target:
            continue
        local = (
            dist / target.lstrip("/")
            if target.startswith("/")
            else path.parent / target
        ).resolve()
        if local.is_dir():
            local = local / "index.html"
        assert (
            local.is_relative_to(dist) and local.is_file()
        ), f"Broken reference from {path.name}: {target}"
for font in re.findall(
    r'url\("([^"]+\.woff2)"\)', (dist / "assets/site.css").read_text()
):
    assert (dist / "assets" / font).is_file()
print(
    f"Verified {len(expected)} task/model combinations, release digest, CSV counts and local links."
)
