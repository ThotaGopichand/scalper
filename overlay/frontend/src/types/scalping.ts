// Types for the /scalping keyboard-driven options scalping terminal.
// Order constants mirror OpenAlgo (docs/prompt/order-constants.md).

export type OptionType = 'CE' | 'PE'
export type ScalpingProduct = 'MIS' | 'NRML' | 'CNC'
export type ScalpingAction = 'BUY' | 'SELL'
export type Segment = 'OPTIONS' | 'FUTURES' | 'EQUITY'

// A single tradable instrument (equity share or futures contract) from search.
export interface SearchInstrument {
  symbol: string
  exchange: string
  lotsize: number
  name?: string
}

export interface ScalpingUnderlying {
  underlying: string
  index_exchange: string // NSE_INDEX | BSE_INDEX
  fo_exchange: string // NFO | BFO
}

export interface UnderlyingsResponse {
  status: string
  data: ScalpingUnderlying[]
}

export interface ExpiryResponse {
  status: string
  data: string[] // DDMMMYY, e.g. "28OCT25"
  message?: string
}

export interface OptionLeg {
  symbol: string
  label: string // ATM, ITM1, OTM2, ...
  ltp?: number
  bid?: number
  ask?: number
  lotsize?: number | null
  tick_size?: number | null
  exists?: boolean
}

export interface OptionChainRow {
  strike: number
  ce: OptionLeg
  pe: OptionLeg
}

export interface OptionChainResponse {
  status: string
  underlying: string
  underlying_ltp?: number
  expiry_date: string
  atm_strike?: number
  chain: OptionChainRow[]
  fo_exchange: string
  index_exchange?: string
  underlying_symbol?: string | null
  underlying_exchange?: string | null
  message?: string
}

// A selected leg ready for subscription/trading.
export interface SelectedLeg {
  symbol: string
  exchange: string // fo_exchange (NFO | BFO)
  optionType: OptionType
  strike: number
  lotsize: number
  tickSize: number
}

export interface ScalpingOrderRequest {
  symbol: string
  exchange: string // NFO | BFO
  action: ScalpingAction
  quantity: number
  product: ScalpingProduct
  lots?: number // sent on manual entry so the lot cap is enforced server-side
  ltp?: number // live WS LTP; used as a prefetched quote so sandbox skips its quote fetch
  half?: boolean // exit 50% of live whole lots on close_leg
}

export interface ScalpingOrderResponse {
  status: string
  orderid?: string
  message?: string
}

// Stop-loss / trailing-SL state persisted per (symbol, exchange, product) leg.
export type StopExitState = 'retrying' | 'needs_you' | 'needs_you_retrying'

export interface StopExit {
  state: StopExitState
  message: string
}

export interface ScalpingSLState {
  exit_state?: StopExitState | null
  exit_message?: string | null
  symbol: string
  exchange: string
  product: ScalpingProduct
  mode?: string // 'analyze' (sandbox) | 'live' — server-stamped; segregates SLs
  side: ScalpingAction
  entry_price: number
  quantity: number
  initial_sl: number | null
  trailing_enabled: boolean
  trailing_step: number | null
  highest_price: number | null
  lowest_price: number | null
  current_sl: number | null
  target: number | null
  is_active: boolean
}

export interface SLStatesResponse {
  status: string
  data: ScalpingSLState[]
}

export interface ScalpingIndexTrigger {
  symbol: string
  exchange: string
  leg_symbol: string
  leg_exchange: string
  leg_product: ScalpingProduct
  leg_side?: ScalpingAction
  mode?: string
  high_target: number | null
  low_stop: number | null
  entry_spot_price?: number | null
  is_active: boolean
}

