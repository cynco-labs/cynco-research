"""Build a private review list. Matching text is evidence for review only."""

import csv
import hashlib
import json
import os
import sqlite3
import stat
from collections import Counter, defaultdict
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pymupdf as fitz

os.umask(0o077)
os.chdir(Path(os.environ.get("CYNCO_LAB", Path.home() / "Cynco-Data-Lab")).resolve())
out = Path("inventory")
fitz.TOOLS.mupdf_display_errors(False)
fitz.TOOLS.mupdf_display_warnings(False)
db = sqlite3.connect("file:inventory/files.sqlite?mode=ro", uri=True)
docs = {r["digest"]: r for r in pq.read_table(out / "candidates.parquet").to_pylist()}
files = {
    h: (path, size, mtime)
    for h, path, size, mtime in db.execute(
        "select digest,path,bytes,mtime from distinct_files"
    )
}
counts = dict(db.execute("select digest,count(*) from files group by digest"))
assert len(docs) == len(files) == len(counts) and set(docs) == set(files)
bills = {
    r["id"]
    for r in json.load(open(Path.home() / "Cynco-Model-Bench/manifests/bill-read.json"))
}
assert bills == {h for h, r in docs.items() if r["in_bill_benchmark"]}


def pdfkey(h, full):
    p, size, mtime = files[h]
    st = os.lstat(p)
    assert (
        stat.S_ISREG(st.st_mode)
        and (st.st_size, st.st_mtime_ns) == (size, mtime)
        and st.st_blocks
        and not getattr(st, "st_flags", 0) & 0x40000000
    )
    with fitz.open(p) as pdf:
        if pdf.needs_pass or not len(pdf):
            return None
        fp = hashlib.sha256()
        for i in range(len(pdf) if full else 1):
            line = " ".join(pdf[i].get_text().split())
            if len(line) < 80 or not any(s.isdigit() for s in line):
                return None
            fp.update(line.encode() + b"\0")
        return len(pdf), fp.digest()


def match(ids, full=False):
    matches = defaultdict(list)
    for h in ids:
        try:
            key = pdfkey(h, full)
        except (RuntimeError, ValueError, fitz.FileDataError):
            continue
        if key:
            matches[key].append(h)
    return [v for v in matches.values() if len(v) > 1]


pdfs = [h for h, r in docs.items() if r["ext"] == "pdf" and r["pages"]]
groups = match([h for group in match(pdfs) for h in group], True)
siblings = {h: g for g in groups for h in g}


def queue(r):
    if r["digest"] in siblings:
        return "compare_matching_text"
    if r["ext"] == "beancount":
        return "ledger_baseline"
    if r["screen"] == "bank_statement" and r["ext"] == "pdf":
        return "check_statement_pdf"
    if r["screen"] in {"journal_or_ledger", "movement_table", "bank_statement"}:
        return "check_ledger_or_table"
    if r["screen"] in {"invoice_or_note", "receipt"}:
        return "check_purchase_or_receipt"
    if r["screen"] == "sparse_or_scan":
        return "needs_visual_review"
    if r["screen"] == "locked" or r["screen"].startswith("unreadable"):
        return "access_or_format"
    return "other"


rows = []
for h, r in docs.items():
    if r["disposition"] != "unverified":
        continue
    matches = siblings.get(h, [])
    rows.append(
        dict(
            digest=h,
            queue=queue(r),
            format=r["ext"],
            screen=r["screen"],
            paths=counts[h],
            text_group=min(matches) if matches else None,
            other_text_matches=max(len(matches) - 1, 0),
            protected_text_match=any(
                docs[x]["disposition"] != "unverified" for x in matches
            ),
        )
    )
rows.sort(key=lambda r: (r["queue"], r["digest"]))
assert not {r["digest"] for r in rows}.intersection(bills)
t = pa.Table.from_pylist(rows)
pq.write_table(t, out / "review.parquet", compression="zstd")
assert pq.read_table(out / "review.parquet").equals(t)
with open(out / "review.csv", "w") as f:
    w = csv.DictWriter(f, fieldnames=rows[0].keys())
    w.writeheader()
    w.writerows(rows)
stats = dict(
    unverified=len(rows),
    queues=dict(Counter(r["queue"] for r in rows)),
    text_match_groups=len(groups),
    matching_protected_text=sum(r["protected_text_match"] for r in rows),
    bill_files=len(bills),
    also_excluded_from_statements=sum(docs[h]["in_statement_queue"] for h in bills),
)
(out / "review.json").write_text(json.dumps(stats, indent=2))
print(stats)
