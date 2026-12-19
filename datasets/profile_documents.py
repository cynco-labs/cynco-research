"""Triage only. Extract broad source types and detect overlap with protected benchmarks."""

import collections
import csv
import io
import json
import os
import re
import sqlite3
import stat
import warnings
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pymupdf as fitz

os.umask(0o077)
os.chdir(Path(os.environ.get("CYNCO_LAB", Path.home() / "Cynco-Data-Lab")).resolve())
out = Path("inventory")


def kind(s):
    s = re.sub(r"[\W_]+", " ", s.casefold())
    rules = [
        (
            "bank_statement",
            r"bank statement|statement of account|penyata akaun|opening balance|baki awal|account statement|baki akhir",
            r"debit|credit|withdrawal|deposit|baki|transaction|balance",
        ),
        (
            "journal_or_ledger",
            r"journal|general ledger|trial balance|lejar|account code|chart of accounts",
            r"account|debit|credit|balance|ledger",
        ),
        (
            "invoice_or_note",
            r"\b(invoice|invois|credit note|debit note|tax invoice)\b",
            r"total|amount|jumlah|due date|invoice no|billing|balance due",
        ),
        (
            "receipt",
            r"\breceipt\b|resit|payment voucher|payment advice",
            r"amount|total|paid|payment|jumlah",
        ),
        (
            "movement_table",
            r"\bdate\b|tarikh",
            r"debit|credit|withdrawal|deposit|balance|amount|running balance",
        ),
        (
            "report",
            r"profit and loss|balance sheet|statement of financial|financial statements|trial balance",
            r"assets|revenue|expenses|income|period|accounts",
        ),
    ]
    return next(
        (k for k, a, b in rules if re.search(a, s) and re.search(b, s)), "other"
    )


def inspect_file(row):
    path, ext, digest, size, mtime = row
    try:
        st = os.lstat(path)
        if (
            not stat.S_ISREG(st.st_mode)
            or getattr(st, "st_flags", 0) & 0x40000000
            or st.st_blocks == 0
            or st.st_size != size
            or st.st_mtime_ns != mtime
        ):
            return "changed", None, None
        if ext == "pdf":
            fitz.TOOLS.mupdf_display_errors(False)
            fitz.TOOLS.mupdf_display_warnings(False)
            with fitz.open(path) as pdf:
                if pdf.needs_pass:
                    return "locked", None, None
                if not pdf.page_count:
                    return "empty", 0, None
                txt = pdf[0].get_text()[:16000]
                if len(txt.strip()) < 45:
                    return "sparse_or_scan", pdf.page_count, None
                return kind(txt), pdf.page_count, None
        if ext in ("xls", "xlsx", "xlsm", "csv", "tsv"):
            warnings.filterwarnings("ignore")
            if ext == "xls":
                import xlrd

                book = xlrd.open_workbook(path, on_demand=True, logfile=io.StringIO())
                sheet = book.sheet_by_index(0)
                lines = [sheet.row_values(i) for i in range(min(20, sheet.nrows))]
                book.release_resources()
            elif ext in ("xlsx", "xlsm"):
                import openpyxl

                with zipfile.ZipFile(path) as z:
                    if sum(f.file_size for f in z.infolist()) > 250000000:
                        return "large_workbook", None, None
                book = openpyxl.load_workbook(
                    path, read_only=True, data_only=True, keep_links=False
                )
                lines = list(
                    book.worksheets[0].iter_rows(
                        max_row=20, max_col=60, values_only=True
                    )
                )
                book.close()
            else:
                with open(path, "rb") as f:
                    b = f.read(64000)
                text = b.decode(
                    "utf-16"
                    if b.startswith((b"\xff\xfe", b"\xfe\xff"))
                    else "utf-8-sig",
                    errors="replace",
                )
                lines = list(
                    csv.reader(
                        io.StringIO(text), delimiter=max(",;\t|", key=text.count)
                    )
                )[:20]
            cells = [
                [str(v).strip().lower() for v in r if v is not None and str(v).strip()]
                for r in lines
            ]
            keys = set(
                "date debit credit balance description amount reference account invoice category name vendor supplier tax total quantity transaction code currency tarikh baki".split()
            )
            best = max(
                (sorted(set(" ".join(r).split()) & keys) for r in cells),
                key=len,
                default=[],
            )
            return kind(" ".join(" ".join(r) for r in cells)), None, ",".join(best)
        return "format_only", None, None
    except Exception as e:
        return "unreadable_" + type(e).__name__, None, None


def main():
    db = sqlite3.connect("file:inventory/files.sqlite?mode=ro", uri=True)
    protected = Path.home() / "Cynco-Statement-Dataset"
    ref = {
        r["id"]: r["split"] for r in csv.DictReader(open(protected / "statements.csv"))
    }
    other = {r["id"] for r in csv.DictReader(open(protected / "review_queue.csv"))}
    bills = json.load(open(Path.home() / "Cynco-Model-Bench/manifests/bill-read.json"))
    billpaths = {os.path.abspath(os.path.expanduser(r["path"])) for r in bills}
    billids = {r["id"] for r in bills} | {
        h for p, h in db.execute("select path,digest from files") if p in billpaths
    }
    paths = collections.defaultdict(set)
    for h, cat in db.execute("select digest,category from files"):
        paths[h].add(cat)
    tables = {
        r["table"] for r in csv.DictReader(open(protected / "table_agreement.csv"))
    }
    rows = list(
        db.execute(
            "select path,ext,digest,bytes,mtime from distinct_files order by digest"
        )
    )
    profiles = []
    with ProcessPoolExecutor(3) as pool:
        for r, (k, p, headers) in zip(rows, pool.map(inspect_file, rows, chunksize=8)):
            _, ext, digest, size, _ = r
            cats = paths[digest]
            status = (
                "statement_" + ref[digest]
                if digest in ref
                else "statement_excluded"
                if digest in other
                else "bill_benchmark"
                if digest in billids
                else "sample_or_fixture"
                if any(re.search("example|fixture|synthetic", c) for c in cats)
                else "unverified"
            )
            if digest in tables:
                status = "linked_reference_table"
            profiles.append(
                dict(
                    digest=digest,
                    ext=ext,
                    bytes=size,
                    categories=sorted(cats),
                    screen=k,
                    pages=p,
                    header_keywords=headers,
                    disposition=status,
                    in_bill_benchmark=digest in billids,
                    in_statement_queue=digest in other,
                )
            )
    pq.write_table(
        pa.Table.from_pylist(profiles), out / "candidates.parquet", compression="zstd"
    )
    totals = collections.Counter(
        (r["disposition"], r["ext"], r["screen"]) for r in profiles
    )
    with open(out / "screening.csv", "w") as f:
        w = csv.writer(f)
        w.writerow(["disposition", "format", "screen", "distinct_files"])
        w.writerows((*k, v) for k, v in sorted(totals.items()))
    print(
        "Files",
        len(profiles),
        "bill manifest entries",
        len(bills),
        "known bill hashes",
        len(set(paths) & billids),
    )
    print(collections.Counter(r["disposition"] for r in profiles))
    print(
        collections.Counter(
            r["screen"] for r in profiles if r["disposition"] == "unverified"
        )
    )


if __name__ == "__main__":
    main()
