"""Cross-check the local deliverables, including the original indexed bytes."""

import hashlib
import os
import sqlite3
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

import pyarrow.parquet as pq

os.umask(0o077)
os.chdir(Path(os.environ.get("CYNCO_LAB", Path.home() / "Cynco-Data-Lab")).resolve())
if not __debug__:
    raise RuntimeError("Verification requires Python assertions")


def db(name):
    con = sqlite3.connect("file:" + name + "?mode=ro", uri=True)
    assert con.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    return con


inv = db("inventory/files.sqlite")
bad = 0
for path, size, mtime, digest in inv.execute(
    "SELECT path,bytes,mtime,digest FROM files"
):
    try:
        st = os.lstat(path)
        if (
            not stat.S_ISREG(st.st_mode)
            or not st.st_blocks
            or getattr(st, "st_flags", 0) & 0x40000000
            or (st.st_size, st.st_mtime_ns) != (size, mtime)
        ):
            bad += 1
            continue
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as f:
            bad += int(hashlib.file_digest(f, "sha256").hexdigest() != digest)
    except OSError:
        bad += 1
assert not bad, f"{bad} source paths missing, changed or unavailable"
counts = dict(inv.execute("SELECT digest,count(*) FROM files GROUP BY digest"))
profiles = pq.read_table("inventory/candidates.parquet").to_pylist()
assert len(profiles) == len(counts) and {p["digest"] for p in profiles} == counts.keys()
review = pq.read_table("inventory/review.parquet").to_pylist()
unverified = {p["digest"] for p in profiles if p["disposition"] == "unverified"}
assert len(review) == len(unverified) and {r["digest"] for r in review} == unverified
assert all(counts[r["digest"]] == r["paths"] for r in review)
assert not unverified.intersection(
    p["digest"] for p in profiles if p["in_bill_benchmark"] or p["in_statement_queue"]
)
seen = set()
folders = set()
n = 0
for split in ("development", "holdout"):
    path = Path("statements") / split
    docs = {r["id"]: r for r in pq.read_table(path / "statements.parquet").to_pylist()}
    assert docs.keys() == {
        p["digest"] for p in profiles if p["disposition"] == "statement_" + split
    }
    groups = {r["group"] for r in docs.values()}
    assert not groups & folders
    folders.update(groups)
    tx = pq.ParquetFile(path / "transactions.parquet")
    assert tx.num_row_groups == len(docs)
    for j in range(tx.num_row_groups):
        rows = tx.read_row_group(j).to_pylist()
        doc = docs[rows[0]["id"]]
        assert len(rows) == doc["row_count"] and doc["id"] not in seen
        seen.add(doc["id"])
        bal = doc["opening_minor"]
        for pos, r in enumerate(rows, 1):
            bal += r["amount_minor"]
            assert (r["id"], r["position"], r["balance_minor"], r["split"]) == (
                doc["id"],
                pos,
                bal,
                split,
            )
        assert bal == doc["closing_minor"]
        n += len(rows)
excluded = set(pq.read_table("statements/excluded.parquet")["id"].to_pylist())
assert (
    excluded == {p["digest"] for p in profiles if p["in_statement_queue"]}
    and not excluded & seen
)
books = db("ledger-base/books.sqlite")
assert {r[0] for r in books.execute("SELECT digest FROM sources")} == {
    r["digest"] for r in review if r["queue"] == "ledger_baseline"
}
g = db("ledger-base/groups.sqlite")
g.execute("ATTACH 'file:ledger-base/books.sqlite?mode=ro' AS books")
assert not g.execute("""SELECT 1 FROM (SELECT fingerprint,source_id,count(*) AS qty FROM books.entries GROUP BY 1,2)
 LEFT JOIN per_source USING(fingerprint,source_id) WHERE copies IS NULL OR copies<>qty LIMIT 1""").fetchone()
assert g.execute(
    "SELECT SUM(occurrences)=(SELECT COUNT(*) FROM books.entries) FROM groups"
).fetchone() == (1,)
assert not g.execute(
    "SELECT 1 FROM version_evidence JOIN representatives USING(fingerprint) LIMIT 1"
).fetchone()
assert not g.execute(
    "SELECT 1 FROM representatives JOIN review USING(fingerprint) LIMIT 1"
).fetchone()
# Rebuild with trusted code in isolation. Do not execute files in the data directory.
builder = Path(__file__).resolve().parents[1] / "benchmarks/clean.py"
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(
        [sys.executable, "-I", "-B", str(builder)],
        check=True,
        env={**os.environ, "CYNCO_LAB": tmp},
    )
    rebuilt = Path(tmp) / "bench"
    assert {p.name for p in rebuilt.glob("*.jsonl")} == {
        p.name for p in Path("bench").glob("*.jsonl")
    }
    for asset in rebuilt.glob("*.jsonl"):
        assert asset.read_bytes() == (Path("bench") / asset.name).read_bytes()
print(
    "Verified indexed originals",
    sum(counts.values()),
    "distinct",
    len(counts),
    "statement rows",
    n,
    "ledger groups",
    g.execute("SELECT COUNT(*) FROM groups").fetchone()[0],
)
