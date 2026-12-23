import { describe, expect, it } from 'vitest'
import type { SLState } from '@/hooks/useTrailingSL'
import type { ScalpingPositionRow, SelectedLeg } from '@/types/scalping'
import {
  buildPredefinedSLState,
  buildUpdatedSLFromDrag,
  clearLevelFromSL,
  formatSLBadge,
  inferPositionSpotBias,
  inferSpotBias,
  NO_SHORT_SL_SENTINEL,
  shortLegLabel,
  spotTriggerMeta,
  toPositionLine,
} from './scalpingSL'

const leg: SelectedLeg = {
  symbol: 'NIFTY15DEC2625800CE',
  exchange: 'NFO',
  optionType: 'CE',
  strike: 25800,
  lotsize: 65,
  tickSize: 0.05,
}

const longPos: ScalpingPositionRow = {
  symbol: 'NIFTY15DEC2625800CE',
  exchange: 'NFO',
  product: 'NRML',
  side: 'LONG',
  netQty: 130,
  avgPrice: 120,
  ltp: 130,
  unrealized: 1300,
  realized: 0,
  totalPnl: 1300,
}

const baseSL: SLState = {
  symbol: 'NIFTY15DEC2625800CE',
  exchange: 'NFO',
  product: 'NRML',
  side: 'BUY',
  entry: 120,
  quantity: 130,
  initialSl: 105,
  trailingEnabled: false,
  trailingStep: 0,
  highestPrice: 130,
  lowestPrice: 120,
  currentSl: 108,
  target: 155,
  active: true,
}

describe('scalpingSL helpers', () => {
  it('hides chart price lines when position is manually closed (netQty === 0 or undefined)', () => {
    expect(toPositionLine(undefined, baseSL, 0.05)).toBeNull()
    expect(toPositionLine({ ...longPos, netQty: 0 }, baseSL, 0.05)).toBeNull()
    expect(toPositionLine(longPos, baseSL, 0.05)).toEqual({
      entryPrice: 120,
      netQty: 130,
      sl: 108,
      target: 155,
      tickSize: 0.05,
    })
  })

  it('builds SL and Target updates cleanly when dragging from scratch or modifying', () => {
    const droppedSl = buildUpdatedSLFromDrag({
      leg,
      pos: longPos,
      existing: undefined,
      patch: { sl: 112.5 },
      ltp: 130,
    })
    expect(droppedSl).toMatchObject({
      side: 'BUY',
      initialSl: 112.5,
      currentSl: 112.5,
      target: 0,
      quantity: 130,
    })

    const droppedTpOnly = buildUpdatedSLFromDrag({
      leg,
      pos: { ...longPos, netQty: -65, side: 'SHORT' },
      existing: undefined,
      patch: { target: 98 },
      ltp: 115,
    })
    expect(droppedTpOnly.initialSl).toBe(NO_SHORT_SL_SENTINEL)
    expect(droppedTpOnly.target).toBe(98)
    expect(formatSLBadge(droppedTpOnly)).toBe('TP 98.0')
    expect(toPositionLine({ ...longPos, netQty: -65 }, droppedTpOnly)?.sl).toBeUndefined()
  })

  it('clears SL or Target independently, turns off trailing on SL clear, and deletes when neither remains', () => {
    const trailingSL: SLState = { ...baseSL, trailingEnabled: true, trailingStep: 3 }
    const clearedSl = clearLevelFromSL(trailingSL, 'sl')
    expect(clearedSl.action).toBe('update')
    if (clearedSl.action === 'update') {
      expect(clearedSl.next.currentSl).toBe(0)
      expect(clearedSl.next.target).toBe(155)
      expect(clearedSl.next.trailingEnabled).toBe(false)
      expect(clearedSl.next.trailingStep).toBe(0)
      expect(clearLevelFromSL(clearedSl.next, 'target')).toEqual({ action: 'delete' })
    }

    const draggedWider = buildUpdatedSLFromDrag({
      leg,
      pos: { ...longPos, ltp: 135 },
      existing: { ...baseSL, trailingEnabled: true, trailingStep: 3, highestPrice: 135 },
      patch: { sl: 115 },
      ltp: 135,
    })
    expect(draggedWider.highestPrice).toBe(135)
    expect(draggedWider.currentSl).toBe(115)

    const clearedTp = clearLevelFromSL(baseSL, 'target')
    expect(clearedTp.action).toBe('update')
    if (clearedTp.action === 'update') {
      expect(clearedTp.next.target).toBe(0)
      expect(clearLevelFromSL(clearedTp.next, 'sl')).toEqual({ action: 'delete' })
    }
  })

  it('maps Call vs Put open positions to directional Spot SL and Spot TP labels', () => {
    expect(inferSpotBias([])).toBe('neutral')
    expect(inferSpotBias([{ ...longPos, netQty: 0 }])).toBe('neutral')

    // Long Call -> bullish -> TP above spot, SL below spot
    expect(inferSpotBias([longPos])).toBe('bullish')
    expect(spotTriggerMeta('bullish').high.badge).toBe('TP')
    expect(spotTriggerMeta('bullish').low.badge).toBe('SL')

    // Long Put -> bearish -> SL above spot, TP below spot
    const longPut = { ...longPos, symbol: 'NIFTY15DEC2625800PE', netQty: 65 }
    expect(inferSpotBias([longPut])).toBe('bearish')
    expect(spotTriggerMeta('bearish').high.badge).toBe('SL')
    expect(spotTriggerMeta('bearish').low.badge).toBe('TP')

    // Short Put -> bullish; Long CE + Long PE -> neutral
    expect(inferSpotBias([{ ...longPut, netQty: -65 }])).toBe('bullish')
    expect(inferSpotBias([longPos, longPut])).toBe('neutral')
    expect(inferPositionSpotBias(longPos)).toBe('bullish')
    expect(inferPositionSpotBias(longPut)).toBe('bearish')
    expect(shortLegLabel('NIFTY15DEC2625800PE')).toBe('25800 PE')
  })

  it('builds predefined SL/Target with optional auto-trailing step', () => {
    const withTrail = buildPredefinedSLState({
      leg,
      action: 'BUY',
      quantity: 65,
      product: 'NRML',
      ltp: 120,
      cfg: {
        slOn: true,
        slValue: '15',
        slUnit: 'PTS',
        tgtOn: true,
        tgtValue: '25',
        tgtUnit: 'PCT',
        trailStep: '5',
      },
    })
    expect(withTrail).toMatchObject({
      initialSl: 105,
      currentSl: 105,
      target: 150,
      trailingEnabled: true,
      trailingStep: 5,
    })

    const noTrail = buildPredefinedSLState({
      leg,
      action: 'BUY',
      quantity: 65,
      product: 'NRML',
      ltp: 100,
      cfg: {
        slOn: true,
        slValue: '10',
        slUnit: 'PTS',
        tgtOn: false,
        tgtValue: '',
        tgtUnit: 'PTS',
        trailStep: '0',
      },
    })
    expect(noTrail).toMatchObject({
      initialSl: 90,
      target: 0,
      trailingEnabled: false,
      trailingStep: 0,
    })

    const clamped = buildPredefinedSLState({
      leg,
      action: 'BUY',
      quantity: 65,
      product: 'NRML',
      ltp: 15,
      cfg: {
        slOn: true,
        slValue: '30',
        slUnit: 'PTS',
        tgtOn: false,
        tgtValue: '',
        tgtUnit: 'PTS',
        trailStep: '2',
      },
    })
    expect(clamped?.initialSl).toBe(0.05)
    expect(clamped?.currentSl).toBe(0.05)
  })
})
