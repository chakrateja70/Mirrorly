import { useMutation } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Plus, Trash2, Wallet } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar-lazy'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { api, thisMonth, today, type MoneyView } from '../../api'
import { useMoney } from '../../auth/useMe'
import { SkeletonList } from '../../Skeleton'
import CategoryAvatar from './CategoryAvatar'
import { iso, parseDay } from './filters'
import { refreshExpenseData, useIncomes, useMoneyView } from './queries'

const cents = (x: string | number) => Math.round(Number(x) * 100)
const SPENDING_COLOR = 'var(--primary)'
const COLORS = ['var(--series-3)', 'var(--series-5)', 'var(--series-4)', 'var(--series-2)', 'var(--series-1)'] // in POTS order
/** What a salary can be split into (the backend's POTS); the rest is Spending. Each pot keeps its colour everywhere. */
const POTS = ['Savings', 'Stocks', 'Clothing', 'Grooming', 'Food'] as const
const SPENT_FROM = new Set(['Clothing', 'Grooming', 'Food']) // categories with these names come out of their pot
const potColor = (name: string) => { const i = POTS.indexOf(name as (typeof POTS)[number]); return i < 0 ? SPENDING_COLOR : COLORS[i] }
type Fmt = (cents: number) => string

/** '2026-11' + n months -> '2026-12' */
const addMonths = (month: string, n: number) => iso(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1)).slice(0, 7)

/** Days left in the month, today included; null for a past month. */
function daysLeft(month: string) {
  if (month !== thisMonth()) return null
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate() + 1
}

/** Coloured segments, one per part: how a sum is divided. */
function SplitBar({ parts, total, className }: { parts: { name: string; value: number; color: string }[]; total: number; className?: string }) {
  return (
    <div className={cn('flex h-3 gap-0.5 overflow-hidden rounded-full bg-muted', className)} aria-hidden>
      {parts.filter((p) => p.value > 0).map((p) => <span key={p.name} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)}
    </div>
  )
}

const Legend = ({ parts, fmt }: { parts: { name: string; value: number; color: string }[]; fmt: Fmt }) => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
    {parts.filter((p) => p.value > 0).map((p) => (
      <li key={p.name} className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-full" style={{ background: p.color }} aria-hidden />
        {p.name} <strong className="font-semibold text-foreground tabular-nums">{fmt(p.value)}</strong>
      </li>
    ))}
  </ul>
)

