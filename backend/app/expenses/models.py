import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, Index, Numeric, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class Category(Base):
    __tablename__ = "categories"
    __table_args__ = (UniqueConstraint("user_id", "name"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(50))
    color: Mapped[str] = mapped_column(String(7))
    # ponytail: one recurring monthly budget per category; add a budgets(category, month) table if limits must vary by month
    monthly_budget: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Expense(Base):
    __tablename__ = "expenses"
    __table_args__ = (
        CheckConstraint("amount > 0", name="amount_positive"),
        CheckConstraint("payment_method IN ('cash', 'card', 'upi', 'bank', 'other')", name="payment_method_valid"),
        Index("ix_expenses_user_spent_on", "user_id", "spent_on"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    category_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("categories.id", ondelete="RESTRICT"))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    spent_on: Mapped[date] = mapped_column(Date)
    note: Mapped[str] = mapped_column(Text, server_default="")
    payment_method: Mapped[str] = mapped_column(String(10), server_default="upi")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class Income(Base):
    """Money coming in (salary, bonus, refund...). Spending is what goes out; the Money view shows what's left."""

    __tablename__ = "incomes"
    __table_args__ = (
        CheckConstraint("amount > 0", name="income_amount_positive"),
        Index("ix_incomes_user_received_on", "user_id", "received_on"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    received_on: Mapped[date] = mapped_column(Date)
    source: Mapped[str] = mapped_column(String(50), server_default="Salary")
    # [{"name": "Savings", "amount": "30000.00"}, ...]; always has a "Spending" pot that everyday expenses come out of
    split: Mapped[list[dict]] = mapped_column(JSONB, server_default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RecurringExpense(Base):
    """A monthly bill (rent, EMI, subscription): an expense is added for it every month on `day`.
    next_on is the date of the next one still to be added; see service.add_due_bills."""

    __tablename__ = "recurring_expenses"
    __table_args__ = (
        CheckConstraint("amount > 0", name="recurring_amount_positive"),
        CheckConstraint("day BETWEEN 1 AND 31", name="recurring_day_valid"),
        CheckConstraint("payment_method IN ('cash', 'card', 'upi', 'bank', 'other')", name="recurring_payment_method_valid"),
        Index("ix_recurring_user_next_on", "user_id", "next_on"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    category_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("categories.id", ondelete="CASCADE"))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    payment_method: Mapped[str] = mapped_column(String(10), server_default="upi")
    note: Mapped[str] = mapped_column(Text, server_default="")
    day: Mapped[int]  # day of the month; 31 = the last day in shorter months
    next_on: Mapped[date] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PotTransfer(Base):
    """Money moved from one pot to another within a month (Food ran out: take 1,000 from Spending)."""

    __tablename__ = "pot_transfers"
    __table_args__ = (
        CheckConstraint("amount > 0", name="transfer_amount_positive"),
        CheckConstraint("lower(from_pot) <> lower(to_pot)", name="transfer_pots_differ"),
        Index("ix_pot_transfers_user_moved_on", "user_id", "moved_on"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    moved_on: Mapped[date] = mapped_column(Date)
    from_pot: Mapped[str] = mapped_column(String(50))
    to_pot: Mapped[str] = mapped_column(String(50))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PotGoal(Base):
    """A target for a pot across months (Savings: 1,00,000 by June). Progress is everything put in minus taken out."""

    __tablename__ = "pot_goals"
    __table_args__ = (
        CheckConstraint("target > 0", name="goal_target_positive"),
        UniqueConstraint("user_id", "pot"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    pot: Mapped[str] = mapped_column(String(50))
    target: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    by_month: Mapped[str | None] = mapped_column(String(7))  # "2027-06", or none
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
