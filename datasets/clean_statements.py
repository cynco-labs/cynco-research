"""Make isolated typed evaluation sets, without using or altering the source PDFs."""

import collections
import csv
import hashlib
import json
import os
import sqlite3
from datetime import date
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

os.umask(0o077)
os.chdir(Path(os.environ.get("CYNCO_LAB", Path.home() / "Cynco-Data-Lab")).resolve())
src = Path.home() / "Cynco-Statement-Dataset"
out = Path("statements")
out.mkdir(exist_ok=True, mode=0o700)


def records(name):
    with open(src / (name + ".csv")) as f:
        return list(csv.DictReader(f))


for line in (src / "SHA256SUMS").read_text().splitlines():
    digest, name = line.split()
    assert (
        Path(name).name == name
        and hashlib.sha256((src / name).read_bytes()).hexdigest() == digest
    )
# Source verification runs separately in the trusted statement workspace.
docs = {r["id"]: r for r in records("statements")}
excluded = {r["id"]: r for r in records("review_queue")}
tri = {r["id"]: r for r in records("candidate_triage")}
extra = {r["id"]: r for r in records("continuity_candidates")}
assert tri.keys() == excluded.keys() and extra.keys() <= excluded.keys()
review = {r["id"]: r for r in records("claude_statement_review")}
assert all(d["human_approved"] == "no" for d in review.values())
db = sqlite3.connect("file:inventory/files.sqlite?mode=ro", uri=True)
counts = dict(db.execute("select digest,count(*) from files group by digest"))


def publish(table, path):
    tmp = path.with_suffix(".new")
    pq.write_table(table, tmp, compression="zstd")
    assert pq.read_table(tmp).equals(table)
    os.replace(tmp, path)


for i, d in docs.items():
    for k in (
        "pages",
        "row_count",
        "printed_credit_count",
        "printed_debit_count",
        "table_matches",
        "opening_minor",
        "closing_minor",
        "printed_credit_minor",
        "printed_debit_minor",
    ):
        d[k] = int(d[k]) if d[k] else None
    for k in ("period_start", "period_end", "first_date", "last_date"):
        d[k] = date.fromisoformat(d[k]) if d[k] else None
    d["currency"] = d["currency"] or None
    d.update(
        local_paths=counts.get(i, 0),
        currency_missing=d["currency"] is None,
        period_start_missing=d["period_start"] is None,
        human_approved=False,
        automated_sample=i in review,
        usage="numeric_regression_only",
    )
q = []
for i, v in excluded.items():
    ext = extra.get(i, {})
    q.append(
        dict(
            id=i,
            triage=tri[i]["triage"],
            issue=v["reasons"],
            continuity=ext.get("state"),
            duplicate_of=v["duplicate_of"] or None,
            paths_in_inventory=counts.get(i, 0),
            usage="excluded",
        )
    )
publish(pa.Table.from_pylist(q), out / "excluded.parquet")
assert len({(d["group"], d["split"]) for d in docs.values()}) == len(
    {d["group"] for d in docs.values()}
)
p = pq.ParquetFile(src / "transactions.parquet")
stats = {}
for split in ("development", "holdout"):
    dest = out / split
    dest.mkdir(exist_ok=True, mode=0o700)
    batch = [d for d in docs.values() if d["split"] == split]
    tbl = pa.Table.from_pylist(batch)
    for k in (
        "period_start",
        "period_end",
        "first_date",
        "last_date",
        "printed_credit_count",
        "printed_debit_count",
        "currency",
    ):
        typ = (
            pa.date32()
            if k.startswith("period") or k.endswith("date")
            else pa.string()
            if k == "currency"
            else pa.int64()
        )
        tbl = tbl.set_column(tbl.column_names.index(k), k, tbl[k].cast(typ))
    publish(tbl, dest / "statements.parquet")
    destfile = dest / "transactions.parquet"
    temp = destfile.with_suffix(".new")
    writer = None
    seen = []
    for idx in range(p.num_row_groups):
        t = p.read_row_group(idx)
        i = t["id"][0].as_py()
        if docs[i]["split"] != split:
            continue
        seen.append(i)
        t = t.set_column(
            t.column_names.index("date"), "date", t["date"].cast(pa.date32())
        )
        if writer is None:
            writer = pq.ParquetWriter(temp, t.schema, compression="zstd")
        writer.write_table(t)
    writer.close()
    actual = pq.ParquetFile(temp)
    assert len(seen) == len(batch) == actual.num_row_groups
    assert set(seen) == {d["id"] for d in batch}
    for j, i in enumerate(seen):
        rows = actual.read_row_group(j).to_pylist()
        doc = docs[i]
        assert len(rows) == doc["row_count"]
        balance = doc["opening_minor"]
        for pos, row in enumerate(rows, 1):
            assert row["id"] == i and row["position"] == pos and row["split"] == split
            balance += row["amount_minor"]
            assert balance == row["balance_minor"]
        assert balance == doc["closing_minor"]
    os.replace(temp, destfile)
    stats[split] = dict(
        documents=len(batch),
        rows=actual.metadata.num_rows,
        accounts=len({d["group"] for d in batch}),
        currency_missing=sum(d["currency_missing"] for d in batch),
        period_start_missing=sum(d["period_start_missing"] for d in batch),
        not_in_index=sum(not d["local_paths"] for d in batch),
    )
stats["excluded"] = dict(
    documents=len(q), triage=dict(collections.Counter(r["triage"] for r in q))
)
(out / "summary.json").write_text(json.dumps(stats, indent=2))
print(stats)
