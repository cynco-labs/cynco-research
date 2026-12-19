#!/usr/bin/env python3
"""Independent, read-only audit of ledger-base/books.sqlite and groups.sqlite.

Writes aggregate findings to the private workspace.
Only counts and booleans leave this script: no fingerprints, keys, digests,
paths, dates, text or amounts. Folders are labelled A, B, C... in sorted order
of their keyed identifiers.

Run:  PYTHONDONTWRITEBYTECODE=1 python3 -I validation/audit_ledgers.py
"""

import collections
import datetime
import json
import os
import sqlite3
import sys
from decimal import Decimal
from fractions import Fraction
from itertools import combinations, groupby
from pathlib import Path
from urllib.parse import quote

os.umask(0o077)
# A traceback could echo a row value; report the exception type only.
sys.excepthook = lambda t, v, tb: print(f"audit aborted: {t.__name__}", file=sys.stderr)

HERE = (
    Path(os.environ.get("CYNCO_LAB", Path.home() / "Cynco-Data-Lab")).resolve()
    / "ledgers"
)
HERE.mkdir(exist_ok=True, mode=0o700)
BASE = HERE.parent / "ledger-base"
WINDOW = 3  # days, for the date-shift look-alike check

out = {"checks": {}}


def check(name, ok):
    out["checks"][name] = bool(ok)


c = sqlite3.connect("file::memory:", uri=True)
c.execute("PRAGMA temp_store=MEMORY")
for alias, name in (("b", "books.sqlite"), ("g", "groups.sqlite")):
    c.execute(
        f"ATTACH ? AS {alias}",
        ("file:" + quote((BASE / name).as_posix()) + "?mode=ro",),
    )


def val(sql):
    return c.execute(sql).fetchone()[0]


# ------------------------------------------------------------------ load books
src = {}  # source_id -> (folder, digest, transactions, parse_errors)
for sid, folder, digest, tx, pe in c.execute(
    "SELECT source_id,folder,digest,transactions,parse_errors FROM b.sources"
):
    src[sid] = (folder, digest, tx, pe)
label = {f: chr(65 + i) for i, f in enumerate(sorted({v[0] for v in src.values()}))}

fpid = {}
E = []  # (id, source_id, day ordinal, cleared, issue, fp index, event, repeated, possible_conflict)
for eid, sid, day, cl, issue, fp, ev, rep, pc in c.execute(
    "SELECT id,source_id,day,cleared,issue,fingerprint,event,repeated,possible_conflict "
    "FROM b.entries ORDER BY id"
):
    E.append(
        (
            eid,
            sid,
            datetime.date.fromisoformat(day).toordinal(),
            cl,
            issue,
            fpid.setdefault(fp, len(fpid)),
            ev,
            rep,
            pc,
        )
    )


def frac(s):
    return None if s is None else Fraction(Decimal(s))


# Per entry: posting shape (account, currency, exact amount) and a folder-blind
# amount multiset (currency, exact amount). Amounts compared as Fractions, never floats.
shape_ids, amt_ids = {}, {}
eshape, eamt, npost = {}, {}, {}
unbalanced = set()
for eid, rows in groupby(
    c.execute(
        "SELECT entry_id,account_key,units_decimal,currency FROM b.postings ORDER BY entry_id,position"
    ),
    key=lambda r: r[0],
):
    rows = [(acc, cur or "", frac(u)) for _, acc, u, cur in rows]
    npost[eid] = len(rows)
    eshape[eid] = shape_ids.setdefault(
        tuple(sorted((a, cu, f is None, f or 0) for a, cu, f in rows)), len(shape_ids)
    )
    eamt[eid] = amt_ids.setdefault(
        tuple(sorted((cu, f is None, f or 0) for _, cu, f in rows)), len(amt_ids)
    )
    if all(f is not None and cu for _, cu, f in rows):
        sums = collections.defaultdict(Fraction)
        for _, cu, f in rows:
            sums[cu] += f
        if any(sums.values()):
            unbalanced.add(eid)

# ------------------------------------- 1. rebuild the grouping independently
ps = {}  # (fp, source) -> [copies, example, flagged, disputed]
for eid, sid, _, _, issue, fi, _, _, pc in E:
    r = ps.get((fi, sid))
    if r is None:
        ps[(fi, sid)] = [1, eid, int(issue != ""), pc]
    else:
        r[0] += 1
        r[1] = min(r[1], eid)
        r[2] |= int(issue != "")
        r[3] |= pc

