#!/usr/bin/env python3
"""Rebuild private data from local, frozen bench inputs. Never execute bench code."""

import argparse
import csv
import datetime
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import tempfile
from collections import Counter, defaultdict
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

OUT = (
    Path(os.environ.get("CYNCO_LAB", Path.home() / "Cynco-Data-Lab")).resolve()
    / "bench"
)
BENCH = Path.home() / "Cynco-Model-Bench"
STATEMENTS = Path.home() / "Cynco-Statement-Dataset"
FIELDS = (
    "vendorName",
    "billNumber",
    "issueDate",
    "dueDate",
    "currency",
    "subtotalAmount",
    "taxAmount",
    "totalAmount",
)
EMPTY = "∅"
inputs = {}
outputs = {}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read(file):
    require(file.is_file() and not file.is_symlink(), "Missing or linked input")
    data = file.read_bytes()
    inputs[str(file.relative_to(Path.home()))] = digest(data)
    return data.decode("utf-8-sig")


def distinct(pairs):
    obj = dict(pairs)
    require(len(pairs) == len(obj), "Duplicate JSON key")
    return obj


def load(file):
    return json.loads(read(file), object_pairs_hook=distinct)


def records(file):
    for line in read(file).split("\n"):
        if line.strip():
            yield json.loads(line, object_pairs_hook=distinct)


def manifest(task):
    rows = load(BENCH / "manifests" / (task + ".json"))
    by_id = {row["id"]: row for row in rows}
    require(rows and len(by_id) == len(rows), "Empty manifest or repeated case ID")
    return by_id


def runs(task, cases):
    keys = set()
    for r in records(BENCH / "runs" / (task + ".jsonl")):
        case = cases[r["case"]]
        key = (r["case"], r["arm"], r["repeat"])
        require(key not in keys, "Duplicate run key")
        require(
            r["task"] == task
            and r["cluster"] == case["cluster"]
            and r["strata"] == case["strata"],
            "Run metadata differs from manifest",
        )
        keys.add(key)
        yield r


def write_rows(name, rows, key):
    require(len({key(r) for r in rows}) == len(rows), "Duplicate output key")
    outputs[name + ".jsonl"] = "".join(
        json.dumps(
            r,
            ensure_ascii=False,
            sort_keys=True,
            allow_nan=False,
            separators=(",", ":"),
        )
        + "\n"
        for r in rows
    ).encode()


def classify():
    cases = manifest("bank-classify")
    checked = 0
    for r in runs("bank-classify", cases):
        saved = r["score"]["details"]["lines"]
        require(
            [l["label"] for l in saved]
            == [l["label"] for l in cases[r["case"]]["lines"]],
            "Recorded labels differ from frozen chunk",
        )
        checked += 1

    full, shapes = defaultdict(list), defaultdict(list)
    rows = []
    for case in cases.values():
        for index, line in enumerate(case["lines"]):
            desc = " ".join(line["description"].upper().split())
            shape = re.sub("[0-9]+", "#", desc)
            direction, amount, label = line["direction"], line["amount"], line["label"]
            reasons = []
            if not desc:
                reasons.append("empty_description")
            elif not any(c.isalpha() for c in desc):
                reasons.append("no_letters")
            if direction not in {"debit", "credit"}:
                reasons.append("invalid_direction")
            if not re.fullmatch(r"[0-9]+\.[0-9]{2}", amount) or Decimal(amount) <= 0:
                reasons.append("invalid_amount")
            if not re.fullmatch("[0-9]{4}", label):
                reasons.append("invalid_label")
            row = {
                **line,
                "id": case["id"],
                "line_index": index,
                "cluster": case["cluster"],
                "strata": case["strata"],
                "source": "ledger_rule",
                "reasons": reasons,
            }
            full[direction, desc, amount].append(row)
            shapes[direction, shape].append(row)
            rows.append(row)

    def conflicts(group):
        return len({r["label"] for r in group}) > 1

    for group in full.values():
        if conflicts(group):
            for r in group:
                r["reasons"].append("input_conflict")
        else:
            for r in group[1:]:
                r["reasons"].append("duplicate_input")
    for group in shapes.values():
        if conflicts(group):
            for r in group:
                r["reasons"].append("shape_conflict")

    kept = [r for r in rows if not r["reasons"]]
    review = [r for r in rows if r["reasons"]]
    for name, batch in (("proxy", kept), ("review", review)):
        write_rows("bank-classify." + name, batch, lambda r: (r["id"], r["line_index"]))
    require(len(kept) + len(review) == len(rows), "Incomplete classification export")
    return dict(
        chunks=len(cases),
        lines=len(rows),
        runs=checked,
        kept=len(kept),
        all_classes=len({l["label"] for l in rows}),
        classes=len({l["label"] for l in kept}),
        review=len(review),
        duplicates=len(rows) - len(full),
        conflicts=sum(map(conflicts, full.values())),
        shapes=sum(map(conflicts, shapes.values())),
        reasons=Counter(k for r in review for k in r["reasons"]),
    )


