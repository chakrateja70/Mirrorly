import { useMutation } from '@tanstack/react-query'
import {
  ArrowDownLeft, ArrowRight, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, HandCoins, History, Pencil, Plus,
  Repeat, Trash2, Undo2, Wallet,
} from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar-lazy'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { api, thisMonth, today, type Category, type Goal, type Income, type MoneyView } from '../../api'
import { useMoney } from '../../auth/useMe'
import { SkeletonList } from '../../Skeleton'
import CategoryAvatar from './CategoryAvatar'
import { iso, ordinal, parseDay } from './filters'
import { refreshExpenseData, useCategories, useIncomes, useMoneyView, useRecurring, useSummary } from './queries'

const cents = (x: string | number) => Math.round(Number(x) * 100)
const SPENDING = 'Spending'
const SPENDING_COLOR = 'var(--primary)'
const DEFAULT_POTS = ['Savings', 'Stocks', 'Clothing', 'Grooming', 'Food'] // the backend's POTS, offered first
const COLORS = ['var(--series-3)', 'var(--series-5)', 'var(--series-4)', 'var(--series-2)', 'var(--series-1)'] // in DEFAULT_POTS order
type Fmt = (cents: number) => string
type Cats = Category[]

/** Default pots keep their colour everywhere; your own pot takes its category's colour (Rent pot = Rent category), else gray. */
function potColor(name: string, cats: Cats) {
  if (name.toLowerCase() === SPENDING.toLowerCase()) return SPENDING_COLOR
  const i = DEFAULT_POTS.findIndex((p) => p.toLowerCase() === name.toLowerCase())
  return i >= 0 ? COLORS[i] : cats.find((c) => c.name.toLowerCase() === name.toLowerCase())?.color ?? 'var(--fold)'
}
/** A pot that expenses come out of: one named like a category. Others (Savings, Stocks) are just set aside. */
const spentFrom = (name: string, cats: Cats) => cats.some((c) => c.name.toLowerCase() === name.toLowerCase())

/** '2026-11' + n months -> '2026-12' */
const addMonths = (month: string, n: number) => iso(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1)).slice(0, 7)
const monthLabel = (month: string, year = true) => parseDay(`${month}-01`).toLocaleDateString(undefined, year ? { month: 'short', year: 'numeric' } : { month: 'long' })
const shortDay = (d: string) => parseDay(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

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

const CardTitle = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="flex items-center justify-between gap-2 px-4 pt-2 pb-1">
    <h3 className="font-semibold tracking-tight">{children}</h3>
    {action}
  </div>
)

