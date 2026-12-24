import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ScalpingPositionRow } from '@/types/scalping'
import { normalizeOrderCategory, PositionDrawer, parseContractLabel } from './PositionDrawer'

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

describe('PositionDrawer formatting and tabs', () => {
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
        mtm={2600}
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
        mtm={1950}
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
        mtm={1950}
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
        mtm={2600}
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

    fireEvent.click(screen.getByRole('button', { name: 'Exit 50%' }))
    expect(onCloseHalf).toHaveBeenCalledWith(openCeRow)

    fireEvent.click(screen.getByRole('button', { name: 'Trades (2)' }))
    const scorecard = screen.getByLabelText('Session Scorecard')
    expect(scorecard.textContent).toContain('1W/0L')
    expect(scorecard.textContent).toContain('100%')
  })

  it('renders Capital & Charges tab with margin left, max lots affordable, and 0/20 brokerage toggle', () => {
    const onRefreshFunds = vi.fn()
    render(
      <PositionDrawer
        open
        onClose={vi.fn()}
        positionRows={[openCeRow]}
        orders={[]}
        trades={[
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
        ]}
        mtm={1300}
        brokerName="zerodha"
        funds={{
          availablecash: 45000,
          utiliseddebits: 15000,
          collateral: 0,
          openingCapital: 60000,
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

    fireEvent.click(screen.getByRole('button', { name: 'Capital' }))
    expect(onRefreshFunds).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Used (25%)')).toBeTruthy()
    expect(screen.getByText('4L (260 qty)')).toBeTruthy()
    expect(screen.getByText('Brokerage (2 orders × ₹20)')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '₹0' }))
    expect(screen.getByText('Brokerage (2 orders × ₹0)')).toBeTruthy()
  })
})
