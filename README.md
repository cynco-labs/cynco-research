# Cynco Research

Cynco's production model averaged 94.1% row accuracy on scans. It matched 55 of 107 bank statements in full. [Explore the scans by model](https://evals.cynco.io/studies/001-pipeline-models/#fig-money) or [compare all three tasks](https://evals.cynco.io/studies/001-pipeline-models/#scorecard).

[Study CYE-001](research/CYE-001.md) compares 11 configurations on scanned statements, account coding and supplier bills. Explore the [results](site/data/results.final.json), [error analysis](site/data/analysis.final.json) and [model configurations](site/studies/001-pipeline-models/arms.json).

## Read the study locally

Use Node 22.18 or newer and Python 3.12. The site build and synthetic ledger tests need no package installation, credentials or financial records.

```sh
python3 -IB validation/public.py
npm --prefix site run serve
```

Open [the study](http://localhost:4321/studies/001-pipeline-models/). The build produces static HTML, figures, CSV, JSON, schemas and citation files in `site/dist/`.

## What the repository contains

| Directory | Purpose |
|---|---|
| [research](research/) | Study design, limitations and reproduction instructions |
| [site](site/) | Static report generator, final aggregate results and model cards |
| [benchmarks](benchmarks/) | Offline scoring, label provenance, confidence intervals and comparisons |
| [datasets](datasets/) | Local indexing, document screening, statement checks and ledger grouping |
| [validation](validation/) | Public tests, private replay and independent ledger audit |

## Data boundary

The study publishes aggregates. Source documents, client identities, individual predictions, labels, local file indexes and account keys stay outside Git. The production pipeline and provider adapters stay in the application. The public checks run on the published files and synthetic transactions. [Private verification](research/local-verification.md) requires separately held inputs.

The study's [CC BY 4.0 terms](site/studies/001-pipeline-models/study.json) cover its published aggregates, metadata, model cards, schema and figures. The font licences are bundled in [site/site/fonts](site/site/fonts/).
