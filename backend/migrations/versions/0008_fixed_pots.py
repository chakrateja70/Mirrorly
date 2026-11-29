"""money pots fixed to Savings, Clothing, Grooming, Food (+ Spending): every user gets Clothing and Grooming
categories so those expenses come out of their pots; any other pot in a saved split (rent...) folds into Spending

Revision ID: 0008
Revises: 0007
Create Date: 2026-11-29 18:00:00

"""
import json
from decimal import Decimal
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '0008'
down_revision: Union[str, Sequence[str], None] = '0007'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

POTS = {"savings": "Savings", "clothing": "Clothing", "grooming": "Grooming", "food": "Food"}


def fold(split: list[dict]) -> list[dict]:
    """Known pots keep (canonical names, duplicates merged); anything else joins Spending, which comes first."""
    out: dict[str, Decimal] = {"Spending": Decimal("0")}
    for p in split:
        name = POTS.get(p["name"].strip().lower(), "Spending")
        out[name] = out.get(name, Decimal("0")) + Decimal(p["amount"])
    return [{"name": n, "amount": str(a)} for n, a in out.items() if a > 0]


def upgrade() -> None:
    db = op.get_bind()
    for name, color in (("Clothing", "#0e7490"), ("Grooming", "#b45cc8")):
        db.execute(sa.text("""
            INSERT INTO categories (id, user_id, name, color)
            SELECT gen_random_uuid(), u.id, CAST(:name AS varchar), CAST(:color AS varchar) FROM users u
            WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.user_id = u.id AND lower(c.name) = lower(CAST(:name AS varchar)))
        """), {"name": name, "color": color})
    for id, split in db.execute(sa.text("SELECT id, split FROM incomes")).all():
        db.execute(sa.text("UPDATE incomes SET split = CAST(:s AS jsonb) WHERE id = :id"), {"s": json.dumps(fold(split)), "id": id})


def downgrade() -> None:
    pass  # the categories may hold expenses by now, and the folded split can't be unfolded


if __name__ == "__main__":
    assert fold([{"name": "Spending", "amount": "20000.00"}, {"name": "rent", "amount": "10000"}, {"name": "savings", "amount": "20000"}]) == [
        {"name": "Spending", "amount": "30000.00"}, {"name": "Savings", "amount": "20000"}]
    print("ok")
