import uuid
from calendar import monthrange
from datetime import date
from decimal import ROUND_UP, Decimal

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.expenses.models import Category, Expense, Income, PotGoal, PotTransfer, RecurringExpense
from app.expenses.schemas import POTS, SPENDING, CategorySpend, DaySpend, GoalOut, MoneyView, Pot, Summary, TransferOut
from app.ious.models import Iou

Move = tuple[str, str, Decimal]  # (from pot, to pot, amount)

# Colors: CVD-validated categorical order (dataviz reference slots 1-7); "Other" is the neutral fold gray.
DEFAULT_CATEGORIES = [
    ("Food", "#2a78d6"), ("Groceries", "#eb6834"), ("Transport", "#1baf7a"), ("Shopping", "#eda100"),
    ("Bills", "#e87ba4"), ("Health", "#008300"), ("Entertainment", "#6250d6"), ("Clothing", "#0e7490"), ("Grooming", "#b45cc8"),
    ("Other", "#898781"),
]  # Clothing, Grooming and Food match money pots: their expenses come out of those pots


def seed_default_categories(db: Session, user_id: uuid.UUID) -> None:
    db.add_all(Category(user_id=user_id, name=n, color=c) for n, c in DEFAULT_CATEGORIES)


def month_range(month: str) -> tuple[date, date]:
    """'2026-11' -> (2026-11-01, 2026-12-01), end exclusive."""
    y, m = map(int, month.split("-"))
    return date(y, m, 1), date(y + m // 12, m % 12 + 1, 1)


def monthly_summary(db: Session, user_id: uuid.UUID, month: str) -> Summary:
    start, end = month_range(month)
    in_month = and_(Expense.user_id == user_id, Expense.spent_on >= start, Expense.spent_on < end)

    spent = func.coalesce(func.sum(Expense.amount), 0)
    cat_rows = db.execute(
        select(Category.id, Category.name, Category.color, Category.monthly_budget, spent.label("spent"))
        .outerjoin(Expense, and_(Expense.category_id == Category.id, in_month))
        .where(Category.user_id == user_id)
        .group_by(Category.id)
        # keep categories that have spend or a budget, so a 0-of-limit bar still shows
        .having(or_(func.count(Expense.id) > 0, Category.monthly_budget.is_not(None)))
        .order_by(spent.desc(), Category.name)
    ).all()
    day_rows = db.execute(
        select(Expense.spent_on, func.sum(Expense.amount))
        .where(in_month)
        .group_by(Expense.spent_on)
        .order_by(Expense.spent_on)
    ).all()

    by_category = [
        CategorySpend(category_id=r.id, name=r.name, color=r.color, spent=r.spent, budget=r.monthly_budget)
        for r in cat_rows
    ]
    income = db.scalar(select(func.coalesce(func.sum(Income.amount), 0)).where(
        Income.user_id == user_id, Income.received_on >= start, Income.received_on < end))
    return Summary(
        month=month,
        income=income,
        total=sum((c.spent for c in by_category), Decimal("0")),
        by_category=by_category,
        by_day=[DaySpend(date=d, spent=s) for d, s in day_rows],
    )


def fill_pots(splits: list[list[dict]], spent_by_category: list[tuple[str, Decimal]], moves: list[Move] = ()) -> list[Pot]:
    """Add up the month's splits into pots, apply money moved between pots, then take each category's spending out
    of the pot with its name (a "Rent" expense comes out of the Rent pot), everything else out of Spending.
    Spending comes first."""
    pots: dict[str, Pot] = {SPENDING.lower(): Pot(name=SPENDING, planned=Decimal("0"), spent=Decimal("0"))}

    def pot(name: str) -> Pot:
        return pots.setdefault(name.lower(), Pot(name=name, planned=Decimal("0"), spent=Decimal("0")))
    for split in splits:
        for p in split:
            pot(p["name"]).planned += Decimal(p["amount"])
    for src, dst, amount in moves:
        pot(src).planned -= amount
        pot(dst).planned += amount
    for name, amount in spent_by_category:
        pots.get(name.lower(), pots[SPENDING.lower()]).spent += amount
    return list(pots.values())


# ---- monthly bills ----

def next_bill_on(d: date, day: int) -> date:
    """The same day next month; day 31 in a 30-day month is the 30th."""
    y, m = d.year + d.month // 12, d.month % 12 + 1
    return date(y, m, min(day, monthrange(y, m)[1]))


def add_due_bills(db: Session, user_id: uuid.UUID, today: date | None = None) -> None:
    """Add an expense for every monthly bill that has come due (catching up missed months). Run before reading
    expenses, so they are there whenever the app looks. Rows another request is already adding are skipped."""
    today = today or date.today()
    bills = db.scalars(
        select(RecurringExpense).where(RecurringExpense.user_id == user_id, RecurringExpense.next_on <= today)
        .with_for_update(skip_locked=True)
    ).all()
    for b in bills:
        for _ in range(36):  # three years of catching up at most
            if b.next_on > today:
                break
            db.add(Expense(user_id=user_id, category_id=b.category_id, amount=b.amount, spent_on=b.next_on,
                           payment_method=b.payment_method, note=b.note))
            b.next_on = next_bill_on(b.next_on, b.day)
    db.commit()  # also ends the row lock when there was nothing to add


def pots_hit(db: Session, user_id: uuid.UUID, expenses: list[tuple[date, str]]) -> list[Pot]:
    """The pots these (day, category name) expenses came out of, as they stand now; only months with money added."""
    out: dict[tuple[str, str], Pot] = {}
    for day, category in expenses:
        month = f"{day:%Y-%m}"
        pots = {p.name.lower(): p for p in month_pots(db, user_id, month)}
        pot = pots.get(category.lower(), pots[SPENDING.lower()])
        if pot.planned > 0:
            out[(month, pot.name)] = pot
    return list(out.values())


def _spent_by_category(db: Session, user_id: uuid.UUID, start: date | None, end: date) -> list[tuple[str, Decimal]]:
    q = select(Category.name, func.sum(Expense.amount)).join(Category, Expense.category_id == Category.id).where(
        Expense.user_id == user_id, Expense.spent_on < end, *([Expense.spent_on >= start] if start else []))
    return [(n, a) for n, a in db.execute(q.group_by(Category.name)).all()]


def _transfers(db: Session, user_id: uuid.UUID, start: date, end: date) -> list[PotTransfer]:
    return db.scalars(select(PotTransfer).where(PotTransfer.user_id == user_id, PotTransfer.moved_on >= start,
                                                PotTransfer.moved_on < end).order_by(PotTransfer.created_at)).all()


def month_pots(db: Session, user_id: uuid.UUID, month: str) -> list[Pot]:
    start, end = month_range(month)
    incomes = db.scalars(select(Income).where(Income.user_id == user_id, Income.received_on >= start, Income.received_on < end)).all()
    moves = [(t.from_pot, t.to_pot, t.amount) for t in _transfers(db, user_id, start, end)]
    return fill_pots([i.split for i in incomes], _spent_by_category(db, user_id, start, end), moves)


def months_until(month: str, today: date) -> int:
    """Months from today's month to `month`, both included: this month -> 1. 0 once it has passed."""
    y, m = map(int, month.split("-"))
    return max(0, (y - today.year) * 12 + (m - today.month) + 1)


def goal_progress(goal_rows: list[PotGoal], all_time: list[Pot], today: date) -> list[GoalOut]:
    pots = {p.name.lower(): p for p in all_time}
    out = []
    for g in goal_rows:
        p = pots.get(g.pot.lower())
        saved = (p.planned - p.spent) if p else Decimal("0")
        months = months_until(g.by_month, today) if g.by_month else 0
        per_month = ((g.target - saved) / months).quantize(Decimal("1"), ROUND_UP) if months and saved < g.target else None
        out.append(GoalOut(id=g.id, pot=g.pot, target=g.target, by_month=g.by_month, saved=saved, per_month=per_month))
    return out


def money_view(db: Session, user_id: uuid.UUID, month: str, today: date | None = None) -> MoneyView:
    today = today or date.today()
    start, end = month_range(month)
    incomes = db.scalars(select(Income).where(Income.user_id == user_id, Income.received_on >= start, Income.received_on < end)).all()
    by_cat = _spent_by_category(db, user_id, start, end)
    transfers = _transfers(db, user_id, start, end)
    pots = fill_pots([i.split for i in incomes], by_cat, [(t.from_pot, t.to_pot, t.amount) for t in transfers])

    # carried over: income before this month minus spending since the first income (earlier spending had no salary to come from)
    # ponytail: recomputed from all history on every view; store month-end balances if that gets slow
    first = db.scalar(select(func.min(Income.received_on)).where(Income.user_id == user_id))
    carried = Decimal("0")
    if first and first < start:
        got = db.scalar(select(func.sum(Income.amount)).where(Income.user_id == user_id, Income.received_on < start))
        gone = db.scalar(select(func.coalesce(func.sum(Expense.amount), 0)).where(
            Expense.user_id == user_id, Expense.spent_on >= first, Expense.spent_on < start))
        carried = got - gone

    bills_due = db.scalar(select(func.coalesce(func.sum(RecurringExpense.amount), 0)).where(
        RecurringExpense.user_id == user_id, RecurringExpense.next_on >= start, RecurringExpense.next_on < end))
    owed = dict(db.execute(select(Iou.direction, func.sum(Iou.amount - Iou.repaid)).where(
        Iou.user_id == user_id, Iou.repaid < Iou.amount).group_by(Iou.direction)).all())

    # every pot ever used (to offer when adding money) and all-time pot balances (for goals)
    # ponytail: reads all history on every view, like carried; fine for one person's months of salaries
    all_splits = db.scalars(select(Income.split).where(Income.user_id == user_id).order_by(Income.received_on)).all()
    used = list(dict.fromkeys(p["name"] for split in all_splits for p in split if p["name"].lower() != SPENDING.lower()))
    pot_names = [*POTS, *(n for n in used if n.lower() not in {p.lower() for p in POTS})]
    goal_rows = db.scalars(select(PotGoal).where(PotGoal.user_id == user_id).order_by(PotGoal.created_at)).all()
    goals = []
    if goal_rows:
        all_moves = [(t.from_pot, t.to_pot, t.amount) for t in _transfers(db, user_id, date.min, date.max)]
        since_first = _spent_by_category(db, user_id, first, date.max) if first else []
        goals = goal_progress(goal_rows, fill_pots(list(all_splits), since_first, all_moves), today)

    return MoneyView(
        month=month, income=sum((i.amount for i in incomes), Decimal("0")), spent=sum((a for _, a in by_cat), Decimal("0")),
        carried=carried, pots=pots, bills_due=bills_due, transfers=[TransferOut.model_validate(t) for t in transfers],
        owed_to_you=owed.get("lent", Decimal("0")), you_owe=owed.get("borrowed", Decimal("0")), goals=goals, pot_names=pot_names,
    )


if __name__ == "__main__":
    pots = fill_pots(
        [[{"name": "Spending", "amount": "10000"}, {"name": "Savings", "amount": "30000"}, {"name": "Rent", "amount": "10000"}],
         [{"name": "Spending", "amount": "500.50"}]],
        [("Food", Decimal("1200")), ("rent", Decimal("10000")), ("Transport", Decimal("300"))],
    )
    assert [(p.name, p.planned, p.spent) for p in pots] == [
        ("Spending", Decimal("10500.50"), Decimal("1500")), ("Savings", Decimal("30000"), Decimal("0")), ("Rent", Decimal("10000"), Decimal("10000"))]
    assert [p.name for p in fill_pots([], [("Food", Decimal("5"))])] == ["Spending"]  # no income yet: spending still shows
    assert month_range("2026-11") == (date(2026, 11, 1), date(2026, 12, 1))
    assert month_range("2026-12") == (date(2026, 12, 1), date(2027, 1, 1))
    assert month_range("2026-01") == (date(2026, 1, 1), date(2026, 2, 1))
    # moving money: Food ran short, 1,000 more from Spending
    moved = fill_pots([[{"name": "Spending", "amount": "10000"}, {"name": "Food", "amount": "3000"}]],
                      [("Food", Decimal("3500"))], [("Spending", "Food", Decimal("1000"))])
    assert [(p.name, p.planned, p.spent) for p in moved] == [("Spending", Decimal("9000"), Decimal("0")), ("Food", Decimal("4000"), Decimal("3500"))]
    # bills: same day next month, clamped to short months, across the year end
    assert next_bill_on(date(2026, 1, 31), 31) == date(2026, 2, 28)
    assert next_bill_on(date(2026, 2, 28), 31) == date(2026, 3, 31)
    assert next_bill_on(date(2026, 12, 5), 5) == date(2027, 1, 5)
    assert months_until("2026-12", date(2026, 12, 7)) == 1 and months_until("2027-06", date(2026, 12, 7)) == 7
    assert months_until("2026-11", date(2026, 12, 7)) == 0
    g = goal_progress([PotGoal(id=uuid.uuid4(), pot="Savings", target=Decimal("100000"), by_month="2027-05")],
                      [Pot(name="Savings", planned=Decimal("40000"), spent=Decimal("0"))], date(2026, 12, 7))[0]
    assert g.saved == Decimal("40000") and g.per_month == Decimal("10000")  # 60,000 over Dec..May = 6 months
    print("ok")
