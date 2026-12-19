"""Local Beancount transaction baseline. Parse syntax only. Never run includes or plugins."""

import collections
import functools
import hashlib
import hmac
import json
import os
import sqlite3
import stat
from decimal import Decimal
from fractions import Fraction
from pathlib import Path

from beancount.core import data
from beancount.parser import parser

os.umask(0o077)
os.chdir(Path(os.environ.get("CYNCO_LAB", Path.home() / "Cynco-Data-Lab")).resolve())
out = Path("ledger-base")
out.mkdir(mode=0o700, exist_ok=True)
keyfile = out / "local.key"
if not keyfile.exists():
    with keyfile.open("xb") as f:
        f.write(os.urandom(32))
key = keyfile.read_bytes()
assert len(key) == 32


def token(*parts):
    return hmac.digest(
        key, json.dumps(parts, separators=(",", ":")).encode(), "sha256"
    )[:20].hex()


@functools.lru_cache(maxsize=50000)
def account(folder, name):
    return token("account", folder, name)


def canonical(n):
    return (
        format(n, "f").rstrip("0").rstrip(".")
        if n and n.as_tuple().exponent < 0
        else format(n, "f")
        if n
        else "0"
    )


(root,) = [
    Path(r["path"])
    for r in json.load(open("discovery-roots.json"))
    if r["category"] == "client_accounting"
]
source = sqlite3.connect("file:inventory/files.sqlite?mode=ro", uri=True)
files = list(
    source.execute(
        "SELECT digest,path FROM files WHERE category='client_accounting' AND ext='beancount' ORDER BY digest,path"
    )
)
assert files
temp = out / "books.new"
if temp.exists():
    temp.unlink()
db = sqlite3.connect(temp)
db.executescript("""
PRAGMA foreign_keys=on;
PRAGMA temp_store=MEMORY;
CREATE TABLE sources(source_id TEXT PRIMARY KEY, folder TEXT NOT NULL,digest TEXT NOT NULL, transactions INTEGER,parse_errors INTEGER, directives INTEGER);
CREATE TABLE entries(id INTEGER PRIMARY KEY, source_id TEXT REFERENCES sources, line INTEGER, day TEXT, cleared INTEGER, issue TEXT, fingerprint TEXT, event TEXT, repeated INTEGER DEFAULT 0, possible_conflict INTEGER DEFAULT 0, UNIQUE(source_id,line));
CREATE TABLE postings(entry_id INTEGER REFERENCES entries,position INTEGER, account_key TEXT, root TEXT, units_decimal TEXT,currency TEXT, PRIMARY KEY(entry_id,position)) WITHOUT ROWID;
""")
counter = 0
expected = 0
for digest, path in files:
    rel = Path(path).relative_to(root)
    assert len(rel.parts) > 1
    group = token("folder", rel.parts[0])
    sid = token("source", str(rel))
    st = os.lstat(path)
    assert (
        stat.S_ISREG(st.st_mode)
        and st.st_blocks
        and not getattr(st, "st_flags", 0) & 0x40000000
    )
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as f:
        raw = f.read()
    assert hashlib.sha256(raw).hexdigest() == digest
    directives, errors, _ = parser.parse_string(
        raw.decode("utf-8-sig"), report_filename="local"
    )
    count = sum(isinstance(t, data.Transaction) for t in directives)
    db.execute(
        "INSERT INTO sources VALUES(?,?,?,?,?,?)",
        (sid, group, digest, count, len(errors), len(directives)),
    )
    expected += count
    for t in directives:
        if not isinstance(t, data.Transaction):
            continue
        counter += 1
        issues = set()
        if errors:
            issues.add("source_parse")
        if t.flag != "*":
            issues.add("flag")
        if len(t.postings) < 2:
            issues.add("short")
        amounts = collections.defaultdict(Fraction)
        rows = []
        for j, p in enumerate(t.postings, 1):
            if p.cost is not None or p.price is not None:
                issues.add("conversion")
            if p.flag:
                issues.add("posting_flag")
            n = getattr(p.units, "number", None)
            cur = getattr(p.units, "currency", None)
            exact = isinstance(n, Decimal) and n.is_finite()
            cur = cur if isinstance(cur, str) else None
            if exact and cur:
                amounts[cur] += Fraction(n)
            else:
                issues.add("incomplete")
            name = p.account.split(":", 1)[0]
            if name not in {"Assets", "Expenses", "Income", "Equity", "Liabilities"}:
                name = "Other"
            rows.append(
                (
                    counter,
                    j,
                    account(group, p.account),
                    name,
                    format(n, "f") if exact else None,
                    cur,
                )
            )
        if not issues.intersection({"incomplete", "conversion"}) and any(
            amounts.values()
        ):
            issues.add("imbalance")
        day = t.date.isoformat()
        shape = sorted(
            (acc, cur or "", canonical(Decimal(n)) if n is not None else "")
            for _, _, acc, _, n, cur in rows
        )
        base = (group, day, t.payee, t.narration)
        fp = token("entry", *base, shape)
        event = (
            token("event", *base, sorted((c, n) for a, c, n in shape))
            if (t.payee or t.narration) and "incomplete" not in issues
            else None
        )
        db.execute(
            "INSERT INTO entries(id,source_id,line,day,cleared,issue,fingerprint,event) VALUES(?,?,?,?,?,?,?,?)",
            (
                counter,
                sid,
                t.meta["lineno"],
                day,
                int(t.flag == "*"),
                ",".join(sorted(issues)),
                fp,
                event,
            ),
        )
        db.executemany("INSERT INTO postings VALUES(?,?,?,?,?,?)", rows)
    db.commit()
    del directives
