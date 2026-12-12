# MDOT SHA Invasive Species Knowledge & Decision Support Portal

A web portal for the four priority invasive plants on Maryland roadsides — Callery pear, running bamboo, phragmites and tree-of-heaven — built for the MDST × MDOT SHA research project.

**Live site (information pages):** see the GitHub Pages link in this repository's *About* section.

## What is in it

| Pages | Needs the Python server? |
|---|---|
| Dashboard, Project, Map, Species, Identify, Management, Decision Support, Action Tracking, References | No — plain HTML/JS, works on GitHub Pages |
| **Video Detection** — YOLO boxes on a dash-cam video while it plays, summary report, saved-video library | Yes |
| **Picture Detection** — YOLO boxes on one picture plus Claude's analysis | Yes |
| **Training** — label a folder of plant images with the model and split it into train / val / test | Yes |
| Ask AI assistant | Yes (falls back to a simple text search without it) |

GitHub Pages only serves static files, so the detection, training and AI features show a notice there. Run the server to use them.

## Run the full portal locally

```bash
python3.11 -m venv .venv && source .venv/bin/activate   # Python 3.10–3.12
pip install -r requirements.txt
python server.py            # http://127.0.0.1:8088/
```

- The trained model is `weights/best.pt` (YOLO11n, 4 classes); `weights/best.json` holds its label.
- Claude features (picture analysis, invasive-species image analysis, Ask AI) need an Anthropic API key in `anthropic.env` **one folder above** this one (`ANTHROPIC_API_KEY=...`), or in the `ANTHROPIC_API_KEY` environment variable. Never commit the key.
- Uploaded videos and results are written to `_uploads/`, `_detections/`, `_reports/`, `_library/`, `_pictures/` and `_training/` (all git-ignored). Unsaved videos are deleted 30 minutes after their page closes; uploads older than 3 days are deleted unless saved.

Docker / Fly.io: `Dockerfile` and `fly.toml` build the same server (`PORT=8080`).

## Notes

- Map locations and action records are demonstration data, not SHA-verified infestation records.
- Detections and AI analyses are model suggestions. Confirm each plant in the field; follow approved labels, permits and SHA procedures for any treatment.