/** Money in (each income split into pots) and money out (every expense comes out of a pot), month by month. */
export default function MoneyPage() {
  const [month, setMonth] = useState(thisMonth)
  const [adding, setAdding] = useState(false)
  const view = useMoneyView(month)
  const money = useMoney()
  const fmt: Fmt = (c) => money(c / 100)
  const v = view.data
  const monthName = parseDay(`${month}-01`).toLocaleDateString(undefined, { month: 'long' })

  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1" role="group" aria-label="Month">
          <Button variant="ghost" size="icon" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft aria-hidden /></Button>
          <span className="min-w-36 text-center font-semibold tabular-nums" aria-live="polite">{parseDay(`${month}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
          <Button variant="ghost" size="icon" aria-label="Next month" disabled={month >= thisMonth()} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight aria-hidden /></Button>
        </div>
        {v && cents(v.income) > 0 && <Button onClick={() => setAdding(true)}><Plus aria-hidden /> Add money</Button>}
      </div>

      {view.error && <p className="text-destructive" role="alert">{view.error.message}</p>}
      {!v ? <SkeletonList label="Loading" rows={4} />
        : cents(v.income) === 0 ? <Start monthName={monthName} spent={cents(v.spent)} carried={cents(v.carried)} fmt={fmt} onAdd={() => setAdding(true)} />
          : <Overview month={month} monthName={monthName} v={v} fmt={fmt} />}

      {adding && <AddMoney month={month} fmt={fmt} onClose={() => setAdding(false)} />}
    </section>
  )
}

/** A month with no money added yet: what this page does, in three steps. */
function Start({ monthName, spent, carried, fmt, onAdd }: { monthName: string; spent: number; carried: number; fmt: Fmt; onAdd: () => void }) {
  const steps = [
    ['Add your salary', 'Whatever came in this month.'],
    ['Split it into pots', 'Savings, stocks, clothing, grooming, food… the rest is for spending.'],
    ['Spend as usual', 'Every expense you log comes out of Spending, so you always see what’s left.'],
  ]
  return (
    <Card className="items-start gap-5 px-5 py-6">
      <span className="grid size-12 place-items-center rounded-2xl bg-accent text-accent-foreground"><Wallet aria-hidden /></span>
      <div className="grid gap-1">
        <h2 className="text-xl font-semibold tracking-tight">Add {monthName}’s salary</h2>
        <p className="text-sm text-muted-foreground">
          {spent > 0 ? `You’ve spent ${fmt(spent)} so far this month. ` : ''}
          {carried > 0 ? `${fmt(carried)} is left from earlier months. ` : ''}
          Track where your money goes in three steps:
        </p>
      </div>
      <ol className="grid gap-3">
        {steps.map(([title, text], i) => (
          <li key={title} className="flex gap-3">
            <span className="grid size-7 flex-none place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{i + 1}</span>
            <span className="grid"><strong className="text-sm font-semibold">{title}</strong><span className="text-sm text-muted-foreground">{text}</span></span>
          </li>
        ))}
      </ol>
      <Button size="lg" onClick={onAdd}><Plus aria-hidden /> Add money</Button>
    </Card>
  )
}

/** One hero for what matters day to day (Spending), one list of the pots, one list of what came in: each number shown once. */
function Overview({ month, monthName, v, fmt }: { month: string; monthName: string; v: MoneyView; fmt: Fmt }) {
  const income = cents(v.income)
  const [spending, ...pots] = v.pots
  const budget = cents(spending.planned)
  const out = cents(spending.spent)
  const left = budget - out
  const days = daysLeft(month)
  const have = cents(v.carried) + income - cents(v.spent)

  return (
    <>
      <Card className="gap-4 px-5 py-5">
        <div className="grid gap-1">
          <span className="text-sm font-medium text-muted-foreground">Left to spend in {monthName}</span>
          <strong className={cn('text-[clamp(2.2rem,9vw,2.8rem)] leading-none font-bold tracking-tight tabular-nums', left < 0 && 'text-critical')}>
            {left < 0 ? `−${fmt(-left)}` : fmt(left)}
          </strong>
        </div>
        <div className="grid gap-1.5">
          <div className="h-2.5 overflow-hidden rounded-full bg-muted" role="meter" aria-label="Spending used" aria-valuemin={0} aria-valuemax={budget} aria-valuenow={out}>
            <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${budget ? Math.min(100, (out / budget) * 100) : out ? 100 : 0}%`, background: left < 0 ? 'var(--critical)' : SPENDING_COLOR }} />
          </div>
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
            <span>{fmt(out)} of {fmt(budget)} spent</span>
            {left < 0 ? <span className="font-medium text-critical">{fmt(-left)} over</span>
              : days && left > 0 && <span className="flex items-center gap-1"><CalendarDays className="size-3.5" aria-hidden /> ≈ {fmt(Math.floor(left / days / 100) * 100)}/day · {days} day{days === 1 ? '' : 's'} left</span>}
          </div>
        </div>
        <dl className="grid grid-cols-3 gap-2 border-t border-border/60 pt-4">
          <Stat Icon={ArrowDownLeft} tone="text-good" label="Money in" value={fmt(income)} />
          <Stat Icon={ArrowUpRight} tone="text-critical" label="Spent" value={fmt(cents(v.spent))} />
          <Stat Icon={Wallet} tone="text-primary" label="You have" value={fmt(have)} note={cents(v.carried) ? `incl. ${fmt(cents(v.carried))} from before` : undefined} />
        </dl>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {pots.length > 0 && (
          <Card className="gap-0 py-2">
            <h3 className="px-4 pt-2 pb-1 font-semibold tracking-tight">Pots</h3>
            <ul className="divide-y divide-border/60">
              {pots.map((p) => <PotRow key={p.name} name={p.name} planned={cents(p.planned)} spent={cents(p.spent)} fmt={fmt} />)}
            </ul>
            <p className="px-4 pt-2 text-xs text-muted-foreground">Food, Clothing and Grooming expenses come out of their own pots; everything else out of Spending.</p>
          </Card>
        )}
        <IncomeList month={month} fmt={fmt} />
      </div>
    </>
  )
}