G = {}  # fp -> group record
for (fi, sid), (copies, ex, fl, dis) in ps.items():
    g = G.setdefault(
        fi,
        {
            "example": ex,
            "sources": set(),
            "occ": 0,
            "min": copies,
            "max": copies,
            "flagged": 0,
            "disputed": 0,
        },
    )
    g["example"] = min(g["example"], ex)
    g["sources"].add(sid)
    g["occ"] += copies
    g["min"] = min(g["min"], copies)
    g["max"] = max(g["max"], copies)
    g["flagged"] |= fl
    g["disputed"] |= dis
for g in G.values():
    g["disp"] = (
        "posting_or_flag"
        if g["flagged"]
        else "coding_difference"
        if g["disputed"]
        else "repeat_inside_file"
        if g["max"] > 1
        else "screened"
    )
    g["folder"] = src[next(iter(g["sources"]))][0]

eday = {e[0]: e[2] for e in E}
fps_by_source = collections.defaultdict(set)
for fi, sid in ps:
    fps_by_source[sid].add(fi)

gday = {fi: eday[g["example"]] for fi, g in G.items()}
span = {
    sid: (min(gday[fi] for fi in fps), max(gday[fi] for fi in fps))
    for sid, fps in fps_by_source.items()
    if fps
}


def covers(sid, day):
    return sid in span and span[sid][0] <= day <= span[sid][1]


# Two exports are related when they share at least one exact pattern. Exports that
# share nothing (period files, separate ledgers) are never treated as versions.
related = set()
for fi, g in G.items():
    if len(g["sources"]) > 1:
        related.update(combinations(sorted(g["sources"]), 2))


def is_related(a, b):
    return (min(a, b), max(a, b)) in related


prior_screened = {fi for fi, g in G.items() if g["disp"] == "screened"}
expected = set()
for a, b in related:
    if src[a][0] != src[b][0]:
        continue
    for left, right in ((a, b), (b, a)):
        for fi in fps_by_source[left] - fps_by_source[right]:
            if covers(right, gday[fi]):
                expected.add((fi, right))
for fi, _ in expected:
    if fi in prior_screened:
        G[fi]["disp"] = "export_version"
observed = {
    (fpid.get(fp), sid)
    for fp, sid in c.execute("SELECT fingerprint,absent_source FROM g.version_evidence")
}
check("missing_source_evidence_matches", observed == expected)
check(
    "no_ambiguous_representatives",
    not val(
        "SELECT count(*) FROM g.version_evidence JOIN g.representatives USING(fingerprint)"
    ),
)
check(
    "representatives_complete",
    val("SELECT count(*) FROM g.representatives")
    == sum(g["disp"] == "screened" for g in G.values()),
)
mism = collections.Counter()
seen = set()
for fp, sid, copies, ex, fl, dis in c.execute(
    "SELECT fingerprint,source_id,copies,example,flagged,disputed FROM g.per_source"
):
    fi = fpid.get(fp)
    r = ps.get((fi, sid)) if fi is not None else None
    if r is None:
        mism["per_source_extra_rows"] += 1
        continue
    seen.add((fi, sid))
    for k, a, b in (
        ("copies", copies, r[0]),
        ("example", ex, r[1]),
        ("flagged", fl, r[2]),
        ("disputed", dis, r[3]),
    ):
        mism["per_source_" + k] += a != b
mism["per_source_missing_rows"] = len(ps) - len(seen)

gseen = set()
for fp, ex, ns, occ, mn, mx, fl, dis, disp in c.execute(
    "SELECT fingerprint,example,sources,occurrences,min_per_source,max_per_source,"
    "flagged,disputed,disposition FROM g.groups"
):
    fi = fpid.get(fp)
    g = G.get(fi) if fi is not None else None
    if g is None:
        mism["groups_extra_rows"] += 1
        continue
    gseen.add(fi)
    for k, a, b in (
        ("example", ex, g["example"]),
        ("sources", ns, len(g["sources"])),
        ("occurrences", occ, g["occ"]),
        ("min_per_source", mn, g["min"]),
        ("max_per_source", mx, g["max"]),
        ("flagged", fl, g["flagged"]),
        ("disputed", dis, g["disputed"]),
        ("disposition", disp, g["disp"]),
    ):
        mism["groups_" + k] += a != b
