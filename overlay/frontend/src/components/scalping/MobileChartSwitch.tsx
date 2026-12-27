import { ListTree } from 'lucide-react'
import type { OptionType } from '@/types/scalping'

export type ActiveChartSide = 'INDEX' | OptionType

interface MobileChartSwitchProps {
  active: ActiveChartSide
  onSelect: (side: ActiveChartSide) => void
  chainOpen: boolean
  onToggleChain: () => void
}

export function MobileChartSwitch({
  active,
  onSelect,
  chainOpen,
  onToggleChain,
}: MobileChartSwitchProps) {
  return (
    <>
      <fieldset className="mc-sides" aria-label="Active chart">
        {(['INDEX', 'CE', 'PE'] as const).map((side) => (
          <button
            type="button"
            key={side}
            data-side={side}
            aria-pressed={side === active}
            onClick={() => onSelect(side)}
          >
            {side === 'INDEX' ? 'Spot' : side}
          </button>
        ))}
      </fieldset>
      {active !== 'INDEX' && (
        <button
          type="button"
          className="mc-chain"
          aria-label="Option chain"
          title="Option chain"
          aria-expanded={chainOpen}
          aria-controls={chainOpen ? 'mobile-option-chain' : undefined}
          onClick={onToggleChain}
        >
          <ListTree size={13} aria-hidden="true" />
          <span>Chain</span>
          <abbr title="Option chain">OC</abbr>
        </button>
      )}
    </>
  )
}