function Stat({ Icon, tone, label, value, note }: { Icon: typeof Wallet; tone: string; label: string; value: string; note?: string }) {
  return (
    <div className="grid min-w-0 content-start gap-0.5">
      <dt className="flex items-center gap-1 text-xs text-muted-foreground"><Icon className={cn('size-3.5', tone)} aria-hidden /> {label}</dt>
      <dd className="truncate text-sm font-semibold tabular-nums sm:text-base">{value}</dd>
      {note && <dd className="truncate text-[0.7rem] text-muted-foreground">{note}</dd>}
    </div>
  )
}

/** Set-aside pots (Savings, Stocks) are just an amount; pots that expenses come out of get a bar. */
function PotRow({ name, planned, spent, fmt }: { name: string; planned: number; spent: number; fmt: Fmt }) {
  const left = planned - spent
  const kept = !SPENT_FROM.has(name) && !spent
  return (
    <li className="grid gap-2 px-4 py-3">
      <div className="flex items-center gap-3">
        <CategoryAvatar name={name} color={potColor(name)} />
        <span className="grid min-w-0 flex-1">
          <strong className="truncate text-sm font-semibold">{name}</strong>
          <small className="truncate text-xs text-muted-foreground tabular-nums">{kept ? 'Set aside' : `${fmt(spent)} of ${fmt(planned)}`}</small>
        </span>
        <span className={cn('text-sm font-semibold tabular-nums', left < 0 && 'text-critical')}>
          {kept ? fmt(planned) : left < 0 ? `${fmt(-left)} over` : `${fmt(left)} left`}
        </span>
      </div>
      {!kept && (
        <div className="ml-12 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <span className="block h-full rounded-full" style={{ width: `${planned ? Math.min(100, (spent / planned) * 100) : 100}%`, background: left < 0 ? 'var(--critical)' : potColor(name) }} />
        </div>
      )}
    </li>
  )
}