def read_csv(name):
    return csv.DictReader(
        io.StringIO(read(STATEMENTS / (name + ".csv")), newline=""), strict=True
    )


def scan_pdf(case, pdfinfo):
    require(re.fullmatch("[0-9a-f]{64}", case["id"]), "Invalid scan ID")
    file = BENCH / "scans" / (case["id"] + ".pdf")
    if not file.is_file() or file.is_symlink():
        return None, False
    data = file.read_bytes()
    proc = subprocess.run(
        [pdfinfo, "-"],
        input=data,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        env={"LC_ALL": "C"},
        timeout=30,
    )
    pages = re.search(rb"^Pages:\s+(\d+)", proc.stdout, re.M)
    return digest(data), bool(
        proc.returncode == 0 and pages and int(pages[1]) == case["pages"]
    )


def scans():
    pdfinfo = shutil.which("pdfinfo")
    require(pdfinfo, "Poppler pdfinfo is required")
    cases = manifest("bank-scan")
    docs = list(read_csv("statements"))
    index = {row["id"]: row for row in docs}
    require(len(docs) == len(index), "Duplicate statement ID")
    eligible = {r["id"] for r in docs if 0 < int(r["pages"]) <= 40}
    used = {r["case"] for r in runs("bank-scan", cases)}
    tx = defaultdict(list)
    for r in read_csv("transactions"):
        if r["id"] in cases:
            tx[r["id"]].append(r)
    buckets = {"development": [], "holdout": [], "review": []}
    by_pdf, by_rows = defaultdict(list), defaultdict(list)
    results = []
    for key, case in cases.items():
        doc = index.get(key)
        split = doc["split"] if doc else None
        reasons = []
        if key not in eligible or split not in ("development", "holdout"):
            reasons.append("missing_or_ineligible")
        if doc and (
            case["cluster"] != doc["group"]
            or case["strata"] != doc["layout"]
            or case["pages"] != int(doc["pages"])
            or len(case["rows"]) != int(doc["row_count"])
            or case["openingMinor"] != int(doc["opening_minor"])
            or case["closingMinor"] != int(doc["closing_minor"])
        ):
            reasons.append("metadata_mismatch")
        if len(tx[key]) != len(case["rows"]) or any(
            int(r["position"]) != i
            or r["split"] != split
            or "|".join(r[k] for k in ("date", "amount_minor", "balance_minor")) != ref
            for i, (r, ref) in enumerate(zip(tx[key], case["rows"]), 1)
        ):
            reasons.append("transaction_mismatch")
        balance = case["openingMinor"]
        for ref in case["rows"]:
            date, amount, after = ref.split("|")
            datetime.date.fromisoformat(date)
            balance += int(amount)
            if balance != int(after):
                reasons.append("balance_mismatch")
                break
        if balance != case["closingMinor"]:
            reasons.append("closing_mismatch")
        sha, valid = scan_pdf(case, pdfinfo)
        if not valid:
            reasons.append("missing_or_invalid_pdf")
        row = {
            **case,
            "split": split,
            "scan_sha256": sha,
            "prior_run": key in used,
            "reasons": reasons,
        }
        if sha:
            by_pdf[sha].append(row)
        by_rows[case["openingMinor"], case["closingMinor"], tuple(case["rows"])].append(
            row
        )
        results.append(row)
    for groups, reason in [(by_pdf, "duplicate_pdf"), (by_rows, "duplicate_reference")]:
        for group in groups.values():
            if len(group) > 1:
                for row in group:
                    row["reasons"].append(reason)
    for row in results:
        buckets["review" if row["reasons"] else row["split"]].append(row)
    for name, batch in buckets.items():
        write_rows("bank-scan." + name, batch, lambda r: r["id"])
    require(sum(map(len, buckets.values())) == len(cases), "Incomplete scan export")
    return dict(
        total=len(cases),
        matched=len(set(cases) & index.keys()),
        eligible=len(eligible),
        documents=len(docs),
        unused=len(eligible - cases.keys()),
        seen=len(used),
        rows=sum(len(r["rows"]) for r in results if not r["reasons"]),
        holdouts=sum(r["split"] == "holdout" for r in docs),
        seen_holdout=sum(r["split"] == "holdout" and r["prior_run"] for r in results),
        **{k: len(v) for k, v in buckets.items()},
    )