/** Money in (each income split into pots) and money out (every expense comes out of a pot), month by month. */
export default function MoneyPage() {
  const [month, setMonth] = useState(thisMonth)
  // undefined = closed, null = adding, Income = editing
  const [editing, setEditing] = useState<Income | null | undefined>(undefined)
  const view = useMoneyView(month)
  const cats = useCategories().data ?? []
  const money = useMoney()
  const fmt: Fmt = (c) => money(c / 100)
  const v = view.data
  const past = month < thisMonth()

  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1" role="group" aria-label="Month">
          <Button variant="ghost" size="icon" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft aria-hidden /></Button>
          <span className="min-w-36 text-center font-semibold tabular-nums" aria-live="polite">{parseDay(`${month}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
          <Button variant="ghost" size="icon" aria-label="Next month" disabled={month >= thisMonth()} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight aria-hidden /></Button>
        </div>
        {v && cents(v.income) > 0 && <Button onClick={() => setEditing(null)}><Plus aria-hidden /> Add money</Button>}
      </div>

      {view.error && <p className="text-destructive" role="alert">{view.error.message}</p>}
      {!v ? <SkeletonList label="Loading" rows={4} /> : (
        <>
          {past && <Recap month={month} v={v} cats={cats} fmt={fmt} />}
          {cents(v.income) === 0
            ? <Start monthName={monthLabel(month, false)} spent={cents(v.spent)} carried={cents(v.carried)} fmt={fmt} onAdd={() => setEditing(null)} />
            : <Overview month={month} v={v} cats={cats} fmt={fmt} onEdit={setEditing} />}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Goals v={v} cats={cats} fmt={fmt} />
            <Bills cats={cats} fmt={fmt} />
          </div>
        </>
      )}

      {editing !== undefined && v && <AddMoney month={month} income={editing} potNames={v.pot_names} cats={cats} fmt={fmt} onClose={() => setEditing(undefined)} />}
    </section>
  )
}

/** A month with no money added yet: what this page does, in three steps. */
function Start({ monthName, spent, carried, fmt, onAdd }: { monthName: string; spent: number; carried: number; fmt: Fmt; onAdd: () => void }) {
  const steps = [
    ['Add your salary', 'Whatever came in this month.'],
    ['Split it into pots', 'Savings, stocks, rent, food… add your own. The rest is for spending.'],
    ['Spend as usual', 'Every expense you log comes out of a pot, so you always see what’s left.'],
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

/** A finished month in a few lines: in, out, kept, against the month before, the biggest category, pots that ran over. */
function Recap({ month, v, cats, fmt }: { month: string; v: MoneyView; cats: Cats; fmt: Fmt }) {
  const now = useSummary(month).data
  const before = useSummary(addMonths(month, -1)).data
  const income = cents(v.income)
  const spent = cents(v.spent)
  const prev = before ? cents(before.total) : 0
  const change = prev > 0 ? Math.round(((spent - prev) / prev) * 100) : null
  const top = now?.by_category[0]
  const over = v.pots.filter((p) => cents(p.planned) > 0 && cents(p.spent) > cents(p.planned))
  const lines: [string, string, string?][] = [
    ...(income ? [['Kept', income - spent >= 0 ? fmt(income - spent) : `−${fmt(spent - income)}`, income - spent >= 0 ? 'text-good' : 'text-critical'] as [string, string, string]] : []),
    ['Spent', fmt(spent), undefined],
    ...(change !== null ? [['vs. ' + monthLabel(addMonths(month, -1), false), `${change > 0 ? '+' : ''}${change}%`, change > 0 ? 'text-critical' : 'text-good'] as [string, string, string]] : []),
    ...(top && cents(top.spent) > 0 ? [['Most on', `${top.name} · ${fmt(cents(top.spent))}`, undefined] as [string, string, undefined]] : []),
  ]
  return (
    <Card className="gap-3 px-5 py-4">
      <h2 className="flex items-center gap-2 font-semibold tracking-tight"><History className="size-4 text-primary" aria-hidden /> {monthLabel(month, false)} in short</h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        {lines.map(([k, val, tone]) => (
          <div key={k} className="grid min-w-0">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className={cn('truncate text-sm font-semibold tabular-nums', tone)}>{val}</dd>
          </div>
        ))}
      </dl>
      {over.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
          Went over:
          {over.map((p) => (
            <span key={p.name} className="inline-flex items-center gap-1 rounded-full bg-critical/10 px-2 py-0.5 text-xs font-medium text-critical">
              <span className="size-2 rounded-full" style={{ background: potColor(p.name, cats) }} aria-hidden />{p.name} by {fmt(cents(p.spent) - cents(p.planned))}
            </span>
          ))}
        </p>
      )}
    </Card>
  )
}

/** One hero for what matters day to day (Spending), one list of the pots, one list of what came in: each number shown once. */
function Overview({ month, v, cats, fmt, onEdit }: { month: string; v: MoneyView; cats: Cats; fmt: Fmt; onEdit: (i: Income) => void }) {
  const [moving, setMoving] = useState(false)
  const income = cents(v.income)
  const [spending, ...pots] = v.pots
  const budget = cents(spending.planned)
  const out = cents(spending.spent)
  const left = budget - out
  const days = daysLeft(month)
  const have = cents(v.carried) + income - cents(v.spent)
  const billsDue = cents(v.bills_due)
  const owedToYou = cents(v.owed_to_you)
  const youOwe = cents(v.you_owe)
  const undo = useMutation({ mutationFn: (id: string) => api(`/transfers/${id}`, { method: 'DELETE' }), onSuccess: refreshExpenseData })

  return (
    <>
      <Card className="gap-4 px-5 py-5">
        <div className="grid gap-1">
          <span className="text-sm font-medium text-muted-foreground">Left to spend in {monthLabel(month, false)}</span>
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
          {billsDue > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Repeat className="size-3.5" aria-hidden /> {fmt(billsDue)} of monthly bills still to come this month</p>
          )}
        </div>
        <dl className="grid grid-cols-3 gap-2 border-t border-border/60 pt-4">
          <Stat Icon={ArrowDownLeft} tone="text-good" label="Money in" value={fmt(income)} />
          <Stat Icon={ArrowUpRight} tone="text-critical" label="Spent" value={fmt(cents(v.spent))} />
          <Stat Icon={Wallet} tone="text-primary" label="You have" value={fmt(have)} note={cents(v.carried) ? `incl. ${fmt(cents(v.carried))} from before` : undefined} />
        </dl>
        {(owedToYou > 0 || youOwe > 0) && (
          <Link to="/ious" className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-muted">
            <HandCoins className="size-4 text-primary" aria-hidden />
            <span className="flex-1 text-muted-foreground">
              {owedToYou > 0 && <>Others owe you <strong className="font-semibold text-good tabular-nums">{fmt(owedToYou)}</strong></>}
              {owedToYou > 0 && youOwe > 0 && ' · '}
              {youOwe > 0 && <>You owe <strong className="font-semibold text-critical tabular-nums">{fmt(youOwe)}</strong></>}
            </span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
          </Link>
        )}
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card className="gap-0 py-2">
          <CardTitle action={<Button size="sm" variant="ghost" onClick={() => setMoving(true)}><ArrowRight aria-hidden /> Move money</Button>}>Pots</CardTitle>
          <ul className="divide-y divide-border/60">
            {pots.map((p) => <PotRow key={p.name} name={p.name} planned={cents(p.planned)} spent={cents(p.spent)} cats={cats} fmt={fmt} />)}
          </ul>
          {v.transfers.length > 0 && (
            <ul className="mx-4 mt-2 grid gap-1 rounded-xl bg-muted/60 p-2">
              {v.transfers.map((t) => (
                <li key={t.id} className="flex items-center gap-2 text-xs">
                  <span className="flex-1 text-muted-foreground">Moved <strong className="font-semibold text-foreground tabular-nums">{fmt(cents(t.amount))}</strong> {t.from_pot} → {t.to_pot}</span>
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={undo.isPending} onClick={() => undo.mutate(t.id)}><Undo2 className="size-3.5" aria-hidden /> Undo</Button>
                </li>
              ))}
            </ul>
          )}
          {undo.error && <p className="px-4 pt-1 text-sm text-destructive" role="alert">{undo.error.message}</p>}
          <p className="px-4 pt-2 text-xs text-muted-foreground">A pot named like a category (Food, Rent…) is where that category’s expenses come out of; everything else comes out of Spending.</p>
        </Card>
        <IncomeList month={month} fmt={fmt} onEdit={onEdit} />
      </div>

      {moving && <MoveMoney month={month} v={v} fmt={fmt} onClose={() => setMoving(false)} />}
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
function PotRow({ name, planned, spent, cats, fmt }: { name: string; planned: number; spent: number; cats: Cats; fmt: Fmt }) {
  const left = planned - spent
  const kept = !spentFrom(name, cats) && !spent
  const color = potColor(name, cats)
  return (
    <li className="grid gap-2 px-4 py-3">
      <div className="flex items-center gap-3">
        <CategoryAvatar name={name} color={color} />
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
          <span className="block h-full rounded-full" style={{ width: `${planned > 0 ? Math.min(100, (spent / planned) * 100) : 100}%`, background: left < 0 ? 'var(--critical)' : color }} />
        </div>
      )}
    </li>
  )
}

function IncomeList({ month, fmt, onEdit }: { month: string; fmt: Fmt; onEdit: (i: Income) => void }) {
  const incomes = useIncomes(month)
  const remove = useMutation({
    mutationFn: (id: string) => api(`/incomes/${id}`, { method: 'DELETE' }),
    onSuccess: refreshExpenseData,
  })
  if (!incomes.data?.length) return null
  return (
    <Card className="gap-0 py-2">
      <CardTitle>Money in</CardTitle>
      {remove.error && <p className="px-4 text-sm text-destructive" role="alert">{remove.error.message}</p>}
      <ul className="divide-y divide-border/60">
        {incomes.data.map((i) => (
          <li key={i.id} className="flex items-center gap-1 py-1 pr-2 pl-2">
            <button className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/60" onClick={() => onEdit(i)} aria-label={`Edit ${i.source}`}>
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-sm font-medium">{i.source}</span>
                <small className="text-xs text-muted-foreground">{shortDay(i.received_on)}</small>
              </span>
              <span className="text-sm font-semibold text-good tabular-nums">+{fmt(cents(i.amount))}</span>
              <Pencil className="size-3.5 text-muted-foreground" aria-hidden />
            </button>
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

/** Add or edit money that came in: amount first, then the split with a live preview. Your own pots can be added. */
function AddMoney({ month, income, potNames, cats, fmt, onClose }: {
  month: string; income: Income | null; potNames: string[]; cats: Cats; fmt: Fmt; onClose: () => void
}) {
  const t = today()
  const own = (split: Income['split']) => Object.fromEntries(split.filter((p) => p.name !== SPENDING).map((p) => [p.name, String(Number(p.amount))]))
  const [amount, setAmount] = useState(income ? String(Number(income.amount)) : '')
  const [source, setSource] = useState(income?.source ?? 'Salary')
  const [day, setDay] = useState(income?.received_on ?? (t.startsWith(month) ? t : `${month}-01`))
  const [dayOpen, setDayOpen] = useState(false)
  const [parts, setParts] = useState<Record<string, string>>(() => (income ? own(income.split) : {})) // pot -> amount typed
  const [newPot, setNewPot] = useState('')
  // the latest money in from the month before, to repeat its split
  const last = useIncomes(addMonths(month, -1)).data?.[0]
  const names = [...new Set([...potNames, ...Object.keys(parts)].filter((n) => n.toLowerCase() !== SPENDING.toLowerCase()))]
  const total = cents(amount || 0)
  const rest = total - names.reduce((s, n) => s + cents(parts[n] || 0), 0)
  const over = total > 0 && rest < 0
  const preview = [{ name: SPENDING, value: Math.max(0, rest), color: SPENDING_COLOR }, ...names.map((n) => ({ name: n, value: cents(parts[n] || 0), color: potColor(n, cats) }))]

  const save = useMutation({
    mutationFn: (body: object) => (income ? api(`/incomes/${income.id}`, { method: 'PUT', body }) : api('/incomes', { method: 'POST', body })),
    onSuccess: async () => { await refreshExpenseData(); onClose() },
  })
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    save.mutate({ source, received_on: day, amount, split: names.filter((n) => Number(parts[n]) > 0).map((n) => ({ name: n, amount: parts[n] })) })
  }
  const addPot = () => {
    const name = newPot.trim().replace(/\s+/g, ' ')
    if (!name || name.toLowerCase() === SPENDING.toLowerCase()) return
    const known = names.find((n) => n.toLowerCase() === name.toLowerCase())
    setParts({ ...parts, [known ?? name]: parts[known ?? name] ?? '' })
    setNewPot('')
  }
  const repeatLast = () => {
    if (!last) return
    setAmount(String(Number(last.amount)))
    setSource(last.source)
    setParts(own(last.split))
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="grid gap-5" onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>{income ? 'Edit money in' : 'Add money'}</DialogTitle>
            <DialogDescription>Put some aside in pots. The rest is yours to spend.</DialogDescription>
          </DialogHeader>

          {!income && last && (
            <button type="button" onClick={repeatLast} className="flex items-center gap-2 justify-self-start rounded-full bg-accent/70 px-3 py-1.5 text-xs font-medium text-accent-foreground hover:bg-accent">
              <Repeat className="size-3.5" aria-hidden /> Same as {monthLabel(addMonths(month, -1), false)}: {last.source} {fmt(cents(last.amount))}
            </button>
          )}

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
                <Input id="money-source" maxLength={50} value={source} onChange={(e) => setSource(e.target.value)} placeholder="Salary, bonus…" />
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
            {names.map((name) => (
              <div key={name} className="grid grid-cols-[2.25rem_minmax(0,1fr)_8.5rem] items-center gap-3">
                <CategoryAvatar name={name} color={potColor(name, cats)} />
                <Label htmlFor={`pot-${name}`} className="truncate font-medium">{name}</Label>
                <div className="relative">
                  <Input
                    id={`pot-${name}`} type="number" inputMode="decimal" step="0.01" min="0" placeholder="0" className="pr-10 tabular-nums"
                    value={parts[name] ?? ''} onChange={(e) => setParts({ ...parts, [name]: e.target.value })}
                  />
                  {total > 0 && Number(parts[name]) > 0 && <small className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[0.7rem] text-muted-foreground">{Math.round((cents(parts[name]) / total) * 100)}%</small>}
                </div>
              </div>
            ))}
            <div className="flex gap-2">
              <Input
                aria-label="New pot name" maxLength={50} placeholder="Add your own pot: Rent, Travel…" value={newPot}
                onChange={(e) => setNewPot(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPot() } }}
              />
              <Button type="button" variant="secondary" disabled={!newPot.trim()} onClick={addPot}><Plus aria-hidden /> Add</Button>
            </div>
            <small className="text-xs text-muted-foreground">Name a pot like a category (e.g. Rent) and that category’s expenses come out of it.</small>
          </fieldset>

          <div className={cn('grid gap-2 rounded-xl p-3', over ? 'bg-critical/10' : 'bg-muted/60')}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-medium">Left for spending</span>
              <strong className={cn('text-lg font-semibold tabular-nums', over && 'text-critical')}>{total ? (over ? `−${fmt(-rest)}` : fmt(rest)) : '—'}</strong>
            </div>
            {total > 0 && !over && <><SplitBar parts={preview} total={total} className="h-2.5" /><Legend parts={preview} fmt={fmt} /></>}
            {over && <p className="text-sm text-critical" role="alert">Your pots add up to {fmt(-rest)} more than you got. Lower one of them.</p>}
          </div>

          {save.error && <p className="text-sm text-destructive" role="alert">{save.error.message}</p>}
          <DialogFooter className="flex-row justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={save.isPending || !total || over}>{save.isPending ? 'Saving…' : 'Save'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const selectClass = 'h-10 w-full rounded-lg bg-muted px-2.5 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/25'

/** Take money from a pot with some left and put it in another (Food ran out: 1,000 from Spending). */
function MoveMoney({ month, v, fmt, onClose }: { month: string; v: MoneyView; fmt: Fmt; onClose: () => void }) {
  const sources = v.pots.filter((p) => cents(p.planned) - cents(p.spent) > 0)
  const [from, setFrom] = useState(sources[0]?.name ?? '')
  const targets = [...new Set([...v.pots.map((p) => p.name), ...v.pot_names, SPENDING])].filter((n) => n !== from)
  const [to, setTo] = useState(() => v.pots.find((p) => cents(p.spent) > cents(p.planned))?.name ?? targets[0] ?? '')
  const [amount, setAmount] = useState('')
  const src = sources.find((p) => p.name === from)
  const available = src ? cents(src.planned) - cents(src.spent) : 0
  const move = useMutation({
    mutationFn: () => api('/transfers', { method: 'POST', body: { month, from_pot: from, to_pot: to, amount } }),
    onSuccess: async () => { await refreshExpenseData(); onClose() },
  })
  const tooMuch = cents(amount || 0) > available

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); move.mutate() }}>
          <DialogHeader>
            <DialogTitle>Move money</DialogTitle>
            <DialogDescription>From a pot with some left to one that needs more, this month.</DialogDescription>
          </DialogHeader>
          {!sources.length ? <p className="text-sm text-muted-foreground">No pot has money left to move this month.</p> : (
            <>
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="move-from" className="text-xs text-muted-foreground">From</Label>
                  <select id="move-from" className={selectClass} value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value === to) setTo(targets.find((n) => n !== e.target.value) ?? '') }}>
                    {sources.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                  </select>
                </div>
                <ArrowRight className="mb-3 size-4 text-muted-foreground" aria-hidden />
                <div className="grid gap-1.5">
                  <Label htmlFor="move-to" className="text-xs text-muted-foreground">To</Label>
                  <select id="move-to" className={selectClass} value={to} onChange={(e) => setTo(e.target.value)}>
                    {targets.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="move-amount">Amount</Label>
                <Input id="move-amount" autoFocus type="number" inputMode="decimal" step="0.01" min="0.01" required className="tabular-nums" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <small className={cn('text-xs', tooMuch ? 'text-critical' : 'text-muted-foreground')}>{from} has {fmt(available)} left</small>
              </div>
            </>
          )}
          {move.error && <p className="text-sm text-destructive" role="alert">{move.error.message}</p>}
          <DialogFooter className="flex-row justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={move.isPending || !sources.length || !to || !(Number(amount) > 0) || tooMuch}>{move.isPending ? 'Moving…' : 'Move'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Targets for pots across months (Savings: 1,00,000 by June) and how much to put in each month to get there. */
function Goals({ v, cats, fmt }: { v: MoneyView; cats: Cats; fmt: Fmt }) {
  const [editing, setEditing] = useState<Goal | null | undefined>(undefined)
  const remove = useMutation({ mutationFn: (id: string) => api(`/goals/${id}`, { method: 'DELETE' }), onSuccess: refreshExpenseData })
  return (
    <Card className="gap-0 py-2">
      <CardTitle action={<Button size="sm" variant="ghost" onClick={() => setEditing(null)}><Plus aria-hidden /> Set a goal</Button>}>Goals</CardTitle>
      {!v.goals.length ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">Save toward something: give a pot a target and a month, and see how much to put in each salary.</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {v.goals.map((g) => {
            const saved = cents(g.saved)
            const target = cents(g.target)
            const done = saved >= target
            const late = !done && g.by_month !== null && g.by_month < thisMonth()
            return (
              <li key={g.id} className="grid gap-2 px-4 py-3">
                <div className="flex items-center gap-3">
                  <CategoryAvatar name={g.pot} color={potColor(g.pot, cats)} />
                  <button className="grid min-w-0 flex-1 text-left" onClick={() => setEditing(g)} aria-label={`Edit the ${g.pot} goal`}>
                    <strong className="text-sm font-semibold">{g.pot}{g.by_month && <span className="font-normal text-muted-foreground"> · by {monthLabel(g.by_month)}</span>}</strong>
                    <small className={cn('text-xs', done ? 'text-good' : late ? 'text-critical' : 'text-muted-foreground')}>
                      {done ? 'Reached!' : late ? 'Past its month' : g.per_month ? `${fmt(cents(g.per_month))}/month to make it` : `${fmt(target - saved)} to go`}
                    </small>
                  </button>
                  <span className="text-right text-sm font-semibold tabular-nums">{fmt(Math.max(0, saved))}<small className="block text-xs font-normal text-muted-foreground">of {fmt(target)}</small></span>
                  <Button variant="ghost" size="icon" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label={`Delete the ${g.pot} goal`} disabled={remove.isPending} onClick={() => confirm(`Delete the ${g.pot} goal?`) && remove.mutate(g.id)}>
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <div className="ml-12 h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-label={`${g.pot} goal`} aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.max(0, saved)}>
                  <span className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, saved / target) * 100)}%`, background: done ? 'var(--good)' : potColor(g.pot, cats) }} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {remove.error && <p className="px-4 text-sm text-destructive" role="alert">{remove.error.message}</p>}
      {editing !== undefined && <GoalDialog goal={editing} potNames={v.pot_names} onClose={() => setEditing(undefined)} />}
    </Card>
  )
}

