"""Synthetic export windows with repeated, ambiguous and independent entries."""

import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Versions(unittest.TestCase):
    def test_coverage(self):
        with tempfile.TemporaryDirectory() as lab:
            private = Path(lab) / "ledger-base"
            private.mkdir()
            db = sqlite3.connect(private / "books.sqlite")
            db.executescript("""
            CREATE TABLE entries(id INTEGER PRIMARY KEY,source_id,line,day,issue,fingerprint,possible_conflict);
            CREATE TABLE sources(source_id,folder,digest);
            CREATE TABLE postings(entry_id,position,account_key,root,units_decimal,currency);
            """)

            def entry(source, day, key, issue="", conflict=0):
                eid = db.execute(
                    "INSERT INTO entries VALUES(NULL,?,1,?,?,?,?)",
                    (source, day, issue, key, conflict),
                ).lastrowid
                for pos, amount in enumerate(("0.10", "-0.10")):
                    db.execute(
                        "INSERT INTO postings VALUES(?,?,?,'Other',?,'UNIT')",
                        (eid, pos, pos, amount),
                    )

            for src in ("a", "b", "independent", "remote"):
                db.execute(
                    "INSERT INTO sources VALUES(?,?,?)", (src, src == "remote", src)
                )
            for src in ("a", "b"):
                entry(src, 2, "shared")
                entry(src, 4, "end")
            entry("a", 1, "outside")
            entry("a", 2, "boundary")
            entry("b", 3, "other_version")
            entry("a", 3, "flag", "flag")
            entry("a", 3, "conflict", "", 1)
            for _ in range(2):
                entry("b", 3, "repeat")
            for src in ("independent", "remote"):
                for day in (1, 3, 5):
                    entry(src, day, src + str(day))
            db.commit()
            db.close()
            for _ in range(2):
                subprocess.run(
                    [sys.executable, "-IB", str(ROOT / "datasets/group_ledgers.py")],
                    env={**os.environ, "CYNCO_LAB": lab},
                    capture_output=True,
                    check=True,
                )
            conn = sqlite3.connect(private / "groups.sqlite")
            reasons = dict(conn.execute("SELECT fingerprint,disposition FROM review"))
            self.assertEqual(
                reasons,
                dict(
                    boundary="export_version",
                    other_version="export_version",
                    flag="posting_or_flag",
                    conflict="coding_difference",
                    repeat="repeat_inside_file",
                ),
            )
            self.assertEqual(
                conn.execute("SELECT count(*) FROM representatives").fetchone()[0], 9
            )
            self.assertEqual(
                conn.execute("SELECT count(*) FROM version_evidence").fetchone()[0], 5
            )
            self.assertEqual(
                conn.execute(
                    "SELECT count(*) FROM postings JOIN review USING(fingerprint)"
                ).fetchone()[0],
                0,
            )
            conn.close()


if __name__ == "__main__":
    unittest.main()
