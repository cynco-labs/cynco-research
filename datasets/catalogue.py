"""Private, metadata-only discovery for local accounting collections. No network calls."""

from __future__ import annotations

import json
import os
import re
import time
from collections import Counter
from pathlib import Path

os.umask(0o077)
here = (
    Path(os.environ.get("CYNCO_LAB", Path.home() / "Cynco-Data-Lab")).resolve()
    / "discovery"
)
here.mkdir(mode=0o700, exist_ok=True)
home = Path.home()
start = time.monotonic()
roots = [
    Path(p).expanduser().resolve(strict=True)
    for p in os.environ.get("CYNCO_SCAN_ROOTS", "").split(os.pathsep)
    if p
]
if not roots:
    raise SystemExit("Set CYNCO_SCAN_ROOTS to explicit local directories")
if any(here.is_relative_to(root) for root in roots):
    raise SystemExit("Keep the output outside the scanned roots")
excluded_top = {
    "Cynco-Model-Bench",
    "Cynco-Statement-Dataset",
    "Cynco-Data-Lab",
    "Movies",
    "Music",
    "Applications",
    "Pictures",
    "Screen Studio Projects",
    "Dropbox",
    "OneDrive",
    "Google Drive",
    "Library",
    "go",
    "Creative Cloud Files",
    "conductor",
}
excluded = set(
    "node_modules vendor venv __pycache__ bower_components target build dist out coverage xcuserdata worktrees Pods bundles .cache cache site-packages packages-cache DerivedData cynco-wt".lower().split()
)
sensitive = re.compile(
    r"(?i)(?:password|passwd|apikey|api[-_ ]?key|secrets?|private[-_ ]?key|certificates?|keychains?|credentials?|access[-_ ]?token|\.icloud$)"
)
irrelevant = (
    ".app",
    ".bundle",
    ".framework",
    ".photoslibrary",
    ".xcarchive",
    ".xcodeproj",
    ".playground",
    ".tldraw",
    ".dmg",
)
data_matches = {
    "ledger": r"(?i)(?:\bledger\b|general.?ledger|gl[_ .-]*(?:detail|export)|journal|cash.?book|trial.?balance|chart.?of.?accounts|beancount|bookkeep|posting|akaun|general.?journal|[ /_-]tb[ _.-]|accounts.?receivable|accounts.?payable)",
    "bank": r"(?i)(?:bank|statement|maybank|affin|hong.?leong|\bcimb\b|rhb|\bbsn\b|\bambank\b|penyata|\buob\b|\bhsbc\b|\bocbc\b|\bmbb\b|\bpbb\b|\bbimb\b|cash.?flow|rekening|transaction|reconcil|banking|recon[_ .-])",
    "sales": r"(?i)(?:invoice|receipt|sales|invois|\bbills?\b|purchase|expenses?|supplier|payments?|payout|[ /_-]inv[ _.-]?\d|\bpos\b|quote|refund|vouchers?|berhad|payroll)",
    "dataset": r"(?i)(?:data.?set|benchmark|(?:^|[/_-])bench[/_-]|evaluation|evals?[/_-]|training|classif|corpus|labels?|ground.?truth|replay|fixtures?|synthetic|synthethic|golden|anomal|prediction|model.?test)",
    "accounting": r"(?i)(?:accounting|accountant|audit|financial|finance|profit.?loss|tax(?:ation)?|sst|cynco|pnl|year.?end|balance.?sheet|fixed.?asset|clients?|statement.?of.?financial|company.?secretary|inventory|cost.?of.?sale|(?:^|/)fy20\d\d)",
}
matches = {k: re.compile(v) for k, v in data_matches.items()}
formats = {
    "books": "bean beancount ledger journal hledger gnucash qbo qfx qif ofx iif mt940 camt",
    "tables": "csv tsv xls xlsx xlsm xlsb ods numbers txttab",
    "machine": "ndjson jsonl parquet feather arrow avro npz",
    "structured": "json xml yaml yml",
    "storage": "sqlite sqlite3 db duckdb sql dump bak pgsql fdb accdb mdb myo qbw",
    "archive": "zip gz tgz 7z rar zst tar",
    "doc": "pdf",
    "img": "jpg jpeg png tiff tif heic",
    "code": "py ts tsx go js rs sh mjs cjs rb ipynb",
    "text": "txt md mdx",
}
fmt = {f: k for k, v in formats.items() for f in v.split()}
bydir = {}
skipped = Counter()
totals = Counter()
deadline = float("inf")
remaining = []


def classify(path, ext):
    kind = fmt.get(ext)
    if not kind:
        return None
    tags = [tag for tag, pat in matches.items() if pat.search(path)]
    if kind in ("structured", "code", "text", "img") and not tags:
        return None
    return kind, tags


def scan(p, depth=0):
    if time.monotonic() > deadline:
        remaining.append(str(p))
        return
    try:
        if depth > 0 and (p / ".git").is_file():
            skipped["worktree"] += 1
            return
        local = Counter()
        dirs = []
        with os.scandir(p) as fs:
            for f in fs:
                name = f.name
                low = name.lower()
                if (
                    name.startswith(".")
                    or low.endswith(irrelevant)
                    or low in excluded
                    or sensitive.search(low)
                    or low.startswith("creative cloud files")
                    or (p == home and name in excluded_top)
                ):
                    continue
                try:
                    if f.is_symlink():
                        skipped["symlink"] += 1
                        continue
                    if f.is_dir(follow_symlinks=False):
                        s = f.stat(follow_symlinks=False)
                        if (
                            getattr(s, "st_flags", 0) & 0x40000000
                            or s.st_dev != root_device
                            or depth > 35
                        ):
                            skipped["offline_or_deep_dirs"] += 1
                            continue
                        dirs.append(Path(f.path))
                        continue
                    if not f.is_file(follow_symlinks=False):
                        continue
                    totals["files"] += 1
                    ext = low.rsplit(".", 1)[-1]
                    info = classify(f.path, ext)
                    if not info:
                        continue
                    s = f.stat(follow_symlinks=False)
                    if (
                        getattr(s, "st_flags", 0) & 0x40000000
                        or not s.st_blocks
                        or not s.st_size
                    ):
                        skipped["offline_or_empty"] += 1
                        continue
                    kind, tags = info
                    local[kind] += 1
                    local["ext_" + ext] += 1
                    if kind not in ("text", "code"):
                        local["bytes"] += s.st_size
                        for tag in tags:
                            local[tag] += 1
                    elif tags:
                        local[kind + "_relevant"] += 1
                except OSError:
                    skipped["file_errors"] += 1
        if local:
            bydir[str(p)] = dict(local)
        totals["dirs"] += 1
        for d in sorted(dirs):
            scan(d, depth + 1)
    except OSError:
        skipped["dir_errors"] += 1


for root in roots:
    root_device = root.stat().st_dev
    scan(root)
summary = {
    "totals": dict(totals),
    "skipped": dict(skipped),
    "remaining_count": len(remaining),
    "wall_seconds": round(time.monotonic() - start, 1),
}
print(summary)
(here / "directories.json").write_text(
    json.dumps(bydir, ensure_ascii=False, sort_keys=True)
)
(here / "scan-summary.json").write_text(json.dumps(summary, indent=2))
