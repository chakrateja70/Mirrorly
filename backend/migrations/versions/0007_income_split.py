"""incomes.split: how each income is divided into pots (savings, rent, spending...)

Revision ID: 0007
Revises: 0006
Create Date: 2026-11-29 15:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = '0007'
down_revision: Union[str, Sequence[str], None] = '0006'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('incomes', sa.Column('split', postgresql.JSONB(), server_default='[]', nullable=False))
    # incomes added before splits existed: all of it was spending money
    op.execute("""UPDATE incomes SET split = jsonb_build_array(jsonb_build_object('name', 'Spending', 'amount', amount::text))""")


def downgrade() -> None:
    op.drop_column('incomes', 'split')
