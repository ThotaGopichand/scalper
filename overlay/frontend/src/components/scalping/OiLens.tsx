import { useMemo, useState, useEffect, useRef } from 'react'
import { useOIProfile } from '@/hooks/useOIProfile'
import { readOi } from '@/lib/scalpingOi'
import './oi-lens.css'

const key = 'scalper.oi.absolute'
export function useOiLens(
  underlying: string,
  foExchange: string,
  expiry: string,
  spot: number | undefined,
  spotTime: number,
  enabled: boolean
) {
  const [absolute, set] = useState(() => {
    try {
      return localStorage.getItem(key) === 'yes'
    } catch {
      return false
    }
  })
  const {
    oiProfile: raw,
    isLoading,
    receivedAt,
  } = useOIProfile({ underlying, foExchange, expiry, enabled })
  const [expired, mark] = useState(0)
  useEffect(() => {
    if (!receivedAt) return
    const timer = setTimeout(() => mark(receivedAt), Math.max(0, receivedAt + 65000 - Date.now()))
    return () => clearTimeout(timer)
  }, [receivedAt])
  const data = raw && receivedAt !== expired && raw.status === 'success' ? raw : null
  const useSnapshot = !spot || spot <= 0 || !Number.isFinite(spot) || Date.now() - spotTime > 15000
  const reference = useSnapshot ? undefined : spot
  const reading = useMemo(() => readOi(data, reference), [data, reference])
  const usable = !!reading
  const support = reading?.support ?? null,
    resistance = reading?.resistance ?? null
  const profile = useMemo(
    () =>
      !data || !usable
        ? null
        : absolute
          ? data
          : { ...data, support_strike: support, resistance_strike: resistance },
    [absolute, data, support, resistance, usable]
  )
  return {
    useSnapshot,
    absolute,
    profile,
    reading,
    raw: data,
    isLoading,
    expiry,
    change: (v: boolean) => {
      set(v)
      try {
        localStorage.setItem(key, v ? 'yes' : 'no')
      } catch {}
    },
  }
}
type Props = {
  lens: ReturnType<typeof useOiLens>
  visible: boolean
  toggle: (v: boolean) => void
}
export function OiLens({ lens, visible, toggle }: Props) {
  const [open, set] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open) dialog.current?.showModal()
  }, [open])
  const { reading: r, raw, expiry } = lens
  const ratio = r?.pcr
  return (
    <>
      <button
        type="button"
        className="oi-lens"
        aria-label="Open PCR and OI levels"
        onClick={() => set(true)}
        data-tone={ratio == null ? '' : ratio > 1.1 ? 'up' : ratio < 0.9 ? 'down' : ''}
      >
        <span>PCR {ratio?.toFixed(2) ?? '—'}</span>
        <b>{lens.isLoading ? 'Loading' : (r?.bias ?? 'Unavailable')}</b>
        {lens.useSnapshot && ratio != null && <small>Snapshot</small>}
      </button>
      {open && (
        <dialog
          aria-label="OI sentiment"
          data-desk-modal=""
          ref={dialog}
          className="oi-info"
          onClose={() => set(false)}
        >
          <header>
            <strong>Open interest · {expiry}</strong>
            <button type="button" onClick={() => set(false)}>
              Close
            </button>
          </header>
          <h3>
            PCR {ratio?.toFixed(2) ?? '—'} · {r?.bias ?? 'Unavailable'}
          </h3>
          <p>
            ATM ±12 strikes ·{' '}
            {raw?.updated_at ? 'Fetched ' + raw.updated_at + ' IST' : '30s refresh'}
          </p>
          <div>
            Put OI <b>{r?.puts.toLocaleString('en-IN') ?? '—'}</b>
          </div>
          <div>
            Call OI <b>{r?.calls.toLocaleString('en-IN') ?? '—'}</b>
          </div>
          <div>
            {lens.useSnapshot ? 'Spot from chain snapshot' : 'Spot reference'}{' '}
            <b>{r?.reference ?? '—'}</b>
          </div>
          <label>
            <input type="checkbox" checked={visible} onChange={(e) => toggle(e.target.checked)} />{' '}
            Show OI bars and chart lines
          </label>
          <p>Choose which levels to draw</p>
          <div className="oi-choice">
            {[false, true].map((abs) => (
              <button
                key={String(abs)}
                aria-pressed={lens.absolute === abs}
                onClick={() => {
                  lens.change(abs)
                  toggle(true)
                }}
              >
                {abs ? 'Maximum OI' : 'Directional'}
                <span>Support {(abs ? raw?.support_strike : r?.support) ?? '—'}</span>
                <span>Resistance {(abs ? raw?.resistance_strike : r?.resistance) ?? '—'}</span>
              </button>
            ))}
          </div>
          <p>
            Directional uses the highest put OI below spot and highest call OI above spot. Maximum
            OI searches both sides.
          </p>
          <p>
            Put OI ÷ call OI. Using the writer-bias assumption, below 0.90 is bearish and above 1.10
            is bullish. Strong starts at ≤0.70 or ≥1.30. OI alone cannot confirm price direction.
          </p>
        </dialog>
      )}
    </>
  )
}
