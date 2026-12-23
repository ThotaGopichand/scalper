# OpenAlgo Scalper Edition

A dedicated, ultra-fast F&O Options & Spot Discretionary Scalping Terminal built cleanly as a plug-and-play extension for [OpenAlgo](https://github.com/marketcalls/openalgo) — featuring **Desktop 3-Pane Split (`/scalping`)**, **Mobile PWA (`/m`)**, **Server-Side Spot Auto-Entry (`BUY ATM CE` / `PE`)**, **Per-Leg Spot SL/TP triggers**, **Interactive Chart SL/TP Dragging**, **Fullscreen Horizontal Drawing Tools**, **Gamepad/Controller Trading**, and **Custom Chart Themes**.

![Desktop 3-Pane Split Scalping Terminal](./docs/images/scalper/desktop-3pane.png)

![Spot Auto-Entry Option-A 3-Line Visual Setup](./docs/images/scalper/spot-auto-entry-3lines.png)

<details>
<summary>More Screenshots: Fullscreen Drawing Studio & Mobile PWA (/m)</summary>

![Desktop Fullscreen Index Chart with Floating Drawing & Auto-Entry Toolbar](./docs/images/scalper/desktop-fullscreen-toolbar.png)

| Mobile 2-Chart Split (`/m`) | Mobile 1-Chart Zen Dock (`/m`) |
| :---: | :---: |
| <img src="./docs/images/scalper/mobile-2chart.png" alt="Mobile 2-Chart Split" width="280" /> | <img src="./docs/images/scalper/mobile-zen.png" alt="Mobile 1-Chart Zen Mode" width="280" /> |

</details>

---

## Quick Install & Run

This repository contains **only** the Scalper package (`overlay/`), screenshots (`docs/`), feature documentation ([SCALPER_FEATURES.md](./SCALPER_FEATURES.md)), and an automatic installer (`install.py`) that wires everything safely into OpenAlgo (creating a full `.scalper_backup/` so you can uninstall cleanly at any time).

### Option A — Fresh 1-Command Setup (New Users)

Clones upstream [OpenAlgo](https://github.com/marketcalls/openalgo), applies the Scalper overlay, compiles Python modules, and builds `frontend/dist/`:

```bash
git clone https://github.com/ThotaGopichand/scalper.git
python3 scalper/install.py --bootstrap ./openalgo --build
```

Then configure `./openalgo/.env` per OpenAlgo setup and start OpenAlgo:

```bash
cd openalgo
python3 app.py   # or uv run app.py / your systemd service
```

### Option B — Install into Your Existing OpenAlgo Server

```bash
git clone https://github.com/ThotaGopichand/scalper.git
python3 scalper/install.py --openalgo /path/to/openalgo --build
```

*(If your OpenAlgo server already uses a virtual environment Python, pass `--python /path/to/openalgo/.venv/bin/python`, then restart OpenAlgo & reload Nginx/reverse-proxy.)*

### Updating from an Older Version

If you already installed an earlier release of Scalper, simply pull and re-run `install.py` — existing `.scalper_backup` originals are preserved automatically, updated files overwrite in place, and obsolete files from older releases are cleaned up:

```bash
cd scalper
git pull origin main
python3 install.py --openalgo /path/to/openalgo --build --python /path/to/openalgo/.venv/bin/python
```

Then restart your OpenAlgo service (and if serving `frontend/dist/` via Nginx/precompressed `.gz` assets, run `gzip -kf` / `ensure_precompressed_assets` and reload Nginx).

### Uninstall / Revert Cleanly

```bash
python3 scalper/install.py --openalgo /path/to/openalgo --uninstall
```

---

## Open the Terminal

- **Desktop Scalper**: `http://localhost:5000/scalping`
- **Mobile PWA**: `http://localhost:5000/m` *(on iOS/Android, tap "Add to Home Screen" for full-screen standalone app mode)*

---

## Full Feature Breakdown

See **[SCALPER_FEATURES.md](./SCALPER_FEATURES.md)** for complete details across Desktop, Mobile PWA, Server-Side Spot Auto-Entry, Per-Leg Spot SL/TP, Fullscreen Drawing Studio (`Rect`, plain-number `Pts`, `H-Line`), Chart Palettes, Cost Estimator, Positions/Orders/Trades Drawer, and Gamepad/Keyboard bindings.

## Requirements

- [OpenAlgo](https://github.com/marketcalls/openalgo) (Python `>=3.12`, with `openalgo-charts >= 2.7.5` in `frontend/package.json`)
- Node.js + `npm` (required when building the updated React frontend with `--build`)
