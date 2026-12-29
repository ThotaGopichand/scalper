import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type NetMtmSummary,
  type BrokerageRate,
  computeScalpingCharges,
} from '@/lib/scalpingCharges'
import { buildTradeSessions, computeSessionScorecard } from '@/lib/scalpingBooks'
import { formatJournalDateLabel, istDateString } from '@/lib/scalpingJournal'
import type { JournalDay, JournalListResponse, JournalSavePayload } from '@/types/scalping'
import { DailyJournal } from './DailyJournal'

function formatInrSigned(value: number): string {
  const sign = value >= 0 ? '+' : '−'
  return `${sign}₹${Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

const fills = [
  {
    orderid: 'B1',
    symbol: 'NIFTY15DEC2625700PE',
    exchange: 'NFO',
    product: 'NRML',
    action: 'BUY',
    quantity: 65,
    average_price: 90,
    timestamp: '15-Dec-2026 09:20:00',
  },
  {
    orderid: 'S1',
    symbol: 'NIFTY15DEC2625700PE',
    exchange: 'NFO',
    product: 'NRML',
    action: 'SELL',
    quantity: 65,
    average_price: 100,
    timestamp: '15-Dec-2026 09:30:00',
  },
]

function makeProps(overrides: { rate?: BrokerageRate; gross?: number } = {}) {
  const rate = overrides.rate ?? 20
  const gross = overrides.gross ?? 650
  const charges = computeScalpingCharges(fills, rate)
  const netMtm: NetMtmSummary = {
    status: 'estimated',
    grossMtm: gross,
    charges,
    netMtm: gross - charges.totalCharges,
  }
  const tradeSessions = buildTradeSessions(fills, [], { brokeragePerOrder: rate })
  const scorecard = computeSessionScorecard(tradeSessions)
  return { netMtm, tradeSessions, scorecard }
}

function okList(days: JournalDay[]): JournalListResponse {
  return { status: 'success', data: days }
}

function echoSave(payload: JournalSavePayload) {
  return Promise.resolve({
    status: 'success',
    data: {
      date: payload.date,
      mode: 'live',
      notes: payload.notes ?? '',
      snapshot: payload.snapshot ?? null,
      updated_at: null,
    } satisfies JournalDay,
  })
}

describe('DailyJournal', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it("shows today's net summary and autosaves the snapshot + notes", async () => {
    const props = makeProps()
    const loadDays = vi.fn().mockResolvedValue(okList([]))
    const saveDay = vi.fn(echoSave)

    render(
      <DailyJournal
        {...props}
        appMode="live"
        brokerName="kotak"
        loadDays={loadDays}
        saveDay={saveDay}
        autosaveDelayMs={10}
      />
    )

    // Header + today's date label + net-based headline.
    expect(await screen.findByText('Daily Journal')).toBeTruthy()
    expect(screen.getByText(formatJournalDateLabel(istDateString()))).toBeTruthy()
    expect(screen.getByText('Net P&L (est.)')).toBeTruthy()
    // Net P&L big number: gross minus estimated charges (appears in the chip,
    // the summary headline, and the trade timeline).
    const expectedNet =
      props.netMtm.status === 'estimated' ? props.netMtm.netMtm : Number.NaN
    expect(screen.getAllByText(formatInrSigned(expectedNet)).length).toBeGreaterThan(0)

    // Snapshot + (empty) notes autosave fires for today once loaded.
    await waitFor(() => expect(saveDay).toHaveBeenCalled())
    const first = saveDay.mock.calls[0][0] as JournalSavePayload
    expect(first.date).toBe(istDateString())
    expect(first.notes).toBe('')
    expect(first.snapshot).toMatchObject({
      version: 1,
      grossMtm: 650,
      closedTrades: 1,
      wins: 1,
      losses: 0,
      scorecardBasis: 'net',
    })

    // Typing notes triggers a follow-up save with the new notes.
    fireEvent.change(screen.getByLabelText('Journal notes'), {
      target: { value: 'kept stops tight' },
    })
    await waitFor(() =>
      expect(saveDay).toHaveBeenCalledWith(
        expect.objectContaining({ date: istDateString(), notes: 'kept stops tight' })
      )
    )
  })

  it('lists saved past days, reopens one with its snapshot, and saves notes without clobbering', async () => {
    const props = makeProps()
    const pastDay: JournalDay = {
      date: '2026-12-24',
      mode: 'live',
      notes: 'choppy open',
      snapshot: {
        version: 1,
        grossMtm: -312,
        netMtm: -360.5,
        chargesTotal: 48.5,
        charges: {
          executedOrders: 4,
          brokerage: 80,
          stt: 2,
          exchangeAndSebi: 1.4,
          stampDuty: 0,
          gst: 14.7,
          totalCharges: 48.5,
          brokeragePerOrder: 20,
        },
        closedTrades: 2,
        wins: 0,
        losses: 2,
        winRatePct: 0,
        bestTradePnl: -120.25,
        worstTradePnl: -240.25,
        scorecardBasis: 'net',
        openTrades: 0,
        totalTrades: 2,
      },
      updated_at: '2026-12-24T15:45:00',
    }
    const loadDays = vi.fn().mockResolvedValue(okList([pastDay]))
    const saveDay = vi.fn(echoSave)

    render(
      <DailyJournal
        {...props}
        appMode="live"
        loadDays={loadDays}
        saveDay={saveDay}
        autosaveDelayMs={10}
      />
    )

    // Past day chip appears next to Today and opens its saved snapshot.
    fireEvent.click(await screen.findByRole('button', { name: /24 Dec/ }))
    expect(await screen.findByText('Thu, 24 Dec 2026')).toBeTruthy()
    expect(screen.getByText('Net P&L (est.)')).toBeTruthy()
    expect(screen.getAllByText('−₹360.50').length).toBeGreaterThan(0)
    expect(screen.getByText('0W/2L')).toBeTruthy()
    expect(screen.getByText('Saved snapshot')).toBeTruthy()

    // Notes editor is prefilled from the server and editable.
    const notesBox = screen.getByLabelText('Journal notes') as HTMLTextAreaElement
    expect(notesBox.value).toBe('choppy open')
    fireEvent.change(notesBox, { target: { value: 'choppy open, revised' } })

    // Saving a past day sends notes only — never a snapshot override.
    await waitFor(() =>
      expect(saveDay).toHaveBeenCalledWith(
        expect.objectContaining({ date: '2026-12-24', notes: 'choppy open, revised' })
      )
    )
    const pastCall = saveDay.mock.calls
      .map((c) => c[0] as JournalSavePayload)
      .find((p) => p.date === '2026-12-24')
    expect(pastCall?.snapshot).toBeUndefined()
  })

  it('shows a retryable error state when history cannot be loaded and never saves', async () => {
    const props = makeProps()
    const loadDays = vi.fn().mockRejectedValue(new Error('network'))
    const saveDay = vi.fn(echoSave)

    render(
      <DailyJournal
        {...props}
        appMode="live"
        loadDays={loadDays}
        saveDay={saveDay}
        autosaveDelayMs={10}
      />
    )

    expect(await screen.findByText('Could not load journal history.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
    // No notes editor while the load failed, and the failed load must not
    // trigger any autosave (server data is sacred).
    expect(screen.queryByLabelText('Journal notes')).toBeNull()
    await waitFor(() => expect(loadDays).toHaveBeenCalledTimes(1))
    expect(saveDay).not.toHaveBeenCalled()
  })
})
