import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# Decimal serializes to a JSON string, so money never passes through floats.
Money = Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=2)]
Color = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]
PaymentMethod = Literal["cash", "card", "upi", "bank", "other"]
Month = Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$", examples=["2026-11"])]


class PinIn(BaseModel):
    pin: str = Field(min_length=1, max_length=32)


class CategoryIn(BaseModel):
    name: str = Field(min_length=1, max_length=50)
    color: Color = "#6b7280"
    monthly_budget: Money | None = None


class CategoryPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=50)
    color: Color | None = None
    monthly_budget: Money | None = None  # send null explicitly to clear the budget


class CategoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    name: str
    color: str
    monthly_budget: Decimal | None


class ExpenseIn(BaseModel):
    amount: Money
    spent_on: date
    category_id: uuid.UUID
    payment_method: PaymentMethod = "upi"
    note: str = Field(default="", max_length=500)


class ExpensePatch(BaseModel):
    amount: Money | None = None
    spent_on: date | None = None
    category_id: uuid.UUID | None = None
    payment_method: PaymentMethod | None = None
    note: str | None = Field(default=None, max_length=500)


class ExpenseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    amount: Decimal
    spent_on: date
    category_id: uuid.UUID
    payment_method: str
    note: str


class CategorySpend(BaseModel):
    category_id: uuid.UUID
    name: str
    color: str
    spent: Decimal
    budget: Decimal | None


class DaySpend(BaseModel):
    date: date
    spent: Decimal


class ExpensePage(BaseModel):
    items: list[ExpenseOut]
    count: int  # every match, not just this page
    total: Decimal  # sum over every match
    days: list[DaySpend]  # full-day totals for the days on this page


SPENDING = "Spending"  # the pot everyday expenses come out of
POTS = ("Savings", "Stocks", "Clothing", "Grooming", "Food")  # what an income can be split into; the rest is Spending


class PotIn(BaseModel):
    name: str = Field(min_length=1, max_length=50)
    amount: Money

    @field_validator("name")
    @classmethod
    def _known(cls, v: str) -> str:
        """Any case in, the canonical name out: 'savings' -> 'Savings'."""
        name = next((p for p in (SPENDING, *POTS) if p.lower() == v.strip().lower()), None)
        if not name:
            raise ValueError(f"Split into {', '.join(POTS)}; the rest goes to {SPENDING}")
        return name


class IncomeIn(BaseModel):
    amount: Money
    received_on: date
    source: str = Field(default="Salary", min_length=1, max_length=50)
    split: list[PotIn] = Field(default=[], max_length=10)  # what isn't split off goes to Spending

    @model_validator(mode="after")
    def _split(self):
        """Trim names, merge duplicates, and put the remainder in Spending: the split always adds up to the amount."""
        self.source = self.source.strip() or "Salary"
        pots: dict[str, PotIn] = {}
        for p in self.split:
            key = p.name.lower()
            pots[key] = PotIn(name=p.name, amount=p.amount + (pots[key].amount if key in pots else 0))
        rest = self.amount - sum((p.amount for p in pots.values()), Decimal("0"))
        if rest < 0:
            raise ValueError("The split adds up to more than the amount")
        spending = pots.pop(SPENDING.lower(), None)
        total = rest + (spending.amount if spending else 0)
        self.split = ([PotIn(name=SPENDING, amount=total)] if total > 0 else []) + list(pots.values())
        return self


class IncomeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    amount: Decimal
    received_on: date
    source: str
    split: list[dict]


class Pot(BaseModel):
    name: str
    planned: Decimal  # put in this month
    spent: Decimal  # taken out this month


class MoneyView(BaseModel):
    """A month of money in and out. Have = carried + income - spent."""
    month: str
    income: Decimal
    spent: Decimal
    carried: Decimal  # left over from earlier months (since the first income)
    pots: list[Pot]  # Spending first


class Summary(BaseModel):
    month: str
    income: Decimal  # money in this month; income - total = what's left
    total: Decimal
    by_category: list[CategorySpend]
    by_day: list[DaySpend]
