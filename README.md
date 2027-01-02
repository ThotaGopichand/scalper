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

## Desktop and mobile update

Drag the grip in a desktop chart header onto another chart to swap them. Each preset keeps its own order in that browser. The mobile split view shares the available height equally in portrait. Both terminals include automatic premium estimates, directional open-interest levels, PCR, and journal history with daily net, brokerage, charges and a monthly trend. See the [feature guide](SCALPER_FEATURES.md). Earlier screenshots above show the original layout.

### Open a position's chart

Click the candlestick icon in the desktop position strip or beside a contract in the expanded list. On mobile, open the quick position controls above the buy buttons. For a contract in the current option chain, this selects its strike for that side, including the corresponding buy button. Two-chart layouts switch the premium pane between CE and PE in place. Three-chart layouts keep the opposite pane unchanged. For contracts outside the current chain, a separate chart opens without changing the trading selection.

### Chart indicators and NIFTY futures

Tap **ƒx** inside a desktop or mobile chart to expand the indicator shortcuts. The three numbers toggle individual EMAs. The next five icons select **Session**, **Visible**, **Fixed**, **Previous** and **Rectangle**, in that order. A brief chart message confirms the selection. Selecting the active profile turns it off. Selecting another replaces it. The strip folds after a selection or an outside tap. Colored dots indicate active studies. On a narrow chart, scroll the icons sideways. The settings gear stays visible.

Right-click or hold an icon to edit its settings, or open the gear and choose a tab. Customize each EMA's period (2–500 bars), price source, color, thickness and line style. The first EMA value needs a full period of loaded candles. Subsequent values update with the forming candle. Close is the default source.

- **Volume profile** on CE, PE and futures estimates volume at price by spreading each candle's volume evenly over the rows it touched. It cannot recover exact traded prices or aggressor direction. **Spot** offers time at price (TPO) instead. Each candle counts once per row touched.
- Session, Previous, Visible, Fixed and Rectangle use **1-minute volume** on 1m, 3m, 5m and 15m charts. Each selected chart candle includes all its constituent minutes. EMA and Spot TPO keep the displayed timeframe.
- **VP · 1m** confirms the minute source on longer intervals. While history loads, the profile can use chart candles. A fallback label appears if a selected period needs coarser candles because of missing minute data.
- The 1m and 3m charts already receive minute data. On 5m and 15m charts, active profiles request missing dates in the background and share cached results per instrument within the page. Live updates reuse the chart feed. Current-day data can refresh after five minutes or a feed gap. Multi-day ranges can request one history per missing trading day per instrument.
- **Session** uses the latest trading day on the chart. **Previous** uses the preceding available session. On short timeframes it can request extra history to find and load that date. **Visible** follows the viewport.
- Tap **Fixed** and pick two candles in either order. The second selection applies the profile and shades the interval, including both candles. **Undo** clears the first pick. **Cancel** or **Esc** leaves the saved range unchanged. In the profile settings you can also enter candle start times in IST or choose **Pick two candles on chart**. The range must be in the loaded history.
- Drag either teal handle on a fixed range to adjust that edge by whole candles. The profile updates during the drag and saves on release. Press **Esc** during a drag to cancel. If a handle is outside the viewport, pan or zoom until the range boundary is visible.
- Choose **Rectangle** and drag across the chart or tap two opposite corners. Drag the upper-left or lower-right handle to resize. **Vol ~** estimates volume inside the box from the selected candles. Each candle contributes the fraction of its high-to-low range inside the box, assuming evenly distributed volume. Spot counts price visits (TPO) instead. Fixed keeps its own range.
- **POC** marks the highest-weight row. **VAH** and **VAL** bound the area around it containing the selected share of volume or TPO counts. Change row count, opacity, width and alignment, highlight local peaks and valleys, or show only the levels.
- Each profile type remembers its appearance and which of POC, VAH and VAL are visible. **Clear all** switches off studies and retains their settings. **Reset** restores defaults. Choose **Apply indicators** to save.
- Settings persist in the browser separately for spot, CE, PE, futures and other charts. Use **Apply to** to copy to CE and PE or to all charts. EMA settings carry across chart types. TPO and volume profile settings stay separate. Workspace profiles also save these settings.

On the NIFTY spot chart, **Spot ⇄ FUT** displays the nearest available unexpired NFO NIFTY future. Tap the contract label to return to spot. Reloading starts on spot. Futures prices can differ from spot. This view uses an additional quote subscription and futures history, and requires broker data for the contract. It does not select a futures order. ATM, spot entries and spot SL/TP remain tied to the index. Spot drawings, triggers and OI overlays stay on the spot chart. Return to spot to review or drag those lines.