# Mirror the default rules in scripts/model-bench/billLabels.ts.
def normalize(field, value):
    if value is None or value == "":
        return EMPTY
    if field.endswith("Amount"):
        number = Decimal.from_float(float(value))
        require(number.is_finite(), "Non-finite bill amount")
        if field == "taxAmount" and not number:
            return EMPTY
        return format(number.quantize(Decimal(".01"), rounding=ROUND_HALF_UP), "f")
    s = str(value).upper()
    if field == "vendorName":
        s = re.sub(r"\(.*?\)", "", s)
        s = re.sub(
            r"\b(SDN|BHD|BERHAD|PLT|ENTERPRISE|ENTERPRISES|TRADING|M)\b\.?",
            "",
            s,
            flags=re.ASCII,
        )
    if field in ("vendorName", "billNumber"):
        return re.sub("[^A-Z0-9]", "", s)
    if field == "currency" and s.strip() == "RM":
        return "MYR"
    return s.strip()


def candidates(cases):
    votes = defaultdict(Counter)
    success = count = 0
    arms = set()
    for r in runs("bill-read", cases):
        if r["repeat"] != 0:
            continue
        count += 1
        arms.add(r["arm"])
        outcome = (r.get("output") or {}).get("outcome") or {}
        if outcome.get("ok") is not True or not isinstance(outcome.get("data"), dict):
            continue
        success += 1
        data = outcome["data"]
        fields = {k: v for k, v in data.items() if type(v) in (str, float, int)}
        fields.setdefault("subtotalAmount", fields.get("totalAmount"))
        fields.setdefault("dueDate", fields.get("issueDate"))
        for field in FIELDS:
            votes[r["case"] + "|" + field][normalize(field, fields.get(field))] += 1
    return votes, dict(success=success, runs=count, arms=len(arms))


def saved_labels(name, valid):
    path = BENCH / "labels" / (name + ".json")
    saved = load(path) if path.exists() else {}
    require(saved.keys() <= valid, "Orphan bill label")
    return {
        k: normalize(k.split("|")[1], None if v == "(blank)" else v)
        for k, v in saved.items()
    }