db.executescript("""
CREATE INDEX by_fp ON entries(fingerprint);
CREATE INDEX by_event ON entries(event);
UPDATE entries SET repeated=1 WHERE fingerprint IN (SELECT fingerprint FROM entries GROUP BY fingerprint HAVING COUNT(*)>1);
UPDATE entries SET possible_conflict=1 WHERE event IN (SELECT event FROM entries WHERE event IS NOT NULL GROUP BY event HAVING MIN(fingerprint)<>MAX(fingerprint));
CREATE VIEW review AS SELECT * FROM entries WHERE issue<>'' OR repeated OR possible_conflict;
CREATE VIEW screened AS SELECT * FROM entries WHERE issue='' AND repeated=0 AND possible_conflict=0;
CREATE INDEX by_source ON sources(digest);
""")


def value(sql):
    return db.execute(sql).fetchone()[0]


assert (
    value("PRAGMA integrity_check") == "ok"
    and not db.execute("PRAGMA foreign_key_check").fetchone()
)
assert value("SELECT COUNT(*) FROM entries") == counter == expected
stats = dict(
    files=len(files),
    folders=value("SELECT COUNT(DISTINCT folder) FROM sources"),
    parse_errors=value("SELECT SUM(parse_errors) FROM sources"),
    transactions=counter,
    postings=value("SELECT COUNT(*) FROM postings"),
    screened=value("SELECT COUNT(*) FROM screened"),
    review=value("SELECT COUNT(*) FROM review"),
    repeated=value("SELECT SUM(repeated) FROM entries"),
    repeated_across_sources=value(
        "SELECT COUNT(*) FROM entries WHERE fingerprint IN (SELECT fingerprint FROM entries GROUP BY fingerprint HAVING COUNT(DISTINCT source_id)>1)"
    ),
    possible_conflict=value("SELECT SUM(possible_conflict) FROM entries"),
    issue_combinations=dict(
        db.execute("SELECT issue,count(*) FROM entries WHERE issue<>'' GROUP BY issue")
    ),
)
assert stats["screened"] + stats["review"] == counter
db.close()
os.replace(temp, out / "books.sqlite")
(out / "summary.json").write_text(json.dumps(stats, indent=2))
print(stats)