mism["groups_missing_rows"] = len(G) - len(gseen)

# Entry-level flags stored by prepare_ledgers.py, recomputed from first principles.
fp_count = collections.Counter(e[5] for e in E)
ev_fps = collections.defaultdict(set)
for e in E:
    if e[6] is not None:
        ev_fps[e[6]].add(e[5])
for eid, sid, day, cl, issue, fi, ev, rep, pc in E:
    labels = set(issue.split(",")) - {""}
    mism["entries_repeated"] += rep != int(fp_count[fi] > 1)
    mism["entries_possible_conflict"] += pc != int(
        ev is not None and len(ev_fps[ev]) > 1
    )
    mism["entries_imbalance_label"] += ("imbalance" in labels) != (
        eid in unbalanced and not labels & {"incomplete", "conversion"}
    )
    mism["entries_short_label"] += ("short" in labels) != (npost.get(eid, 0) < 2)
    mism["entries_flag_label_vs_cleared"] += ("flag" in labels) != (cl == 0)
out["rebuild_mismatches"] = dict(sorted(mism.items()))
check(
    "rebuild_matches_groups_and_per_source",
    not any(v for k, v in mism.items() if k.startswith(("groups_", "per_source_"))),
)
check(
    "rebuild_matches_entry_flags",
    not any(v for k, v in mism.items() if k.startswith("entries_")),
)

# One fingerprint must mean one folder, one day and one posting shape.
variants = collections.defaultdict(set)
for eid, sid, day, _, _, fi, *_ in E:
    variants[fi].add((src[sid][0], day, eshape.get(eid, -1)))
out["fingerprints_with_mixed_folder_day_or_shape"] = sum(
    len(v) > 1 for v in variants.values()
)
out["fingerprints_spanning_folders"] = sum(
    len({v[0] for v in vs}) > 1 for vs in variants.values()
)
check(
    "fingerprint_is_one_folder_day_shape",
    out["fingerprints_with_mixed_folder_day_or_shape"] == 0,
)

# Exported representatives and postings against books.sqlite.
out["representatives_mismatching_books"] = val("""
 SELECT count(*) FROM g.representatives r JOIN g.groups gg USING(fingerprint)
 JOIN b.entries e ON e.id=gg.example JOIN b.sources s ON s.source_id=e.source_id
 WHERE gg.disposition<>'screened' OR r.folder IS NOT s.folder OR r.digest IS NOT s.digest
    OR r.line IS NOT e.line OR r.day IS NOT e.day OR r.sources IS NOT gg.sources
    OR r.occurrences IS NOT gg.occurrences""")
out["representatives_without_group"] = val(
    "SELECT count(*) FROM g.representatives WHERE fingerprint NOT IN (SELECT fingerprint FROM g.groups)"
)
out["exported_postings_mismatching_books"] = val("""
 SELECT count(*) FROM g.postings gp LEFT JOIN g.groups gg USING(fingerprint)
 LEFT JOIN b.postings bp ON bp.entry_id=gg.example AND bp.position=gp.position
 WHERE bp.entry_id IS NULL OR gg.disposition IS NOT 'screened' OR bp.account_key IS NOT gp.account_key
    OR bp.root IS NOT gp.root OR bp.units_decimal IS NOT gp.units_decimal OR bp.currency IS NOT gp.currency""")
out["books_postings_missing_from_export"] = val("""
 SELECT count(*) FROM g.groups gg JOIN b.postings bp ON bp.entry_id=gg.example
 LEFT JOIN g.postings gp ON gp.fingerprint=gg.fingerprint AND gp.position=bp.position
 WHERE gg.disposition='screened' AND gp.fingerprint IS NULL""")
unbal_export = 0
for _, rows in groupby(
    c.execute(
        "SELECT fingerprint,currency,units_decimal FROM g.postings ORDER BY fingerprint,currency"
    ),
    key=lambda r: r[:2],
):
    unbal_export += sum(frac(r[2]) for r in rows) != 0
