import type {
  ExpiryResponse,
  IndexEntriesResponse,
  IndexTriggersResponse,
  OIProfileResponse,
  OptionChainResponse,
  RiskGuardResponse,
  ScalpingIndexEntry,
  ScalpingIndexTrigger,
  ScalpingOrderRequest,
  ScalpingOrderResponse,
  ScalpingSLState,
  SearchInstrument,
  SLStatesResponse,
  UnderlyingsResponse,
} from '@/types/scalping'
import { useThemeStore } from '@/stores/themeStore'
import { webClient } from './client'
const modeHeaders = () => ({
  headers: {
    'X-Scalper-Mode': useThemeStore.getState().appMode === 'analyzer' ? 'analyze' : 'live',
  },
})

// Scalping terminal API. Endpoints are served by blueprints/scalping.py under
// the root path (not /api/v1), so we use webClient (session + CSRF aware).
export const scalpingApi = {
  getUnderlyings: async (): Promise<UnderlyingsResponse> => {
    const response = await webClient.get<UnderlyingsResponse>('/scalping/api/underlyings')
    return response.data
  },

  // All F&O underlyings for an exchange (indices first), like /search/token.
  getAllUnderlyings: async (
    exchange: string,
    instrumenttype: 'options' | 'futures' = 'options'
  ): Promise<{ status: string; data: string[] }> => {
    const response = await webClient.get('/scalping/api/all_underlyings', {
      params: { exchange, instrumenttype },
    })
    return response.data
  },

  getExpiry: async (
    underlying: string,
    exchange: string,
    instrumenttype: 'options' | 'futures' = 'options'
  ): Promise<ExpiryResponse> => {
    const response = await webClient.get<ExpiryResponse>('/scalping/api/expiry', {
      params: { underlying, exchange, instrumenttype },
    })
    return response.data
  },

  search: async (
    exchange: string,
    query: string
  ): Promise<{ status: string; data: SearchInstrument[] }> => {
    const response = await webClient.get('/scalping/api/search', {
      params: { exchange, query },
    })
    return response.data
  },

  futures: async (
    underlying: string,
    exchange: string
  ): Promise<{
    status: string
    data: Array<{ symbol: string; expiry: string; lotsize: number; tick_size: number | null }>
  }> => {
    const response = await webClient.get('/scalping/api/futures', {
      params: { underlying, exchange },
    })
    return response.data
  },

  getStrikes: async (
    underlying: string,
    exchange: string,
    expiry: string,
    strikeCount = 10
  ): Promise<OptionChainResponse> => {
    const response = await webClient.get<OptionChainResponse>('/scalping/api/strikes', {
      params: { underlying, exchange, expiry, strike_count: strikeCount },
    })
    return response.data
  },

  // Historical candles for the scalping charts. interval is an OpenAlgo interval
  // (1m/5m/15m); lookback scales 1m=1 day, 5m=3, 15m=9. Pass `date` (the trading
  // date learned on first load) so the periodic reconcile pulls a single day.
  getHistory: async (
    symbol: string,
    exchange: string,
    interval: string,
    date?: string
  ): Promise<{
    status: string
    symbol: string
    exchange: string
    interval: string
    date: string | null
    candles: Array<{
      time: number
      open: number
      high: number
      low: number
      close: number
      volume: number
    }>
    message?: string
  }> => {
    const params: Record<string, string> = { symbol, exchange, interval }
    if (date) params.date = date
    const response = await webClient.get('/scalping/api/history', { params })
    return response.data
  },

  emergency: async (mode: string, resume = false): Promise<ScalpingOrderResponse> => {
    const response = await webClient.post(
      '/scalping/api/emergency',
      { mode, resume },
      modeHeaders()
    )
    return response.data
  },

  placeOrder: async (req: ScalpingOrderRequest): Promise<ScalpingOrderResponse> => {
    const response = await webClient.post<ScalpingOrderResponse>(
      '/scalping/api/order',
      req,
      modeHeaders()
    )
    return response.data
  },

  // Risk-reducing single-leg exit (trailing-SL). Bypasses the entry lot cap and
  // splits oversized exits on the server, so a >20-lot position can always flatten.
  closeLeg: async (req: ScalpingOrderRequest): Promise<ScalpingOrderResponse> => {
    const response = await webClient.post<ScalpingOrderResponse>(
      '/scalping/api/close_leg',
      req,
      modeHeaders()
    )
    return response.data
  },

  closeAll: async (): Promise<ScalpingOrderResponse> => {
    const response = await webClient.post<ScalpingOrderResponse>(
      '/scalping/api/close_all',
      {},
      modeHeaders()
    )
    return response.data
  },

  cancelAll: async (): Promise<ScalpingOrderResponse> => {
    const response = await webClient.post<ScalpingOrderResponse>(
      '/scalping/api/cancel_all',
      {},
      modeHeaders()
    )
    return response.data
  },

  getTracked: async (): Promise<{
    status: string
    data: Array<{ symbol: string; exchange: string; product: string }>
  }> => {
    const response = await webClient.get('/scalping/api/tracked', modeHeaders())
    return response.data
  },

  resetTracked: async (): Promise<{ status: string; cleared?: boolean }> => {
    const response = await webClient.delete('/scalping/api/tracked', modeHeaders())
    return response.data
  },

  getSLStates: async (): Promise<SLStatesResponse> => {
    const response = await webClient.get<SLStatesResponse>('/scalping/api/sl', modeHeaders())
    return response.data
  },

  saveSL: async (
    sl: Partial<ScalpingSLState> & Pick<ScalpingSLState, 'symbol' | 'exchange' | 'product'>
  ): Promise<{ status: string; data?: ScalpingSLState; message?: string }> => {
    const response = await webClient.post('/scalping/api/sl', sl, modeHeaders())
    return response.data
  },

  deleteSL: async (
    symbol: string,
    exchange: string,
    product: string
  ): Promise<{ status: string; deleted?: boolean }> => {
    const response = await webClient.delete('/scalping/api/sl', {
      ...modeHeaders(),
      data: { symbol, exchange, product },
    })
    return response.data
  },

  getIndexTriggers: async (): Promise<IndexTriggersResponse> => {
    const response = await webClient.get<IndexTriggersResponse>(
      '/scalping/api/index_trigger',
      modeHeaders()
    )
    return response.data
  },

  saveIndexTrigger: async (
    trigger: Pick<
      ScalpingIndexTrigger,
      'symbol' | 'exchange' | 'leg_symbol' | 'leg_exchange' | 'leg_product'
    > & {
      leg_side?: ScalpingIndexTrigger['leg_side']
      high_target?: number | null
      low_stop?: number | null
    }
  ): Promise<{ status: string; data?: ScalpingIndexTrigger; message?: string }> => {
    const response = await webClient.post('/scalping/api/index_trigger', trigger, modeHeaders())
    return response.data
  },

  deleteIndexTrigger: async (
    symbol: string,
    exchange: string,
    leg_symbol: string,
    leg_exchange: string,
    leg_product: string
  ): Promise<{ status: string; deleted?: boolean }> => {
    const response = await webClient.delete('/scalping/api/index_trigger', {
      ...modeHeaders(),
      data: { symbol, exchange, leg_symbol, leg_exchange, leg_product },
    })
    return response.data
  },

  getIndexEntries: async (): Promise<IndexEntriesResponse> => {
    const response = await webClient.get<IndexEntriesResponse>(
      '/scalping/api/index_entry',
      modeHeaders()
    )
    return response.data
  },

  saveIndexEntry: async (
    entry: Omit<ScalpingIndexEntry, 'mode' | 'is_active'>
  ): Promise<{ status: string; data?: ScalpingIndexEntry; message?: string }> => {
    const response = await webClient.post('/scalping/api/index_entry', entry, modeHeaders())
    return response.data
  },

  deleteIndexEntry: async (entry_id: string): Promise<{ status: string; deleted?: boolean }> => {
    const response = await webClient.delete('/scalping/api/index_entry', {
      ...modeHeaders(),
      data: { entry_id },
    })
    return response.data
  },

  getRiskGuard: async (): Promise<RiskGuardResponse> => {
    const response = await webClient.get<RiskGuardResponse>(
      '/scalping/api/risk_guard',
      modeHeaders()
    )
    return response.data
  },

  getOIProfile: async (
    underlying: string,
    exchange: string,
    expiry: string,
    strikeCount = 12
  ): Promise<OIProfileResponse> => {
    const response = await webClient.get<OIProfileResponse>('/scalping/api/oi_profile', {
      params: { underlying, exchange, expiry, strike_count: strikeCount },
    })
    return response.data
  },
}
