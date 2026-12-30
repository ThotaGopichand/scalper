import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The Journal tab fetches saved days through scalpingApi; keep the drawer
// tests offline with a hermetic stub (only DailyJournal uses it here).
vi.mock('@/api/scalping', () => ({
  scalpingApi: {
    getJournal: vi.fn().mockResolvedValue({ status: 'success', data: [] }),
    saveJournal: vi.fn().mockResolvedValue({ status: 'success', data: null }),
  },
}))
import {
  BROKERAGE_RATE_CHANGE_EVENT,
  type BrokerageRate,
  type ChargeTradeFill,
  type ChargesBreakdown,
  computeScalpingCharges,
  type NetMtmSummary,
  type NetMtmUnavailableReason,
  brokerageStorageKey,
} from '@/lib/scalpingCharges'
import type { ScalpingPositionRow } from '@/types/scalping'
import {
  type DrawerTradeRow,
  normalizeOrderCategory,
  PositionDrawer,
  parseContractLabel,
} from './PositionDrawer'

const openCeRow: ScalpingPositionRow = {
  symbol: 'NIFTY15DEC2625800CE',
  exchange: 'NFO',
  product: 'NRML',
  side: 'BUY',
  netQty: 130,
  ltp: 135,
  sl: 112,
  target: 165,
  trailingStep: null,
  realizedPnl: 0,
  unrealizedPnl: 1950,
  totalPnl: 1950,
  avgPrice: 120,
  buyQty: 130,
  buyAvg: 120,
  sellQty: 0,
  sellAvg: 0,
}

const closedPeRow: ScalpingPositionRow = {
  symbol: 'NIFTY15DEC2625700PE',
  exchange: 'NFO',
  product: 'NRML',
  side: '-',
  netQty: 0,
  ltp: 95,
  sl: null,
  target: null,
  trailingStep: null,
  realizedPnl: 650,
  unrealizedPnl: 0,
  totalPnl: 650,
  avgPrice: 0,
  buyQty: 65,
  buyAvg: 90,
  sellQty: 65,
  sellAvg: 100,
}

const matchedCeRow: ScalpingPositionRow = {
  symbol: 'NIFTY15DEC2625800CE',
  exchange: 'NFO',
  product: 'NRML',
  side: '-',
  netQty: 0,
  ltp: 120,
  sl: null,
  target: null,
  trailingStep: null,
  realizedPnl: 1300,
  unrealizedPnl: 0,
  totalPnl: 1300,
  avgPrice: 0,
  buyQty: 65,
  buyAvg: 100,
  sellQty: 65,
  sellAvg: 120,
}

const zeroCharges = (): ChargesBreakdown => ({
  executedOrders: 0,
  buyTurnover: 0,
  sellTurnover: 0,
  totalTurnover: 0,
  brokeragePerOrder: 0,
  brokerage: 0,
  stt: 0,
  exchangeAndSebi: 0,
  stampDuty: 0,
  gst: 0,
  totalCharges: 0,
})

const estimated = (grossMtm: number, totalCharges = 0): NetMtmSummary => ({
  status: 'estimated',
  grossMtm,
  charges: { ...zeroCharges(), totalCharges },
  netMtm: grossMtm - totalCharges,
})

const estimatedFromTrades = (
  grossMtm: number,
  trades: readonly ChargeTradeFill[],
  rate: BrokerageRate
): NetMtmSummary => {
  const charges = computeScalpingCharges(trades, rate)
  return {
    status: 'estimated',
    grossMtm,
    charges,
    netMtm: grossMtm - charges.totalCharges,
  }
}

const unavailable = (
  reason: NetMtmUnavailableReason,
  grossMtm: number | null = null
): NetMtmSummary => ({
  status: 'unavailable',
  grossMtm,
  charges: null,
  netMtm: null,
  reason,
})