out["exported_patterns_unbalanced_currency_sets"] = unbal_export
check(
    "export_matches_books",
    not (
        out["representatives_mismatching_books"]
        or out["representatives_without_group"]
        or out["exported_postings_mismatching_books"]
        or out["books_postings_missing_from_export"]
        or unbal_export
    ),
)

disp = collections.Counter(g["disp"] for g in G.values())
screened = {fi for fi, g in G.items() if g["disp"] == "screened"}
out["recomputed"] = {
    "files": len(src),
    "folders": len(label),
    "parse_errors": sum(v[3] for v in src.values()),
    "transactions": len(E),
    "postings": sum(npost.values()),
    "groups": len(G),
    "multiple_sources": sum(len(g["sources"]) > 1 for g in G.values()),
    "dispositions": dict(sorted(disp.items())),
    "review_groups": len(G) - len(screened),
    "screened_postings": sum(npost.get(G[fi]["example"], 0) for fi in screened),
    "books_screened": sum(1 for e in E if e[4] == "" and not e[7] and not e[8]),
    "repeated": sum(e[7] for e in E),
    "repeated_across_sources": sum(1 for e in E if len(G[e[5]]["sources"]) > 1),
    "possible_conflict": sum(e[8] for e in E),
    "not_cleared": sum(1 for e in E if e[3] == 0),
    "incomplete": sum(1 for e in E if "incomplete" in e[4].split(",")),
}
R = out["recomputed"]
R["books_review"] = R["transactions"] - R["books_screened"]
R["issue_combinations"] = dict(
    sorted(collections.Counter(e[4] for e in E if e[4]).items())
)

# ----------------------------- 2. invariants the builders do not assert
check(
    "pre_version_singletons_match_books_screened_view",
    sum(1 for fi in prior_screened if G[fi]["occ"] == 1)
    == val("SELECT count(*) FROM b.screened"),
)
copies_by_source = collections.Counter()
for (fi, sid), r in ps.items():
    copies_by_source[sid] += r[0]
out["sources_with_copy_total_not_equal_transactions"] = sum(
    copies_by_source[sid] != v[2] for sid, v in src.items()
)
check(
    "per_source_copies_equal_transactions",
    out["sources_with_copy_total_not_equal_transactions"] == 0,
)
out["entries_without_postings"] = len(E) - len(npost)
out["entries_with_one_posting"] = sum(1 for n in npost.values() if n == 1)
out["postings_without_entry"] = len(set(npost) - {e[0] for e in E})
check("every_posting_has_an_entry", out["postings_without_entry"] == 0)
check(
    "groups_review_view_count",
    val("SELECT count(*) FROM g.review") == R["review_groups"],
)
check(
    "books_review_view_count", val("SELECT count(*) FROM b.review") == R["books_review"]
)

issue_sets = collections.defaultdict(set)
for e in E:
    issue_sets[e[5]].add(e[4])
out["groups_with_mixed_issue_state"] = sum(len(s) > 1 for s in issue_sets.values())
out["groups_flagged_in_some_occurrences_only"] = sum(
    1 for s in issue_sets.values() if "" in s and len(s) > 1
)
label_counts = collections.Counter()
for e in E:
    label_counts.update(x for x in e[4].split(",") if x)
out["entry_issue_labels"] = dict(sorted(label_counts.items()))
pof_labels = collections.Counter()
pof_outside_readme = 0
for fi, g in G.items():
    if g["disp"] != "posting_or_flag":
        continue
    labels = {x for s in issue_sets[fi] for x in s.split(",") if x}
    pof_labels.update(labels)
    pof_outside_readme += not labels & {"flag", "posting_flag", "incomplete"}
out["posting_or_flag_group_labels"] = dict(sorted(pof_labels.items()))
out["posting_or_flag_groups_without_flag_or_incomplete"] = pof_outside_readme
out["entries_without_event_key"] = sum(1 for e in E if e[6] is None)
no_event_fps = {e[5] for e in E if e[6] is None}
out["screened_groups_never_conflict_checked"] = len(no_event_fps & screened)

# ------------------------------------------------------------ 3. cross-folder
digests = collections.Counter(v[1] for v in src.values())
dig_folders = collections.defaultdict(set)
for v in src.values():
    dig_folders[v[1]].add(v[0])