function IncomeList({ month, fmt }: { month: string; fmt: Fmt }) {
  const incomes = useIncomes(month)
  const remove = useMutation({
    mutationFn: (id: string) => api(`/incomes/${id}`, { method: 'DELETE' }),
    onSuccess: refreshExpenseData,
  })
  if (!incomes.data?.length) return null
  return (
    <Card className="gap-0 py-2">
      <h3 className="px-4 pt-2 pb-1 font-semibold tracking-tight">Money in</h3>
      {remove.error && <p className="px-4 text-sm text-destructive" role="alert">{remove.error.message}</p>}
      <ul className="divide-y divide-border/60">
        {incomes.data.map((i) => (
          <li key={i.id} className="flex items-center gap-3 py-2 pr-2 pl-4">
            <span className="grid min-w-0 flex-1">
              <span className="truncate text-sm font-medium">{i.source}</span>
              <small className="text-xs text-muted-foreground">{parseDay(i.received_on).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small>
            </span>
            <span className="text-sm font-semibold text-good tabular-nums">+{fmt(cents(i.amount))}</span>
            <Button
              variant="ghost" size="icon" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label={`Delete ${i.source}`}
              disabled={remove.isPending} onClick={() => confirm(`Delete ${i.source} of ${fmt(cents(i.amount))}? Its pots go too.`) && remove.mutate(i.id)}
            >
              <Trash2 aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** Amount first, then the split with a live preview. Every pot starts empty (0). */
function AddMoney({ month, fmt, onClose }: { month: string; fmt: Fmt; onClose: () => void }) {
  const t = today()
  const [amount, setAmount] = useState('')
  const [day, setDay] = useState(t.startsWith(month) ? t : `${month}-01`)
  const [dayOpen, setDayOpen] = useState(false)
  const [parts, setParts] = useState<Record<string, string>>({}) // pot -> amount typed
  const total = cents(amount || 0)
  const rest = total - POTS.reduce((s, n) => s + cents(parts[n] || 0), 0)
  const over = total > 0 && rest < 0
  const preview = [{ name: 'Spending', value: Math.max(0, rest), color: SPENDING_COLOR }, ...POTS.map((n) => ({ name: n, value: cents(parts[n] || 0), color: potColor(n) }))]

  const add = useMutation({
    mutationFn: (body: object) => api('/incomes', { method: 'POST', body }),
    onSuccess: async () => { await refreshExpenseData(); onClose() },
  })
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    add.mutate({ source: f.source, received_on: day, amount, split: POTS.filter((n) => Number(parts[n]) > 0).map((n) => ({ name: n, amount: parts[n] })) })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="grid gap-5" onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>Add money</DialogTitle>
            <DialogDescription>Put some aside in pots. The rest is yours to spend.</DialogDescription>
          </DialogHeader>

          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="money-amount">How much came in?</Label>
              <Input
                id="money-amount" autoFocus type="number" inputMode="decimal" step="0.01" min="0.01" required placeholder="50000"
                className="h-14 text-2xl font-semibold tabular-nums" value={amount} onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1.5">
                <Label htmlFor="money-source" className="text-xs text-muted-foreground">From</Label>
                <Input id="money-source" name="source" maxLength={50} defaultValue="Salary" placeholder="Salary, bonus…" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="money-date" className="text-xs text-muted-foreground">On</Label>
                <Popover open={dayOpen} onOpenChange={setDayOpen}>
                  <PopoverTrigger asChild>
                    <Button id="money-date" type="button" variant="secondary" className="justify-start bg-muted font-normal">
                      <CalendarDays aria-hidden /> {parseDay(day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar mode="single" required autoFocus selected={parseDay(day)} defaultMonth={parseDay(day)} disabled={{ after: parseDay(t) }} onSelect={(d) => { setDay(iso(d)); setDayOpen(false) }} />
                  </PopoverContent>
                </Popover>
              </div>
            </div>
          </div>

          <fieldset className="grid gap-2.5">
            <legend className="mb-2 text-sm font-medium">Put some aside <span className="font-normal text-muted-foreground">(optional)</span></legend>
            {POTS.map((name) => (
              <div key={name} className="grid grid-cols-[2.25rem_minmax(0,1fr)_8.5rem] items-center gap-3">
                <CategoryAvatar name={name} color={potColor(name)} />
                <Label htmlFor={`pot-${name}`} className="font-medium">{name}</Label>
                <div className="relative">
                  <Input
                    id={`pot-${name}`} type="number" inputMode="decimal" step="0.01" min="0" placeholder="0" className="pr-10 tabular-nums"
                    value={parts[name] ?? ''} onChange={(e) => setParts({ ...parts, [name]: e.target.value })}
                  />
                  {total > 0 && Number(parts[name]) > 0 && <small className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[0.7rem] text-muted-foreground">{Math.round((cents(parts[name]) / total) * 100)}%</small>}
                </div>
              </div>
            ))}
          </fieldset>

          <div className={cn('grid gap-2 rounded-xl p-3', over ? 'bg-critical/10' : 'bg-muted/60')}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-medium">Left for spending</span>
              <strong className={cn('text-lg font-semibold tabular-nums', over && 'text-critical')}>{total ? (over ? `−${fmt(-rest)}` : fmt(rest)) : '—'}</strong>
            </div>
            {total > 0 && !over && <><SplitBar parts={preview} total={total} className="h-2.5" /><Legend parts={preview} fmt={fmt} /></>}
            {over && <p className="text-sm text-critical" role="alert">Your pots add up to {fmt(-rest)} more than you got. Lower one of them.</p>}
          </div>

          {add.error && <p className="text-sm text-destructive" role="alert">{add.error.message}</p>}
          <DialogFooter className="flex-row justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={add.isPending || !total || over}>{add.isPending ? 'Saving…' : 'Save'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
