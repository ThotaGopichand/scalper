import type { PredefSLConfig } from '@/lib/scalpingSL'
import type { TickView } from '@/lib/scalpingTick'

interface QuoteDetailsProps {
  tick?: TickView
  quantity: number
  cfg: PredefSLConfig
}

/** Compact spread and estimated predefined SL rupee risk readout for Desktop execution bar. */
export function QuoteDetails({ tick, quantity, cfg }: QuoteDetailsProps) {
  const { bid, ask, ltp } = tick ?? {}
  const spread =
    bid && ask && bid > 0 && ask >= bid
      ? (ask - bid).toLocaleString('en-IN', { maximumFractionDigits: 4 })
      : null
  const loss =
    cfg.slOn && ltp ? Number(cfg.slValue) * (cfg.slUnit === 'PCT' ? ltp / 100 : 1) * quantity : 0
  const showLoss = Number.isFinite(loss) && loss > 0
  if (spread === null && !showLoss) return null
  return (
    <span className="font-mono text-[10px] tabular-nums text-[#86948A]">
      {spread !== null ? `Spr ${spread}` : ''}
      {spread !== null && showLoss ? ' · ' : ''}
      {showLoss ? `SL ≈ ₹${Math.round(loss).toLocaleString('en-IN')}` : ''}
    </span>
  )
}
