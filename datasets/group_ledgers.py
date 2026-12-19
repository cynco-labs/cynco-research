"""Group repeated ledger records without deciding which export is authoritative."""

import json
import os
import sqlite3
from fractions import Fraction
from itertools import groupby
from pathlib import Path

os.umask(0o077)
if not __debug__:
    raise RuntimeError("Integrity checks require assertions")
os.chdir(
    Path(os.environ.get("CYNCO_LAB", Path.home() / "Cynco-Data-Lab")).resolve()
    / "ledger-base"
)
temp = Path("groups.new")
if temp.exists():
    temp.unlink()
c = sqlite3.connect(temp, uri=True)
c.execute("ATTACH 'file:books.sqlite?mode=ro' AS books")
c.executescript("""
PRAGMA temp_store=MEMORY;
CREATE TABLE per_source AS
 SELECT fingerprint,source_id,COUNT(*) AS copies,MIN(id) AS example,
 MAX(issue<>'') AS flagged,MAX(possible_conflict) AS disputed
 FROM books.entries GROUP BY fingerprint,source_id;
CREATE UNIQUE INDEX source_groups ON per_source(fingerprint,source_id);
-- Only compare sources that share an exact pattern in the same folder.
CREATE INDEX by_source ON per_source(source_id,fingerprint);
CREATE TEMP TABLE coverage AS
 SELECT source_id,folder,min(day) AS first_day,max(day) AS last_day
 FROM books.entries JOIN books.sources USING(source_id) GROUP BY source_id,folder;
CREATE UNIQUE INDEX span_id ON coverage(source_id);
CREATE TEMP TABLE related AS
 SELECT DISTINCT a.source_id AS present, b.source_id AS candidate
 FROM per_source a JOIN per_source b USING(fingerprint)
 JOIN coverage x ON x.source_id=a.source_id
 JOIN coverage y ON y.source_id=b.source_id
 WHERE a.source_id<>b.source_id AND x.folder=y.folder;
CREATE UNIQUE INDEX pair ON related(present,candidate);
-- Retain the missing counterpart for review. Never infer revision order.
CREATE TABLE version_evidence AS
 SELECT DISTINCT a.fingerprint, r.candidate AS absent_source
 FROM per_source a JOIN related r ON r.present=a.source_id
 JOIN coverage w ON w.source_id=r.candidate
 JOIN books.entries e ON e.id=a.example
 WHERE e.day BETWEEN w.first_day AND w.last_day
 AND NOT EXISTS (SELECT 1 FROM per_source b
                 WHERE b.source_id=r.candidate AND b.fingerprint=a.fingerprint);
CREATE UNIQUE INDEX missing ON version_evidence(fingerprint,absent_source);
CREATE TABLE groups AS
 SELECT fingerprint, MIN(example) AS example, COUNT(*) AS sources, SUM(copies) AS occurrences,
 MIN(copies) AS min_per_source, MAX(copies) AS max_per_source,
 MAX(flagged) AS flagged, MAX(disputed) AS disputed,
 CASE WHEN MAX(flagged) THEN 'posting_or_flag'
      WHEN MAX(disputed) THEN 'coding_difference'
      WHEN MAX(copies)>1 THEN 'repeat_inside_file'
      WHEN fingerprint IN (SELECT fingerprint FROM version_evidence) THEN 'export_version'
      ELSE 'screened' END AS disposition
 FROM per_source GROUP BY fingerprint;
CREATE UNIQUE INDEX by_group ON groups(fingerprint);
CREATE VIEW review AS SELECT * FROM groups WHERE disposition<>'screened';
CREATE VIEW screened AS SELECT * FROM groups WHERE disposition='screened';
CREATE TABLE representatives AS
 SELECT g.fingerprint, s.folder, s.digest, e.line, e.day, g.sources, g.occurrences
 FROM screened g JOIN books.entries e ON g.example=e.id JOIN books.sources s USING(source_id);
CREATE UNIQUE INDEX by_example ON representatives(fingerprint);
CREATE TABLE postings AS
 SELECT g.fingerprint, p.position, p.account_key,p.root,p.units_decimal,p.currency
 FROM screened g JOIN books.postings p ON p.entry_id=g.example;
CREATE UNIQUE INDEX by_posting ON postings(fingerprint,position);
""")


def val(sql):
    return c.execute(sql).fetchone()[0]


assert val("PRAGMA main.integrity_check") == "ok"
assert val("SELECT COUNT(*) FROM books.entries") == val(
    "SELECT SUM(occurrences) FROM groups"
)
assert val("SELECT COUNT(*) FROM representatives") == val(
    "SELECT COUNT(*) FROM screened"
)
assert not val(
    "SELECT count(*) FROM books.entries JOIN screened USING(fingerprint) WHERE issue<>'' OR possible_conflict"
)
assert not val(
    "SELECT count(*) FROM per_source JOIN screened USING(fingerprint) WHERE copies>1"
)
assert not val(
    "SELECT count(*) FROM (SELECT fingerprint FROM books.entries JOIN books.sources USING(source_id) GROUP BY fingerprint HAVING count(distinct folder)>1)"
)
assert not val("SELECT count(*) FROM version_evidence JOIN screened USING(fingerprint)")
assert not val(
    "SELECT count(*) FROM version_evidence v JOIN per_source p ON v.fingerprint=p.fingerprint AND v.absent_source=p.source_id"
)
assert val("SELECT COUNT(*) FROM groups") == val("SELECT COUNT(*) FROM screened") + val(
    "SELECT COUNT(*) FROM review"
)

rows = c.execute(
    "SELECT fingerprint,currency,units_decimal FROM postings ORDER BY fingerprint,currency"
)
for _, entries in groupby(rows, lambda r: r[:2]):
    assert sum(Fraction(r[2]) for r in entries) == 0
stats = dict(
    groups=val("SELECT count(*) FROM groups"),
    postings=val("SELECT count(*) FROM postings"),
    occurrences=val("SELECT SUM(occurrences) FROM groups"),
    multiple_sources=val("SELECT COUNT(*) FROM groups WHERE sources>1"),
    dispositions=dict(
        c.execute("SELECT disposition,count(*) FROM groups GROUP BY disposition")
    ),
)
print(stats)
c.close()
os.replace(temp, "groups.sqlite")
Path("groups.json").write_text(json.dumps(stats, indent=2))