describe('PositionDrawer formatting and tabs', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('parses option strike/side labels and normalizes order categories', () => {
    expect(parseContractLabel('NIFTY15DEC2625800CE')).toEqual({
      kind: 'CE',
      display: '25800 CE',
      subtitle: 'NIFTY 15DEC26',
    })
    expect(parseContractLabel('SENSEX12DEC2681500PE')).toEqual({
      kind: 'PE',
      display: '81500 PE',
      subtitle: 'SENSEX 12DEC26',
    })
    expect(parseContractLabel('RELIANCE')).toEqual({
      kind: 'OTHER',
      display: 'RELIANCE',
      subtitle: '',
    })

    expect(normalizeOrderCategory('complete')).toBe('complete')
    expect(normalizeOrderCategory('CANCELLED')).toBe('cancelled')
    expect(normalizeOrderCategory('rejected')).toBe('rejected')
    expect(normalizeOrderCategory('trigger pending')).toBe('open')
  })

  it('keeps Positions limited to open rows and switches closed summary into Trades Summary/Fills', () => {
    render(
      <PositionDrawer
        open
        onClose={vi.fn()}
        positionRows={[openCeRow, closedPeRow]}
        orders={[
          {
            orderid: 'ORD1',
            symbol: 'NIFTY15DEC2625800CE',
            action: 'BUY',
            quantity: 130,
            pricetype: 'MARKET',
            order_status: 'complete',
            timestamp: '2026-12-11 10:05:12',
          },
          {
            orderid: 'ORD2',
            symbol: 'NIFTY15DEC2625700PE',
            action: 'SELL',
            quantity: 65,
            pricetype: 'MARKET',
            order_status: 'cancelled',
            timestamp: '2026-12-11 10:07:45',
          },
        ]}
        trades={[
          {
            orderid: 'ORD1',
            symbol: 'NIFTY15DEC2625800CE',
            action: 'BUY',
            quantity: 130,
            average_price: 120,
            exchange: 'NFO',
            timestamp: '2026-12-11 10:05:12',
          },
        ]}
        netMtm={estimated(2600)}
        onCloseRow={vi.fn()}
        onEditSL={vi.fn()}
        onCancelAll={vi.fn()}
        onCloseAll={vi.fn()}
      />
    )

    // Positions tab shows only the open CE row, not the closed PE row.
    expect(screen.getByRole('button', { name: 'Positions (1)' })).toBeTruthy()
    expect(screen.getByText('25800 CE')).toBeTruthy()
    expect(screen.queryByText('25700 PE')).toBeNull()

    // Orders tab sorts newest-first and renders status badges, timestamps, and Done/Cxl filter pills.
    fireEvent.click(screen.getByRole('button', { name: 'Orders (2)' }))
    expect(screen.getByText('COMPLETE')).toBeTruthy()
    expect(screen.getByText('CANCELLED')).toBeTruthy()
    expect(screen.getByText('10:05:12 · #ORD1')).toBeTruthy()
    expect(screen.getByText('10:07:45 · #ORD2')).toBeTruthy()
    const orderArticles = screen.getAllByRole('article')
    expect(orderArticles[0].textContent).toContain('#ORD2')
    expect(orderArticles[1].textContent).toContain('#ORD1')
    fireEvent.click(screen.getByRole('button', { name: 'Done (1)' }))
    expect(screen.queryByText('CANCELLED')).toBeNull()
    expect(screen.getByText('COMPLETE')).toBeTruthy()

    // Trades tab defaults to per-trade view (showing open/reconstructed sessions + fallback carryforward row).
    fireEvent.click(screen.getByRole('button', { name: 'Trades (1)' }))
    expect(screen.getByText('25800 CE')).toBeTruthy()
    expect(screen.getByText('#1')).toBeTruthy()

    // Summary subview shows contract aggregate Buy Avg / Sell Avg including closed rows.
    fireEvent.click(screen.getByRole('button', { name: 'Summary (2)' }))
    expect(screen.getByText('25700 PE')).toBeTruthy()
    expect(screen.getByText('₹90.00')).toBeTruthy()
    expect(screen.getByText('₹100.00')).toBeTruthy()
    expect(screen.getByText('+10.00 pts')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Fills (1)' }))
    expect(screen.getByText('10:05:12 · #ORD1')).toBeTruthy()
  })

  it('displays 3 separate trades on the same strike instead of a single aggregate row', () => {
    const aggRow: ScalpingPositionRow = {
      symbol: 'NIFTY15DEC2625900CE',
      exchange: 'NFO',
      product: 'NRML',
      side: '-',
      netQty: 0,
      ltp: 150,
      sl: null,
      target: null,
      trailingStep: null,
      realizedPnl: 1950,
      unrealizedPnl: 0,
      totalPnl: 1950,
      avgPrice: 0,
      buyQty: 195,
      buyAvg: 110,
      sellQty: 195,
      sellAvg: 120,
    }

    render(
      <PositionDrawer
        open
        onClose={vi.fn()}
        positionRows={[aggRow]}
        orders={[]}
        trades={[
          {
            orderid: 'T4',
            symbol: 'NIFTY15DEC2625900CE',
            exchange: 'NFO',
            product: 'NRML',
            action: 'SELL',
            quantity: 65,
            average_price: 118,
            timestamp: '15-Dec-2026 10:15:00',
          },
          {
            orderid: 'T1',
            symbol: 'NIFTY15DEC2625900CE',
            exchange: 'NFO',
            product: 'NRML',
            action: 'BUY',
            quantity: 65,
            average_price: 95,
            timestamp: '15-Dec-2026 09:20:00',
          },
          {
            orderid: 'T5',
            symbol: 'NIFTY15DEC2625900CE',
            exchange: 'NFO',
            product: 'NRML',
            action: 'BUY',
            quantity: 65,
            average_price: 125,
            timestamp: '15-Dec-2026 11:00:00',
          },
          {
            orderid: 'T3',
            symbol: 'NIFTY15DEC2625900CE',
            exchange: 'NFO',
            product: 'NRML',
            action: 'BUY',
            quantity: 65,
            average_price: 110,
            timestamp: '15-Dec-2026 10:05:00',
          },
          {
            orderid: 'T2',
            symbol: 'NIFTY15DEC2625900CE',
            exchange: 'NFO',
            product: 'NRML',
            action: 'SELL',
            quantity: 65,
            average_price: 112,
            timestamp: '15-Dec-2026 09:30:00',
          },
          {
            orderid: 'T6',
            symbol: 'NIFTY15DEC2625900CE',
            exchange: 'NFO',
            product: 'NRML',
            action: 'SELL',
            quantity: 65,
            average_price: 130,
            timestamp: '15-Dec-2026 11:10:00',
          },
        ]}
        netMtm={estimated(1950)}
        onCloseRow={vi.fn()}
        onEditSL={vi.fn()}
        onCancelAll={vi.fn()}
        onCloseAll={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Trades (3)' }))
    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(3)
    expect(cards[0].textContent).toContain('#3')
    expect(cards[0].textContent).toContain('₹125.00')
    expect(cards[0].textContent).toContain('₹130.00')
    expect(cards[1].textContent).toContain('#2')
    expect(cards[1].textContent).toContain('₹110.00')
    expect(cards[1].textContent).toContain('₹118.00')
    expect(cards[2].textContent).toContain('#1')
    expect(cards[2].textContent).toContain('₹95.00')
    expect(cards[2].textContent).toContain('₹112.00')
  })

  it('disables Square Off and Exit All buttons while exits are in flight to prevent double-selling', () => {
    const onCloseRow = vi.fn()
    const onCloseAll = vi.fn()
    render(
      <PositionDrawer
        open
        onClose={vi.fn()}
        positionRows={[openCeRow]}
        orders={[]}
        trades={[]}
        netMtm={estimated(1950)}
        onCloseRow={onCloseRow}
        onEditSL={vi.fn()}
        onCancelAll={vi.fn()}
        onCloseAll={onCloseAll}
        closingKeys={new Set(['NFO:NIFTY15DEC2625800CE:NRML'])}
      />
    )

    const closingBtn = screen.getByRole('button', { name: 'Closing...' }) as HTMLButtonElement
    expect(closingBtn.disabled).toBe(true)
    fireEvent.click(closingBtn)
    expect(onCloseRow).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'OI' })).toBeNull()
  })

  it('supports Exit 50%, Breakeven SL, and renders Session Scorecard in Trades tab', () => {
    const onCloseHalf = vi.fn()
    const onBreakevenSL = vi.fn()
    render(
      <PositionDrawer
        open
        onClose={vi.fn()}
        positionRows={[openCeRow, closedPeRow]}
        orders={[]}
        trades={[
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
        ]}
        netMtm={estimated(2600)}
        onCloseRow={vi.fn()}
        onCloseHalf={onCloseHalf}
        onBreakevenSL={onBreakevenSL}
        lotSizeForRow={() => 65}
        onEditSL={vi.fn()}
        onCancelAll={vi.fn()}
        onCloseAll={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'BE' }))
    expect(onBreakevenSL).toHaveBeenCalledWith(openCeRow)

    fireEvent.click(screen.getByRole('button', { name: 'Exit 1 of 2 lots' }))
    expect(onCloseHalf).toHaveBeenCalledWith(openCeRow)

    fireEvent.click(screen.getByRole('button', { name: 'Trades (2)' }))
    const scorecard = screen.getByLabelText('Session Scorecard')
    expect(scorecard.textContent).toContain('1W/0L')
    expect(scorecard.textContent).toContain('100%')
    // Scorecard is judged on NET P&L: gross +₹650.00 minus ₹62.39 estimated
    // charges (2 orders × ₹20 brokerage + statutory) = +₹587.61.
    expect(scorecard.textContent).toContain('Net P&L (est.)')
    expect(scorecard.textContent).toContain('+₹587.61')
    expect(scorecard.textContent).not.toContain('Gross')
  })

  it('opens the Journal tab with today net P&L summary and notes', async () => {
    const trades: DrawerTradeRow[] = [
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

    render(
      <PositionDrawer
        open
        onClose={vi.fn()}
        positionRows={[closedPeRow]}
        orders={[]}
        trades={trades}
        netMtm={estimatedFromTrades(650, trades, 20)}
        brokerName="journal-test-broker"
        onCloseRow={vi.fn()}
        onEditSL={vi.fn()}
        onCancelAll={vi.fn()}
        onCloseAll={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Journal' }))
    expect(await screen.findByRole('dialog', { name: 'Trading journal' })).toBeTruthy()
    expect(await screen.findByText('Gross P&L')).toBeTruthy()
    expect(screen.getByText('Net P&L (est.)')).toBeTruthy()
    expect(screen.getAllByText('+₹587.61').length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Session notes')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Trend' }))
    expect(screen.getByRole('button', { name: 'Cumulative' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    expect(screen.getByRole('searchbox', { name: 'Search journal' })).toBeTruthy()
  })

  it('renders Capital & Charges tab with margin left, max lots affordable, and 0/20 brokerage toggle', () => {
    const onRefreshFunds = vi.fn()
    const onBrokerageRateChange = vi.fn()
    const trades: DrawerTradeRow[] = [
      {
        orderid: 'B1',
        symbol: 'NIFTY15DEC2625800CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 100,
      },
      {
        orderid: 'S1',
        symbol: 'NIFTY15DEC2625800CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'SELL',
        quantity: 65,
        average_price: 120,
      },
    ]

    function CapitalHarness() {
      const [rate, setRate] = useState<BrokerageRate>(20)
      return (
        <PositionDrawer
          open
          onClose={vi.fn()}
          positionRows={[matchedCeRow]}
          orders={[]}
          trades={trades}
          netMtm={estimatedFromTrades(1300, trades, rate)}
          brokerName="estimate-test-broker"
          onBrokerageRateChange={(next) => {
            onBrokerageRateChange(next)
            setRate(next)
          }}
          funds={{
            availablecash: 45000,
            utiliseddebits: 15000,
            collateral: 0,
          }}
          onRefreshFunds={onRefreshFunds}
          capitalBuyLegs={[
            {
              label: '25800 CE',
              side: 'CE',
              symbol: 'NIFTY15DEC2625800CE',
              exchange: 'NFO',
              ltp: 150,
              lotsize: 65,
              selectedUnits: 2,
            },
          ]}
          onCloseRow={vi.fn()}
          onEditSL={vi.fn()}
          onCancelAll={vi.fn()}
          onCloseAll={vi.fn()}
        />
      )
    }

    render(<CapitalHarness />)
    fireEvent.click(screen.getByRole('button', { name: 'Capital' }))
    expect(onRefreshFunds).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Used (25%)')).toBeTruthy()
    expect(screen.getByText('4L (260 qty)')).toBeTruthy()
    expect(screen.getByText('Est. Net MTM')).toBeTruthy()
    expect(screen.getAllByText('+₹1,234.79').length).toBeGreaterThan(0)
    expect(screen.getByText('Brokerage (2 orders × ₹20)')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '₹0' }))
    expect(onBrokerageRateChange).toHaveBeenCalledWith(0)
    expect(window.localStorage.getItem(brokerageStorageKey('estimate-test-broker'))).toBe('0')
    expect(screen.getByText('Brokerage (2 orders × ₹0)')).toBeTruthy()
    expect(screen.getAllByText('+₹1,281.99').length).toBeGreaterThan(0)
  })

  it('labels estimated net MTM and gross R/U components before charges', () => {
    const trades: DrawerTradeRow[] = [
      {
        orderid: 'B1',
        symbol: 'NIFTY15DEC2625800CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 100,
      },
      {
        orderid: 'S1',
        symbol: 'NIFTY15DEC2625800CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'SELL',
        quantity: 65,
        average_price: 120,
      },
    ]

    render(
      <PositionDrawer
        open
        onClose={vi.fn()}
        positionRows={[matchedCeRow]}
        orders={[]}
        trades={trades}
        netMtm={estimatedFromTrades(1300, trades, 20)}
        brokerName="estimate-test-broker"
        onCloseRow={vi.fn()}
        onEditSL={vi.fn()}
        onCancelAll={vi.fn()}
        onCloseAll={vi.fn()}
      />
    )

    expect(screen.getByText(/Net MTM \(est\.\)/)).toBeTruthy()
    expect(screen.getByText('+₹1,234.79')).toBeTruthy()
    expect(screen.getByText(/Gross R \+₹1,300\.00/)).toBeTruthy()
    expect(screen.getByText(/Gross U \+₹0\.00/)).toBeTruthy()
  })

  it('shows only labeled gross MTM when carried-forward fills are missing', () => {
    render(
      <PositionDrawer
        open
        onClose={vi.fn()}
        positionRows={[openCeRow]}
        orders={[]}
        trades={[]}
        netMtm={unavailable('incomplete-position-fills', 1950)}
        brokerName="incomplete-test-broker"
        onCloseRow={vi.fn()}
        onEditSL={vi.fn()}
        onCancelAll={vi.fn()}
        onCloseAll={vi.fn()}
      />
    )

    expect(screen.getByText(/Gross MTM \(net unavailable\):/)).toBeTruthy()
    expect(screen.getAllByText('+₹1,950.00').length).toBeGreaterThan(0)
    expect(screen.queryByText('+₹1,300.00')).toBeNull()
    expect(screen.queryByText(/Net MTM \(est\.\)/)).toBeNull()
    expect(screen.getByText(/Gross R \+₹0\.00/)).toBeTruthy()
    expect(screen.getByText(/Gross U \+₹1,950\.00/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Capital' }))
    expect(screen.getByText('Net MTM')).toBeTruthy()
    expect(screen.getByText('Charges (unavailable)')).toBeTruthy()
    expect(screen.queryByText('Est. Net MTM')).toBeNull()
    expect(
      screen.getByText(
        /Net MTM unavailable — today’s buys minus sells do not match the position quantities/
      )
    ).toBeTruthy()
  })

  it('shows an explicit unavailable state without gross or net when book sources are not ready', () => {
    render(
      <PositionDrawer
        open
        onClose={vi.fn()}
        positionRows={[openCeRow]}
        orders={[]}
        trades={[]}
        netMtm={unavailable('sources-unavailable')}
        brokerName="unavailable-test-broker"
        onCloseRow={vi.fn()}
        onEditSL={vi.fn()}
        onCancelAll={vi.fn()}
        onCloseAll={vi.fn()}
      />
    )

    expect(screen.getByText(/MTM unavailable:/)).toBeTruthy()
    expect(screen.queryByText(/Gross MTM \(net unavailable\)/)).toBeNull()
    expect(screen.queryByText(/Net MTM \(est\.\)/)).toBeNull()
    expect(screen.queryByText(/Gross R/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Capital' }))
    expect(screen.getByText('Gross MTM (unavailable)')).toBeTruthy()
    expect(screen.getByText('Charges (unavailable)')).toBeTruthy()
    expect(screen.queryByText('Est. Net MTM')).toBeNull()
    expect(screen.getByText(/still loading or unavailable/)).toBeTruthy()
  })

  it('synchronizes brokerage rate changes from storage and same-window events while open', () => {
    const brokerName = 'sync-test-broker'
    const trades: DrawerTradeRow[] = [
      {
        orderid: 'B1',
        symbol: 'NIFTY15DEC2625800CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 100,
      },
    ]

    render(
      <PositionDrawer
        open
        onClose={vi.fn()}
        positionRows={[matchedCeRow]}
        orders={[]}
        trades={trades}
        netMtm={estimatedFromTrades(1300, trades, 20)}
        brokerName={brokerName}
        onCloseRow={vi.fn()}
        onEditSL={vi.fn()}
        onCancelAll={vi.fn()}
        onCloseAll={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Capital' }))
    expect(screen.getByRole('button', { name: '₹20' }).getAttribute('aria-pressed')).toBe('true')

    const key = brokerageStorageKey(brokerName)
    act(() => {
      const event = new Event('storage')
      Object.defineProperty(event, 'key', { value: key })
      Object.defineProperty(event, 'newValue', { value: '0' })
      window.dispatchEvent(event)
    })
    expect(screen.getByRole('button', { name: '₹0' }).getAttribute('aria-pressed')).toBe('true')

    act(() => {
      window.dispatchEvent(
        new CustomEvent(BROKERAGE_RATE_CHANGE_EVENT, {
          detail: { key, rate: 20 },
        })
      )
    })
    expect(screen.getByRole('button', { name: '₹20' }).getAttribute('aria-pressed')).toBe('true')
  })
})

it('shows outside account positions without attaching Scalper exits to them', () => {
  const props = {
    open: true,
    onClose: vi.fn(),
    positionRows: [],
    orders: [],
    trades: [],
    netMtm: estimated(0),
    appMode: 'analyzer',
    brokerName: 'demo',
    funds: { availablecash: 100, utiliseddebits: 500, collateral: 0 },
    onCloseRow: vi.fn(),
    onEditSL: vi.fn(),
    onCancelAll: vi.fn(),
    onCloseAll: vi.fn(),
  }
  const view = render(
    <PositionDrawer
      {...props}
      outsidePositions={[{ symbol: 'EXAMPLECE', exchange: 'NFO', product: 'NRML', quantity: 65 }]}
    />
  )
  expect(screen.getByText(/1 open in account/)).toBeTruthy()
  expect(screen.getByText(/EXAMPLECE/)).toBeTruthy()
  expect(screen.queryByText('No open positions')).toBeNull()
  expect(screen.queryByText('Square Off')).toBeNull()
  fireEvent.click(screen.getByText('Capital'))
  expect(screen.getByText('SANDBOX')).toBeTruthy()
  expect(screen.getByText(/EXAMPLECE/)).toBeTruthy()
  view.rerender(<PositionDrawer {...props} />)
  expect(screen.getByText(/Margin is still reserved/)).toBeTruthy()
})
