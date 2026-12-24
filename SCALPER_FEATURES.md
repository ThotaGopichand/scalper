# OpenAlgo Scalper Edition — Complete Feature Guide

The [OpenAlgo](https://github.com/marketcalls/openalgo) overlay adds desktop and mobile workspaces, trade review and server-side entry and protection rules. Workspace and session review previews use simulated data. The drawing and spot-entry examples show earlier chart controls.

---

## Highlights Overview

| Area | Capabilities |
| --- | --- |
| **Surfaces** | Desktop 3-Pane Split Terminal (`/scalping`) + Mobile Installable PWA (`/m`) |
| **Order Execution** | 1-Click BUY/SELL, manual arming, Freeze-Qty auto-slicing, Keyboard Arrows, scoped exit and broker cancellation, Gamepad/Controller |
| **Server-Side Spot Auto-Entry** | Place draggable **Buy ATM CE / PE** trigger + Pre-SL + Pre-TP lines on the Index chart; executes even with laptop/phone closed and promotes Pre-SL/TP into live Index exits |
| **Server-Side Exit & Risk Guard** | Per-leg Spot SL/TP (`ScalpingIndexTrigger`), Option SL/TP & Trailing SL (`ScalpingSLState`), live `±pts` labels while dragging, server-enforced daily lock (`3` consecutive `>= 2%` losses with `+2%` reset, `-20%` daily max-loss auto-exit + lock) |
| **Charting & Drawing Studio** | Synchronized `openalgo-charts`, 7 selectable palettes, Live OI Bars + OI Support & Resistance overlay, NIFTY `00`/`50` scale grid & daily `±50`/`±100` markers, edge-to-edge Fullscreen (auto-landscape on mobile), Rectangles, plain-number Vertical Points Scale, Horizontal Lines, Eraser, Undo, `localStorage` persistence |
| **Positions, Orders & Trades Drawer** | Open Positions, chronological `Orders` (status icons + CE/PE badges), and reconstructed per-trade `Trades` (`Summary` & `Fills` toggles), with double-exit protection |

---

## 1. Desktop Scalping Terminal (`/scalping`)

![Desktop 3-Pane Split Terminal](./docs/images/scalper/workspace.png)

### Finding tools and selecting strikes

- Press `Ctrl K` or `⌘ K` to search, then use the arrow keys and Enter. The menu opens views and settings without submitting orders.
- Open **Chain** for both premiums. Filter by strike or choose **Near ATM** to see up to seven nearby strikes. The ATM marker and snap buttons use the nearest listed strike to the spot quote, falling back to the chain snapshot.
- Select a call or put premium to change one ticket. Select the strike in the middle to change both. Review the symbols, order product and lot count before arming.
- Use **Chart settings** (sliders) to change the palette, volume, open interest, index levels and spot pane width.
- [**Focus**](./docs/images/scalper/workspace-focus.png) places strike controls over the charts and hides duplicate labels. **Show tools** restores the separate chart headers.

### Multi-Pane Layout & Sync

- **3-Pane Synchronized View (`OPTIONS`)**: Live **Call (CE)** chart on the left, **Spot Index** chart in the center, and **Put (PE)** chart on the right with shared crosshair & viewport link groups (`createLinkGroup`), candle alignment (`alignNonce`), and quick strike stepping (previous, next and `ATM`).
- **Single-Leg Mode (`EQUITY` / `FUTURES`)**: Full-width chart workspace with quick leg switching and SL/Target management.
- **Full-Width Edge-to-Edge Workspace**: Dedicated shell route (`FullWidthLayout`) giving maximum chart height.

### Execution & Safety Controls
- **Manual arming** starts off after a refresh or mode change. Arming enables one-click entries. Server auto-entries are tracked separately.
- **Order dock** — Select the product, protection settings and size. Each option ticket shows its estimated premium from the last price and quantity. Charges, slippage and price changes can affect the final cost.
- **Larger orders** can be split at the exchange freeze quantity. Check each fill and remaining quantity after a warning.
- **Shortcuts** are suspended in dialogs, menus and text fields. Arrow keys can send orders when armed. A sell order can open a short position. Use a dedicated exit control to reduce a position.
- **Keyboard Shortcuts**:
  - `ArrowUp` / `ArrowDown`: Buy / Sell Call (`CE`) (or Buy / Sell single leg in `FUTURES`/`EQUITY`).
  - `ArrowRight` / `ArrowLeft`: Buy / Sell Put (`PE`).
  - `P`, `O`, `T` and `C` open positions, orders, trades and capital. Press `?` for the complete guide.
  - `F6` attempts to close tracked scalper positions in the current mode. Pending spot entries remain active.
  - `F7` asks for confirmation before cancelling broker orders across strategies.
  - `Escape`: Cancel armed entry placement -> clear active drawing tool -> exit fullscreen pane.
- **Gamepad / Console Controller Support (`useGamepadScalper`)**:
  - Works with standard DualSense/Xbox/USB gamepads (`navigator.getGamepads()`).
  - Default bindings include Buy CE (`L1`/`LB`), Buy PE (`R1`/`RB`), Flip Open Side (`A`/`Cross`), Exit PE (`B`/`Circle`), Exit CE (`X`/`Square`), Exit All (`Y`/`Triangle`), Arm/Mute (`Start`/`Menu`), Lots +/- (`D-Pad Up/Down`), Instrument Slot Cycle (`D-Pad Left/Right` across `NIFTY`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `SENSEX`).
  - **Safety Invariant**: Emergency exit actions (`exit_all`, `exit_ce`, `exit_pe`, `toggle_arm`) remain available when the controller is muted and the workspace has focus. Close menus and dialogs first.

---

## 2. Mobile Scalper PWA (`/m`)

| Mobile workspace | Strike selection |
| :---: | :---: |
| <img src="./docs/images/scalper/mobile-workspace.png" alt="Phone with split charts and a collapsed position" width="280" /> | <img src="./docs/images/scalper/strike-picker.png" alt="Option chain with the active strike marked" width="260" /> |

- **Header** — Tap the instrument for product, expiry and chart theme. Use the three-dot menu for volume, alignment, index levels, open interest and risk rules. The split view and session review buttons sit beside the lot selector.
- **Execution** — Tap **Auto** for pending entries, risk figures and fills. Expand the open position row to check each leg. Both selected option quotes remain subscribed when only one chart is visible.
- **Installable Standalone App**: Configured via `frontend/public/m.webmanifest` (`display: standalone`, `display_override: ["fullscreen", "standalone"]`, safe-area inset handling).
- **Two Fast Chart Layouts**:
  - **2-Chart Split**: Spot Index (top) + active CE/PE Option (bottom) with hidden redundant top time axis in portrait to maximize candle height.
  - **Single Chart**: Full-height view toggleable in one tap between `2-Chart` and `1-Chart` (`CE`, `PE`, `INDEX`).
- [**Zen mode**](./docs/images/scalper/mobile-zen-compact.png) collapses the header and order dock to one row each in portrait. The order mode, manual arming, **Auto**, **Pause & exit** and warnings remain visible. Tap **Show tools** to restore the full controls. In landscape the order controls move to the right.
- **Strike controls** step through the option chain or snap to ATM. Open the picker to select one or both legs without placing an order.
- **Horizontal Fullscreen Chart + Same Drawing Toolbar**:
  - Tap Maximize on the Index or Option chart to expand `fixed inset-0 z-50`.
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

You can configure spot and premium rules independently. They require an active server monitor and a working feed. Verify server confirmation and open quantity after each change.

- **Individual Per-Position Spot Triggers (`ScalpingIndexTrigger` + `IndexTriggerDialog`)**:
  - Configure independent Spot `High` and `Low` levels for **each open position** (not a blunt close-all) so a Call leg and Put leg each follow their own bullish (`High = TP`, `Low = SL`) or bearish (`High = SL`, `Low = TP`) Index bias.
  - Draggable directly on the Index chart (`×` close pill per line) with automatic cleanup if a position is closed manually.
- **Option Premium SL, Target & Trailing SL (`ScalpingSLState` + `SetSLDialog`)**:
  - Supports initial SL, Target, Trailing Step/Lock (`trail_points`), Predefined SL/Target + optional auto-trailing step on entry, live `±pts from entry` readouts, and 1-tap quick-pts presets (`-10/-15/-20/-30` SL, `+15/+25/+40/+60` TP).
  - Drag **SL** and **TP** lines directly on CE/PE/Single option charts (`ScalpChart`) with live `±pts` distance labels on static & dragged lines, instant validation (`onInvalidLevel`), 0.05 tick snapping, and `×` clear pills.
- **Server-Enforced Daily Risk Guard (`scalping_risk_guard.py`)**:
  - Auto-snapshots start-of-day capital once per IST day; locks new entries for the rest of the day on **3 consecutive closed losses >= 2% of capital** (reset only by a `>= +2%` winning trade).
  - Monitors live daily P&L (realized + unrealized) tick-by-tick on the server (`ScalpingRiskMonitor`) and attempts to close open scalper legs and locks entries if total daily P&L reaches **-20%** (closing/reducing exits always remain allowed).
- **Protection after exits** — A confirmed full exit clears the leg's protection. Partial exits preserve protection on the remaining quantity. If an exit is unconfirmed, check broker status and remaining rules before trying again.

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
Seven chart palettes are available. The terminal saves your choice in `localStorage` under `scalping.chartTheme`. **Carbon** (`carbon`) is the default for new users, with jade and coral candles on graphite. The other six options are listed below.

1. **VegaScalp** (`vega`) — Deep navy (`#0A0E14`), electric blue & cyan candles
2. **OLED Black** (`oled`) — True `#000000` black, aqua & coral
3. **Obsidian Emerald** (`emerald`) — Charcoal (`#0B0F15`), emerald & rose
4. **TV Slate** (`slate`) — Neutral slate (`#131722`), teal & soft red
5. **Ice & Ember** (`ice`) — High-contrast sky ice & orange
6. **Midnight Indigo** (`indigo`) — Low glare (`#0F1117`), mint & violet

---

## 6. Positions, Orders, Execution Safety & Session Scorecard (`PositionDrawer` & `scalpingFeedback.ts`)

### Session review

![Session review of simulated trades](./docs/images/scalper/session-review.png)

Open **Session review** from the desktop P&L button, the workspace menu or the chart icon beside the mobile lot selector. The review uses today's fills for tracked symbol, exchange and product combinations. Another strategy trading the same combination can affect these figures. Broker timestamps without a time zone use IST. Undated fills are treated as part of the broker's current day book.

- The chart starts at zero and adds each completed round trip in closing order. Maximum drawdown is the largest fall from an earlier peak, including the starting balance of zero.
- Win rate counts profitable round trips divided by all closed round trips, including break-even results. Open positions are excluded from this chart. Session P&L in the header includes open positions.
- **Wins** and **Losses** filter the list. **Fills CSV** exports all matching fills in time order, including fills on open trades. Amounts in this review are before charges.

### Positions and books

- **Execution checks** serialize sizing and submission per leg. Each exit uses a fresh quantity and verifies child fills and the resulting position. Unconfirmed orders block retries on that leg.
- **Tactile Audio & Haptics (`scalpingFeedback.ts`)**: Synthesized Web Audio tones + mobile vibration cues for entries, exits, breakeven moves, and risk blocks, toggleable from the desktop header and mobile settings.
- **Positions Tab**: Shows open legs cleanly with live MTM, side/quantity, SL/Target badges, one-tap **BE** (moves stop-loss straight to entry price once in profit), **Exit N of M lots** (scales out half of whole lots when `lots >= 2` while keeping SL/TP active on remaining lots), **Edit SL/Set SL**, and **Square Off**, plus header **Exit scalper positions** and **Cancel broker orders**.
- **Orders Tab**: Sorted chronologically newest-first (`scalpingBooks.ts`) with filter pills (`All`, `Done`, `Cxl/Rej`), option leg badges (CE/PE icons), and order-status icons.
- **Trades Tab & Session Scorecard**: Displays an automatic **Session Scorecard** strip (`Trades W/L`, `Win %`, `Best`, `Net P&L`) above **Per-Trade** round-trip reconstruction (`buildTradeSessions`, splitting multiple trades on the same strike into individual cards `#1`, `#2`, `#3` with Buy/Sell Avg, `pts`, `P&L`, and time span), plus **Summary** (daily contract aggregate) and **Fills** (sorted raw executions) toggles.

---

## 7. Backend API & Key Files

### New / Extended Endpoints (`blueprints/scalping.py`)
| Endpoint | Methods | Purpose |
| --- | --- | --- |
| `/scalping/api/underlyings`, `/all_underlyings`, `/expiry`, `/strikes`, `/search`, `/futures`, `/history` | `GET` | Fast symbol discovery, option chain ATM & strikes, and candle history |
| `/scalping/api/order`, `/close_leg`, `/close_all`, `/cancel_all` | `POST` | Low-latency execution & freeze-sliced exits |
| `/scalping/api/emergency` | `POST` | Pause entries and verify tracked exits, or explicitly resume entries for this mode |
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
  - `frontend/src/components/scalping/` (`ScalpChart.tsx`, `ChartDrawToolbar.tsx`, `ChartThemePicker.tsx`, `WorkspaceTools.tsx`, `ExecutionBar.tsx`, `terminal.css`, `SpotEntryDialog.tsx`, `IndexTriggerDialog.tsx`, `SetSLDialog.tsx`, `PositionDrawer.tsx`, `RiskGuardPanel.tsx`, `GamepadConfigDialog.tsx`, `MobileConfigDialog.tsx`)
  - `frontend/src/hooks/` (`useTrailingSL.ts`, `useIndexTrigger.ts`, `useIndexEntry.ts`, `useGamepadScalper.ts`, `useOrderEventRefresh.ts`, `useScalpingRiskGuard.ts`, `useOIProfile.ts`)
  - `frontend/src/lib/` (`scalpingDrawings.ts`, `scalpingSL.ts`, `scalpingBooks.ts`, `scalpingChain.ts`, `scalpingSession.ts`, `scalpingFeedback.ts`, `niftyLevelsPrimitive.ts`, `oiProfilePrimitive.ts`, `scalpingThemes.ts`, `scalpingGamepad.ts`)
  - `frontend/public/m.webmanifest`
