import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ChargesBreakdown, NetMtmSummary } from '@/lib/scalpingCharges'
import { NetMtmBadge } from './NetMtmBadge'

const charges: ChargesBreakdown = {
  executedOrders: 2,
  buyTurnover: 6500,
  sellTurnover: 7800,
  totalTurnover: 14300,
  brokeragePerOrder: 20,
  brokerage: 40,
  stt: 23,
  exchangeAndSebi: 3.5,
  stampDuty: 1,
  gst: 7.8,
  totalCharges: 65.21,
}

describe('NetMtmBadge desktop top-bar display', () => {
  it('labels the estimated net MTM separately from gross MTM and charges', () => {
    const summary: NetMtmSummary = {
      status: 'estimated',
      grossMtm: 1300,
      charges,
      netMtm: 1234.79,
    }
    render(<NetMtmBadge netMtm={summary} brokerageRate={20} />)

    expect(screen.getByText('Net MTM (est.)')).toBeTruthy()
    expect(screen.getByText('+₹1,234.79')).toBeTruthy()
    expect(
      screen.getByTitle(
        'Gross MTM +₹1,300.00 minus estimated charges ₹65.21 (₹20/order assumed)'
      )
    ).toBeTruthy()
  })

  it('shows a labeled gross MTM when net MTM is unavailable but gross is trustworthy', () => {
    const summary: NetMtmSummary = {
      status: 'unavailable',
      grossMtm: 1300,
      charges: null,
      netMtm: null,
      reason: 'incomplete-position-fills',
    }
    render(<NetMtmBadge netMtm={summary} brokerageRate={20} />)

    expect(screen.getByText('Gross MTM (net unavailable)')).toBeTruthy()
    expect(screen.getByText('+₹1,300.00')).toBeTruthy()
    expect(screen.queryByText(/Net MTM \(est\.\)/)).toBeNull()
    expect(
      screen.getByTitle(/open or carried-forward positions are missing matching fills/)
    ).toBeTruthy()
  })

  it('never shows a numeric MTM when the source data is unavailable', () => {
    const summary: NetMtmSummary = {
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'sources-unavailable',
    }
    render(<NetMtmBadge netMtm={summary} brokerageRate={20} />)

    expect(screen.getByText('MTM unavailable')).toBeTruthy()
    expect(screen.getByText('—')).toBeTruthy()
    expect(screen.queryByText(/₹/)).toBeNull()
    expect(screen.getByTitle(/still loading or unavailable/)).toBeTruthy()
  })
})
