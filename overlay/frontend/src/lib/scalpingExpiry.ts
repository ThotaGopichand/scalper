// Match this VM's sandbox/position_manager.py expiry_day_close policy for NFO.
export function sandboxExpired(mode: unknown, exchange: string, expiry: string, now = Date.now()) {
  if (mode !== 'analyzer' || exchange !== 'NFO') return false
  const parts = /^(\d{2})([A-Z]{3})(\d{2}|\d{4})$/.exec(expiry.toUpperCase().replace(/[- ]/g, ''))
  if (!parts) return false
  const month = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ').indexOf(parts[2])
  if (month < 0) return false
  const year = Number(parts[3]) + (parts[3].length === 2 ? 2000 : 0)
  // 15:40 IST is 10:10 UTC.
  return now >= Date.UTC(year, month, Number(parts[1]), 10, 10)
}

export const expiredMessage =
  'Sandbox settlement has passed for this expiry. Select a later expiry before entering a trade.'
