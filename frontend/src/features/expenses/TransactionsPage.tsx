import { useMutation } from '@tanstack/react-query'
import { Check, CheckSquare, ChevronLeft, ChevronRight, Download, Plus, ReceiptText, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem } from '@/components/ui/pagination'
import { cn } from '@/lib/utils'
import { api, sumMoney, type Category, type Expense } from '../../api'
import { useMoney } from '../../auth/useMe'
import { SkeletonList } from '../../Skeleton'
import CategoryAvatar from './CategoryAvatar'
import ExpenseForm from './ExpenseForm'
import FilterBar from './FilterBar'
import { applyFilters, PAGE_SIZE, pageNumbers, useFilters, type Filters } from './filters'
import { prefetchExpensePage, refreshExpenseData, useCategories, useExpensePage } from './queries'

/** A CSV cell: quoted, and a leading = + - @ neutralized so a spreadsheet never runs it as a formula. */
const cell = (v: string) => `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`

/** Every expense matching the filters (not just this page) as a CSV file, for a spreadsheet, a CA or a backup. */
async function exportCsv(f: Filters, categories: Category[]) {
  const all = applyFilters(await api<Expense[]>(`/expenses?start=${f.start}&end=${f.end}`), f)
  const name = new Map(categories.map((c) => [c.id, c.name]))
  const rows = [['Date', 'Amount', 'Category', 'Paid with', 'Note'], ...all.map((e) => [e.spent_on, e.amount, name.get(e.category_id) ?? '', e.payment_method.toUpperCase(), e.note])]
  const blob = new Blob(['\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }) // BOM: Excel reads ₹ right
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `mirrorly-expenses-${f.start}-to-${f.end}.csv` })
  a.click()
  URL.revokeObjectURL(a.href)
}

const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