out["source_rows_sharing_a_digest"] = sum(n for n in digests.values() if n > 1)
out["digests_in_more_than_one_folder"] = sum(len(f) > 1 for f in dig_folders.values())
check("no_duplicate_source_files", out["source_rows_sharing_a_digest"] == 0)
check("no_fingerprint_spans_folders", out["fingerprints_spanning_folders"] == 0)

eday = {e[0]: e[2] for e in E}
# Folder-blind look-alikes: same day and same currency/amount multiset in another folder.
blind = collections.defaultdict(set)
for fi, g in G.items():
    if g["example"] in eamt:
        blind[(eday[g["example"]], eamt[g["example"]])].add(g["folder"])
cross = {k for k, f in blind.items() if len(f) > 1}
cross_groups = {
    fi
    for fi, g in G.items()
    if g["example"] in eamt and (eday[g["example"]], eamt[g["example"]]) in cross
}
out["cross_folder_lookalike_signatures"] = len(cross)
out["cross_folder_lookalike_groups"] = len(cross_groups)
out["cross_folder_lookalike_screened_groups"] = len(cross_groups & screened)
folder_pairs = collections.Counter()
for k in cross:
    for a, b in combinations(sorted(label[f] for f in blind[k]), 2):
        folder_pairs[a + b] += 1
out["cross_folder_lookalike_signatures_by_folder_pair"] = dict(
    sorted(folder_pairs.items())
)
per_sig = collections.defaultdict(collections.Counter)
for fi in cross_groups:
    g = G[fi]
    per_sig[(eday[g["example"]], eamt[g["example"]])][g["folder"]] += 1
out["cross_folder_lookalike_signatures_one_group_per_folder"] = sum(
    all(n == 1 for n in cnt.values()) for cnt in per_sig.values()
)
# Null model: how often would a group in one folder find a same-amount group in another
# folder if its day were shifted? A same-day rate far above this is not coincidence.
OFFSETS = (-13, -11, -5, -3, -2, 2, 3, 5, 11, 13)
present = collections.defaultdict(set)  # folder -> {(day, amounts)}
for fi, g in G.items():
    if g["example"] in eamt:
        present[g["folder"]].add((eday[g["example"]], eamt[g["example"]]))
baseline = {}
for f in present:
    others = set().union(*(present[o] for o in present if o != f))
    keys = list(present[f])
    same = sum(k in others for k in keys)
    shifted = [sum((d + o, a) in others for d, a in keys) for o in OFFSETS]
    baseline[label[f]] = {
        "signatures": len(keys),
        "same_day_matches": same,
        "shifted_day_matches_mean": round(sum(shifted) / len(shifted), 1),
        "shifted_day_matches_max": max(shifted),
    }
out["cross_folder_null_model_offsets_days"] = list(OFFSETS)
out["cross_folder_null_model"] = baseline
out["cross_folder_lookalike_groups_by_folder"] = dict(
    sorted(collections.Counter(label[G[fi]["folder"]] for fi in cross_groups).items())
)
out["cross_folder_lookalike_screened_groups_by_folder"] = dict(
    sorted(
        collections.Counter(
            label[G[fi]["folder"]] for fi in cross_groups & screened
        ).items()
    )
)

# ------------------------------------------- 4. double counting across versions
by_folder = collections.defaultdict(list)
for sid, v in src.items():
    by_folder[v[0]].append(sid)
# Do exports in different folders cover overlapping dates at all?
xpairs = collections.Counter()
for a, b in combinations(sorted(span), 2):
    fa, fb = src[a][0], src[b][0]
    if fa != fb and max(span[a][0], span[b][0]) <= min(span[a][1], span[b][1]):
        xpairs["".join(sorted(label[fa] + label[fb]))] += 1
out["cross_folder_source_pairs_with_overlapping_dates"] = dict(sorted(xpairs.items()))