def audit_judges(text, valid):
    answers = defaultdict(dict)
    judges = set()
    for r in records(BENCH / "labels" / "judge-raw.jsonl"):
        key, judge = r["key"], r["judge"]
        require(key in valid and key.split("|")[0] == r["bill"], "Orphan judge record")
        require(judge not in answers[key], "Repeated judge record")
        judges.add(judge)
        answers[key][judge] = r
    verified = {}
    for key, group in answers.items():
        if len(judges) < 2 or group.keys() != judges:
            continue
        if any(r["norm"] is None or r["quoteOk"] is False for r in group.values()):
            continue
        values = {
            EMPTY if r["norm"] == EMPTY else normalize(key.split("|")[1], r["shown"])
            for r in group.values()
        }
        if len(values) != 1:
            continue
        value = values.pop()
        if key not in text or text[key] == value:
            verified[key] = value
    return answers, verified, len(judges)


def bills():
    cases = manifest("bill-read")
    require(all(re.fullmatch("[0-9a-f]{64}", k) for k in cases), "Invalid bill ID")
    require(
        len({r["path"] for r in cases.values()}) == len(cases), "Duplicate bill path"
    )
    # Stable group identifiers let consumers split by vendor without exporting names or paths.
    case_rows = [
        {
            "id": case["id"],
            "cluster": digest(case["cluster"].encode()),
            "strata": digest(case["strata"].encode()),
        }
        for case in cases.values()
    ]
    write_rows("bill-read.cases", case_rows, lambda r: r["id"])
    valid = {key + "|" + field for key in cases for field in FIELDS}
    votes, stats = candidates(cases)
    gold, text, judged = [
        saved_labels(n, valid) for n in ("adjudicated", "text", "judged")
    ]
    ambiguous = set(load(BENCH / "labels" / "ambiguous.json"))
    require(ambiguous <= valid, "Orphan ambiguous label")
    raw, derived, judge_count = audit_judges(text, valid)
    drift = {
        k for k in judged.keys() | derived.keys() if judged.get(k) != derived.get(k)
    }
    buckets = {"human": [], "unverified": [], "review": []}
    sources = Counter()
    reviewed = Counter()
    checked = changed = previously_disputed = 0
    for case in cases:
        for field in FIELDS:
            key = case + "|" + field
            values = votes[key]
            row = dict(
                id=case,
                field=field,
                responders=sum(values.values()),
                distinct=len(values),
                judge_answers=len(raw.get(key, {})),
                judge_agreement=key in derived,
                has_text=key in text,
                has_human=key in gold,
                has_saved_judge=key in judged,
            )
            reason = None
            if key in ambiguous:
                reason = "ambiguous"
            elif key in drift:
                reason = "judge_file_mismatch"
            elif not values:
                reason = "no_read"
            elif key in gold:
                source, value = "gold", gold[key]
            elif len(values) == 1:
                unanimous = next(iter(values))
                previously_disputed += int(
                    any(r["kind"] == "disputed" for r in raw.get(key, {}).values())
                )
                value = judged.get(key, unanimous)
                source = "silver" if value == unanimous else "judge"
                if key in judged:
                    checked += 1
                    changed += int(value != unanimous)
                if sum(values.values()) < 2 and key not in judged:
                    reason = "single_response"
            elif key in judged:
                source, value = "judge", judged[key]
            elif key in text:
                source, value = "text", text[key]
            else:
                reason = "no_judge_record" if key not in raw else "unresolved_judgment"
            if reason:
                reviewed[reason] += 1
                buckets["review"].append({**row, "reason": reason})
            else:
                sources[source] += 1
                buckets["human" if source == "gold" else "unverified"].append(
                    {**row, "source": source, "value": value}
                )
    for name, batch in buckets.items():
        write_rows("bill-read." + name, batch, lambda r: (r["id"], r["field"]))
    exported = [r["id"] + "|" + r["field"] for batch in buckets.values() for r in batch]
    require(
        len(exported) == len(valid) and set(exported) == valid, "Incomplete bill export"
    )
    return dict(
        **stats,
        cases=len(cases),
        vendors=len({r["cluster"] for r in case_rows}),
        fields=len(valid),
        sources=sources,
        reviewed=reviewed,
        checked=checked,
        changed=changed,
        judges=judge_count,
        previously_disputed=previously_disputed,
        raw=len(raw),
        derived=len(derived),
        drift=len(drift),
        judged=len(judged),
        text=len(text),
        overlap=len(text.keys() & judged.keys()),
        unanimous=sum(len(v) == 1 for v in votes.values()),
        disputed=sum(len(v) > 1 for v in votes.values()),
        complete=len(cases) - len({r["id"] for r in buckets["review"]}),
        **{k: len(v) for k, v in buckets.items()},
    )


