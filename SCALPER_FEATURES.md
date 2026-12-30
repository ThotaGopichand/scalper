# OpenAlgo Scalper Edition — Complete Feature Guide

## Current workspace

- **Positions and Capital** — Both desktop and mobile count open account positions. A ! beside the count flags positions outside Scalper. The drawer lists those contracts separately with quantities and no Scalper exit controls. A dash means the book is incomplete. Used capital is account-wide reserved margin. Refresh updates positions, tracking and funds together.
- **Tracking after resets** — The server checks persistent tracking for every accepted order. Sandbox recovery requires matching user, contract, exchange, product and signed quantity, with all fills tagged Scalping. Mixed or uncertain positions stay outside automatic recovery. Live positions are never adopted based on quantity alone.

- **Desktop** — Drag a chart grip onto another panel or focus the grip and press an arrow key. The Spot width follows the index. In a two-chart layout, selecting CE or PE in Chain replaces the premium chart in place and leaves the index visible. Selecting a strike does not submit an order. In horizontal and stacked two-chart layouts, an accepted buy from ↑, → or a bottom Buy button also shows the purchased side in the premium pane. This follows order acceptance, which can precede a fill. Use Workspace → Charts → Reset chart order to restore the current preset.
- **Mobile** — Maximize from a chart header, return to a balanced portrait split, and use the compact order bar with PE on the left and CE on the right.
- **Estimates** — Selecting a strike or changing lots refreshes the estimated premium. Click the estimate to request a fresh quote. Prices can change before execution.
- **Market context** — The footer shows PCR. Directional open-interest levels and maximum-OI mode offer different views of the option chain.
- **Journal** — Calendar opens first. Select a date to review the session beside the calendar on desktop or in Review on mobile. Expand Fee breakdown for individual charges. Trend switches between daily net, cumulative net and charges. History lists daily totals and searches loaded dates, setups and notes. Export downloads all loaded days as JSON. The review archive and saved workspace profiles use your signed-in account. See [installation and data storage](README.md#journal-data-and-privacy).

Earlier screenshots and control locations below refer to the original layout.

## Highlights Overview

| Area | Capabilities |
| --- | --- |
| **Surfaces** | Desktop 3-Pane Split Terminal (`/scalping`) + Mobile Installable PWA (`/m`) |
| **Order Execution** | 1-Click BUY/SELL, `SAFE` / `ARMED` guard, Freeze-Qty auto-slicing, Keyboard Arrows, `F6`/`F7` panic exit, Gamepad/Controller |
| **Server-Side Spot Auto-Entry** | Place draggable **Buy ATM CE / PE** trigger + Pre-SL + Pre-TP lines on the Index chart; executes even with laptop/phone closed and promotes Pre-SL/TP into live Index exits |
| **Server-Side Exit & Risk Guard** | Per-leg Spot SL/TP (`ScalpingIndexTrigger`), Option SL/TP & Trailing SL (`ScalpingSLState`), live `±pts` labels while dragging, server-enforced daily lock (`3` consecutive `>= 2%` losses with `+2%` reset, `-20%` daily max-loss auto-exit + lock) |
| **Charting & Drawing Studio** | Synchronized `openalgo-charts`, 6 selectable palettes, Live OI Bars + OI Support & Resistance overlay (15s refresh), NIFTY `00`/`50` scale grid & daily `±50`/`±100` markers, edge-to-edge Fullscreen (auto-landscape on mobile), Rectangles, plain-number Vertical Points Scale, Horizontal Lines, Eraser, Undo, `localStorage` persistence |
| **Positions, Orders & Trades Drawer** | Open Positions, chronological `Orders` (status icons + CE/PE badges), and reconstructed per-trade `Trades` (`Summary` & `Fills` toggles), with double-exit protection |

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
  - In Options, ↑ buys the selected call and → buys the selected put. In Futures and Equity, ↑ or → buys and ↓ or ← sells the single leg.
  - In Options, **↓ requests a full exit of every tracked open CE** and **← requests a full exit of every tracked open PE**. These keys ignore the displayed strike, expiry, product and lot selector. They include all tracked Scalper underlyings on that side. Each leg is checked separately. Verify fills in Orders and remaining quantities in Positions. Use the individual position controls for a single contract.
  - `F6`: Emergency Close All open scalping positions.
  - `F7`: Cancel All pending orders.
  - `Escape`: Cancel armed entry placement -> clear active drawing tool -> exit fullscreen pane.
- **Gamepad / Console Controller Support (`useGamepadScalper`)**:
  - Works with standard DualSense/Xbox/USB gamepads (`navigator.getGamepads()`).
  - Default bindings include Buy CE (`L1`/`LB`), Buy PE (`R1`/`RB`), Flip Open Side (`A`/`Cross`), Exit PE (`B`/`Circle`), Exit CE (`X`/`Square`), Exit All (`Y`/`Triangle`), Arm/Mute (`Start`/`Menu`), Lots +/- (`D-Pad Up/Down`), Instrument Slot Cycle (`D-Pad Left/Right` across `NIFTY`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `SENSEX`).
  - **Safety Invariant**: Emergency exit actions (`exit_all`, `exit_ce`, `exit_pe`, `toggle_arm`) still work even when the controller is muted.

---

## 2. Mobile Scalper PWA (`/m`)

The mobile previews use simulated market and position data.

| 2-Chart Split View | 1-Chart Zen Dock |
| :---: | :---: |
| <img src="./docs/images/scalper/mobile-2chart.png" alt="Mobile 2-Chart Split" width="300" /> | <img src="./docs/images/scalper/mobile-zen.png" alt="Mobile 1-Chart Zen Dock" width="300" /> |

- **Installable Standalone App**: Configured via `frontend/public/m.webmanifest` (`display: standalone`, `display_override: ["fullscreen", "standalone"]`, safe-area inset handling).
- **Charts start at the top of the screen.** Tap **Spot**, **CE** or **PE** in the top bar to switch charts. In split view, CE and PE change the option pane and Spot fills the screen with the index. Use **… → Charts → Split charts** to bring back both panes. The switch also stays visible in fullscreen drawing mode.
- **Tap the symbol** in the full-width bar to search instruments or change exchange, product, expiry and timeframe. **Orders** holds the stop-loss, target and trailing step. **App** holds sound, haptics and chart colors.
- **Tap [Chain](./docs/images/scalper/mobile-option-chain.png)** (**OC** on narrow screens) beside CE and PE to open the option chain. Tap a call or put price to select that strike and side. Spot alone leaves this shortcut out of the bar.
- **Tap the strike** to switch between CE and PE. Hold for half a second to open the option chain. Use −, +, and ATM to change strikes.
- **Tap …** at the right end of the bar to open Chart tools. The heading shows the current contract, feed and trading environment. Settings take effect immediately.

| [Charts](./docs/images/scalper/mobile-chart-tools.png) | [Display](./docs/images/scalper/mobile-display.png) | [Trading](./docs/images/scalper/mobile-trading.png) |
| :---: | :---: | :---: |
| <img src="./docs/images/scalper/mobile-chart-tools.png" alt="Chart layouts and timeframes" width="245" /> | <img src="./docs/images/scalper/mobile-display.png" alt="Chart layers and color previews" width="245" /> | <img src="./docs/images/scalper/mobile-trading.png" alt="One-click trading, spot triggers and order defaults" width="245" /> |
| Choose a layout or timeframe, enter fullscreen, align charts or open the option chain. | Toggle volume, index levels, open interest and Zen dock. Tap a candle preview to apply its colors. | Check one-click trading, configure spot entry and exits, or open order defaults and risk rules. |

- **One-click trading** lets the Buy buttons send an order immediately. The app remembers your setting.
- **Trading controls** stay at the bottom in portrait, with the original two large order buttons. Zen uses a single row. Landscape keeps the controls along the right edge.
- **Horizontal Fullscreen Chart + Same Drawing Toolbar**:
  - In **… → Charts**, tap **Spot**, **CE** or **PE** in the **Full screen** row.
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
  - Supports initial SL, Target, Trailing Step/Lock (`trail_points`), Predefined SL/Target + optional auto-trailing step on entry, live `±pts from entry` readouts, and 1-tap quick-pts presets (`-10/-15/-20/-30` SL, `+15/+25/+40/+60` TP).
  - Drag **SL** and **TP** lines directly on CE/PE/Single option charts (`ScalpChart`) with live `±pts` distance labels on static & dragged lines, instant validation (`onInvalidLevel`), 0.05 tick snapping, and `×` clear pills.
- **Server-Enforced Daily Risk Guard (`scalping_risk_guard.py`)**:
  - Auto-snapshots start-of-day capital once per IST day; locks new entries for the rest of the day on **3 consecutive closed losses >= 2% of capital** (reset only by a `>= +2%` winning trade).
  - Monitors live daily P&L (realized + unrealized) tick-by-tick on the server (`ScalpingRiskMonitor`) and automatically exits all open scalping legs + locks trading if total daily P&L reaches **-20%** (closing/reducing exits always remain allowed).
- **Synchronized Cleanup**:
  - If Spot SL/TP triggers an exit, any Option SL/Trailing rule on that leg is cleared immediately.
  - If Option SL/Target triggers or the user exits manually, any Spot trigger on that leg is cleared immediately.

---

## 5. Fullscreen Drawing Studio & Chart Themes

![Desktop Fullscreen Index Chart & Drawing Toolbar](./docs/images/scalper/desktop-fullscreen-toolbar.png)

### Edge-to-Edge Fullscreen Toolbar (`ChartDrawToolbar`), OI Overlay & Index Levels
Available on Desktop (`CE`, `INDEX`, `PE`, `SINGLE`) and Mobile (`INDEX`, `OPTION`):
- **Live OI Bars & OI Support/Resistance (`OI` toggle, `oiProfilePrimitive.ts`, `useOIProfile.ts`)**: Optional toggle on the Spot Index chart draws right-aligned Call OI & Put OI horizontal bars per strike (`30s` background-idle-aware polling via `/scalping/api/oi_profile` only while toggled on) alongside dashed **OI Resistance** (highest Call OI) and **OI Support** (highest Put OI) lines.
- **NIFTY `00`/`50` & Daily `±50`/`±100` Markers (`niftyLevelsPrimitive.ts`)**: Optional toggle on Spot charts highlights psychological `00`/`50` scale levels and intraday `±50`/`±100` point moves from previous close.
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

## 6. Positions, Orders, Execution Safety & Session Scorecard (`PositionDrawer` & `scalpingFeedback.ts`)

- **Double-Click Execution Lock (`orderPendingRef` + `closingKeysRef` + backend `close_leg` clamping)**: In-flight per-leg order lock prevents accidental duplicate Buy CE / Buy PE orders during server spikes while allowing simultaneous CE + PE clicks; Square Off, Exit 50%, and Exit All lock in-flight and clamp exits strictly to live net position quantity.
- **Tactile Audio & Haptics (`scalpingFeedback.ts`)**: Synthesized Web Audio tones + mobile vibration cues for entries, exits, breakeven moves, and risk blocks, toggleable from Desktop footer mute button and Mobile Settings dialog.
- **Positions Tab**: Shows open legs cleanly with live MTM, side/quantity, SL/Target badges, one-tap **BE** (moves stop-loss straight to entry price once in profit), **Exit 50%** (scales out half of whole lots when `lots >= 2` while keeping SL/TP active on remaining lots), **Edit SL/Set SL**, and **Square Off**, plus header **Exit All** & **Cancel All**.
- **Orders Tab**: Sorted chronologically newest-first (`scalpingBooks.ts`) with filter pills (`All`, `Done`, `Cxl/Rej`), option leg badges (CE/PE icons), and order-status icons.
- **Trades Tab & Session Scorecard**: Displays an automatic **Session Scorecard** strip (`Trades W/L`, `Win %`, `Best`, `Net P&L`) above **Per-Trade** round-trip reconstruction (`buildTradeSessions`, splitting multiple trades on the same strike into individual cards `#1`, `#2`, `#3` with Buy/Sell Avg, `pts`, `P&L`, and time span), plus **Summary** (daily contract aggregate) and **Fills** (sorted raw executions) toggles.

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
| `/scalping/api/risk_guard` | `GET` | Read-only daily risk status (`opening_capital`, streak, `-20%` limit, lock) |
| `/scalping/api/oi_profile` | `GET` | 15s-cached Call/Put OI bars per strike plus OI Support & OI Resistance strikes |

### Architecture Map
- **Backend**:
  - `database/scalping_db.py` (`ScalpingSLState`, `ScalpingTrackedSymbol`, `ScalpingIndexTrigger`, `ScalpingIndexEntry`, `ScalpingDailyRiskState`)
  - `blueprints/scalping.py` (API endpoints, ATM resolution, freeze-safe order placement, lock enforcement)
  - `services/scalping_risk_guard.py` (Start-of-day capital snapshot, round-trip streak engine, `-20%` daily cap)
  - `services/scalping_risk_monitor_service.py` (Real-time WebSocket tick monitor, trailing SL, Spot exit triggers, Spot auto-entry worker + promotion, live `-20%` kill-switch)
- **Frontend**:
  - `frontend/src/pages/Scalping.tsx` & `frontend/src/pages/MobileScalping.tsx`
  - `frontend/src/components/scalping/` (`ScalpChart.tsx`, `ChartDrawToolbar.tsx`, `ChartThemePicker.tsx`, `CostEstimate.tsx`, `SpotEntryDialog.tsx`, `IndexTriggerDialog.tsx`, `SetSLDialog.tsx`, `PositionDrawer.tsx`, `RiskGuardPanel.tsx`, `GamepadConfigDialog.tsx`, `MobileConfigDialog.tsx`)
  - `frontend/src/hooks/` (`useTrailingSL.ts`, `useIndexTrigger.ts`, `useIndexEntry.ts`, `useGamepadScalper.ts`, `useOrderEventRefresh.ts`, `useScalpingRiskGuard.ts`, `useOIProfile.ts`)
  - `frontend/src/lib/` (`scalpingDrawings.ts`, `scalpingSL.ts`, `scalpingBooks.ts`, `scalpingFeedback.ts`, `niftyLevelsPrimitive.ts`, `oiProfilePrimitive.ts`, `scalpingThemes.ts`, `scalpingGamepad.ts`)
  - `frontend/public/m.webmanifest`
