// Road geometry and time helpers for the Food & Health roadmaps (pure; checked by road.check.ts).

/** "HH:MM" -> minutes since midnight */
export const mins = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}
/** Minutes after `start` on a clock that wraps at midnight: the day runs wake -> sleep, even past 12 AM. */
export const since = (hhmm: string, start: string) => (mins(hhmm) - mins(start) + 1440) % 1440

/** "13:05" -> "1:05 PM" */
export function clock(hhmm: string) {
  const m = mins(hhmm)
  const h = Math.floor(m / 60)
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** 370 -> "6h 10m" */
export function hm(minutes: number) {
  const h = Math.floor(Math.abs(minutes) / 60), r = Math.round(Math.abs(minutes) % 60)
  return h && r ? `${h}h ${r}m` : h ? `${h}h` : `${r}m`
}

/** Bed and wake times -> minutes slept (across midnight). */
export const slept = (bed: string, wake: string) => since(wake, bed)

/**
 * Index of the stop the user is at now: the last one whose time has come, counting from the first stop (wake).
 * Before waking, the night still belongs to the last stop (sleep).
 */
export function currentStop(times: string[], now: string) {
  if (!times.length) return -1
  const t = since(now, times[0])
  let at = 0
  times.forEach((x, i) => { if (since(x, times[0]) <= t) at = i })
  return at
}
