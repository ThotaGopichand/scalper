/**
 * Zero-dependency Web Audio + Haptic feedback cues for fast discretionary scalping.
 * Safe no-op in headless/test environments or when muted by the trader.
 */

const SOUND_STORAGE_KEY = 'oa-scalp-sound'

export type ScalpCueKind = 'entry' | 'exit' | 'be' | 'error'

let audioCtx: AudioContext | null = null

export function loadScalpFeedbackEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

export function saveScalpFeedbackEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_STORAGE_KEY, enabled ? '1' : '0')
  } catch {
    /* ignore */
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!audioCtx) {
    audioCtx = new Ctor()
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {})
  }
  return audioCtx
}

function playTone(freq: number, durationSec: number, startOffsetSec = 0, type: OscillatorType = 'sine'): void {
  const ctx = getAudioContext()
  if (!ctx) return
  const now = ctx.currentTime + startOffsetSec
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, now)
  gain.gain.setValueAtTime(0.001, now)
  gain.gain.exponentialRampToValueAtTime(0.045, now + 0.01)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(now)
  osc.stop(now + durationSec + 0.01)
}

export function triggerScalpCue(kind: ScalpCueKind): void {
  if (!loadScalpFeedbackEnabled()) return

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (kind === 'entry') navigator.vibrate(18)
      else if (kind === 'exit') navigator.vibrate([18, 28, 18])
      else if (kind === 'be') navigator.vibrate(14)
      else navigator.vibrate([45, 35, 45])
    }
  } catch {
    /* ignore */
  }

  try {
    if (kind === 'entry') {
      playTone(740, 0.07)
    } else if (kind === 'exit') {
      playTone(620, 0.06, 0)
      playTone(880, 0.08, 0.065)
    } else if (kind === 'be') {
      playTone(960, 0.055)
    } else {
      playTone(240, 0.11, 0, 'triangle')
    }
  } catch {
    /* ignore */
  }
}