def report(c, s, b):
    reasons = c["reasons"]
    sources = b["sources"]
    review = b["reviewed"]
    return f"""# Cynco benchmark cleanup

Private local data. Use the scan splits for reference evaluation only. Historical benchmark runs already include {s['seen_holdout']} of {s['holdouts']} statement holdouts. Keep the ledger proxy and model-derived bill labels separate from independently verified references.

## Bank classification

The {c['chunks']} frozen chunks contain {c['lines']} lines across {c['all_classes']} account labels. All {c['runs']} saved runs matched their original label sequences.

| Dataset | Lines | Use |
| --- | ---: | --- |
| `bank-classify.proxy.jsonl` | {c['kept']} | Agreement with the firm's ledger rules across {c['classes']} labels |
| `bank-classify.review.jsonl` | {c['review']} | Excluded inputs with reason codes |

The input key combines direction, uppercased description with whitespace collapsed and trimmed, and the original two-decimal amount. There were {c['duplicates']} repeated inputs beyond the first and {c['conflicts']} conflicting input groups. A second check replaces each digit run with # and omits the amount and account label, following the benchmark's description shape convention. Direction stays in the key. {c['shapes']} shapes had multiple labels, affecting {reasons['shape_conflict']} lines. These patterns may reflect real distinctions. No label was chosen by voting.

The conservative text filter also flags empty descriptions ({reasons['empty_description']}) and nonempty descriptions without letters ({reasons['no_letters']}). For each line, `id` is the original chunk and `line_index` is zero-based within that chunk. Join on both. Original labels, descriptions and amount strings are unchanged. Filtering changes the evaluation population.

## Statement scans

{s['matched']} of {s['total']} scan IDs overlap the {s['documents']} statements. There are {s['eligible']} statements within the benchmark's 40-page cap and {s['unused']} eligible IDs absent from the scan manifest. {s['seen']} scan IDs appear in prior runs. Do not count these scans as extra independent statements or use them as an untouched test set.

| Dataset | Cases |
| --- | ---: |
| `bank-scan.development.jsonl` | {s['development']} |
| `bank-scan.holdout.jsonl` | {s['holdout']} |
| `bank-scan.review.jsonl` | {s['review']} |

Retained cases passed group, layout, page, row count, opening and closing checks against `statements.csv`. All {s['rows']:,} retained transactions matched `transactions.csv` by split, position, date, signed amount and balance in stored order. Every balance reconciled in integer minor units. The builder checks PDF page counts and quarantines duplicate PDF hashes or identical opening, closing and ordered rows. It preserves the frozen `rows` representation and adds the statement split, prior-run flag and PDF SHA-256. Rendered inputs stay in the source `scans` directory under their original IDs. Page counts and hashes do not verify transcription against the images.

## Bill reading

`bill-read.cases.jsonl` contains {b['cases']} distinct frozen PDF IDs across {b['vendors']} vendor groups. IDs are the benchmark's content hashes. Vendor and category keys are hashed to preserve grouping without paths or names. The original purchase files were outside this audit. Deduplication relies on manifest IDs and unique paths.

The builder used {b['success']:,} successful reads from {b['runs']:,} repeat-zero records across {b['arms']} arms. Of {b['fields']:,} fields, {b['unanimous']:,} were unanimous and {b['disputed']} were disputed. {b['complete']} bills have a label for every field. Label coverage does not establish correctness.

| Dataset | Fields | Contents |
| --- | ---: | --- |
| `bill-read.human.jsonl` | {b['human']} | Human adjudications |
| `bill-read.unverified.jsonl` | {b['unverified']:,} | {sources['silver']:,} silver, {sources['judge']} judge, {sources['text']} text as final source |
| `bill-read.review.jsonl` | {b['review']} | No target value supplied |

Join on `id` and `field`. Review includes {review['ambiguous']} explicitly ambiguous fields, {review['unresolved_judgment']} unresolved judge cases, {review['no_judge_record']} disputes with no judge record and {review['judge_file_mismatch']} judge file inconsistencies. Explicit exclusions win even when judges agree.

The {b['judges']} judges covered {b['raw']} fields. Reapplying the benchmark's agreement, quote and text checks yielded {b['derived']} decisions against {b['judged']} saved judgments, with {b['drift']} differences. Of {b['text']} text labels, {b['overlap']} also have saved judgments. Judges checked {b['checked']} currently unanimous fields and changed {b['changed']}. Raw records marked {b['previously_disputed']} currently unanimous fields as disputed. Counts use the frozen run file for current agreement.

The builder mirrors the default label rules in `scripts/model-bench/billLabels.ts`. A human decision takes precedence. Matching judge checks leave unanimous answers silver. For disputes, judges take precedence over text rules. Values are normalized scoring targets. The symbol ∅ means blank, including zero tax. Missing subtotal and due date inherit total and issue date respectively. The data does not encode alternative answers accepted by the scorer. No purchase PDF was re-read or independently labeled.

## Rebuild and verify

Run in this directory with Python 3.12 and Poppler's `pdfinfo` on PATH.

```sh
python3 -I -B benchmarks/clean.py
python3 -I -B benchmarks/clean.py --check
```

The first command regenerates the managed files. The second rebuilds in memory, compares bytes and checks permissions without writing. `checksums.json` records SHA-256 digests of the builder, source manifests, active runs, label inputs, reference CSVs and generated datasets and report. Rendered PDF digests are inside the scan records. Empty partitions remain zero-byte JSONL files.

Only local files under `~/Cynco-Model-Bench` and the two reference CSVs under `~/Cynco-Statement-Dataset` supply data. The builder skips backups, superseded runs, caches, logs and configuration. No provider calls or training. Keep this directory private. The datasets contain sensitive records.
"""