export default function TransactionsPage() {
  const { filters, setFilters, base } = useFilters('transactions')
  const money = useMoney()
  // a page belongs to the filters it was picked under: new filters start again at page 1
  const [paging, setPaging] = useState({ page: 0, filters })
  const page = paging.filters === filters ? paging.page : 0
  const res = useExpensePage(filters, page)
  const categories = useCategories()
  // undefined = closed, null = adding, Expense = editing
  const [editing, setEditing] = useState<Expense | null | undefined>(undefined)
  const [selected, setSelected] = useState<Set<string> | null>(null) // null = not selecting
  const [exporting, setExporting] = useState<string | null>(null) // null = idle, '' = working, else the error
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const bulk = useMutation({
    mutationFn: (body: { delete: true } | { category_id: string }) => api<{ count: number }>('/expenses/bulk', { method: 'POST', body: { ids: [...selected!], ...body } }),
    onSuccess: async () => { await refreshExpenseData(); setSelected(null) },
  })
  const runExport = () => {
    setExporting('')
    exportCsv(filters, categories.data ?? []).then(() => setExporting(null), (e: Error) => setExporting(e.message))
  }

  const data = res.data
  const pages = Math.max(1, Math.ceil((data?.count ?? 0) / PAGE_SIZE))
  const settled = !!data && !res.isPlaceholderData // data is for this exact page, not the previous one
  useEffect(() => {
    if (settled && page + 1 < pages) prefetchExpensePage(filters, page + 1) // so "Next" is instant
  }, [settled, filters, page, pages])
  if (settled && page >= pages) setPaging({ page: pages - 1, filters }) // e.g. deleted the last row of the last page

  const goTo = (p: number) => {
    setPaging({ page: p, filters })
    window.scrollTo({ top: 0 })
  }
  const catById = new Map(categories.data?.map((c) => [c.id, c]))
  const dayTotal = new Map(data?.days.map((d) => [d.date, d.spent]))
  const byDay = Map.groupBy(data?.items ?? [], (e) => e.spent_on) // API returns newest first
  const narrowed = filters.categories.length + filters.methods.length > 0 || !!filters.min.trim() || !!filters.max.trim()

  return (
    <>
      <FilterBar filters={filters} setFilters={setFilters} categories={categories.data ?? []} base={base} />

      {res.isPending ? <SkeletonList label="Loading expenses" /> : data && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-baseline gap-2">
            <strong className="text-3xl font-semibold tracking-tight tabular-nums">{money(data.total)}</strong>
            <span className="text-muted-foreground">{data.count} expense{data.count === 1 ? '' : 's'}</span>
          </p>
          {data.count > 0 && (
            <span className="flex gap-1">
              <Button size="sm" variant={selected ? 'secondary' : 'ghost'} onClick={() => setSelected(selected ? null : new Set())}>
                {selected ? <><X aria-hidden /> Done</> : <><CheckSquare aria-hidden /> Select</>}
              </Button>
              <Button size="sm" variant="ghost" disabled={exporting === ''} onClick={runExport} title="Download every matching expense as a CSV file (opens in Excel or Google Sheets)">
                <Download aria-hidden /> {exporting === '' ? 'Exporting…' : 'Export'}
              </Button>
            </span>
          )}
        </div>
      )}
      {exporting && <p className="mb-3 text-sm text-destructive" role="alert">{exporting}</p>}
      {res.error && <p className="text-destructive">{res.error.message}</p>}
      {data?.count === 0 && (
        <Card className="items-center gap-3 px-6 py-12 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-accent text-accent-foreground"><ReceiptText aria-hidden /></span>
          <p className="text-muted-foreground">
            {narrowed ? 'No expenses match these filters.' : filters.period === 'today' ? 'Nothing spent today yet. Tap + to add one.' : 'No expenses in this period. Tap + to add one.'}
          </p>
        </Card>
      )}

      <div className={res.isPlaceholderData ? 'stale' : undefined}>
        {[...byDay].map(([day, items]) => (
          <div key={day} className="day mb-5">
            <h3 className="mb-2 flex justify-between px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              <span>{dayLabel(day)}</span>
              <span className="tabular-nums">{money(dayTotal.get(day) ?? sumMoney(items.map((e) => e.amount)))}</span>
            </h3>
            <Card className="gap-0 overflow-hidden py-1">
              <ul className="divide-y divide-border/60">
                {items.map((e) => {
                  const cat = catById.get(e.category_id)
                  const on = selected?.has(e.id) ?? false
                  return (
                    <li key={e.id}>
                      <button
                        className={cn('item flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none', on && 'bg-accent/50')}
                        onClick={() => (selected ? toggle(e.id) : setEditing(e))} aria-pressed={selected ? on : undefined}
                      >
                        {selected && (
                          <span className={cn('grid size-5 flex-none place-items-center rounded-md border', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border')} aria-hidden>
                            {on && <Check className="size-3.5" strokeWidth={3} />}
                          </span>
                        )}
                        <CategoryAvatar cat={cat} />
                        <span className="grid min-w-0 flex-1">
                          <span className="truncate font-medium">{e.note || cat?.name || '—'}</span>
                          <small className="truncate text-xs text-muted-foreground">{[e.note && cat?.name, e.payment_method.toUpperCase()].filter(Boolean).join(' · ')}</small>
                        </span>
                        <strong className="font-semibold tabular-nums">{money(e.amount)}</strong>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </Card>
          </div>
        ))}
      </div>

      {pages > 1 && (
        <Pagination className="mt-6">
          <PaginationContent>
            <PaginationItem>
              <Button variant="ghost" size="icon" aria-label="Previous page" disabled={page === 0} onClick={() => goTo(page - 1)}><ChevronLeft aria-hidden /></Button>
            </PaginationItem>
            {pageNumbers(page, pages).map((p, i) => p === null
              ? <PaginationItem key={`gap${i}`}><PaginationEllipsis /></PaginationItem>
              : (
                <PaginationItem key={p}>
                  <Button
                    variant={p === page ? 'default' : 'ghost'} size="icon" className="tabular-nums"
                    aria-label={`Page ${p + 1}`} aria-current={p === page ? 'page' : undefined} onClick={() => goTo(p)}
                  >
                    {p + 1}
                  </Button>
                </PaginationItem>
              ))}
            <PaginationItem>
              <Button variant="ghost" size="icon" aria-label="Next page" disabled={page + 1 >= pages} onClick={() => goTo(page + 1)}><ChevronRight aria-hidden /></Button>
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}

      {selected && (
        <div className="fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[6] mx-auto flex w-[min(36rem,calc(100%-2rem))] flex-wrap items-center gap-2 rounded-2xl bg-card p-2.5 shadow-xl ring-1 ring-border" role="toolbar" aria-label="Selected expenses">
          <span className="px-1.5 text-sm font-medium tabular-nums">{selected.size} selected</span>
          <span className="flex-1" />
          <select
            aria-label="Move selected to category" className="h-9 max-w-40 rounded-lg bg-muted px-2 text-sm outline-none disabled:opacity-50" value=""
            disabled={!selected.size || bulk.isPending} onChange={(e) => e.target.value && bulk.mutate({ category_id: e.target.value })}
          >
            <option value="">Move to…</option>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <Button
            size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={!selected.size || bulk.isPending}
            onClick={() => confirm(`Delete ${selected.size} expense${selected.size === 1 ? '' : 's'}?`) && bulk.mutate({ delete: true })}
          >
            <Trash2 aria-hidden /> Delete
          </Button>
          {bulk.error && <p className="w-full px-1.5 text-sm text-destructive" role="alert">{bulk.error.message}</p>}
        </div>
      )}

      {!selected && <Button
        className="fab fixed right-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-[5] size-14 rounded-full bg-linear-135 from-indigo-500 to-violet-600 text-white shadow-xl shadow-indigo-500/30 hover:brightness-110 [&_svg:not([class*='size-'])]:size-6"
        aria-label="Add expense" title="Add expense" onClick={() => setEditing(null)} disabled={!categories.data}
      >
        <Plus aria-hidden />
      </Button>}
      {editing !== undefined && categories.data && (
        <ExpenseForm expense={editing} categories={categories.data} onClose={() => setEditing(undefined)} />
      )}
    </>
  )
}
