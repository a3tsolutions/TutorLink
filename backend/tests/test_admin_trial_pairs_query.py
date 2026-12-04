"""Focused query-shape tests for the admin tutor trial-pair listing."""
import asyncio

from app.repositories.admin import list_tutor_trial_pairs


class Cursor:
    def __init__(self, rows):
        self.rows = rows
        self.query = ""
        self.params = None

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def execute(self, query, params):
        self.query = " ".join(str(query).split()).lower()
        self.params = params

    async def fetchall(self):
        return self.rows


class Connection:
    def __init__(self, cursor):
        self._cursor = cursor

    def cursor(self, *, row_factory):
        return self._cursor


def test_tutor_pair_query_groups_unique_scheduled_parent_pairs_and_paginates():
    rows = [{"tutor_id": 12, "tutor_name": "Tanvi Shah", "distinct_parent_tutor_pairs": 2}]
    cursor = Cursor(rows)
    result = asyncio.run(list_tutor_trial_pairs(Connection(cursor), limit=25, offset=50))

    assert result == rows
    assert "count(distinct e.parent_profile_id)" in cursor.query
    assert "where ti.interaction_id is not null" in cursor.query
    assert "ti.interaction_type = 'trial_lesson'" in cursor.query
    assert "ti.trial_scheduled_at is not null" in cursor.query
    assert "group by tp.tutor_id, u.full_name" in cursor.query
    assert "order by distinct_parent_tutor_pairs desc" in cursor.query
    assert cursor.query.endswith("limit %s offset %s")
    assert cursor.params == (25, 50)
