"""Build a private content index. Never hydrate or write to source folders."""

import collections
import concurrent.futures
import csv
import hashlib
import json
import os
import re
import sqlite3
import stat
from pathlib import Path

os.umask(0o077)
root = Path(os.environ.get("CYNCO_LAB", Path.home() / "Cynco-Data-Lab")).resolve()
os.chdir(root)
out = root / "inventory"
out.mkdir(mode=0o700, exist_ok=True)
home = Path.home()
sources = json.load(open("discovery-roots.json")) + json.load(
    open("discovery/more-candidates.json")
)
tags = sorted(
    [(Path(r["path"]), r["category"]) for r in sources], key=lambda a: -len(a[0].parts)
)
directories = json.load(open("discovery/directories.json"))
needle = re.compile(
    r"bank|invoice|invois|statement|payment|purchase|sales|reconcil|bill[s_. -]|ledger|journal|receipt|payable|receivable|voucher|payout|beancount|penyata|trial.?balance|bookkeep|cash.?book|payroll|accounting|expenses?|supplier|chart.?of.?accounts|maybank|cimb|rhb\b|debit.?note|credit.?note|tax.?invoice|transaction",
    re.I,
)
sensitive = re.compile(
    "password|passwd|secret|private.key|credential|keychain|token|passport|identity.card|mykad|certificat|payslip|resume|national.id|backup|database.dump|curriculum.vitae",
    re.I,
)
banned = {"private_backup_excluded", "accounting_skills", "source_tree"}
types = {
    "pdf",
    "xlsx",
    "xls",
    "xlsm",
    "csv",
    "tsv",
    "qbo",
    "xml",
    "ofx",
    "jsonl",
    "qif",
    "qfx",
    "mt940",
    "parquet",
    "beancount",
    "bean",
    "journal",
    "ledger",
    "iif",
    "ods",
}
c = collections.Counter()


def local(st):
    return (
        not (getattr(st, "st_flags", 0) & 0x40000000)
        and st.st_blocks > 0
        and st.st_size > 0
    )


def candidates():
    for d, info in directories.items():
        if not any(
            info.get(k) for k in ("tables", "doc", "books", "machine", "structured")
        ):
            continue
        p = Path(d)
        cat = next(
            (cat for parent, cat in tags if p == parent or parent in p.parents), None
        )
        if cat in banned or sensitive.search(d):
            continue
        if not cat and str(p).startswith("/Applications/"):
            continue
        try:
            for f in p.iterdir():
                ext = f.suffix[1:].lower()
                if (
                    ext not in types
                    or f.name.startswith((".", "~"))
                    or sensitive.search(f.name)
                ):
                    continue
                if not cat and not (
                    needle.search(str(f))
                    or ext
                    in {"beancount", "bean", "ofx", "mt940", "qbo", "qfx", "ledger"}
                ):
                    continue
                try:
                    st = f.lstat()
                except OSError:
                    c["stat_error"] += 1
                    continue
                if (
                    not stat.S_ISREG(st.st_mode)
                    or not local(st)
                    or st.st_size > 512 * 1024**2
                ):
                    c["offline_or_empty"] += 1
                    continue
                if st.st_size > 512 * 1024**2:
                    c["over_512_mib"] += 1
                    continue
                yield (
                    str(f),
                    cat or "other_candidate",
                    ext,
                    st.st_size,
                    st.st_mtime_ns,
                )
        except OSError:
            c["directory_error"] += 1


def fingerprint(row):
    path, cat, ext, size, mtime = row
    try:
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as src:
            st = os.fstat(src.fileno())
            if not local(st) or st.st_size != size or st.st_mtime_ns != mtime:
                return None
            digest = hashlib.file_digest(src, "sha256").hexdigest()
            if os.fstat(src.fileno()).st_mtime_ns != mtime:
                return None
        return row + (digest,)
    except OSError:
        return None


db = sqlite3.connect(out / "files.new")
db.executescript(
    "DROP TABLE IF EXISTS files;CREATE TABLE files(path TEXT PRIMARY KEY,category TEXT,ext TEXT,bytes INTEGER,mtime INTEGER,digest TEXT);"
)
rows = list(candidates())
known_paths = {r[0] for r in rows}
permitted = [
    Path(path).expanduser().resolve()
    for path in os.environ.get("CYNCO_CATALOG_ROOTS", "").split(os.pathsep)
    if path
]
for item in map(
    json.loads, open(home / "Cynco-Statement-Dataset/private/catalog.jsonl")
):
    if item["kind"] not in ("likely_statement", "possible", "scan", "locked"):
        continue
    for path in item["paths"]:
        p = Path(path)
        if (
            path in known_paths
            or not p.is_relative_to(home)
            or p.suffix.lower() != ".pdf"
            or p.resolve() != p
        ):
            continue
        if not any(parent in p.parents for parent in permitted) or sensitive.search(
            path
        ):
            continue
        try:
            st = p.lstat()
        except OSError:
            continue
        if not stat.S_ISREG(st.st_mode) or not local(st) or st.st_size > 512 * 1024**2:
            continue
        rows.append((path, "catalogue_reference", "pdf", st.st_size, st.st_mtime_ns))
        known_paths.add(path)
print("local candidate files", len(rows), "bytes", sum(r[3] for r in rows), flush=True)
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    for row in pool.map(fingerprint, rows):
        if row:
            db.execute("INSERT INTO files VALUES (?,?,?,?,?,?)", row)
        else:
            c["changed_or_unreadable"] += 1
db.executescript(
    "CREATE INDEX by_digest ON files(digest); CREATE VIEW copies AS SELECT digest, count(*) AS copies, max(bytes) AS bytes FROM files GROUP BY digest HAVING count(*)>1; CREATE VIEW distinct_files AS SELECT * FROM files WHERE path IN (SELECT min(path) FROM files GROUP BY digest);"
)
assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
n, u = db.execute("SELECT count(*),count(distinct digest) FROM files").fetchone()
c.update(files=n, distinct_bytesets=u, extra_paths=n - u)
catalog = home / "Cynco-Statement-Dataset"

for name in ["statements", "review_queue", "continuity_candidates"]:
    ids = {r["id"] for r in csv.DictReader(open(catalog / (name + ".csv")))}
    c["matches_" + name] = len(
        ids.intersection(r[0] for r in db.execute("select digest from files"))
    )
with open(out / "by_category.csv", "w") as fp:
    w = csv.writer(fp)
    w.writerow(["category", "extension", "paths", "distinct_within_category"])
    w.writerows(
        db.execute(
            "select category,ext,count(*),count(distinct digest) from files group by 1,2 order by 1,2"
        )
    )
db.close()
os.replace(out / "files.new", out / "files.sqlite")
(out / "summary.json").write_text(json.dumps(c, indent=2))
print(dict(c))
