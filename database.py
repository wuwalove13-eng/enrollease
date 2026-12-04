"""
database.py
Persistent SQLite Storage Layer for EnrollEase (Transactions + Users).
"""

import os
import sqlite3
from datetime import datetime
from typing import Any, Dict, List, Optional

from werkzeug.security import generate_password_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "enrollease.db")


def get_connection(db_path: str = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    return conn


def init_db(db_path: str = DB_PATH) -> None:
    with get_connection(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                arrival_seq INTEGER UNIQUE NOT NULL,
                queue_number TEXT UNIQUE NOT NULL,
                reference_number TEXT UNIQUE NOT NULL,
                student_id TEXT NOT NULL,
                student_name TEXT NOT NULL,
                transaction_type TEXT NOT NULL,
                priority_level INTEGER NOT NULL,
                priority_label TEXT NOT NULL,
                notes TEXT DEFAULT '',
                status TEXT NOT NULL,
                window_name TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                full_name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                student_id TEXT DEFAULT '',
                password_hash TEXT DEFAULT '',
                role TEXT NOT NULL DEFAULT 'student',
                auth_provider TEXT NOT NULL DEFAULT 'local',
                google_sub TEXT DEFAULT '',
                last_login TEXT DEFAULT '',
                created_at TEXT NOT NULL
            )
            """
        )

        # Safe migrations for existing enrollease.db files
        tx_cols = {row["name"] for row in conn.execute("PRAGMA table_info(transactions)").fetchall()}
        if "window_name" not in tx_cols:
            conn.execute("ALTER TABLE transactions ADD COLUMN window_name TEXT DEFAULT ''")

        user_cols = {row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "last_login" not in user_cols:
            conn.execute("ALTER TABLE users ADD COLUMN last_login TEXT DEFAULT ''")

        conn.commit()


def fetch_all_transactions(db_path: str = DB_PATH) -> List[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM transactions ORDER BY arrival_seq ASC"
        ).fetchall()
        result = []
        for row in rows:
            item = dict(row)
            item.setdefault("window_name", "")
            result.append(item)
        return result


def get_next_arrival_seq(db_path: str = DB_PATH) -> int:
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT COALESCE(MAX(arrival_seq), 0) AS max_seq FROM transactions"
        ).fetchone()
        return int(row["max_seq"]) + 1


def insert_transaction(record: Dict[str, Any], db_path: str = DB_PATH) -> None:
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO transactions (
                arrival_seq, queue_number, reference_number, student_id,
                student_name, transaction_type, priority_level, priority_label,
                notes, status, window_name, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record["arrival_seq"],
                record["queue_number"],
                record["reference_number"],
                record["student_id"],
                record["student_name"],
                record["transaction_type"],
                record["priority_level"],
                record["priority_label"],
                record["notes"],
                record["status"],
                record.get("window_name", ""),
                record["created_at"],
                record["updated_at"],
            ),
        )
        conn.commit()


def update_transaction_status(
    reference_number: str,
    new_status: str,
    updated_at: Optional[str] = None,
    window_name: Optional[str] = None,
    db_path: str = DB_PATH,
) -> bool:
    timestamp = updated_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection(db_path) as conn:
        if window_name is not None:
            cur = conn.execute(
                """
                UPDATE transactions
                SET status = ?, window_name = ?, updated_at = ?
                WHERE reference_number = ?
                """,
                (new_status, window_name, timestamp, reference_number),
            )
        else:
            cur = conn.execute(
                """
                UPDATE transactions
                SET status = ?, updated_at = ?
                WHERE reference_number = ?
                """,
                (new_status, timestamp, reference_number),
            )
        conn.commit()
        return cur.rowcount > 0


def clear_all_transactions(db_path: str = DB_PATH) -> None:
    with get_connection(db_path) as conn:
        conn.execute("DELETE FROM transactions")
        conn.commit()


def get_user_by_email(email: str, db_path: str = DB_PATH) -> Optional[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE LOWER(email) = LOWER(?)",
            (email.strip(),),
        ).fetchone()
        return dict(row) if row else None


def get_user_by_id(user_id: int, db_path: str = DB_PATH) -> Optional[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row) if row else None


def get_user_by_google_sub(google_sub: str, db_path: str = DB_PATH) -> Optional[Dict[str, Any]]:
    if not google_sub:
        return None
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE google_sub = ?",
            (google_sub,),
        ).fetchone()
        return dict(row) if row else None


def fetch_all_users(db_path: str = DB_PATH) -> List[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, full_name, email, student_id, role, auth_provider, last_login, created_at
            FROM users
            ORDER BY id DESC
            """
        ).fetchall()
        return [dict(row) for row in rows]


def create_user(
    full_name: str,
    email: str,
    student_id: str = "",
    password_hash: str = "",
    role: str = "student",
    auth_provider: str = "local",
    google_sub: str = "",
    db_path: str = DB_PATH,
) -> Dict[str, Any]:
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    clean_email = email.strip().lower()
    clean_sid = student_id.strip().upper()
    with get_connection(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO users (
                full_name, email, student_id, password_hash,
                role, auth_provider, google_sub, last_login, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                full_name.strip(),
                clean_email,
                clean_sid,
                password_hash,
                role,
                auth_provider,
                google_sub,
                now_str,
                now_str,
            ),
        )
        conn.commit()
        user_id = cur.lastrowid
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row)


def update_user_last_login(user_id: int, db_path: str = DB_PATH) -> None:
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection(db_path) as conn:
        conn.execute("UPDATE users SET last_login = ? WHERE id = ?", (now_str, user_id))
        conn.commit()


def update_user_role(user_id: int, new_role: str, db_path: str = DB_PATH) -> bool:
    with get_connection(db_path) as conn:
        cur = conn.execute("UPDATE users SET role = ? WHERE id = ?", (new_role, user_id))
        conn.commit()
        return cur.rowcount > 0


def delete_user_by_id(user_id: int, db_path: str = DB_PATH) -> bool:
    with get_connection(db_path) as conn:
        cur = conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
        return cur.rowcount > 0


def link_google_sub(user_id: int, google_sub: str, db_path: str = DB_PATH) -> None:
    with get_connection(db_path) as conn:
        conn.execute("UPDATE users SET google_sub = ? WHERE id = ?", (google_sub, user_id))
        conn.commit()


def seed_default_accounts(db_path: str = DB_PATH) -> None:
    if get_user_by_email("admin@enrollease.edu", db_path=db_path) is None:
        create_user(
            full_name="System Administrator",
            email="admin@enrollease.edu",
            student_id="",
            password_hash=generate_password_hash("admin123"),
            role="admin",
            auth_provider="local",
            db_path=db_path,
        )
    if get_user_by_email("registrar@enrollease.edu", db_path=db_path) is None:
        create_user(
            full_name="Registrar Staff",
            email="registrar@enrollease.edu",
            student_id="",
            password_hash=generate_password_hash("registrar123"),
            role="registrar",
            auth_provider="local",
            db_path=db_path,
        )