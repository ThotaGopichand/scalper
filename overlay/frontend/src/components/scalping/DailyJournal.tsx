import { AlertCircle, NotebookPen, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { scalpingApi } from '@/api/scalping'
import { type NetMtmSummary } from '@/lib/scalpingCharges'
import type { SessionScorecard, TradeSessionRow } from '@/lib/scalpingBooks'
import {
  buildJournalSnapshot,
  formatJournalDateLabel,
  formatJournalShortDate,
  istDateString,
  IST_OFFSET_MS,
} from '@/lib/scalpingJournal'
import { priceDecimals } from '@/lib/scalpingPrice'
import type {
  JournalDay,
  JournalListResponse,
  JournalSavePayload,
  JournalSaveResponse,
  JournalSnapshot,
} from '@/types/scalping'
import { formatShortTime, parseContractLabel } from './PositionDrawer'

export interface DailyJournalProps {
  netMtm: NetMtmSummary
  scorecard: SessionScorecard
  tradeSessions: readonly TradeSessionRow[]
  appMode?: string
  brokerName?: string | null
  /** Fetch recent journal days. Overridable for tests. */
  loadDays?: (days?: number) => Promise<JournalListResponse>
  /** Upsert one journal day. Overridable for tests. */
  saveDay?: (payload: JournalSavePayload) => Promise<JournalSaveResponse>
  /** Debounce for the snapshot/notes autosave. */
  autosaveDelayMs?: number
  /** How many past days to fetch for the chips strip. */
  historyDays?: number
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

function formatInrSigned(value: number): string {
  const sign = value >= 0 ? '+' : '−'
  return `${sign}₹${Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function formatInr(value: number, decimals = 2): string {
  return `₹${Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`
}

function istClockLabel(): string {
  return `${new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(11, 19)} IST`
}

function pnlValueOf(day: JournalDay): number | null {
  const snap = day.snapshot
  if (!snap) return null
  return snap.netMtm !== null ? snap.netMtm : snap.grossMtm
}

function valueColor(value: number | null): string {
  if (value === null) return 'text-[#86948A]'
  return value >= 0 ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
}

/**
 * Daily Journal: one auto-saved row per IST trading day holding the day's
 * net-P&L snapshot (after estimated charges) plus free-form notes. Today is
 * always live; past days render their saved snapshot from the server.
 */
function structuredReview(raw: string) {
  try {
    const review = JSON.parse(raw)
    if (review?.journal === 2 && typeof review.notes === 'string') return review
  } catch {
    // Original journal entries are plain text.
  }
  return null
}

export function DailyJournal({
  netMtm,
  scorecard,
  tradeSessions,
  appMode,
  brokerName,
  loadDays = scalpingApi.getJournal,
  saveDay = scalpingApi.saveJournal,
  autosaveDelayMs = 1500,
  historyDays = 60,
}: DailyJournalProps) {
  const loadDaysRef = useRef(loadDays)
  const saveDayRef = useRef(saveDay)
  loadDaysRef.current = loadDays
  saveDayRef.current = saveDay

  const todayDate = istDateString()
  // null = Today chip selected; otherwise an explicit YYYY-MM-DD.
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const effectiveDate = selectedDate ?? todayDate
  const isToday = effectiveDate === todayDate

  const [days, setDays] = useState<JournalDay[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)

  const [notes, setNotes] = useState('')
  const [notesReady, setNotesReady] = useState(false)
  const notesInitializedRef = useRef<string | null>(null)

  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [savedAtLabel, setSavedAtLabel] = useState('')
  const lastSavedRef = useRef<{ date: string; snapshotJson: string | null; notes: string } | null>(
    null
  )

  const snapshot = useMemo(
    () => buildJournalSnapshot({ netMtm, scorecard, tradeSessions }),
    [netMtm, scorecard, tradeSessions]
  )
  const snapshotJson = useMemo(() => JSON.stringify(snapshot), [snapshot])

  const hasActivity = useMemo(
    () =>
      scorecard.closedCount > 0 ||
      tradeSessions.length > 0 ||
      netMtm.status === 'estimated',
    [scorecard.closedCount, tradeSessions.length, netMtm.status]
  )

  // Load the saved day history once (and on explicit retry).
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setLoading(true)
      setLoadError(false)
      try {
        const res = await loadDaysRef.current(historyDays)
        if (cancelled) return
        if (res.status !== 'success' || !Array.isArray(res.data)) {
          throw new Error('bad response')
        }
        setDays(res.data)
      } catch {
        if (!cancelled) setLoadError(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [historyDays, reloadToken])

  // Initialize the notes editor from the selected day's saved entry (once per
  // selection). Autosaving stays disabled until this happens, so a failed
  // history load can never clobber server notes.
  useEffect(() => {
    if (loading) return
    if (notesInitializedRef.current === effectiveDate) return
    notesInitializedRef.current = effectiveDate
    const entry = days.find((d) => d.date === effectiveDate)
    setNotes(entry?.notes ?? '')
    setNotesReady(true)
    setSaveState('idle')
    setSavedAtLabel('')
  }, [loading, effectiveDate, days])

  // Debounced autosave: today saves snapshot + notes; a past day only saves
  // notes (the server keeps its stored snapshot).
  useEffect(() => {
    if (loading || !notesReady) return
    if (notesInitializedRef.current !== effectiveDate) return

    const existing = days.find((d) => d.date === effectiveDate)
    const existingSnapshotJson = existing?.snapshot ? JSON.stringify(existing.snapshot) : null
    const snapshotChanged = isToday && snapshotJson !== existingSnapshotJson
    const notesChanged = (existing?.notes ?? '') !== notes
    const lastSaved = lastSavedRef.current
    const alreadySaved =
      lastSaved !== null &&
      lastSaved.date === effectiveDate &&
      lastSaved.notes === notes &&
      (!isToday || lastSaved.snapshotJson === snapshotJson)
    // Nothing new since the last write (or since the row we loaded).
    if (!snapshotChanged && !notesChanged) return
    if (alreadySaved) return
    if (!existing) {
      // Never create empty rows: today needs activity or notes first.
      if (!isToday) return
      if (!hasActivity && notes.trim() === '') return
    }

    const timer = setTimeout(async () => {
      setSaveState('saving')
      try {
        const payload: JournalSavePayload = { date: effectiveDate, notes }
        if (isToday) payload.snapshot = JSON.parse(snapshotJson) as JournalSnapshot
        const res = await saveDayRef.current(payload)
        if (res.status !== 'success' || !res.data) {
          throw new Error(res.message ?? 'save failed')
        }
        const saved = res.data
        setDays((prev) => {
          const next = prev.filter((d) => d.date !== saved.date)
          next.push(saved)
          next.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
          return next
        })
        lastSavedRef.current = {
          date: effectiveDate,
          snapshotJson: isToday ? snapshotJson : null,
          notes,
        }
        setSaveState('saved')
        setSavedAtLabel(istClockLabel())
      } catch {
        setSaveState('error')
      }
    }, autosaveDelayMs)
    return () => clearTimeout(timer)
  }, [
    loading,
    notesReady,
    effectiveDate,
    isToday,
    todayDate,
    days,
    notes,
    snapshotJson,
    hasActivity,
    autosaveDelayMs,
  ])

  const savedDay = !isToday ? (days.find((d) => d.date === effectiveDate) ?? null) : null
  const view: JournalSnapshot | null = isToday ? snapshot : (savedDay?.snapshot ?? null)

  const netValue = view?.netMtm ?? null
  const grossValue = view?.grossMtm ?? null
  const chargesTotal = view?.chargesTotal ?? null
  const pnlBasis =
    netValue !== null ? 'Net P&L (est.)' : grossValue !== null ? 'Gross P&L' : 'P&L'

  const pastDays = days.filter((d) => d.date !== todayDate)

  return (
    <div className="space-y-3">
      {/* Header */}
      <section className="flex items-center justify-between rounded-md border border-[#2D3137] bg-[#1C2026] px-3 py-2">
        <div className="flex items-center gap-1.5">
          <NotebookPen className="h-4 w-4 text-[#4EDEA3]" />
          <span className="font-mono text-xs font-bold text-[#DFE2EB]">Daily Journal</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="rounded bg-[#262A31] px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-[#9CA3AF]">
            {appMode === 'analyze' ? 'SANDBOX' : (brokerName || 'LIVE').toUpperCase()}
          </span>
          <button
            type="button"
            title="Reload journal history"
            onClick={() => setReloadToken((t) => t + 1)}
            className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] text-[#86948A] hover:border-[#4EDEA3]/50 hover:text-[#DFE2EB]"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin text-[#4EDEA3]' : ''}`} />
          </button>
        </div>
      </section>

      {loading ? (
        <div className="py-8 text-center font-mono text-xs text-[#86948A]">
          Loading journal…
        </div>
      ) : loadError ? (
        <div className="space-y-2 rounded-md border border-[#FFB95F]/30 bg-[#10141A] px-3 py-4 text-center font-mono text-[11px] text-[#FFB95F]">
          <div className="flex items-center justify-center gap-1.5">
            <AlertCircle className="h-4 w-4" />
            Could not load journal history.
          </div>
          <button
            type="button"
            onClick={() => setReloadToken((t) => t + 1)}
            className="rounded border border-[#2D3137] bg-[#1C2026] px-2.5 py-1 text-[10px] text-[#DFE2EB] hover:border-[#4EDEA3]/50"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          {/* Day chips: Today first, then saved past days */}
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedDate(null)}
              className={`shrink-0 rounded border px-2 py-1 text-left font-mono text-[10px] transition-colors ${
                isToday
                  ? 'border-[#4EDEA3]/50 bg-[#003824]/50 text-[#4EDEA3]'
                  : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
              }`}
            >
              <div className="font-semibold">Today</div>
              <div className={`tabular-nums ${valueColor(netValue)}`}>
                {netValue !== null ? formatInrSigned(netValue) : (grossValue !== null ? formatInrSigned(grossValue) : '—')}
              </div>
            </button>
            {pastDays.map((d) => {
              const value = pnlValueOf(d)
              const selected = d.date === effectiveDate
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => setSelectedDate(d.date)}
                  className={`shrink-0 rounded border px-2 py-1 text-left font-mono text-[10px] transition-colors ${
                    selected
                      ? 'border-[#4EDEA3]/50 bg-[#003824]/50 text-[#4EDEA3]'
                      : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
                  }`}
                >
                  <div className="font-semibold">{formatJournalShortDate(d.date)}</div>
                  <div className={`tabular-nums ${valueColor(value)}`}>
                    {value !== null ? formatInrSigned(value) : '—'}
                  </div>
                </button>
              )
            })}
          </div>

          {/* Day summary */}
          <section className="space-y-2.5 rounded-md border border-[#2D3137] bg-[#10141A] p-3">
            <div className="flex items-center justify-between font-mono text-[10px] text-[#86948A]">
              <span className="font-semibold text-[#DFE2EB]">
                {formatJournalDateLabel(effectiveDate)}
              </span>
              <span>{isToday ? 'Live · auto-saved' : 'Saved snapshot'}</span>
            </div>

            {view ? (
              <>
                <div className="text-center">
                  <div className="font-mono text-[10px] uppercase text-[#86948A]">
                    {pnlBasis}
                  </div>
                  <div
                    className={`font-mono text-xl font-bold tabular-nums ${valueColor(netValue ?? grossValue)}`}
                  >
                    {netValue !== null
                      ? formatInrSigned(netValue)
                      : grossValue !== null
                        ? formatInrSigned(grossValue)
                        : '—'}
                  </div>
                  {(grossValue !== null || chargesTotal !== null) && (
                    <div className="font-mono text-[10px] text-[#86948A]">
                      {grossValue !== null && `Gross ${formatInrSigned(grossValue)}`}
                      {grossValue !== null && chargesTotal !== null && ' · '}
                      {chargesTotal !== null && `Charges −${formatInr(chargesTotal)}`}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-4 gap-1.5 font-mono text-[10px]">
                  <div className="rounded border border-[#2D3137]/80 bg-[#1C2026] px-1.5 py-1">
                    <div className="text-[#86948A]" title="Closed round-trip trades">
                      Trades
                    </div>
                    <div className="font-semibold text-[#DFE2EB]">
                      {view.closedTrades > 0 ? `${view.wins}W/${view.losses}L` : '0'}
                    </div>
                  </div>
                  <div className="rounded border border-[#2D3137]/80 bg-[#1C2026] px-1.5 py-1">
                    <div className="text-[#86948A]">Win %</div>
                    <div
                      className={`font-semibold ${
                        view.winRatePct >= 50 ? 'text-[#4EDEA3]' : 'text-[#FFB95F]'
                      }`}
                    >
                      {view.closedTrades > 0 ? `${view.winRatePct}%` : '—'}
                    </div>
                  </div>
                  <div className="rounded border border-[#2D3137]/80 bg-[#1C2026] px-1.5 py-1">
                    <div className="text-[#86948A]">Best</div>
                    <div className="font-semibold text-[#4EDEA3] tabular-nums">
                      {view.closedTrades > 0 ? formatInrSigned(view.bestTradePnl) : '—'}
                    </div>
                  </div>
                  <div className="rounded border border-[#2D3137]/80 bg-[#1C2026] px-1.5 py-1">
                    <div className="text-[#86948A]">Worst</div>
                    <div className="font-semibold text-[#EF4444] tabular-nums">
                      {view.closedTrades > 0 ? formatInrSigned(view.worstTradePnl) : '—'}
                    </div>
                  </div>
                </div>
                <div className="font-mono text-[9px] text-[#86948A]">
                  {view.totalTrades} round trip{view.totalTrades === 1 ? '' : 's'} ·{' '}
                  {view.openTrades} open ·{' '}
                  {view.scorecardBasis === 'net'
                    ? 'stats after est. charges'
                    : 'stats before charges'}
                </div>

                {view.charges ? (
                  <div className="space-y-1 rounded border border-[#2D3137]/70 bg-[#1C2026] px-2.5 py-2 font-mono text-[10px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[#86948A]">
                        Brokerage ({view.charges.executedOrders} × ₹
                        {view.charges.brokeragePerOrder})
                      </span>
                      <span className="tabular-nums text-[#DFE2EB]">
                        {formatInr(view.charges.brokerage)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#86948A]">STT</span>
                      <span className="tabular-nums text-[#DFE2EB]">
                        {formatInr(view.charges.stt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#86948A]">Exchange + SEBI</span>
                      <span className="tabular-nums text-[#DFE2EB]">
                        {formatInr(view.charges.exchangeAndSebi)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#86948A]">Stamp Duty</span>
                      <span className="tabular-nums text-[#DFE2EB]">
                        {formatInr(view.charges.stampDuty)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#86948A]">GST (18%)</span>
                      <span className="tabular-nums text-[#DFE2EB]">
                        {formatInr(view.charges.gst)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="rounded border border-[#2D3137]/70 bg-[#1C2026] px-2.5 py-2 font-mono text-[10px] text-[#86948A]">
                    Charge estimate was unavailable for this day (net P&L shows gross).
                  </div>
                )}
              </>
            ) : (
              <div className="rounded border border-[#2D3137]/70 bg-[#1C2026] px-2.5 py-3 text-center font-mono text-[10px] text-[#86948A]">
                No stats snapshot saved for this day.
              </div>
            )}
          </section>

          {/* Notes (autosaved) */}
          <section className="space-y-1">
            <div className="flex items-center justify-between px-0.5">
              <span className="font-mono text-[11px] font-bold text-[#DFE2EB]">Notes</span>
              <span
                className={`font-mono text-[9px] ${
                  saveState === 'saved'
                    ? 'text-[#4EDEA3]'
                    : saveState === 'saving'
                      ? 'text-[#FFB95F]'
                      : saveState === 'error'
                        ? 'text-[#EF4444]'
                        : 'text-[#86948A]'
                }`}
              >
                {saveState === 'saved'
                  ? `Saved ${savedAtLabel}`
                  : saveState === 'saving'
                    ? 'Saving…'
                    : saveState === 'error'
                      ? 'Save failed — will retry on next change'
                      : 'Auto-saved'}
              </span>
            </div>
            <textarea
              aria-label="Journal notes"
              value={structuredReview(notes)?.notes ?? notes}
              disabled={!notesReady}
              onChange={(e) => {
                const review = structuredReview(notes)
                setNotes(review ? JSON.stringify({ ...review, notes: e.target.value }) : e.target.value)
                setSaveState('idle')
              }}
              placeholder="How did the day go? What worked, what to avoid tomorrow…"
              rows={4}
              className="w-full resize-y rounded border border-[#2D3137] bg-[#10141A] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[#DFE2EB] placeholder:text-[#86948A]/60 focus:border-[#4EDEA3]/50 focus:outline-none disabled:opacity-50"
            />
          </section>

          {/* Today's trade timeline (live view only) */}
          {isToday && tradeSessions.length > 0 && (
            <section className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="font-mono text-[11px] font-bold text-[#DFE2EB]">
                  Today's Trades (net)
                </span>
                <span className="font-mono text-[10px] text-[#86948A]">
                  {tradeSessions.length} round trip{tradeSessions.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="space-y-1">
                {tradeSessions.map((s) => {
                  const parsed = parseContractLabel(s.symbol)
                  const net = s.netPnl ?? s.totalPnl
                  const startStr = formatShortTime(s.startTimestamp)
                  const endStr = formatShortTime(s.endTimestamp)
                  const dec = priceDecimals(s.exchange)
                  return (
                    <div
                      key={s.id}
                      className={`flex items-center justify-between gap-2 rounded border border-l-2 bg-[#10141A] px-2 py-1.5 font-mono text-[10px] ${
                        s.side === 'BUY' ? 'border-l-[#10B981]' : 'border-l-[#EF4444]'
                      } border-[#2D3137]`}
                    >
                      <div className="min-w-0">
                        <span className="truncate font-semibold text-[#DFE2EB]">
                          {parsed.display}
                        </span>
                        {s.isOpen && (
                          <span className="ml-1 rounded bg-[#003824]/70 px-1 py-0.5 text-[9px] font-semibold text-[#4EDEA3]">
                            OPEN
                          </span>
                        )}
                        <div className="text-[9px] text-[#86948A]">
                          {startStr && endStr
                            ? startStr === endStr
                              ? startStr
                              : `${startStr} → ${endStr}`
                            : startStr || endStr || '—'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className={`font-bold tabular-nums ${valueColor(net)}`}>
                          {formatInrSigned(net)}
                        </div>
                        {s.spreadPts !== null && (
                          <div
                            className={`text-[9px] tabular-nums ${
                              s.spreadPts >= 0 ? 'text-[#4EDEA3]/80' : 'text-[#FFB4AB]/80'
                            }`}
                          >
                            {s.spreadPts >= 0 ? '+' : ''}
                            {s.spreadPts.toFixed(dec)} pts
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}
