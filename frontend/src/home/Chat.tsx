import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowUp, Mic, RotateCcw, TriangleAlert, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, METHOD_COLOR, queryClient, today, type Answer, type Category, type ChatMessage, type HealthAnswer, type HealthLogged, type Iou, type PaymentMethod } from '../api'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { useMe, useMoney } from '../auth/useMe'
import { Loading } from '../Skeleton'
import { refreshExpenseData, useCategories } from '../features/expenses/queries'
import CategoryAvatar from '../features/expenses/CategoryAvatar'
import { dueText, isOpen, leftCents } from '../ious/ious'
import PersonAvatar from '../ious/PersonAvatar'
import { refreshIous } from '../ious/queries'
import { nowHHMM, SLOTS, STOP, TAG_LABEL, tagTone } from '../health/health'
import { refreshHealth } from '../health/queries'
import { clock, hm } from '../health/road'
import Orb from './Orb'
import { canRecord, extFor, useVoiceRecorder, type Take } from './useVoiceRecorder'

/** Chat bubble: mine on the right in the brand color, the assistant's on the left. */
const bubble = (role: ChatMessage['role']) => cn(
  'max-w-[min(88%,560px)] rounded-2xl px-3.5 py-2.5 wrap-anywhere',
  role === 'user' ? 'self-end rounded-br-md bg-primary text-primary-foreground' : 'self-start rounded-bl-md bg-card text-card-foreground shadow-card',
)

const SUGGESTIONS = [
  'I purchased a soap of cost 20 rupees',
  'How much did I spend on food this month?',
  'I gave 500 to Rahul, he will return it in 5 days',
]
const HEALTH_SUGGESTIONS = [ // only when Food & Health is switched on
  'Slept at 1 am, woke at 8, had idli and sambar',
  'What should I eat for dinner?',
  'How much did I sleep this week?',
]

type Money = (v: string | number) => string

const shortDate = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

const UNDO_SECONDS = 60
type Item = ChatMessage & { undoUntil: number } // device-clock deadline for undoing what this message logged

/** Pin undo deadlines to this device's clock from the server-measured age (immune to a wrong device clock). */
function stamp(msgs: ChatMessage[]): Item[] {
  const received = Date.now()
  return msgs.map((m) => ({ ...m, undoUntil: received + (UNDO_SECONDS - m.age) * 1000 }))
}

