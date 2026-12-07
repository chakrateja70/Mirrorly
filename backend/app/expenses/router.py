import hmac
import math
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Annotated

import jwt
from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Response
from sqlalchemy import and_, delete, func, select, update
from sqlalchemy.exc import IntegrityError

from app.auth.security import DB, CurrentUser
from app.config import settings
from app.expenses import schemas as s
from app.expenses.models import Category, Expense, Income, PotGoal, PotTransfer, RecurringExpense
from app.expenses.service import add_due_bills, money_view, month_pots, month_range, monthly_summary

router = APIRouter(tags=["expenses"])

NAME_TAKEN = "A category with this name already exists"
CATEGORY_IN_USE = "Category has expenses; move or delete them first"


def _owned(db, model, id: uuid.UUID, user):
    """Fetch a row owned by user. Another user's row is indistinguishable from a missing one."""
    row = db.get(model, id)
    if not row or row.user_id != user.id:
        raise HTTPException(404, f"{model.__name__} not found")
    return row


def _commit(db, conflict_msg: str, obj=None) -> None:
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, conflict_msg)
    if obj is not None:
        db.refresh(obj)  # return DB-normalized values (e.g. NUMERIC(12,2) -> "1000.00")


# ---- PIN lock: changing categories and budgets needs the PIN (settings.budget_pin) ----

UNLOCK_COOKIE = "mirrorly_unlock"
UNLOCK_FOR = timedelta(minutes=10)
MAX_TRIES, LOCKOUT = 5, timedelta(minutes=5)
# ponytail: wrong-PIN counts live in process memory (reset on restart, per worker); move to the DB for several workers
_wrong_pins: dict[uuid.UUID, tuple[int, datetime]] = {}


@router.post("/categories/unlock", status_code=204)
def unlock_categories(body: s.PinIn, response: Response, user: CurrentUser):
    """Correct PIN -> a 10-minute cookie scoped to /api/categories. 5 wrong tries lock it for 5 minutes."""
    now = datetime.now(UTC)
    wrong, last = _wrong_pins.get(user.id, (0, now))
    if wrong >= MAX_TRIES:
        if now - last < LOCKOUT:
            minutes = math.ceil((LOCKOUT - (now - last)).total_seconds() / 60)
            raise HTTPException(429, f"Too many wrong PINs. Try again in {minutes} min.")
        wrong = 0  # lockout over
    if not hmac.compare_digest(body.pin.encode(), settings.budget_pin.encode()):
        _wrong_pins[user.id] = (wrong + 1, now)
        left = MAX_TRIES - wrong - 1
        # 403, never 401: the frontend treats 401 as "logged out"
        raise HTTPException(403, f"Wrong PIN. {left} tr{'y' if left == 1 else 'ies'} left." if left else "Wrong PIN. Locked for 5 minutes.")
    _wrong_pins.pop(user.id, None)
    token = jwt.encode({"sub": str(user.id), "scope": "categories", "exp": now + UNLOCK_FOR}, settings.jwt_secret, algorithm="HS256")
    response.set_cookie(
        UNLOCK_COOKIE, token, max_age=int(UNLOCK_FOR.total_seconds()), path="/api/categories",
        httponly=True, secure=settings.cookie_secure, samesite="lax",
    )


def require_unlock(user: CurrentUser, token: Annotated[str | None, Cookie(alias=UNLOCK_COOKIE)] = None) -> None:
    try:
        claims = jwt.decode(token or "", settings.jwt_secret, algorithms=["HS256"])
        ok = claims.get("scope") == "categories" and claims.get("sub") == str(user.id)
    except jwt.PyJWTError:
        ok = False
    if not ok:
        raise HTTPException(403, "Enter the PIN to change categories and budgets.")


Unlocked = [Depends(require_unlock)]


# ---- categories ----

@router.get("/categories", response_model=list[s.CategoryOut])
def list_categories(db: DB, user: CurrentUser):
    return db.scalars(select(Category).where(Category.user_id == user.id).order_by(Category.name)).all()


@router.post("/categories", response_model=s.CategoryOut, status_code=201, dependencies=Unlocked)
def create_category(body: s.CategoryIn, db: DB, user: CurrentUser):
    cat = Category(user_id=user.id, **body.model_dump())
    db.add(cat)
    _commit(db, NAME_TAKEN, cat)
    return cat


@router.patch("/categories/{id}", response_model=s.CategoryOut, dependencies=Unlocked)
def update_category(id: uuid.UUID, body: s.CategoryPatch, db: DB, user: CurrentUser):
    cat = _owned(db, Category, id, user)
    for k, v in body.model_dump(exclude_unset=True).items():
        if v is None and k != "monthly_budget":
            continue  # only the budget may be cleared with null
        setattr(cat, k, v)
    _commit(db, NAME_TAKEN, cat)
    return cat


