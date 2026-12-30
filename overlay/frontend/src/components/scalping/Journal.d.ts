import type { TradeSessionRow } from '@/lib/scalpingBooks'
import type { JournalSnapshot } from '@/types/scalping'
export function Journal(props: {
  snapshot: JournalSnapshot
  close: () => void
  appMode: string
  tradeSessions: TradeSessionRow[]
}): import('react').ReactElement