folders = {}
for f, sids in sorted(by_folder.items(), key=lambda kv: label[kv[0]]):
    live = [s for s in sids if fps_by_source[s]]
    gs = [fi for fi, g in G.items() if g["folder"] == f]
    buckets = collections.Counter()
    slots = collections.defaultdict(
        lambda: [0, 0]
    )  # pair type -> [shared, one side only]
    for a, b in combinations(live, 2):
        lo, hi = max(span[a][0], span[b][0]), min(span[a][1], span[b][1])
        if lo > hi:
            buckets["date_ranges_disjoint"] += 1
            continue
        A = {fi for fi in fps_by_source[a] if lo <= gday[fi] <= hi}
        B = {fi for fi in fps_by_source[b] if lo <= gday[fi] <= hi}
        both = len(A & B)
        k = (
            "overlap_identical_in_window"
            if A == B
            else "overlap_no_shared_pattern"
            if not both
            else "overlap_90pct_plus_shared"
            if both / len(A | B) >= 0.9
            else "overlap_under_90pct_shared"
        )
        buckets[k] += 1
        slots[k][0] += both
        slots[k][1] += len(A ^ B)
    absent_any, absent_related = [], []
    for fi in gs:
        cov = [s for s in live if covers(s, gday[fi]) and s not in G[fi]["sources"]]
        if cov:
            absent_any.append(fi)
            if any(is_related(s, t) for s in cov for t in G[fi]["sources"]):
                absent_related.append(fi)
    folders[label[f]] = {
        "sources": len(sids),
        "sources_without_transactions": len(sids) - len(live),
        "occurrences": sum(G[fi]["occ"] for fi in gs),
        "groups": len(gs),
        "screened_groups": sum(G[fi]["disp"] == "screened" for fi in gs),
        "groups_in_more_than_one_source": sum(len(G[fi]["sources"]) > 1 for fi in gs),
        "source_pairs": dict(sorted(buckets.items())),
        "related_source_pairs": sum(is_related(a, b) for a, b in combinations(live, 2)),
        "window_slots_by_pair_type": {
            k: {"shared": v[0], "one_side_only": v[1]} for k, v in sorted(slots.items())
        },
        "screened_groups_absent_from_any_covering_source": sum(
            G[fi]["disp"] == "screened" for fi in absent_any
        ),
        "screened_groups_absent_from_a_related_covering_source": sum(
            G[fi]["disp"] == "screened" for fi in absent_related
        ),
    }
out["folders"] = folders
check(
    "no_unresolved_version_in_screened",
    all(
        row["screened_groups_absent_from_a_related_covering_source"] == 0
        for row in folders.values()
    ),
)


def disjoint(a, b):
    return not (G[a]["sources"] & G[b]["sources"])


def version_like(a, b):
    """Never in one export, but some export holding a and a related export holding b
    both cover the two dates: the shape of a revised entry kept in two versions."""
    if not disjoint(a, b):
        return False
    da, db = gday[a], gday[b]
    return any(
        is_related(sa, sb) and covers(sa, db) and covers(sb, da)
        for sa in G[a]["sources"]
        for sb in G[b]["sources"]
    )


vpairs = {}  # (a, b) -> kind
# Text-only twins: same folder, day, accounts and amounts, different payee/narration.
# possible_conflict cannot see these, because its key includes the text.
twins = collections.defaultdict(list)
for fi, g in G.items():
    if g["example"] in eshape:
        twins[(g["folder"], eday[g["example"]], eshape[g["example"]])].append(fi)
text_twin, text_twin_disjoint = set(), set()
for fis in twins.values():
    if len(fis) < 2:
        continue
    text_twin.update(fis)
    for a, b in combinations(fis, 2):
        if disjoint(a, b):
            text_twin_disjoint.update((a, b))
            if version_like(a, b):
                vpairs[(a, b)] = "text"
out["groups_with_text_only_twin"] = len(text_twin)
out["screened_groups_with_text_only_twin"] = len(text_twin & screened)
out["screened_groups_with_text_only_twin_never_in_same_source"] = len(
    text_twin_disjoint & screened
)

# Date-shift twins: same folder, accounts and amounts, day within WINDOW, never in one source.
shifts = collections.defaultdict(list)
for fi, g in G.items():
    if g["example"] in eshape:
        shifts[(g["folder"], eshape[g["example"]])].append((eday[g["example"]], fi))
date_twin = set()
for items in shifts.values():
    if len(items) < 2:
        continue
    items.sort()
    for i, (d, a) in enumerate(items):
        for d2, b in items[i + 1 :]:
            if d2 - d > WINDOW:
                break
            if d2 != d and disjoint(a, b):
                date_twin.update((a, b))
                if version_like(a, b):
                    vpairs[(a, b)] = "date"
