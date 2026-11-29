"""Lightweight SQLite index for bill titles so keyword search can cover more than 250 bills."""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent / "bills_index.db"


@contextmanager
def _connect():
    """Open the index, commit on success, and always close (Windows can't delete an open file)."""
    conn = sqlite3.connect(DB_PATH)
    try:
        with conn:
            _ensure_schema(conn)
            yield conn
    finally:
        conn.close()


def _ensure_schema(conn: sqlite3.Connection) -> None:
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS bills (
            congress INTEGER NOT NULL,
            type TEXT NOT NULL,
            number TEXT NOT NULL,
            title TEXT,
            introduced_date TEXT,
            update_date TEXT,
            origin_chamber TEXT,
            latest_action_json TEXT,
            status TEXT,
            PRIMARY KEY (congress, type, number)
        )
        """
    )


def upsert_bills(bills: list[dict]) -> int:
    """Insert or update summarized bills in the local SQLite index."""
    if not bills:
        return 0
    rows = [
        (
            b.get("congress"),
            (b.get("type") or "").lower(),
            str(b.get("number") or ""),
            b.get("title") or "",
            b.get("introducedDate") or "",
            b.get("updateDate") or "",
            b.get("originChamber") or "",
            json.dumps(b.get("latestAction")) if b.get("latestAction") else None,
            b.get("status") or "",
        )
        for b in bills
        if b.get("congress") and b.get("type") and b.get("number")
    ]
    if not rows:
        return 0
    with _connect() as conn:
        conn.executemany(
            """
            INSERT INTO bills (
                congress, type, number, title, introduced_date,
                update_date, origin_chamber, latest_action_json, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(congress, type, number) DO UPDATE SET
                title = excluded.title,
                introduced_date = excluded.introduced_date,
                update_date = excluded.update_date,
                origin_chamber = excluded.origin_chamber,
                latest_action_json = excluded.latest_action_json,
                status = excluded.status
            """,
            rows,
        )
    return len(rows)


def search_bills(
    *,
    q: str | None = None,
    bill_type: str | None = None,
    status: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> list[dict]:
    """Query indexed bills using keyword, type, status, and update-date filters."""
    clauses = ["1=1"]
    params: list = []

    if q:
        for word in q.lower().split():
            clauses.append("LOWER(title) LIKE ?")
            params.append(f"%{word}%")
    if bill_type:
        clauses.append("type = ?")
        params.append(bill_type.lower())
    if status:
        clauses.append("status = ?")
        params.append(status)
    if from_date:
        clauses.append("update_date >= ?")
        params.append(from_date[:10])
    if to_date:
        clauses.append("update_date <= ?")
        params.append(to_date[:10] + "Z")

    sql = f"""
        SELECT congress, type, number, title, introduced_date, update_date,
               origin_chamber, latest_action_json, status
        FROM bills
        WHERE {' AND '.join(clauses)}
        ORDER BY update_date DESC
    """
    with _connect() as conn:
        rows = conn.execute(sql, params).fetchall()

    results = []
    for r in rows:
        results.append(
            {
                "congress": r["congress"],
                "type": r["type"],
                "number": r["number"],
                "title": r["title"],
                "introducedDate": r["introduced_date"],
                "updateDate": r["update_date"],
                "originChamber": r["origin_chamber"],
                "latestAction": json.loads(r["latest_action_json"]) if r["latest_action_json"] else None,
                "status": r["status"],
            }
        )
    return results


def indexed_count() -> int:
    with _connect() as conn:
        row = conn.execute("SELECT COUNT(*) AS c FROM bills").fetchone()
        return int(row["c"]) if row else 0
