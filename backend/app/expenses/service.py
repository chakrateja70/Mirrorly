import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.expenses.models import Category, Expense, Income
from app.expenses.schemas import SPENDING, CategorySpend, DaySpend, MoneyView, Pot, Summary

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


def fill_pots(splits: list[list[dict]], spent_by_category: list[tuple[str, Decimal]]) -> list[Pot]:
    """Add up the month's splits into pots, then take each category's spending out of the pot with its name
    (a "Rent" expense comes out of the Rent pot), everything else out of Spending. Spending comes first."""
    pots: dict[str, Pot] = {SPENDING.lower(): Pot(name=SPENDING, planned=Decimal("0"), spent=Decimal("0"))}
    for split in splits:
        for p in split:
            pot = pots.setdefault(p["name"].lower(), Pot(name=p["name"], planned=Decimal("0"), spent=Decimal("0")))
            pot.planned += Decimal(p["amount"])
    for name, amount in spent_by_category:
        pots.get(name.lower(), pots[SPENDING.lower()]).spent += amount
    return list(pots.values())


def pots_hit(db: Session, user_id: uuid.UUID, expenses: list[tuple[date, str]]) -> list[Pot]:
    """The pots these (day, category name) expenses came out of, as they stand now; only months with money added."""
    out: dict[tuple[str, str], Pot] = {}
    for day, category in expenses:
        month = f"{day:%Y-%m}"
        pots = {p.name.lower(): p for p in money_view(db, user_id, month).pots}
        pot = pots.get(category.lower(), pots[SPENDING.lower()])
        if pot.planned > 0:
            out[(month, pot.name)] = pot
    return list(out.values())


def money_view(db: Session, user_id: uuid.UUID, month: str) -> MoneyView:
    start, end = month_range(month)
    incomes = db.scalars(select(Income).where(Income.user_id == user_id, Income.received_on >= start, Income.received_on < end)).all()
    by_cat = db.execute(
        select(Category.name, func.sum(Expense.amount)).join(Category, Expense.category_id == Category.id)
        .where(Expense.user_id == user_id, Expense.spent_on >= start, Expense.spent_on < end).group_by(Category.name)
    ).all()
    pots = fill_pots([i.split for i in incomes], [(n, a) for n, a in by_cat])

    # carried over: income before this month minus spending since the first income (earlier spending had no salary to come from)
    # ponytail: recomputed from all history on every view; store month-end balances if that gets slow
    first = db.scalar(select(func.min(Income.received_on)).where(Income.user_id == user_id))
    carried = Decimal("0")
    if first and first < start:
        got = db.scalar(select(func.sum(Income.amount)).where(Income.user_id == user_id, Income.received_on < start))
        gone = db.scalar(select(func.coalesce(func.sum(Expense.amount), 0)).where(
            Expense.user_id == user_id, Expense.spent_on >= first, Expense.spent_on < start))
        carried = got - gone
    return MoneyView(
        month=month, income=sum((i.amount for i in incomes), Decimal("0")), spent=sum((a for _, a in by_cat), Decimal("0")),
        carried=carried, pots=pots,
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
    print("ok")
