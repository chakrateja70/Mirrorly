"""monthly bills (recurring expenses), money moved between pots, and savings goals

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-07 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '0009'
down_revision: Union[str, Sequence[str], None] = '0008'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('recurring_expenses',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('category_id', sa.Uuid(), nullable=False),
    sa.Column('amount', sa.Numeric(precision=12, scale=2), nullable=False),
    sa.Column('payment_method', sa.String(length=10), server_default='upi', nullable=False),
    sa.Column('note', sa.Text(), server_default='', nullable=False),
    sa.Column('day', sa.Integer(), nullable=False),
    sa.Column('next_on', sa.Date(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('amount > 0', name='recurring_amount_positive'),
    sa.CheckConstraint('day BETWEEN 1 AND 31', name='recurring_day_valid'),
    sa.CheckConstraint("payment_method IN ('cash', 'card', 'upi', 'bank', 'other')", name='recurring_payment_method_valid'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['category_id'], ['categories.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_recurring_user_next_on', 'recurring_expenses', ['user_id', 'next_on'], unique=False)

    op.create_table('pot_transfers',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('moved_on', sa.Date(), nullable=False),
    sa.Column('from_pot', sa.String(length=50), nullable=False),
    sa.Column('to_pot', sa.String(length=50), nullable=False),
    sa.Column('amount', sa.Numeric(precision=12, scale=2), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('amount > 0', name='transfer_amount_positive'),
    sa.CheckConstraint('lower(from_pot) <> lower(to_pot)', name='transfer_pots_differ'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_pot_transfers_user_moved_on', 'pot_transfers', ['user_id', 'moved_on'], unique=False)

    op.create_table('pot_goals',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('pot', sa.String(length=50), nullable=False),
    sa.Column('target', sa.Numeric(precision=12, scale=2), nullable=False),
    sa.Column('by_month', sa.String(length=7), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('target > 0', name='goal_target_positive'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('user_id', 'pot')
    )


def downgrade() -> None:
    op.drop_table('pot_goals')
    op.drop_index('ix_pot_transfers_user_moved_on', table_name='pot_transfers')
    op.drop_table('pot_transfers')
    op.drop_index('ix_recurring_user_next_on', table_name='recurring_expenses')
    op.drop_table('recurring_expenses')