function groupName(a: Answer, g: Answer['groups'][number]) {
  if (a.group_by === 'month') return new Date(`${g.key}-01T00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
  if (a.group_by === 'day') return shortDate(g.key)
  if (a.group_by === 'payment_method') return g.name.toUpperCase()
  return g.name
}

/** Figures for a spending question: computed by the backend in SQL, never by the model. */
function AnswerCard({ a, catById, money }: { a: Answer; catById: Map<string, Category>; money: Money }) {
  const total = Number(a.total)
  const color = (key: string) =>
    a.group_by === 'category' ? catById.get(key)?.color ?? 'var(--fold)'
      : a.group_by === 'payment_method' ? METHOD_COLOR[key as PaymentMethod] ?? 'var(--fold)'
        : 'var(--series-1)'
  const used = a.budget ? (total / Number(a.budget)) * 100 : 0
  return (
    <div className="mt-2.5 grid min-w-[min(300px,70vw)] gap-1 rounded-xl bg-card p-3.5 text-card-foreground shadow-card">
      <small className="text-xs text-muted-foreground">{a.label} · {shortDate(a.start)} – {shortDate(a.end)}</small>
      <strong className="text-2xl font-semibold tracking-tight tabular-nums">{money(a.total)}</strong>
      <small className="text-xs text-muted-foreground">{a.count} expense{a.count === 1 ? '' : 's'}</small>
      {a.groups.length > 0 && (
        <ul className="my-1.5 grid gap-2.5">
          {a.groups.map((g) => (
            <li key={g.key} className="grid gap-1">
              <div className="flex items-center gap-2 text-sm">
                {a.group_by === 'category' ? <CategoryAvatar cat={catById.get(g.key)} small /> : <span className="size-2.5 flex-none rounded-full" style={{ background: color(g.key) }} />}
                <span className="min-w-0 flex-1 truncate">{groupName(a, g)}</span>
                <strong className="font-semibold tabular-nums">{money(g.amount)}</strong>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full" style={{ width: `${total ? (Number(g.amount) / total) * 100 : 0}%`, background: color(g.key) }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {a.largest && (
        <small className="text-xs text-muted-foreground">
          Largest: {a.largest.note || catById.get(a.largest.category_id)?.name} · {money(a.largest.amount)} · {shortDate(a.largest.spent_on)}
        </small>
      )}
      {a.budget && (
        <div className="mt-1 grid gap-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-label="Budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used)}>
            <span className="block h-full rounded-full" style={{ width: `${Math.min(used, 100)}%`, background: used > 100 ? 'var(--critical)' : 'var(--series-1)' }} />
          </div>
          <small className={cn('flex items-center gap-1 text-xs', used > 100 ? 'font-semibold text-critical' : 'text-muted-foreground')}>
            {used > 100 && <TriangleAlert className="size-3.5" aria-hidden />} {Math.round(used)}% of the {money(a.budget)} budget
          </small>
        </div>
      )}
    </div>
  )
}

/** What's left in the money pots an expense came out of, right after it was logged. */
function PotsLeft({ pots, money }: { pots: ChatMessage['pots']; money: Money }) {
  return (
    <Link to="/expenses/money" className="mt-2 grid gap-2 rounded-xl bg-card px-3 py-2.5 text-card-foreground shadow-card transition-colors hover:bg-muted/60">
      {pots.map((p) => {
        const left = Number(p.planned) - Number(p.spent)
        return (
          <span key={p.name} className="grid gap-1">
            <span className="flex items-baseline justify-between gap-2 text-xs">
              <span className="font-medium">{p.name} pot</span>
              <span className={cn('tabular-nums', left < 0 ? 'font-semibold text-critical' : 'text-muted-foreground')}>
                {left < 0 ? `${money(-left)} over ${money(p.planned)}` : `${money(left)} left of ${money(p.planned)}`}
              </span>
            </span>
            <span className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className={cn('block h-full rounded-full', left < 0 ? 'bg-critical' : 'bg-primary')} style={{ width: `${Math.min(100, (Number(p.spent) / Number(p.planned)) * 100)}%` }} />
            </span>
          </span>
        )
      })}
    </Link>
  )
}

/** IOUs a reply recorded, repaid or listed; due status is as of today. */
function IouCards({ ious, money }: { ious: Iou[]; money: Money }) {
  return (
    <div className="mt-2.5 grid gap-1.5">
      <ul className="grid gap-1.5">
        {ious.map((i) => (
          <li key={i.id} className="flex items-center gap-2.5 rounded-xl bg-card py-2 pr-3 pl-2.5 text-card-foreground shadow-card">
            <PersonAvatar name={i.person} small />
            <span className="grid min-w-0 flex-1">
              <span className="truncate text-sm font-medium">{i.direction === 'lent' ? `${i.person} owes you` : `You owe ${i.person}`}</span>
              <small className="truncate text-xs text-muted-foreground">{isOpen(i) ? dueText(i, today()).text : 'Paid back in full ✓'}</small>
            </span>
            <strong className={cn('text-sm font-semibold tabular-nums', isOpen(i) && i.direction === 'lent' && 'text-good')}>
              {money(isOpen(i) ? leftCents(i) / 100 : i.amount)}
            </strong>
          </li>
        ))}
      </ul>
      <Link to="/ious" className="justify-self-start text-xs font-medium text-primary hover:underline">Open IOUs →</Link>
    </div>
  )
}

/** Food, sleep and screen time a reply logged in Food & Health. */
function HealthCard({ h }: { h: HealthLogged }) {
  const c = h.checkin
  const facts = [
    c.sleep_minutes != null && `Slept ${hm(c.sleep_minutes)}${c.bed_time && c.wake_time ? ` (${clock(c.bed_time)} – ${clock(c.wake_time)})` : ''}`,
    c.screen_minutes != null && `Screen ${hm(c.screen_minutes)}`,
    c.exercise_minutes != null && `Exercise ${c.exercise_minutes} min`,
    c.water_ml != null && `Water ${c.water_ml.toLocaleString()} ml`,
  ].filter(Boolean)
  return (
    <div className="mt-2.5 grid gap-1.5">
      <ul className="grid gap-1.5">
        {h.meals.map((m) => {
          const slot = SLOTS.find((s) => s.value === m.slot)!
          const tags = [...new Set(m.items.flatMap((i) => i.tags))].slice(0, 3)
          return (
            <li key={m.id} className="flex items-center gap-2.5 rounded-xl bg-card py-2 pr-3 pl-2.5 text-card-foreground shadow-card">
              <span className="grid size-8 flex-none place-items-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"><slot.Icon className="size-4" aria-hidden /></span>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="truncate text-sm font-medium">{m.items.map((i) => i.name).join(', ') || m.text}</span>
                <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  {slot.label}{h.day !== today() && ` · ${shortDate(h.day)}`}
                  {tags.map((t) => <span key={t} className={cn('rounded-full px-1.5 text-[0.68rem] font-medium', tagTone(t))}>{TAG_LABEL[t] ?? t}</span>)}
                </span>
              </span>
            </li>
          )
        })}
        {facts.length > 0 && (
          <li className="rounded-xl bg-card px-3 py-2 text-sm text-card-foreground shadow-card">{facts.join(' · ')}{h.day !== today() && <span className="text-muted-foreground"> · {shortDate(h.day)}</span>}</li>
        )}
      </ul>
      <Link to="/health" className="justify-self-start text-xs font-medium text-primary hover:underline">Open Food & Health →</Link>
    </div>
  )
}

const foodChip = 'rounded-full bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:text-emerald-300'
const openLink = (to: string, label: string) => <Link to={to} className="justify-self-start text-xs font-medium text-primary hover:underline">{label} →</Link>
const FORMAT: Record<HealthAnswer['unit'], (v: number) => string> = {
  minutes: (v) => hm(v), ml: (v) => `${Math.round(v).toLocaleString()} ml`, scale: (v) => `${v.toFixed(1)} / 5`, '': String,
}
const TARGET_WORD: Partial<Record<HealthAnswer['topic'], string>> = { sleep: 'need', screen: 'goal', water: 'goal' }

/** A Food & Health question: figures from the logs (computed by the app), the rest of today's route, or suggested foods. */
function HealthAnswerCard({ a }: { a: HealthAnswer }) {
  if (a.topic === 'advice') {
    return a.foods.length > 0 && (
      <div className="mt-2.5 grid gap-1.5">
        <span className="flex flex-wrap gap-1">{a.foods.map((f) => <span key={f} className={foodChip}>{f}</span>)}</span>
        {openLink('/health', 'Open Food & Health')}
      </div>
    )
  }
  if (a.topic === 'plan') {
    return (
      <div className="mt-2.5 grid gap-1.5">
        <ul className="grid gap-1.5">
          {a.stops.map((s) => {
            const { Icon, tint } = STOP[s.kind]
            return (
              <li key={s.time + s.title} className="flex items-center gap-2.5 rounded-xl bg-card py-2 pr-3 pl-2.5 text-card-foreground shadow-card">
                <span className={cn('grid size-8 flex-none place-items-center rounded-lg text-white', tint)}><Icon className="size-4" aria-hidden /></span>
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-sm font-medium">{s.title}</span>
                  {s.foods.length > 0 && <small className="truncate text-xs text-muted-foreground">{s.foods.join(', ')}</small>}
                </span>
                <small className="text-xs font-medium text-muted-foreground tabular-nums">{clock(s.time)}</small>
              </li>
            )
          })}
        </ul>
        {openLink('/health', "Open today's route")}
      </div>
    )
  }
  const range = a.start && a.end && (a.start === a.end ? shortDate(a.start) : `${shortDate(a.start)} – ${shortDate(a.end)}`)
  if (a.topic === 'meals') {
    return (
      <div className="mt-2.5 grid min-w-[min(300px,70vw)] gap-1.5 rounded-xl bg-card p-3.5 text-card-foreground shadow-card">
        <small className="text-xs text-muted-foreground">{a.label} · {range}</small>
        <strong className="text-lg font-semibold tracking-tight">
          {a.total} meal{a.total === 1 ? '' : 's'}
          {a.heavy_days ? <span className="text-sm font-normal text-muted-foreground"> · heavy food on {a.heavy_days} day{a.heavy_days === 1 ? '' : 's'}</span> : null}
        </strong>
        <ul className="grid gap-1">
          {a.meals.slice(-8).map((m) => (
            <li key={m.id} className="flex gap-2 text-sm">
              <span className="w-24 flex-none text-xs text-muted-foreground">{a.start !== a.end && `${shortDate(m.day)} · `}{SLOTS.find((s) => s.value === m.slot)?.label}</span>
              <span className="min-w-0 flex-1 truncate">{m.items.map((i) => i.name).join(', ') || m.text}</span>
            </li>
          ))}
        </ul>
        {openLink('/health', 'Open Food & Health')}
      </div>
    )
  }
  // one measure over days: the average against the target, and a bar per logged day
  const fmt = FORMAT[a.unit]
  const top = Math.max(a.target ?? 0, ...a.values.map((v) => v.value), 1)
  const facts = [
    a.target !== null && TARGET_WORD[a.topic] && `${TARGET_WORD[a.topic]} ${fmt(a.target)}`,
    a.topic === 'exercise' && a.total !== null && `total ${fmt(a.total)}`,
    `${a.values.length} day${a.values.length === 1 ? '' : 's'} logged`,
  ]
  return (
    <div className="mt-2.5 grid min-w-[min(300px,70vw)] gap-1 rounded-xl bg-card p-3.5 text-card-foreground shadow-card">
      <small className="text-xs text-muted-foreground">{a.label} · {range}</small>
      {a.avg !== null && (
        <strong className="text-2xl font-semibold tracking-tight tabular-nums">
          {fmt(a.avg)}{a.values.length > 1 && <span className="text-sm font-normal text-muted-foreground"> a day on average</span>}
        </strong>
      )}
      <small className="text-xs text-muted-foreground">{facts.filter(Boolean).join(' · ')}</small>
      {a.values.length > 1 && (
        <div className="relative mt-2 flex h-16 items-end gap-1" role="img" aria-label={a.values.map((v) => `${shortDate(v.day)}: ${fmt(v.value)}`).join(', ')}>
          {a.target !== null && <span className="absolute inset-x-0 border-t border-dashed border-muted-foreground/60" style={{ bottom: `${(a.target / top) * 100}%` }} aria-hidden />}
          {a.values.map((v) => (
            <span key={v.day} title={`${shortDate(v.day)}: ${fmt(v.value)}`} className="min-w-1 flex-1 rounded-t-[3px] bg-(--series-1)" style={{ height: `${Math.max(4, (v.value / top) * 100)}%` }} />
          ))}
        </div>
      )}
      {openLink('/health/trends', 'Open Trends')}
    </div>
  )
}

export default function Chat({ onClose, className }: { onClose?: () => void; className?: string }) {
  const money = useMoney()
  const me = useMe().data
  const firstName = me?.name.split(' ')[0]
  const health = me?.health ?? false
  const categories = useCategories()
  const catById = new Map(categories.data?.map((c) => [c.id, c]))
  const history = useQuery({ queryKey: ['chat'], queryFn: async () => stamp(await api<ChatMessage[]>('/assistant/messages')) })
  const [text, setText] = useState('')
  const [failed, setFailed] = useState<{ text: string; error: string } | null>(null) // last unsent message
  const [now, setNow] = useState(() => Date.now())
  const log = useRef<HTMLDivElement>(null)

  const send = useMutation({
    mutationFn: ({ message, voice = false }: { message: string; voice?: boolean }) =>
      api<ChatMessage[]>('/assistant/chat', { method: 'POST', body: { message, voice, today: today(), now: nowHHMM() } }),
    onMutate: () => setFailed(null),
    onSuccess: (turn) => {
      queryClient.setQueryData<Item[]>(['chat'], (old = []) => [...old, ...stamp(turn)])
      if (turn.some((m) => m.logged.length)) refreshExpenseData()
      if (turn.some((m) => m.ious.length)) refreshIous()
      if (turn.some((m) => m.health)) refreshHealth()
    },
    onError: (e, { message }) => setFailed({ text: message, error: e.message }),
  })

  // voice: record -> transcribe (Whisper) -> sent like a typed message, marked as spoken
  const [micOk] = useState(canRecord)
  const [voiceNote, setVoiceNote] = useState<string | null>(null) // why a take wasn't sent
  const transcribe = useMutation({
    mutationFn: (blob: Blob) => {
      const form = new FormData()
      form.append('audio', blob, `voice.${extFor(blob.type)}`)
      return api<{ text: string }>('/assistant/transcribe', { method: 'POST', body: form })
    },
    onSuccess: ({ text: heard }) => send.mutate({ message: heard, voice: true }),
  })
  const sendTake = (take: Take) => {
    if (take.seconds < 0.8) return setVoiceNote('That was too short: tap the mic, say what you spent, then tap send.')
    if (!take.heardVoice) return setVoiceNote("I didn't hear anything. Check your mic and try again.")
    transcribe.mutate(take.blob)
  }
  const voice = useVoiceRecorder(60, sendTake) // a minute at most, then it sends by itself
  const startVoice = () => {
    setVoiceNote(null)
    transcribe.reset()
    void voice.start()
  }
  const stopAndSend = async () => {
    const take = await voice.stop()
    if (take) sendTake(take)
  }
  const voiceProblem = voiceNote ?? voice.error ?? transcribe.error?.message
  const undo = useMutation({
    mutationFn: (id: string) => api(`/expenses/${id}`, { method: 'DELETE' }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['chat'] })
      refreshExpenseData()
    },
  })
  const clear = useMutation({
    mutationFn: () => api('/assistant/messages', { method: 'DELETE' }),
    onSuccess: () => queryClient.setQueryData(['chat'], []),
  })

  const msgs = history.data ?? []
  const busy = send.isPending || transcribe.isPending
  const ready = !!text.trim() && !busy // something to send, and not already sending
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [msgs.length, send.isPending, transcribe.isPending, failed])

  // tick once a second only while some undo is still open
  const undoOpenUntil = Math.max(0, ...msgs.filter((m) => m.logged.some((e) => !e.removed)).map((m) => m.undoUntil))
  useEffect(() => {
    if (undoOpenUntil <= Date.now()) return
    const timer = setInterval(() => {
      setNow(Date.now())
      if (Date.now() > undoOpenUntil) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [undoOpenUntil])

  const submit = (raw: string) => {
    const message = raw.trim()
    if (!message || busy) return
    setText('')
    setVoiceNote(null)
    send.mutate({ message })
  }

  return (
    <Card className={cn('chat min-h-80 flex-1 gap-0 overflow-hidden py-0', className)} aria-label="Assistant" role="region">
      <header className="flex items-center gap-3 px-4 py-3.5">
        <span className="relative flex-none">
          <Orb className="size-11" />
          <span className="absolute right-0 bottom-0 size-3 rounded-full bg-emerald-500 ring-2 ring-card" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold tracking-tight">Ask Mirrorly</h2>
          <p className="text-sm text-muted-foreground">{health ? 'Money, food & sleep · log or ask' : 'Money in & out · log or ask'}</p>
        </div>
        {msgs.length > 0 && (
          <Button
            variant="ghost" size="icon" className="text-muted-foreground" aria-label="Clear conversation" title="Clear conversation" disabled={clear.isPending}
            onClick={() => confirm('Clear the whole conversation? Logged expenses stay.') && clear.mutate()}
          >
            <RotateCcw aria-hidden />
          </Button>
        )}
        {onClose && (
          <Button variant="ghost" size="icon" className="text-muted-foreground" aria-label="Close assistant" title="Close" onClick={onClose}>
            <X aria-hidden />
          </Button>
        )}
      </header>

      {/* relative: keeps the absolutely positioned sr-only labels inside the scroller; without it they stretch the page */}
      <div className="chat-log relative flex flex-1 flex-col gap-3 overflow-y-auto bg-muted/40 p-4" ref={log} aria-live="polite">
        {history.isPending && (
          <Loading label="Loading conversation">
            {['48%', '66%', '38%', '58%'].map((w, i) => <span key={w} className={`skel bubble${i % 2 ? '' : ' mine'}`} style={{ width: w }} />)}
          </Loading>
        )}
        {history.error && <p className="text-sm text-destructive">{history.error.message}</p>}
        {history.data && msgs.length === 0 && !busy && !failed && (
          <div className="chat-empty my-auto grid justify-items-center gap-3 text-center">
            <Orb className="mb-1 size-16" />
            <div>
              <p className="font-semibold tracking-tight">Hi {firstName}, I'm Mirrorly</p>
              <p className="text-sm text-muted-foreground">{health ? 'Tell me what you spent, ate or slept, or ask about your spending. Try:' : 'Tell me what you spent or lent, or ask about your spending. Try:'}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {(health ? [...SUGGESTIONS, ...HEALTH_SUGGESTIONS] : SUGGESTIONS).map((s) => (
                <button key={s} className="rounded-full bg-card px-3.5 py-2 text-sm shadow-card transition-colors hover:bg-accent hover:text-accent-foreground" onClick={() => submit(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {msgs.map((m) => (
          <div key={m.id} className={cn('msg', bubble(m.role), (m.logged.length > 0 || m.answer) && 'max-w-[min(100%,560px)]')}>
            <p>
              {m.voice && <><Mic className="mr-1.5 inline size-3.5 align-[-2px] opacity-75" aria-hidden /><span className="sr-only">Voice message: </span></>}
              {m.content}
            </p>
            {m.logged.length > 0 && (
              <ul className="mt-2.5 grid gap-1.5">
                {m.logged.map((e) => {
                  const cat = catById.get(e.category_id)
                  return (
                    <li key={e.id} className={cn('flex items-center gap-2.5 rounded-xl bg-card py-2 pr-1.5 pl-2.5 text-card-foreground shadow-card', e.removed && 'opacity-60')}>
                      <CategoryAvatar cat={cat} />
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate text-sm font-medium">{e.note || cat?.name}</span>
                        <small className="truncate text-xs text-muted-foreground">
                          {[cat?.name, e.payment_method.toUpperCase(), e.spent_on !== today() && shortDate(e.spent_on)].filter(Boolean).join(' · ')}
                        </small>
                      </span>
                      <strong className={cn('text-sm font-semibold tabular-nums', e.removed && 'line-through')}>{money(e.amount)}</strong>
                      {e.removed ? <small className="pr-1 text-xs text-muted-foreground">Removed</small> : now < m.undoUntil && (() => {
                        const left = Math.min(UNDO_SECONDS, Math.ceil((m.undoUntil - now) / 1000))
                        return (
                          <Button
                            variant="ghost" size="sm" className="gap-1 px-2 text-xs text-primary tabular-nums" title="Undo (available for 1 minute)" disabled={undo.isPending}
                            aria-label={`Undo ${e.note || 'expense'}, ${left} seconds left`} onClick={() => undo.mutate(e.id)}
                          >
                            <Undo2 aria-hidden /> <span>{left}s</span>
                          </Button>
                        )
                      })()}
                    </li>
                  )
                })}
              </ul>
            )}
            {m.pots.length > 0 && <PotsLeft pots={m.pots} money={money} />}
            {m.answer && <AnswerCard a={m.answer} catById={catById} money={money} />}
            {m.ious.length > 0 && <IouCards ious={m.ious} money={money} />}
            {health && m.health && <HealthCard h={m.health} />}
            {health && m.health_answer && <HealthAnswerCard a={m.health_answer} />}
          </div>
        ))}

        {transcribe.isPending && ( // my voice message, being turned into text
          <div className={cn(bubble('user'), 'typing flex items-center gap-1.5 py-3')} role="status">
            <Mic className="mr-1 size-4" aria-hidden /><span className="sr-only">Listening to your voice message…</span><i /><i /><i />
          </div>
        )}
        {send.isPending && (
          <>
            <div className={bubble('user')}>
              <p>{send.variables.voice && <Mic className="mr-1.5 inline size-3.5 align-[-2px] opacity-75" aria-hidden />}{send.variables.message}</p>
            </div>
            <div className={cn(bubble('assistant'), 'typing flex gap-1.5 py-4 text-muted-foreground')} role="status"><span className="sr-only">Thinking…</span><i /><i /><i /></div>
          </>
        )}
        {failed && (
          <>
            <div className={cn(bubble('user'), 'opacity-60')}><p>{failed.text}</p></div>
            <div className={cn(bubble('assistant'), 'text-destructive')}>
              <p>{failed.error}</p>
              <Button variant="secondary" size="sm" className="mt-2 rounded-full text-foreground" onClick={() => submit(failed.text)}>Retry</Button>
            </div>
          </>
        )}
        {undo.error && <p className="text-sm text-destructive">Couldn't undo: {undo.error.message}</p>}
      </div>

      {voiceProblem && <p className="px-5 pt-2 text-xs text-destructive" role="alert">{voiceProblem}</p>}
      {/* one composer pill: the button inside it is the mic while the field is empty, send once there's text;
          while recording, the pill becomes the recorder (cancel, timer, live waveform, send) */}
      <form className="p-3" onSubmit={(e) => { e.preventDefault(); submit(text) }}>
        {voice.recording ? (
          <div
            className="flex items-center gap-2 rounded-full bg-card p-1.5 shadow-card ring-[3px] ring-rose-500/15"
            role="group" aria-label="Recording a voice message" onKeyDown={(e) => e.key === 'Escape' && voice.cancel()}
          >
            <Button type="button" variant="ghost" size="icon" className="size-9 flex-none rounded-full text-muted-foreground" aria-label="Cancel recording" onClick={voice.cancel}>
              <X className="size-[1.125rem]" aria-hidden />
            </Button>
            <span className="flex flex-none items-center gap-2 text-sm font-medium tabular-nums" role="timer">
              <span className="size-2.5 animate-pulse rounded-full bg-rose-500" aria-hidden />
              {Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, '0')}
            </span>
            <span className="flex h-8 min-w-0 flex-1 items-center justify-center gap-[3px] overflow-hidden" aria-hidden>
              {voice.levels.map((l, i) => (
                <span key={i} className="w-[3px] flex-none rounded-full bg-linear-to-t from-indigo-500 to-fuchsia-500 transition-[height] duration-75" style={{ height: `${Math.max(12, l * 100)}%` }} />
              ))}
            </span>
            <Button
              type="button" size="icon" aria-label="Send voice message" autoFocus onClick={stopAndSend}
              className="size-9 flex-none rounded-full bg-linear-135 from-indigo-500 to-fuchsia-500 text-white shadow-md shadow-indigo-500/30 hover:brightness-110"
            >
              <ArrowUp className="size-[1.125rem]" strokeWidth={2.5} aria-hidden />
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-full bg-muted p-1.5 pl-5 transition-[background-color,box-shadow] focus-within:bg-card focus-within:shadow-card focus-within:ring-[3px] focus-within:ring-ring/20">
            <input
              value={text} onChange={(e) => { setText(e.target.value); setVoiceNote(null) }} maxLength={1000} aria-label="Message"
              placeholder={micOk ? 'Type, or tap the mic and speak' : 'e.g. Bought a bag for 2500'}
              className="h-9 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
            />
            {micOk && !text.trim() ? (
              <Button
                type="button" size="icon" aria-label="Speak your message" title="Speak" disabled={busy} onClick={startVoice}
                className="size-9 flex-none rounded-full bg-foreground/10 text-foreground transition-all hover:bg-linear-135 hover:from-indigo-500 hover:to-fuchsia-500 hover:text-white"
              >
                <Mic className="size-[1.125rem]" aria-hidden />
              </Button>
            ) : (
              <Button
                size="icon" aria-label="Send" disabled={!ready}
                className={cn(
                  'size-9 flex-none rounded-full transition-all disabled:opacity-100',
                  ready ? 'bg-linear-135 from-indigo-500 to-fuchsia-500 text-white shadow-md shadow-indigo-500/30 hover:brightness-110' : 'bg-foreground/10 text-muted-foreground',
                )}
              >
                <ArrowUp className="size-[1.125rem]" strokeWidth={2.5} aria-hidden />
              </Button>
            )}
          </div>
        )}
      </form>
    </Card>
  )
}