function GoalDialog({ goal, potNames, onClose }: { goal: Goal | null; potNames: string[]; onClose: () => void }) {
  const [pot, setPot] = useState(goal?.pot ?? potNames[0] ?? 'Savings')
  const [target, setTarget] = useState(goal ? String(Number(goal.target)) : '')
  const [by, setBy] = useState(goal?.by_month ?? '')
  const save = useMutation({
    mutationFn: () => api('/goals', { method: 'PUT', body: { pot, target, by_month: by || null } }),
    onSuccess: async () => { await refreshExpenseData(); onClose() },
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          <DialogHeader>
            <DialogTitle>{goal ? `${goal.pot} goal` : 'Set a goal'}</DialogTitle>
            <DialogDescription>Everything you put in the pot counts toward it, month after month.</DialogDescription>
          </DialogHeader>
          {!goal && (
            <div className="grid gap-1.5">
              <Label htmlFor="goal-pot">Pot</Label>
              <select id="goal-pot" className={selectClass} value={pot} onChange={(e) => setPot(e.target.value)}>
                {potNames.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="goal-target">Target</Label>
            <Input id="goal-target" autoFocus type="number" inputMode="decimal" step="0.01" min="0.01" required placeholder="100000" className="tabular-nums" value={target} onChange={(e) => setTarget(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="goal-by">By <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input id="goal-by" type="month" min={thisMonth()} value={by} onChange={(e) => setBy(e.target.value)} />
          </div>
          {save.error && <p className="text-sm text-destructive" role="alert">{save.error.message}</p>}
          <DialogFooter className="flex-row justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={save.isPending || !(Number(target) > 0)}>{save.isPending ? 'Saving…' : 'Save'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Monthly bills: added as an expense on the same day every month. Made with "Repeat every month" when adding an expense. */
function Bills({ cats, fmt }: { cats: Cats; fmt: Fmt }) {
  const bills = useRecurring()
  const stop = useMutation({ mutationFn: (id: string) => api(`/recurring/${id}`, { method: 'DELETE' }), onSuccess: refreshExpenseData })
  const catById = new Map(cats.map((c) => [c.id, c]))
  const total = (bills.data ?? []).reduce((s, b) => s + cents(b.amount), 0)
  return (
    <Card className="gap-0 py-2">
      <CardTitle action={total > 0 && <span className="text-sm font-semibold tabular-nums text-muted-foreground">{fmt(total)}/month</span>}>Monthly bills</CardTitle>
      {bills.error && <p className="px-4 text-sm text-destructive" role="alert">{bills.error.message}</p>}
      {bills.data && !bills.data.length && (
        <p className="px-4 py-3 text-sm text-muted-foreground">Rent, EMIs, subscriptions: when you add an expense, tick <strong className="font-medium text-foreground">Repeat every month</strong> and it’s added for you each month.</p>
      )}
      <ul className="divide-y divide-border/60">
        {bills.data?.map((b) => {
          const cat = catById.get(b.category_id)
          return (
            <li key={b.id} className="flex items-center gap-3 px-4 py-2.5">
              <CategoryAvatar cat={cat} />
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-sm font-medium">{b.note || cat?.name || 'Bill'}</span>
                <small className="truncate text-xs text-muted-foreground">On the {ordinal(b.day)} · next {shortDay(b.next_on)}</small>
              </span>
              <span className="text-sm font-semibold tabular-nums">{fmt(cents(b.amount))}</span>
              <Button
                variant="ghost" size="icon" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label={`Stop ${b.note || cat?.name || 'this bill'}`}
                disabled={stop.isPending} onClick={() => confirm(`Stop adding ${b.note || cat?.name || 'this bill'} every month? Ones already added stay.`) && stop.mutate(b.id)}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          )
        })}
      </ul>
      {stop.error && <p className="px-4 text-sm text-destructive" role="alert">{stop.error.message}</p>}
    </Card>
  )
}
