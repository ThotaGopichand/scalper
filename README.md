# OpenAlgo Scalper Edition

An [OpenAlgo](https://github.com/marketcalls/openalgo) trading terminal built around the charts. Compare call, spot and put prices across the full width of the screen. Expand positions, fills and settings when you need them.

![Desktop workspace with three linked charts, an open position and the order dock](./docs/images/scalper/workspace.png)

These previews use simulated quotes, fills and positions.

- **Desktop** — Open `/scalping`. Press `Ctrl K` or `⌘ K` to find charts, books and settings. [**Focus**](./docs/images/scalper/workspace-focus.png) moves strike controls onto the charts to free up another row.
- **Mobile** — Open `/m`. Tap the symbol to configure the instrument and product. [**Zen mode**](./docs/images/scalper/mobile-zen-compact.png) fits the order controls in one row in portrait and keeps **Pause & exit** at the top.
- **Option chain** — Tap a premium to select a single leg or a strike to select both. Selection updates the charts and order tickets without placing an order.
- **Session review** — Inspect closed trades, win rate and maximum drawdown before charges. Download the day's fills as CSV.

<details>
<summary>Mobile workspace, option chain and session review</summary>

| Mobile workspace | Strike selection |
| :---: | :---: |
| <img src="./docs/images/scalper/mobile-workspace.png" alt="Phone with split charts and a collapsed position" width="280" /> | <img src="./docs/images/scalper/strike-picker.png" alt="Option chain with the active strike marked" width="260" /> |

![Session review of simulated trades](./docs/images/scalper/session-review.png)

</details>

## Before trading

Run one OpenAlgo application worker. Test in **Sandbox** before using live orders.

- The execution bar distinguishes the order mode from the price feed. Expand the open position to see each leg, saved stop, target and exit controls. Open **Auto** for quote age, remaining daily loss allowance, server entries and fills. Spread and stop estimates exclude slippage, charges and gaps.
- Manual orders start disarmed after a reload or mode change. Existing server entries can still fire. Cancel them individually and check for server confirmation.
- **F6** attempts to close tracked positions in this mode. **F7** requests broker-wide order cancellation after confirmation. **Pause & exit** pauses new scalper entries, clears pending spot entries, attempts to cancel known in-flight scalper entry orders, then verifies tracked exits. It does not cancel unrelated broker orders. **Resume entries** leaves manual orders disarmed.
- A saved stop requires a working server monitor and feed. It is not an exchange-native order. A matching broker status and position quantity are required to confirm a fill. Delayed responses, partial fills or stale books can leave a position without its requested protection. Check the broker order book, open quantity and stop immediately after any warning.
- Order receipts, per-leg locks and the emergency pause are local to one process. They reset on restart. An unknown order ID blocks further scalper orders for that leg. Verify and resolve outstanding orders directly with the broker before restarting or retrying. Do not use multiple workers or switch modes while an order is in flight.

## Quick Install & Run

The commands below clone the default branch. To test this redesign before it is merged, clone the review branch instead and then run the installer from the appropriate section.

```bash
git clone --branch fix/scalper-execution-safety https://github.com/ThotaGopichand/scalper.git
```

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

See **[SCALPER_FEATURES.md](./SCALPER_FEATURES.md)** for complete details across Desktop, Mobile PWA, Server-Side Spot Auto-Entry, Per-Leg Spot SL/TP, Fullscreen Drawing Studio (`Rect`, plain-number `Pts`, `H-Line`), Chart Palettes, Session Review, Positions/Orders/Trades Drawer, and Gamepad/Keyboard bindings.

## Requirements

- [OpenAlgo](https://github.com/marketcalls/openalgo) (Python `>=3.12`, with `openalgo-charts >= 2.7.5` in `frontend/package.json`)
- Node.js + `npm` (required when building the updated React frontend with `--build`)

## Regression checks

Run the backend tests from this repository with Flask, SQLAlchemy, pytz and pytest available. They use temporary SQLite databases and simulated broker responses.

```bash
python3 -m pytest -q tests
```

After installing this overlay into a test checkout of OpenAlgo with frontend dependencies installed, run these commands from its `frontend` directory.

```bash
npm run test:run -- --maxWorkers=1 --testTimeout=45000 src/components/scalping/ src/hooks/useTrailingSL.test.ts src/hooks/useConfirmedRules.test.tsx src/lib/scalping
npm run build
```
