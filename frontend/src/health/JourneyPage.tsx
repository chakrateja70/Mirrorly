import { useMutation } from '@tanstack/react-query'
import { BedDouble, Check, Flame, Footprints, Lightbulb, Mountain, RotateCcw, Smartphone, Sparkles, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { api, today, type JourneyWeek } from '../api'
import { parseDay } from '../features/expenses/filters'
import { SkeletonList } from '../Skeleton'
import { refreshHealth, useHealthToday } from './queries'
import { clock, hm } from './road'

const DAY = 86_400_000
const short = (s: string) => parseDay(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const span = (w: JourneyWeek) => `${short(w.start)} – ${short(w.end)}`

/** The week's four targets: what to aim for, what the logs say, and whether it's on track. */
function targets(w: JourneyWeek): { key: string; Icon: LucideIcon; label: string; goal: string; actual: string | null; met: boolean; tint: string }[] {
  const a = w.actual
  return [
    { key: 'bed', Icon: BedDouble, label: 'Bedtime', goal: `by ${clock(w.bedtime)}`, actual: a.bedtime && clock(a.bedtime), met: w.met.bedtime, tint: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300' },
    { key: 'screen', Icon: Smartphone, label: 'Screen time', goal: `≤ ${hm(w.screen_minutes)}/day`, actual: a.screen_minutes !== null ? hm(a.screen_minutes) : null, met: w.met.screen_minutes, tint: 'bg-rose-500/15 text-rose-600 dark:text-rose-300' },
    { key: 'move', Icon: Footprints, label: 'Movement', goal: `${w.exercise_minutes} min/day`, actual: a.exercise_minutes !== null ? `${a.exercise_minutes} min` : null, met: w.met.exercise_minutes, tint: 'bg-orange-500/15 text-orange-600 dark:text-orange-300' },
    { key: 'heavy', Icon: Flame, label: 'Heavy food', goal: `≤ ${w.heavy_days} day${w.heavy_days === 1 ? '' : 's'}`, actual: a.heavy_days !== null ? `${a.heavy_days} day${a.heavy_days === 1 ? '' : 's'}` : null, met: w.met.heavy_days, tint: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  ]
}

/** A big progress ring with the figure in the middle. */
function ProgressRing({ pct, children }: { pct: number; children: React.ReactNode }) {
  const r = 52, c = 2 * Math.PI * r
  return (
    <span className="relative grid size-32 flex-none place-items-center">
      <svg viewBox="0 0 120 120" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="60" cy="60" r={r} fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="10" />
        <circle
          cx="60" cy="60" r={r} fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)} className="transition-[stroke-dashoffset] duration-700 motion-reduce:transition-none"
        />
      </svg>
      <span className="grid justify-items-center leading-none">{children}</span>
    </span>
  )
}

/** Six weeks of gradual targets (computed by the app), each named with tips by the coach. */
export default function JourneyPage() {
  const view = useHealthToday(today())
  const start = useMutation({
    mutationFn: () => api('/wellness/journey', { method: 'POST', body: { day: today() } }),
    onSuccess: () => refreshHealth(),
  })
  const journey = view.data?.journey
  const [picked, setPicked] = useState<number | null>(null)

  if (view.isPending) return <SkeletonList label="Loading your journey" rows={4} />
  if (view.isError) return <p className="text-destructive" role="alert">{view.error.message}</p>
  if (!journey || start.isPending) return <StartCard pending={start.isPending} error={start.error?.message} onStart={() => start.mutate()} />

  const weeks = journey.weeks
  const current = weeks.find((w) => w.status === 'current') ?? weeks.findLast((w) => w.status === 'done') ?? weeks[0]
  const shown = weeks.find((w) => w.week === picked) ?? current
  // the whole journey's progress: finished weeks plus the days gone in this one
  const daysIn = Math.min(7, Math.max(0, Math.floor((parseDay(today()).getTime() - parseDay(current.start).getTime()) / DAY) + 1))
  const done = weeks.filter((w) => w.status === 'done').length
  const pct = Math.min(1, (done + (current.status === 'current' ? daysIn / 7 : 0)) / weeks.length)
  const finished = weeks.every((w) => w.status === 'done')

  return (
    <section className="mx-auto grid max-w-3xl gap-4" aria-label="Your journey">
      {/* hero: sunrise gradient, the journey ring and where you are */}
      <div className="relative isolate overflow-hidden rounded-3xl bg-linear-135 from-orange-600 via-rose-600 to-pink-700 p-5 text-white shadow-xl shadow-rose-500/20 sm:p-6 dark:from-orange-700 dark:via-rose-700 dark:to-pink-800">
        <span className="absolute -top-20 -right-16 -z-10 size-64 rounded-full bg-white/20 blur-3xl" aria-hidden />
        <Mountain className="absolute -right-6 -bottom-8 -z-10 size-48 text-white/10" strokeWidth={1} aria-hidden />
        <div className="flex flex-wrap items-center gap-5">
          <ProgressRing pct={pct}>
            <strong className="text-3xl font-bold tabular-nums">{Math.round(pct * 100)}%</strong>
            <small className="mt-1 text-[0.7rem] text-white/90">of the climb</small>
          </ProgressRing>
          <div className="grid min-w-0 flex-1 basis-52 gap-1.5">
            <span className="text-xs font-semibold tracking-wider text-white/90 uppercase">
              {finished ? 'Journey complete' : `Week ${current.week} of ${weeks.length}`}
            </span>
            <h2 className="text-2xl leading-tight font-bold tracking-tight">{finished ? 'You reached the summit' : current.title}</h2>
            <p className="text-sm text-white/90">{journey.headline || 'Small weekly steps, measured from your check-ins.'}</p>
            {!finished && current.status === 'current' && (
              <span className="mt-1 w-fit rounded-full bg-white/20 px-3 py-1 text-xs font-medium backdrop-blur-sm">
                Day {daysIn} of 7 · {span(current)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* week stepper */}
      <nav aria-label="Weeks" className="grid grid-cols-6 gap-1.5 sm:gap-2">
        {weeks.map((w) => {
          const on = w.week === shown.week
          return (
            <button
              key={w.week} type="button" aria-pressed={on} onClick={() => setPicked(w.week)}
              aria-label={`Week ${w.week}, ${w.status}${w.title ? `: ${w.title}` : ''}`}
              className={cn(
                'grid justify-items-center gap-1 rounded-2xl border px-1 py-2.5 text-xs font-medium transition-all duration-200 cursor-pointer',
                on ? 'border-orange-500/60 bg-orange-500/10 text-foreground shadow-sm' : 'border-border/70 bg-card text-muted-foreground hover:border-orange-500/40 hover:text-foreground',
              )}
            >
              <span className={cn(
                'grid size-7 place-items-center rounded-full text-[0.72rem] font-semibold',
                w.status === 'done' ? 'bg-emerald-500 text-white'
                  : w.status === 'current' ? 'bg-linear-135 from-amber-400 to-rose-500 text-white ring-4 ring-orange-500/20'
                    : 'border border-dashed border-muted-foreground/40',
              )}>
                {w.status === 'done' ? <Check className="size-3.5" aria-hidden /> : w.week}
              </span>
              <span className="hidden sm:inline">Week {w.week}</span>
              <span className="sm:hidden">W{w.week}</span>
            </button>
          )
        })}
      </nav>

      <WeekCard w={shown} />

      <div className="flex justify-center">
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => confirm('Start a new journey from today? Targets restart from your latest numbers.') && start.mutate()}>
          <RotateCcw aria-hidden /> Start over
        </Button>
      </div>
      {start.error && <p className="text-center text-sm text-destructive" role="alert">{start.error.message}</p>}
    </section>
  )
}

/** One week: its targets as tiles (target, your number, on track or not), then the coach's tips. */
function WeekCard({ w }: { w: JourneyWeek }) {
  const started = w.status !== 'upcoming'
  const ts = targets(w)
  const hit = ts.filter((t) => t.met).length
  return (
    <Card className="gap-5 px-4 py-5 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-0.5">
          <span className="text-xs font-medium text-muted-foreground">Week {w.week} · {span(w)}</span>
          <h3 className="text-lg font-semibold tracking-tight">{w.title}</h3>
        </div>
        {started ? (
          <span className={cn('rounded-full px-3 py-1 text-xs font-semibold tabular-nums', hit === 4 ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300')}>
            {hit} of 4 on track
          </span>
        ) : <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">Starts {short(w.start)}</span>}
      </header>

      <ul className="grid grid-cols-2 gap-2.5">
        {ts.map((t) => (
          <li key={t.key} className={cn('grid content-start gap-2 rounded-2xl border p-3 transition-colors', started && t.met ? 'border-emerald-500/30 bg-emerald-500/[0.06]' : 'border-border/70 bg-muted/30')}>
            <span className="flex items-center justify-between gap-2">
              <span className={cn('grid size-8 place-items-center rounded-xl', t.tint)}><t.Icon className="size-4" aria-hidden /></span>
              {started && t.met && <span className="grid size-5 place-items-center rounded-full bg-emerald-500 text-white"><Check className="size-3" aria-hidden /><span className="sr-only">on track</span></span>}
            </span>
            <span className="grid gap-0.5">
              <small className="text-xs text-muted-foreground">{t.label}</small>
              <strong className="text-base font-semibold tabular-nums">{t.goal}</strong>
            </span>
            {started && (
              <small className={cn('text-xs tabular-nums', t.actual === null ? 'text-muted-foreground' : t.met ? 'font-medium text-emerald-700 dark:text-emerald-300' : 'font-medium text-amber-700 dark:text-amber-300')}>
                {t.actual === null ? 'No logs yet' : `You: ${t.actual}`}
              </small>
            )}
          </li>
        ))}
      </ul>

      {w.tips.length > 0 && (
        <div className="grid gap-2.5">
          <h4 className="flex items-center gap-1.5 text-sm font-semibold"><Lightbulb className="size-4 text-amber-500" aria-hidden /> How to get there</h4>
          <ol className="grid gap-2">
            {w.tips.map((tip, i) => (
              <li key={tip} className="flex gap-3 rounded-xl bg-muted/40 px-3 py-2.5 text-sm">
                <span className="grid size-6 flex-none place-items-center rounded-full bg-linear-135 from-amber-400 to-rose-500 text-xs font-semibold text-white">{i + 1}</span>
                <span className="text-muted-foreground">{tip}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Card>
  )
}

/** No journey yet: what it is, six steps up a mountain, and the button. */
function StartCard({ pending, error, onStart }: { pending: boolean; error?: string; onStart: () => void }) {
  return (
    <div className="relative isolate mx-auto grid max-w-2xl gap-4 overflow-hidden rounded-3xl bg-linear-135 from-orange-600 via-rose-600 to-pink-700 p-6 text-white shadow-xl shadow-rose-500/20 dark:from-orange-700 dark:via-rose-700 dark:to-pink-800">
      <Mountain className="absolute -right-8 -bottom-10 -z-10 size-56 text-white/10" strokeWidth={1} aria-hidden />
      <span className="text-xs font-semibold tracking-wider text-white/90 uppercase">Six-week journey</span>
      <h2 className="text-2xl leading-tight font-bold tracking-tight">Climb to better habits, one week at a time</h2>
      <p className="text-sm text-white/90">
        {pending ? 'Mapping out the next six weeks…' : 'Earlier nights, less screen time, more movement, lighter food. Each week asks a little more, and your check-ins show how you’re doing.'}
      </p>
      <ol className="flex items-end gap-1.5" aria-hidden>
        {[1, 2, 3, 4, 5, 6].map((n) => <li key={n} className="w-full rounded-lg bg-white/25" style={{ height: `${n * 8}px` }} />)}
      </ol>
      {error && <p className="rounded-lg bg-white/20 px-3 py-2 text-sm" role="alert">{error}</p>}
      <Button size="lg" variant="secondary" className="justify-self-start bg-white text-orange-700 hover:bg-white/90" disabled={pending} onClick={onStart}>
        <Sparkles className={cn(pending && 'animate-pulse')} aria-hidden /> {pending ? 'Planning…' : 'Start my journey'}
      </Button>
    </div>
  )
}
