"""Invitation metadata, signup changes, drafts and waiting order."""

from alembic import op
import sqlalchemy as sa

revision = "20261212_0027"
down_revision = "20261027_0026"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("activities", sa.Column("announcement", sa.JSON()))
    op.add_column("activities", sa.Column("poll", sa.JSON()))
    op.add_column("activity_sub_items", sa.Column("start_time", sa.DateTime()))
    op.add_column("activity_sub_items", sa.Column("end_time", sa.DateTime()))
    op.add_column("activity_participants", sa.Column("signup_note", sa.String(200)))
    op.add_column("activity_participants", sa.Column("poll_choice", sa.Integer()))
    op.create_table(
        "activity_waiters",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("activity_id", sa.Integer(), sa.ForeignKey("activities.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.UniqueConstraint("activity_id", "user_id", name="uq_activity_waiter"),
    )
    op.create_table(
        "activity_drafts",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("form", sa.JSON(), nullable=False),
        sa.Column("revision", sa.String(32), nullable=False),
    )


def downgrade():
    op.drop_table("activity_drafts")
    op.drop_table("activity_waiters")
    op.drop_column("activity_participants", "poll_choice")
    op.drop_column("activity_participants", "signup_note")
    op.drop_column("activity_sub_items", "end_time")
    op.drop_column("activity_sub_items", "start_time")
    op.drop_column("activities", "poll")
    op.drop_column("activities", "announcement")