## Before installing

Use Git, Python 3.12 or newer, [uv](https://docs.astral.sh/uv/), and Node.js with npm. The fresh install uses [OpenAlgo d043002](https://github.com/marketcalls/openalgo/tree/d043002c976089f16d903448eb170219d27e2c14). Use Node 24.24.0 for that revision. On existing installations use the version in `frontend/.nvmrc`. Commands below use a shell with `python3` on PATH. On Windows substitute `python` if needed.

Scalper overlays OpenAlgo source files. Keep the two repositories in **separate directories**. Run the installer as the application owner. For an existing server, schedule downtime when no positions or pending triggers depend on the service. Stop OpenAlgo and back up the entire application, including local changes, `.env`, databases, and `.scalper_backup/`, to a private location. The installer backup covers original source files only.

## Fresh install

Run from the parent directory. Choose a new or empty target.

```bash
git clone https://github.com/ThotaGopichand/scalper.git
python3 scalper/install.py --bootstrap ./openalgo --build
cd openalgo
uv run app.py
```

On first launch the pinned OpenAlgo version creates a private `.env`. Complete account setup at [localhost](http://127.0.0.1:5000), configure your own broker in Broker Configuration and sign in. Back up the generated keys securely. Bootstrap checks out a local `scalper-base` branch pinned to the tested revision. Review upstream updates separately.

## Add to an existing OpenAlgo checkout

Use an OpenAlgo version with the Scalping blueprint, risk monitor, full-width React layout and an npm v2 or v3 lockfile. Replace the example path with the directory containing `app.py`.

If you saw **“Use a compatible OpenAlgo checkout with openalgo-charts 2.7.5”**, follow the upgrade steps below. The installer reuses the chart library when the lockfile resolves to 2.7.5. Otherwise it adds a separate `scalper-charts` npm alias for Scalper and preserves OpenAlgo's own chart version. Keep the original package.json and package-lock.json together. No manual chart downgrade is needed.

```bash
git clone https://github.com/ThotaGopichand/scalper.git
python3 scalper/install.py --openalgo /path/to/openalgo --build
```

## Upgrade an existing Scalper installation

Pull in **the Scalper repository**. Pulling alone updates the installer and overlay. Reapply them to the same OpenAlgo directory to update the running application.

```bash
cd scalper
git pull --ff-only origin main
python3 install.py --openalgo /path/to/openalgo --build
```

The installer retains first-install source backups, reapplies the overlay and patches the routes and chart renderer. `--build` runs `npm ci` and `npm run build`, replacing the frontend dependency directory. If you have a custom Python environment, append `--python /path/to/openalgo/.venv/bin/python` for the compilation check. If the build fails, keep the service stopped and resolve the error or restore your backup before restarting.

## Restart and verify

1. Start OpenAlgo with your usual service manager or run `uv run app.py` from the OpenAlgo directory. Refresh any separately cached or precompressed assets. Serve both routes from the same `frontend/dist` and forward `/scalping/api/` to OpenAlgo.
2. Sign in, select **Analyzer** and open [desktop](http://127.0.0.1:5000/scalping) and [mobile](http://127.0.0.1:5000/m) on your own host. Refresh any installed shortcut. On phones use HTTPS and disable desktop site mode.
3. Swap charts and reload, change lots and check both estimates. Save and apply a workspace profile to verify authenticated storage. Check Journal and Positions before using live mode.

## Journal data and privacy

The existing daily journal remains in OpenAlgo. Completed-trade review and workspace profiles use the session-protected `POST /scalping/api/review` endpoint and a local SQLite file at `db/scalper_review.db`. Give the application write access to `db/` and keep it outside the web root. Data is separated by OpenAlgo user, broker and live/analyzer mode. The review returns up to 120 archived days. Archiving runs while the terminal is open and can be disabled in Workspace. It does not reconstruct fills for earlier days. No extra service or proxy for the archive is required.

Keep database backups, settings, API keys, trade exports, logs and screenshots private. Never commit your installed OpenAlgo directory into this repository.

## Uninstall

From the parent directory, stop the application and restore the original sources, then rebuild.

```bash
python3 scalper/install.py --openalgo /path/to/openalgo --uninstall
cd /path/to/openalgo/frontend
npm ci
npm run build
```

Restart OpenAlgo. Uninstall leaves the databases in place. To return to a particular previous Scalper version, restore your private pre-upgrade backup.