export interface ScalpingRiskGuardState {
  trade_date: string
  mode: string
  opening_capital: number
  max_trade_loss_pct: number
  reset_win_pct: number
  streak_limit: number
  max_daily_loss_pct: number
  first_trade_placed: boolean
  consecutive_losses: number
  realized_pnl: number
  unrealized_pnl: number
  daily_pnl: number
  daily_loss_limit: number
  trade_loss_threshold: number
  trade_reset_threshold: number
  is_locked: boolean
  lock_reason: string | null
  locked_at: string | null
}

export interface RiskGuardResponse {
  status: string
  data: ScalpingRiskGuardState
}

export interface OIStrikeBar {
  strike: number
  call_oi: number
  put_oi: number
}

export interface OIProfileResponse {
  status: string
  underlying: string
  exchange: string
  expiry_date: string
  atm_strike?: number | null
  underlying_ltp?: number | null
  max_call_oi: number
  max_put_oi: number
  resistance_strike: number | null
  support_strike: number | null
  strikes: OIStrikeBar[]
  updated_at?: string
}

export interface IndexTriggersResponse {
  status: string
  data: ScalpingIndexTrigger[]
}

export interface ScalpingIndexEntry {
  entry_id: string
  symbol: string
  exchange: string
  fo_exchange: string
  expiry: string
  option_type: OptionType
  product: ScalpingProduct
  lots: number
  trigger_price: number
  trigger_dir: 'above' | 'below'
  sl_price: number | null
  tp_price: number | null
  mode?: string
  is_active: boolean
}

export interface IndexEntriesResponse {
  status: string
  data: ScalpingIndexEntry[]
}

// Derived per-(symbol, exchange, product) row for the position book.
// Combines the current open position, today's buy/sell trades, realized +
// unrealized P&L, and the active SL. Rows with netQty 0 still appear if there
// were trades today (realized P&L must stay visible until session reset).
export interface ScalpingPositionRow {
  stopExit?: StopExit | null
  symbol: string
  exchange: string
  product: ScalpingProduct
  side: 'BUY' | 'SELL' | '-'
  netQty: number
  ltp: number
  sl: number | null
  target: number | null // take-profit price (null = none)
  trailingStep: number | null // trailing step when TSL enabled (null = off)
  realizedPnl: number
  unrealizedPnl: number
  totalPnl: number
  avgPrice: number
  buyQty: number
  buyAvg: number
  sellQty: number
  sellAvg: number
}

// -- Daily Journal ------------------------------------------------------------
// One journal row per IST trading day, auto-saved from the scalping terminal:
// the day's net-P&L stats snapshot plus free-form trader notes. Persisted by
// blueprints/scalping.py -> /scalping/api/journal (SQLite via scalping_db.py).

export interface JournalChargesBreakdown {
  executedOrders: number
  brokerage: number
  stt: number
  exchangeAndSebi: number
  stampDuty: number
  gst: number
  totalCharges: number
  brokeragePerOrder: number
}

export interface JournalSnapshot {
  version: number
  // Day-level P&L (gross MTM before charges; net after estimated charges).
  // netMtm/charges are null when the day's net estimate was unavailable.
  grossMtm: number | null
  netMtm: number | null
  chargesTotal: number | null
  charges: JournalChargesBreakdown | null
  // Net-based session scorecard (closed round trips only).
  closedTrades: number
  wins: number
  losses: number
  winRatePct: number
  bestTradePnl: number
  worstTradePnl: number
  scorecardBasis: 'net' | 'gross'
  openTrades: number
  totalTrades: number
}

export interface JournalDay {
  date: string // YYYY-MM-DD (IST)
  mode: string // 'analyze' (sandbox) | 'live'
  notes: string
  snapshot: JournalSnapshot | null
  updated_at: string | null
}

export interface JournalListResponse {
  status: string
  data: JournalDay[]
}

export interface JournalSavePayload {
  date: string // YYYY-MM-DD (IST)
  notes?: string
  snapshot?: JournalSnapshot
}

export interface JournalSaveResponse {
  status: string
  data?: JournalDay
  message?: string
}
