import {
  type BrokerageRate,
  NET_MTM_UNAVAILABLE_REASON_TEXT,
  type NetMtmSummary,
} from '@/lib/scalpingCharges'

function formatInrSigned(value: number): string {
  const sign = value >= 0 ? '+' : '−'
  return `${sign}₹${Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function formatInrUnsigned(value: number): string {
  return `₹${Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export interface NetMtmBadgeProps {
  netMtm: NetMtmSummary
  partialNet?: import('@/lib/scalpingMtm').BuildScalpingDisplayResult['partialNet']
  brokerageRate: BrokerageRate
}

/**
 * Desktop top-bar net MTM readout. Unavailable results never display a net
 * number; if gross MTM is still trustworthy it is explicitly labeled gross.
 */
export function NetMtmBadge({ netMtm, brokerageRate, partialNet }: NetMtmBadgeProps) {
  if (netMtm.status === 'estimated') {
    const title = `Gross MTM ${formatInrSigned(netMtm.grossMtm)} minus estimated charges ${formatInrUnsigned(netMtm.charges.totalCharges)} (₹${brokerageRate}/order assumed)`
    return (
      <>
        <span className="text-[10px] font-semibold text-[#86948A]" title={title}>
          Net MTM (est.)
        </span>
        <span
          className={`text-sm font-bold tabular-nums ${
            netMtm.netMtm >= 0 ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
          }`}
        >
          {formatInrSigned(netMtm.netMtm)}
        </span>
      </>
    )
  }

  const reasonText = NET_MTM_UNAVAILABLE_REASON_TEXT[netMtm.reason]
  if (partialNet && netMtm.reason === 'incomplete-position-fills') {
    return (
      <>
        <span
          className="text-[11px] text-[#ffca80]"
          title={
            'Estimate excludes unmatched contracts and their fees — ' +
            partialNet.excluded.join(', ')
          }
        >
          Partial net
        </span>
        <span className="text-sm font-bold">{formatInrSigned(partialNet.amount)}</span>
      </>
    )
  }
  if (netMtm.grossMtm !== null) {
    const title = `Net MTM unavailable — ${reasonText}. Showing gross MTM excluding charges.`
    return (
      <>
        <span className="text-[10px] font-semibold text-[#86948A]" title={title}>
          Gross MTM
        </span>
        <span
          className={`text-sm font-bold tabular-nums ${
            netMtm.grossMtm >= 0 ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
          }`}
        >
          {formatInrSigned(netMtm.grossMtm)}
        </span>
      </>
    )
  }

  const title = `Net MTM unavailable — ${reasonText}.`
  return (
    <>
      <span className="text-[10px] font-semibold text-[#86948A]" title={title}>
        MTM unavailable
      </span>
      <span className="text-sm font-bold tabular-nums text-[#86948A]">—</span>
    </>
  )
}