def build(check):
    OUT.mkdir(mode=0o700, exist_ok=True)
    require(
        OUT.stat().st_mode & 0o777 == 0o700, "Output directory must be private (0700)"
    )

    c, s, b = classify(), scans(), bills()
    outputs["README.md"] = report(c, s, b).encode()
    checksums = dict(
        script=digest(Path(__file__).read_bytes()),
        inputs=inputs,
        outputs={name: digest(data) for name, data in outputs.items()},
    )
    outputs["checksums.json"] = (
        json.dumps(checksums, sort_keys=True, indent=2) + "\n"
    ).encode()
    if not check:
        with tempfile.TemporaryDirectory(dir=OUT) as staging:
            for name, data in outputs.items():
                (Path(staging) / name).write_bytes(data)
            for name in outputs:
                (Path(staging) / name).replace(OUT / name)
    for name, data in outputs.items():
        file = OUT / name
        require(
            file.is_file()
            and not file.is_symlink()
            and file.stat().st_mode & 0o777 == 0o600,
            "Missing output or unsafe file mode on " + name,
        )
        require(file.read_bytes() == data, "Output differs from rebuild for " + name)
    print(
        "Verified", len(outputs), "files including the report and checksum inventory."
    )


if __name__ == "__main__":
    os.umask(0o077)
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument(
        "--check", action="store_true", help="Compare outputs without writing"
    )
    build(args.parse_args().check)