out["date_shift_window_days"] = WINDOW
out["screened_groups_with_date_shift_twin_never_in_same_source"] = len(
    date_twin & screened
)
out["screened_groups_with_any_twin_never_in_same_source"] = len(
    (text_twin_disjoint | date_twin) & screened
)

deg = collections.Counter()
for a, b in vpairs:
    deg[a] += 1
    deg[b] += 1
in_kind = {
    k: {x for p, kk in vpairs.items() if kk == k for x in p} for k in ("text", "date")
}
version_risk = set(deg) & screened
out["version_like_pairs"] = dict(sorted(collections.Counter(vpairs.values()).items()))
out["version_like_pairs_one_to_one"] = sum(
    deg[a] == 1 and deg[b] == 1 for a, b in vpairs
)
out["version_like_pairs_one_to_one_both_screened"] = sum(
    deg[a] == 1 and deg[b] == 1 and a in screened and b in screened for a, b in vpairs
)
out["screened_groups_version_like_twin"] = len(version_risk)
out["screened_groups_version_like_text_twin"] = len(in_kind["text"] & screened)
out["screened_groups_version_like_date_twin"] = len(in_kind["date"] & screened)
out["screened_groups_version_like_by_twin_count"] = {
    "1": sum(deg[fi] == 1 for fi in version_risk),
    "2": sum(deg[fi] == 2 for fi in version_risk),
    "3_plus": sum(deg[fi] >= 3 for fi in version_risk),
}
out["screened_groups_version_like_twin_by_folder"] = dict(
    sorted(collections.Counter(label[G[fi]["folder"]] for fi in version_risk).items())
)


# ------------------------------- 5. published figures against the recomputation
def diff_json(name, mine):
    theirs = json.loads((BASE / name).read_text())
    return {
        k: {
            "stated": theirs.get(k),
            "recomputed": mine.get(k),
            "match": k in mine and k in theirs and theirs[k] == mine[k],
        }
        for k in mine.keys() | theirs.keys()
    }


out["summary_json"] = diff_json(
    "summary.json",
    {
        "files": R["files"],
        "folders": R["folders"],
        "parse_errors": R["parse_errors"],
        "transactions": R["transactions"],
        "postings": R["postings"],
        "screened": R["books_screened"],
        "review": R["books_review"],
        "repeated": R["repeated"],
        "repeated_across_sources": R["repeated_across_sources"],
        "possible_conflict": R["possible_conflict"],
        "issue_combinations": R["issue_combinations"],
    },
)
out["groups_json"] = diff_json(
    "groups.json",
    {
        "groups": R["groups"],
        "postings": R["screened_postings"],
        "occurrences": R["transactions"],
        "multiple_sources": R["multiple_sources"],
        "dispositions": R["dispositions"],
    },
)
check("summary_json_matches", all(v["match"] for v in out["summary_json"].values()))
check("groups_json_matches", all(v["match"] for v in out["groups_json"].values()))

# --------------------------------------------------------------------- write
c.close()
dest = HERE / "audit.json"
tmp = HERE / "audit.json.new"
fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as fh:
    json.dump(out, fh, indent=2, sort_keys=True)
os.replace(tmp, dest)


lines = [
    "# Independent ledger audit",
    "",
    f"{sum(out['checks'].values())} of {len(out['checks'])} checks passed.",
    "",
    "Rebuilt patterns, flags, postings and export coverage independently from the local books.",
    "Two exports are related if they share an exact pattern in the same folder. Coverage is inclusive.",
    "An absence can indicate a revision or a different scope. Export order remains unverified.",
    "",
    "| Decision | Patterns |",
    "|---|---:|",
]
for reason, total in R["dispositions"].items():
    lines.append(f"| {reason} | {total:,} |")
lines += [
    "",
    f"**{R['review_groups']:,} patterns held for review.**",
    f"The screened set contains {R['screened_postings']:,} postings.",
    "No decision here establishes that an entry is the latest version or an approved label.",
    "",
    "## Checks",
    "",
]
for k, v in out["checks"].items():
    lines.append(f"- [{'x' if v else ' '}] {k.replace('_',' ')}")
tmp = HERE / "README.md.new"
tmp.write_text("\n".join(lines) + "\n")
tmp.replace(HERE / "README.md")
failed = [k for k, v in out["checks"].items() if not v]
print("Audit checks", len(out["checks"]), "failures", failed)
sys.exit(bool(failed))
