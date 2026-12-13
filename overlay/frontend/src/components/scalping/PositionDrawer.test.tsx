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

    // Orders tab renders status badges, timestamps, and Done/Cxl filter pills.
    fireEvent.click(screen.getByRole('button', { name: 'Orders (2)' }))
    expect(screen.getByText('COMPLETE')).toBeTruthy()
    expect(screen.getByText('CANCELLED')).toBeTruthy()
    expect(screen.getByText('10:05:12 · #ORD1')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Done (1)' }))
    expect(screen.queryByText('CANCELLED')).toBeNull()
    expect(screen.getByText('COMPLETE')).toBeTruthy()

    // Trades tab defaults to Summary showing Buy Avg and Sell Avg across positions, with Fills toggle.
    fireEvent.click(screen.getByRole('button', { name: 'Trades (2)' }))
    expect(screen.getByText('25700 PE')).toBeTruthy()
    expect(screen.getByText('₹90.00')).toBeTruthy()
    expect(screen.getByText('₹100.00')).toBeTruthy()
    expect(screen.getByText('+10.00 pts')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Fills (1)' }))
    expect(screen.getByText('10:05:12 · #ORD1')).toBeTruthy()
  })
})
