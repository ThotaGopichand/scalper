import { istDateString } from './scalpingJournal'
export function capture() {
  const charts = Array.from(
    document.querySelectorAll<HTMLCanvasElement>('[data-terminal] main canvas')
  ).filter((x) => x.clientWidth && x.clientHeight)
  const frame = document.querySelector('[data-terminal] main')?.getBoundingClientRect()
  if (!frame || !charts.length) return null
  const image = document.createElement('canvas')
  image.width = frame.width
  image.height = frame.height
  const ctx = image.getContext('2d')!
  ctx.fillStyle = '#101822'
  ctx.fillRect(0, 0, frame.width, frame.height)
  try {
    for (const c of charts) {
      const r = c.getBoundingClientRect()
      ctx.drawImage(c, r.left - frame.left, r.top - frame.top, r.width, r.height)
    }
    return image.toDataURL('image/webp', 0.82)
  } catch {
    return null
  }
}
export interface Shot {
  key: string
  scope: string
  time: number
  label: string
  image: string
  spot?: number | null
}
export async function pictures(scope: string, label?: string, spot?: number | null) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('ScalperCaptures', 1)
    r.onerror = () => reject(r.error)
    r.onupgradeneeded = () => r.result.createObjectStore('pictures', { keyPath: 'key' })
    r.onsuccess = () => resolve(r.result)
  })
  try {
    return await new Promise<Shot[]>((resolve, reject) => {
      const tx = db.transaction('pictures', 'readwrite'),
        table = tx.objectStore('pictures')
      tx.onabort = () => reject(tx.error)
      if (label) {
        const time = Date.now(),
          image = capture()
        if (image)
          table.put({ scope, label, spot, image, time, key: scope + istDateString() + time })
      }
      const all = table.getAll()
      let keep: Shot[] = []
      all.onsuccess = () => {
        const rows: Shot[] = all.result.filter((x: Shot) => x.scope === scope).reverse()
        for (const s of rows.slice(24)) table.delete(s.key)
        keep = rows.slice(0, 24)
      }
      tx.oncomplete = () => resolve(keep)
    })
  } finally {
    db.close()
  }
}