@router.delete("/categories/{id}", status_code=204, dependencies=Unlocked)
def delete_category(id: uuid.UUID, db: DB, user: CurrentUser):
    cat = _owned(db, Category, id, user)
    if db.scalar(select(Expense.id).where(Expense.category_id == id).limit(1)):
        raise HTTPException(409, CATEGORY_IN_USE)
    db.delete(cat)
    _commit(db, CATEGORY_IN_USE)


# ---- expenses ----

@router.get("/expenses", response_model=list[s.ExpenseOut])
def list_expenses(start: date, end: date, db: DB, user: CurrentUser):
    """All expenses in [start, end], newest first (Analytics). Category/method/amount filters run client-side."""
    if start > end:
        raise HTTPException(422, "start must be on or before end")
    add_due_bills(db, user.id)
    # ponytail: unpaginated range fetch; fine for personal volumes, paginate if ranges reach ~10k rows
    q = select(Expense).where(Expense.user_id == user.id, Expense.spent_on.between(start, end))
    return db.scalars(q.order_by(Expense.spent_on.desc(), Expense.created_at.desc())).all()


@router.get("/expenses/page", response_model=s.ExpensePage)
def page_expenses(
    start: date, end: date, db: DB, user: CurrentUser,
    category: Annotated[list[uuid.UUID], Query()] = [],
    method: Annotated[list[s.PaymentMethod], Query()] = [],
    min_amount: Decimal | None = None,
    max_amount: Decimal | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 10,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    """One page of the Transactions list, newest first, with the same filters Analytics applies client-side.
    count/total cover every match; days has full-day totals for the days on this page (a day can span pages)."""
    if start > end:
        raise HTTPException(422, "start must be on or before end")
    add_due_bills(db, user.id)
    where = [Expense.user_id == user.id, Expense.spent_on.between(start, end)]
    if category:
        where.append(Expense.category_id.in_(category))
    if method:
        where.append(Expense.payment_method.in_(method))
    if min_amount is not None:
        where.append(Expense.amount >= min_amount)
    if max_amount is not None:
        where.append(Expense.amount <= max_amount)

    count, total = db.execute(select(func.count(), func.coalesce(func.sum(Expense.amount), 0)).where(*where)).one()
    # id breaks ties: expenses logged in one chat turn share created_at, and offset paging needs a total order
    order = (Expense.spent_on.desc(), Expense.created_at.desc(), Expense.id)
    items = db.scalars(select(Expense).where(*where).order_by(*order).limit(limit).offset(offset)).all()
    days = db.execute(
        select(Expense.spent_on, func.sum(Expense.amount))
        .where(*where, Expense.spent_on.in_({e.spent_on for e in items}))
        .group_by(Expense.spent_on)
    ).all() if items else []
    return s.ExpensePage(items=items, count=count, total=total, days=[s.DaySpend(date=d, spent=v) for d, v in days])


@router.get("/expenses/summary", response_model=s.Summary)
def summary(month: s.Month, db: DB, user: CurrentUser):
    add_due_bills(db, user.id)
    return monthly_summary(db, user.id, month)


@router.post("/expenses", response_model=s.ExpenseOut, status_code=201)
def create_expense(body: s.ExpenseIn, db: DB, user: CurrentUser):
    _owned(db, Category, body.category_id, user)
    exp = Expense(user_id=user.id, **body.model_dump())
    db.add(exp)
    db.commit()
    db.refresh(exp)
    return exp


@router.patch("/expenses/{id}", response_model=s.ExpenseOut)
def update_expense(id: uuid.UUID, body: s.ExpensePatch, db: DB, user: CurrentUser):
    exp = _owned(db, Expense, id, user)
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if "category_id" in changes:
        _owned(db, Category, changes["category_id"], user)
    for k, v in changes.items():
        setattr(exp, k, v)
    db.commit()
    db.refresh(exp)
    return exp


@router.delete("/expenses/{id}", status_code=204)
def delete_expense(id: uuid.UUID, db: DB, user: CurrentUser):
    db.delete(_owned(db, Expense, id, user))
    db.commit()


@router.post("/expenses/bulk")
def bulk_expenses(body: s.BulkIn, db: DB, user: CurrentUser) -> dict:
    """Delete several expenses, or move them to one category. Only the user's own are touched; returns how many."""
    mine = and_(Expense.user_id == user.id, Expense.id.in_(body.ids))
    if body.delete:
        n = db.execute(delete(Expense).where(mine)).rowcount
    else:
        _owned(db, Category, body.category_id, user)
        n = db.execute(update(Expense).where(mine).values(category_id=body.category_id)).rowcount
    db.commit()
    return {"count": n}


# ---- incomes: money in (salary...); no PIN, like expenses ----

@router.get("/incomes", response_model=list[s.IncomeOut])
def list_incomes(month: s.Month, db: DB, user: CurrentUser):
    start, end = month_range(month)
    q = select(Income).where(Income.user_id == user.id, Income.received_on >= start, Income.received_on < end)
    return db.scalars(q.order_by(Income.received_on.desc(), Income.created_at.desc())).all()


@router.get("/money", response_model=s.MoneyView)
def money(month: s.Month, db: DB, user: CurrentUser):
    add_due_bills(db, user.id)
    return money_view(db, user.id, month)


def _split(body: s.IncomeIn) -> list[dict]:
    return [{"name": p.name, "amount": str(p.amount)} for p in body.split]


@router.post("/incomes", response_model=s.IncomeOut, status_code=201)
def create_income(body: s.IncomeIn, db: DB, user: CurrentUser):
    inc = Income(user_id=user.id, amount=body.amount, received_on=body.received_on, source=body.source, split=_split(body))
    db.add(inc)
    db.commit()
    db.refresh(inc)
    return inc


@router.put("/incomes/{id}", response_model=s.IncomeOut)
def update_income(id: uuid.UUID, body: s.IncomeIn, db: DB, user: CurrentUser):
    """Fix an income: amount, date, source and split all replaced."""
    inc = _owned(db, Income, id, user)
    inc.amount, inc.received_on, inc.source, inc.split = body.amount, body.received_on, body.source, _split(body)
    db.commit()
    db.refresh(inc)
    return inc


@router.delete("/incomes/{id}", status_code=204)
def delete_income(id: uuid.UUID, db: DB, user: CurrentUser):
    db.delete(_owned(db, Income, id, user))
    db.commit()


# ---- monthly bills: an expense added every month on the same day ----

@router.get("/recurring", response_model=list[s.RecurringOut])
def list_recurring(db: DB, user: CurrentUser):
    add_due_bills(db, user.id)
    return db.scalars(select(RecurringExpense).where(RecurringExpense.user_id == user.id)
                      .order_by(RecurringExpense.day, RecurringExpense.created_at)).all()


@router.post("/recurring", response_model=s.RecurringOut, status_code=201)
def create_recurring(body: s.RecurringIn, db: DB, user: CurrentUser):
    """The first one is added at once when first_on is today or earlier; then one every month."""
    _owned(db, Category, body.category_id, user)
    bill = RecurringExpense(user_id=user.id, category_id=body.category_id, amount=body.amount, payment_method=body.payment_method,
                            note=body.note, day=body.first_on.day, next_on=body.first_on)
    db.add(bill)
    db.commit()
    add_due_bills(db, user.id)
    db.refresh(bill)
    return bill


@router.patch("/recurring/{id}", response_model=s.RecurringOut)
def update_recurring(id: uuid.UUID, body: s.RecurringPatch, db: DB, user: CurrentUser):
    """Changes the bills still to come; ones already added stay as they were (edit those in Transactions)."""
    bill = _owned(db, RecurringExpense, id, user)
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if "category_id" in changes:
        _owned(db, Category, changes["category_id"], user)
    for k, v in changes.items():
        setattr(bill, k, v)
    db.commit()
    db.refresh(bill)
    return bill


@router.delete("/recurring/{id}", status_code=204)
def delete_recurring(id: uuid.UUID, db: DB, user: CurrentUser):
    """Stops the bill; expenses it already added stay."""
    db.delete(_owned(db, RecurringExpense, id, user))
    db.commit()


# ---- moving money between pots ----

@router.post("/transfers", response_model=s.TransferOut, status_code=201)
def create_transfer(body: s.TransferIn, db: DB, user: CurrentUser):
    pots = {p.name.lower(): p for p in month_pots(db, user.id, body.month)}
    src = pots.get(body.from_pot.lower())
    if not src or src.planned <= 0:
        raise HTTPException(422, f"There's no money in {body.from_pot} this month")
    left = src.planned - src.spent
    if body.amount > left:
        raise HTTPException(422, f"{src.name} has only {max(left, Decimal('0')):,.2f} left")
    start, end = month_range(body.month)
    moved_on = min(max(date.today(), start), end - timedelta(days=1))  # today, or the month's last day for a past month
    to_name = pots[body.to_pot.lower()].name if body.to_pot.lower() in pots else body.to_pot
    t = PotTransfer(user_id=user.id, moved_on=moved_on, from_pot=src.name, to_pot=to_name, amount=body.amount)
    db.add(t)
    db.commit()
    db.refresh(t)
    return t


@router.delete("/transfers/{id}", status_code=204)
def delete_transfer(id: uuid.UUID, db: DB, user: CurrentUser):
    db.delete(_owned(db, PotTransfer, id, user))
    db.commit()


# ---- savings goals: one per pot ----

@router.put("/goals", status_code=204)
def set_goal(body: s.GoalIn, db: DB, user: CurrentUser):
    goal = db.scalar(select(PotGoal).where(PotGoal.user_id == user.id, func.lower(PotGoal.pot) == body.pot.lower()))
    if goal:
        goal.target, goal.by_month = body.target, body.by_month
    else:
        db.add(PotGoal(user_id=user.id, pot=body.pot, target=body.target, by_month=body.by_month))
    _commit(db, "This pot already has a goal")


@router.delete("/goals/{id}", status_code=204)
def delete_goal(id: uuid.UUID, db: DB, user: CurrentUser):
    db.delete(_owned(db, PotGoal, id, user))
    db.commit()
