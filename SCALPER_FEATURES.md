# OpenAlgo Scalper Edition — Complete Feature Guide

Built on [OpenAlgo](https://github.com/marketcalls/openalgo) (Python Flask + Socket.IO + React 19 + `openalgo-charts`), this terminal provides sub-second options execution, multi-chart synchronized price action, and 24/7 server-side risk automation across **Desktop (`/scalping`)** and **Mobile PWA (`/m`)**.

---

## Highlights Overview

| Area | Capabilities |
| --- | --- |
| **Surfaces** | Desktop 3-Pane Split Terminal (`/scalping`) + Mobile Installable PWA (`/m`) |
| **Order Execution** | 1-Click BUY/SELL, `SAFE` / `ARMED` guard, Freeze-Qty auto-slicing, Keyboard Arrows, `F6`/`F7` panic exit, Gamepad/Controller |
| **Server-Side Spot Auto-Entry** | Place draggable **Buy ATM CE / PE** trigger + Pre-SL + Pre-TP lines on the Index chart; executes even with laptop/phone closed and promotes Pre-SL/TP into live Index exits |
| **Server-Side Exit Automation** | Per-leg Spot SL/TP triggers on the Index chart (`ScalpingIndexTrigger`), Option SL/TP & Trailing SL (`ScalpingSLState`), whichever hits first cancels the counterpart cleanly |
| **Charting & Drawing Studio** | Synchronized `openalgo-charts`, 6 selectable palettes, edge-to-edge Fullscreen (with auto-landscape on mobile), Rectangles, plain-number Vertical Points Scale, Horizontal Lines, Eraser, Undo, `localStorage` persistence |
| **Positions, Orders & Trades Drawer** | Separate Open Positions, filtered Orders (status icons + CE/PE badges), and Trades (`Summary` buy/sell average per leg vs `Fills` history) |

---

## 1. Desktop Scalping Terminal (`/scalping`)

![Desktop 3-Pane Split Terminal](./docs/images/scalper/desktop-3pane.png)

### Multi-Pane Layout & Sync
- **3-Pane Synchronized View (`OPTIONS`)**: Live **Call (CE)** chart on the left, **Spot Index** chart in the center, and **Put (PE)** chart on the right with shared crosshair & viewport link groups (`createLinkGroup`), candle alignment (`alignNonce`), and quick strike stepping (`−`, `+`, `ATM` snap).
- **Single-Leg Mode (`EQUITY` / `FUTURES`)**: Full-width chart workspace with quick leg switching and SL/Target management.
- **Full-Width Edge-to-Edge Workspace**: Dedicated shell route (`FullWidthLayout`) giving maximum chart height.

### Execution & Safety Controls
- **SAFE / ARMED Toggle**: Safety lock (`SAFE`) prevents accidental clicks; `ARMED` enables zero-confirmation 1-click Buy/Sell, arrow keys, and controller entry buttons.
- **Freeze-Quantity Safe Slicing**: Large multi-lot option orders automatically slice at exchange freeze quantity limits without rejecting.
- **Snapshot Cost Estimator (`CostEstimate`)**: Displays estimated capital (`LTP × Qty`) without re-rendering every market-data tick; updates when switching strikes/sides/underlyings or clicking the estimate badge to force a fresh quote snapshot.
- **Keyboard Shortcuts**:
  - `ArrowUp` / `ArrowDown`: Buy / Sell Call (`CE`) (or Buy / Sell single leg in `FUTURES`/`EQUITY`).
  - `ArrowRight` / `ArrowLeft`: Buy / Sell Put (`PE`).
  - `F6`: Emergency Close All open scalping positions.
  - `F7`: Cancel All pending orders.
  - `Escape`: Cancel armed entry placement -> clear active drawing tool -> exit fullscreen pane.
- **Gamepad / Console Controller Support (`useGamepadScalper`)**:
  - Works with standard DualSense/Xbox/USB gamepads (`navigator.getGamepads()`).
  - Default bindings include Buy CE (`L1`/`LB`), Buy PE (`R1`/`RB`), Flip Open Side (`A`/`Cross`), Exit PE (`B`/`Circle`), Exit CE (`X`/`Square`), Exit All (`Y`/`Triangle`), Arm/Mute (`Start`/`Menu`), Lots +/- (`D-Pad Up/Down`), Instrument Slot Cycle (`D-Pad Left/Right` across `NIFTY`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `SENSEX`).
  - **Safety Invariant**: Emergency exit actions (`exit_all`, `exit_ce`, `exit_pe`, `toggle_arm`) still work even when the controller is muted.

---

## 2. Mobile Scalper PWA (`/m`)

| 2-Chart Split View | 1-Chart Zen Dock |
| :---: | :---: |
| <img src="./docs/images/scalper/mobile-2chart.png" alt="Mobile 2-Chart Split" width="300" /> | <img src="./docs/images/scalper/mobile-zen.png" alt="Mobile 1-Chart Zen Dock" width="300" /> |

- **Installable Standalone App**: Configured via `frontend/public/m.webmanifest` (`display: standalone`, `display_override: ["fullscreen", "standalone"]`, safe-area inset handling).
- **Three Compact Chart Layouts**:
  - **2-Chart Split**: Spot Index (top) + active CE/PE Option (bottom) with hidden redundant top time axis in portrait to maximize candle height.
  - **PiP (Picture-in-Picture)**: Full option chart with floating mini Index overlay (plus quick `X` Spot SL/TP and Fullscreen expand buttons).
  - **Single Chart**: Full-height view toggleable between `CE`, `PE`, and `INDEX`.
- **Zen Dock Mode & Landscape Thumb Rail**: Collapses chrome to a single-row dock in portrait (`Zen`) and automatically flips to a right-hand thumb rail (`landscape:w-[132px]`) in horizontal orientation.
- **One-Tap Option Flip (`CE <-> PE`)**, strike stepper (`−`, `+`, `ATM`), Option Chain bottom sheet with live CE/PE LTPs, and Volume toggle (`Show/Hide Volume`) for compact mobile screens.
- **Horizontal Fullscreen Chart + Same Drawing Toolbar**:
  - Tap Maximize on the Index chart, Option chart, or PiP mini-chart to expand `fixed inset-0 z-50`.
  - Automatically requests native browser fullscreen (`requestFullscreen`) and `screen.orientation.lock('landscape')` so supported mobile browsers rotate horizontally with the exact same `ChartDrawToolbar`.

---

## 3. Server-Side Spot Auto-Entry (`BUY ATM CE` / `BUY ATM PE`)

![Spot Auto-Entry 3-Line Visual Setup](./docs/images/scalper/spot-auto-entry-3lines.png)

Execute breakout or pullback ATM option entries from a level on the Spot Index chart — **100% server-side in `ScalpingRiskMonitor`**, so it triggers even if your laptop or mobile is turned off.

- **Option-A 3-Line Visual Setup (`SpotEntryDialog` + Index Chart)**:
  - Drop an interactive **Entry** line (`BUY CE ≥ / ≤` or `BUY PE ≥ / ≤`) along with optional **Pre-SL** and **Pre-TP** lines onto the Index chart, either via **Drop 3 Lines**, **Click/Tap Chart to Place**, or exact numerical presets.
  - **Drag & Guard**: Drag `Entry`, `PRE SL`, or `PRE TP` directly on the Index chart with automatic 0.05 tick snapping and CE/PE directional geometry validation (`CE`: `Pre-SL < Entry < Pre-TP`; `PE`: `Pre-TP < Entry < Pre-SL`), plus individual `×` close pills.
- **Automated ATM Contract Resolution & Promotion (`_entry_worker`)**:
  - Evaluates Spot ticks server-side against `trigger_dir` (`above` `>=`, `below` `<=`).
  - Resolves the live **ATM strike** (`_resolve_atm_option_contract`), computes `lots * lotsize`, places a freeze-safe **BUY** order, adds the leg via `track_symbol`, promotes any `PRE SL` / `PRE TP` automatically into a live per-leg `ScalpingIndexTrigger` rule on the Index chart, removes the 1-shot entry trigger, and broadcasts Socket.IO updates (`scalping_index_entry_update`, `scalping_index_trigger_update`).

---

## 4. Per-Leg Spot SL/TP & Premium Trailing SL

Every open position gets dual protection — whichever level hits first exits the leg and automatically cleans up counterpart rules:

- **Individual Per-Position Spot Triggers (`ScalpingIndexTrigger` + `IndexTriggerDialog`)**:
  - Configure independent Spot `High` and `Low` levels for **each open position** (not a blunt close-all) so a Call leg and Put leg each follow their own bullish (`High = TP`, `Low = SL`) or bearish (`High = SL`, `Low = TP`) Index bias.
  - Draggable directly on the Index chart (`×` close pill per line) with automatic cleanup if a position is closed manually.
- **Option Premium SL, Target & Trailing SL (`ScalpingSLState` + `SetSLDialog`)**:
  - Supports initial SL, Target, Trailing Step/Lock (`trail_points`), and Predefined SL/Target auto-attached on every new entry.
  - Drag **SL** and **TP** lines directly on CE/PE/Single option charts (`ScalpChart`) with instant validation (`onInvalidLevel`), 0.05 tick snapping, and `×` clear pills.
- **Synchronized Cleanup**:
  - If Spot SL/TP triggers an exit, any Option SL/Trailing rule on that leg is cleared immediately.
  - If Option SL/Target triggers or the user exits manually, any Spot trigger on that leg is cleared immediately.

---

## 5. Fullscreen Drawing Studio & Chart Themes

![Desktop Fullscreen Index Chart & Drawing Toolbar](./docs/images/scalper/desktop-fullscreen-toolbar.png)

### Edge-to-Edge Fullscreen Toolbar (`ChartDrawToolbar`)
Available on Desktop (`CE`, `INDEX`, `PE`, `SINGLE`) and Mobile (`INDEX`, `OPTION`, PiP):
- **Cursor**: Pointer & line drag mode (`Esc`).
- **Rect (`rectangle`)**: Draw zone rectangles.
- **Pts (`vertical-points`)**: Custom 2-point vertical ruler (`registerDrawingTool` in `scalpingDrawings.ts`) displaying **only** the clean numeric point distance between point A and point B (no `+`, `%`, or bar count noise).
- **H-Line (`horizontal-line`)**: Draw clean horizontal price levels.
- **Eraser (`eraser`)**, **Undo**, and **Clear All**: Persistent per `(exchange, symbol, interval)` in `localStorage`.
- **Index Quick Actions**: `+ CE Line`, `+ PE Line`, `Entry`, and `Spot SL/TP` directly from the floating toolbar.

### Chart Palettes (`scalpingThemes.ts` + `ChartThemePicker`)
Six dark scalper palettes persisted in `localStorage` (`scalping.chartTheme`), keeping candle bodies/wicks and chart backgrounds cohesive:
1. **VegaScalp** (`vega`) — Deep navy (`#0A0E14`), electric blue & cyan candles
2. **OLED Black** (`oled`) — True `#000000` black, aqua & coral
3. **Obsidian Emerald** (`emerald`) — Charcoal (`#0B0F15`), emerald & rose
4. **TV Slate** (`slate`) — Neutral slate (`#131722`), teal & soft red
5. **Ice & Ember** (`ice`) — High-contrast sky ice & orange
6. **Midnight Indigo** (`indigo`) — Low glare (`#0F1117`), mint & violet

---

## 6. Positions, Orders & Trades Drawer (`PositionDrawer`)

- **Positions Tab**: Shows open legs cleanly with live MTM, side/quantity, SL/Target badges, quick **Edit SL**, and **Close Leg**, plus header **Close All** & **Cancel All**.
- **Orders Tab**: Filter pills (`All`, `Complete`, `Issues`), distinct option leg badges (Call/Put icons), and visual order-status icons (`complete`, `cancelled`, `rejected`, `open`).
- **Trades Tab**: Toggle between **Summary** (default clean view showing per-leg Buy Avg, Sell Avg, Net Qty, and Realized/Total summary — keeping the Positions tab uncluttered) and **Fills** (chronological execution list).

---

## 7. Backend API & Key Files

### New / Extended Endpoints (`blueprints/scalping.py`)
| Endpoint | Methods | Purpose |
| --- | --- | --- |
| `/scalping/api/underlyings`, `/all_underlyings`, `/expiry`, `/strikes`, `/search`, `/futures`, `/history` | `GET` | Fast symbol discovery, option chain ATM & strikes, and candle history |
| `/scalping/api/order`, `/close_leg`, `/close_all`, `/cancel_all` | `POST` | Low-latency execution & freeze-sliced exits |
| `/scalping/api/tracked` | `GET`, `DELETE` | Mode-scoped (`analyze` / `live`) scalping watchlist |
| `/scalping/api/sl` | `GET`, `POST`, `DELETE` | Per-leg Option SL / Target / Trailing SL rules |
| `/scalping/api/index_trigger` | `GET`, `POST`, `DELETE` | Per-leg Spot Index SL / TP exit rules |
| `/scalping/api/index_entry` | `GET`, `POST`, `DELETE` | Server-side Spot Auto-Entry (`BUY ATM CE / PE`) rules |

### Architecture Map
- **Backend**:
  - `database/scalping_db.py` (`ScalpingSLState`, `ScalpingTrackedSymbol`, `ScalpingIndexTrigger`, `ScalpingIndexEntry`)
  - `blueprints/scalping.py` (API endpoints, ATM resolution, freeze-safe order placement)
  - `services/scalping_risk_monitor_service.py` (Real-time WebSocket tick monitor, trailing SL, Spot exit triggers, Spot auto-entry worker + promotion)
- **Frontend**:
  - `frontend/src/pages/Scalping.tsx` & `frontend/src/pages/MobileScalping.tsx`
  - `frontend/src/components/scalping/` (`ScalpChart.tsx`, `ChartDrawToolbar.tsx`, `ChartThemePicker.tsx`, `CostEstimate.tsx`, `SpotEntryDialog.tsx`, `IndexTriggerDialog.tsx`, `SetSLDialog.tsx`, `PositionDrawer.tsx`, `GamepadConfigDialog.tsx`, `MobileConfigDialog.tsx`)
  - `frontend/src/hooks/` (`useTrailingSL.ts`, `useIndexTrigger.ts`, `useIndexEntry.ts`, `useGamepadScalper.ts`, `useOrderEventRefresh.ts`)
  - `frontend/src/lib/` (`scalpingDrawings.ts`, `scalpingSL.ts`, `scalpingThemes.ts`, `scalpingGamepad.ts`)
  - `frontend/public/m.webmanifest`
