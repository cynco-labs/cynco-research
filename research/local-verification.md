# Private verification

Use a private workspace outside the checkout. Only work with trusted local inputs. The reference layout uses `~/Cynco-Data-Lab`, `~/Cynco-Statement-Dataset` and `~/Cynco-Model-Bench`. Set `CYNCO_LAB` to move the working directory. Python package versions are recorded in [requirements.txt](../requirements.txt). The checks also use Poppler's pdfinfo and pdftotext.

## Check an existing snapshot

```sh
umask 077
python3 -B validation/verify.py
python3 -IB validation/audit_ledgers.py
python3 -IB validation/replay.py
```

The first command rehashes the indexed source files and checks the statement rows, partitions and benchmark outputs. The audit independently rebuilds ledger decisions from the parsed books and writes aggregate results under `ledgers/`. Replay needs the original runs, manifests, label files, purchase files and local configuration. No provider credentials are used.

## Rebuild derived data

The input inventory requires a curated local directory map. Set `CYNCO_SCAN_ROOTS` to an explicit list of local directories separated by the platform path separator. Keep the lab outside these roots. The optional `CYNCO_CATALOG_ROOTS` separately allows lookups of PDF paths from the private statement catalogue. The index reads private lists in `discovery-roots.json` and `discovery/more-candidates.json`. Each list contains objects with a path and a category. The single client_accounting root separates clients by first subdirectory. Never commit these lists.

Run only in a prepared workspace. The following commands replace derived outputs. Keep the original ledger key to reproduce the same pseudonyms.

```sh
umask 077
python3 -B datasets/catalogue.py
python3 -B datasets/index_local.py
python3 -B datasets/clean_statements.py
python3 -B datasets/profile_documents.py
python3 -B datasets/review_files.py
python3 -B datasets/prepare_ledgers.py
python3 -IB datasets/group_ledgers.py
python3 -IB benchmarks/clean.py
```

## How ledger review works

Each fingerprint groups entries with the same client folder, date, payee, narration and sorted posting details. Two sources in a folder are related if they share an exact pattern. If a pattern occurs in one source and is absent in another related source whose observed date range includes that day, the audit records the missing source in `version_evidence`.

Flags, coding differences and repeats within a file take precedence over `export_version`. All four decisions exclude the pattern from representatives and their postings. Missing coverage can reflect filtered exports or revisions. Check source scope and ordering before choosing an authoritative version. Screened representatives are examples for inspection. They cannot establish balances for a set of books.
