"""
database.py
Persistent SQLite Storage Layer for EnrollEase:
Strict isolation between Real Work Data (is_demo=0) and Demo Sandbox (is_demo=1, 200 NPCs).
"""

import json
import os
import random
import re
import sqlite3
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from werkzeug.security import generate_password_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "enrollease.db")

PICKUP_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
PICKUP_TIME_SLOTS = ["8:00 AM - 12:00 PM", "1:00 PM - 5:00 PM"]


def get_connection(db_path: str = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    return conn


def _parse_json_list(raw_val: Any) -> List[Any]:
    if isinstance(raw_val, list):
        return raw_val
    if not raw_val:
        return []
    try:
        parsed = json.loads(raw_val)
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []


def next_date_for_weekday(day_name: str, min_days_ahead: int = 1) -> str:
    target_idx = PICKUP_DAYS.index(day_name) if day_name in PICKUP_DAYS else 0
    base = datetime.now().date() + timedelta(days=max(0, min_days_ahead))
    days_until = (target_idx - base.weekday()) % 7
    return (base + timedelta(days=days_until)).strftime("%Y-%m-%d")


def default_catchup_deadline() -> str:
    return next_date_for_weekday("Saturday", min_days_ahead=2)


def infer_level_and_program(
    program_val: str = "",
    notes_val: str = "",
    tx_type: str = "",
) -> Tuple[str, str]:
    prog = (program_val or "").strip()
    if not prog and notes_val:
        m = re.search(r"Course:\s*([^|]+)", notes_val)
        if m:
            raw_course = m.group(1).strip()
            if "->" in raw_course:
                raw_course = raw_course.split("->")[-1].strip()
            prog = raw_course

    upper_p = prog.upper()
    if upper_p.startswith("SHS-") or upper_p in {"STEM", "ABM", "HUMSS", "GAS", "TVL"}:
        clean_p = prog if upper_p.startswith("SHS-") else f"SHS-{upper_p}"
        return "SHS", clean_p
    if upper_p.startswith("JHS-") or any(g in upper_p for g in ("GRADE 7", "GRADE 8", "GRADE 9", "GRADE 10")):
        return "JHS", prog
    if upper_p.startswith("TESDA"):
        return "TESDA", prog
    if upper_p in {"BSIS", "BSA", "BSAIS", "BSENTREP", "BSTM"}:
        return "College", prog
    if prog:
        return "College", prog
    return "Other Services", tx_type or "Registrar Service"


def _row_to_tx(row: sqlite3.Row) -> Dict[str, Any]:
    item = dict(row)
    item["user_id"] = item.get("user_id")
    item["followup_email"] = item.get("followup_email") or ""
    item["admin_remarks"] = item.get("admin_remarks") or ""
    item["verified_docs"] = _parse_json_list(item.get("verified_docs"))
    item["missing_docs"] = _parse_json_list(item.get("missing_docs"))
    item["followup_photos"] = _parse_json_list(item.get("followup_photos"))
    item["scholarship_type"] = item.get("scholarship_type") or "Not Scholar"
    item["payment_status"] = item.get("payment_status") or "Unpaid (Pay at School Cashier)"
    try:
        item["amount_paid"] = float(item.get("amount_paid") or 0.0)
    except (TypeError, ValueError):
        item["amount_paid"] = 0.0
    item["or_number"] = item.get("or_number") or ""
    item["cashier_verified"] = bool(item.get("cashier_verified"))
    item["pickup_day"] = item.get("pickup_day") or ""
    item["pickup_date"] = item.get("pickup_date") or ""
    item["pickup_time"] = item.get("pickup_time") or ""
    item["catchup_deadline"] = item.get("catchup_deadline") or ""
    item["pickup_items"] = item.get("pickup_items") or ""
    item["pickup_claimed"] = bool(item.get("pickup_claimed"))
    item["is_demo"] = bool(item.get("is_demo"))

    lvl = item.get("education_level") or ""
    prog = item.get("program") or ""
    if not lvl or not prog:
        inferred_lvl, inferred_prog = infer_level_and_program(prog, item.get("notes", ""), item.get("transaction_type", ""))
        item["education_level"] = lvl or inferred_lvl
        item["program"] = prog or inferred_prog
    return item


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
                user_id INTEGER DEFAULT NULL,
                followup_email TEXT DEFAULT '',
                verified_docs TEXT DEFAULT '[]',
                missing_docs TEXT DEFAULT '[]',
                admin_remarks TEXT DEFAULT '',
                followup_photos TEXT DEFAULT '[]',
                education_level TEXT DEFAULT '',
                program TEXT DEFAULT '',
                scholarship_type TEXT DEFAULT 'Not Scholar',
                payment_status TEXT DEFAULT 'Unpaid (Pay at School Cashier)',
                amount_paid REAL DEFAULT 0,
                or_number TEXT DEFAULT '',
                cashier_verified INTEGER DEFAULT 0,
                pickup_day TEXT DEFAULT '',
                pickup_date TEXT DEFAULT '',
                pickup_time TEXT DEFAULT '',
                catchup_deadline TEXT DEFAULT '',
                pickup_items TEXT DEFAULT '',
                pickup_claimed INTEGER DEFAULT 0,
                is_demo INTEGER DEFAULT 0,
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
                is_demo INTEGER DEFAULT 0,
                last_login TEXT DEFAULT '',
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER DEFAULT NULL,
                reference_number TEXT NOT NULL,
                recipient_email TEXT DEFAULT '',
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                missing_docs TEXT DEFAULT '[]',
                email_sent INTEGER DEFAULT 0,
                created_at TEXT NOT NULL
            )
            """
        )

        tx_cols = {row["name"] for row in conn.execute("PRAGMA table_info(transactions)").fetchall()}
        migrations = [
            ("window_name", "TEXT DEFAULT ''"),
            ("user_id", "INTEGER DEFAULT NULL"),
            ("followup_email", "TEXT DEFAULT ''"),
            ("verified_docs", "TEXT DEFAULT '[]'"),
            ("missing_docs", "TEXT DEFAULT '[]'"),
            ("admin_remarks", "TEXT DEFAULT ''"),
            ("followup_photos", "TEXT DEFAULT '[]'"),
            ("education_level", "TEXT DEFAULT ''"),
            ("program", "TEXT DEFAULT ''"),
            ("scholarship_type", "TEXT DEFAULT 'Not Scholar'"),
            ("payment_status", "TEXT DEFAULT 'Unpaid (Pay at School Cashier)'"),
            ("amount_paid", "REAL DEFAULT 0"),
            ("or_number", "TEXT DEFAULT ''"),
            ("cashier_verified", "INTEGER DEFAULT 0"),
            ("pickup_day", "TEXT DEFAULT ''"),
            ("pickup_date", "TEXT DEFAULT ''"),
            ("pickup_time", "TEXT DEFAULT ''"),
            ("catchup_deadline", "TEXT DEFAULT ''"),
            ("pickup_items", "TEXT DEFAULT ''"),
            ("pickup_claimed", "INTEGER DEFAULT 0"),
            ("is_demo", "INTEGER DEFAULT 0"),
        ]
        for col_name, col_def in migrations:
            if col_name not in tx_cols:
                conn.execute(f"ALTER TABLE transactions ADD COLUMN {col_name} {col_def}")

        user_cols = {row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "last_login" not in user_cols:
            conn.execute("ALTER TABLE users ADD COLUMN last_login TEXT DEFAULT ''")
        if "is_demo" not in user_cols:
            conn.execute("ALTER TABLE users ADD COLUMN is_demo INTEGER DEFAULT 0")

        # Tag existing NPC demo data cleanly as is_demo=1 so Real Mode stays 0-NPC pure
        conn.execute("UPDATE users SET is_demo = 1 WHERE auth_provider = 'npc-demo' OR LOWER(email) = 'student@enrollease.edu'")
        conn.execute(
            """
            UPDATE transactions
            SET is_demo = 1
            WHERE LOWER(followup_email) LIKE 'npc.student%@cmdi.edu.ph'
               OR LOWER(followup_email) = 'student@enrollease.edu'
               OR user_id IN (SELECT id FROM users WHERE is_demo = 1)
            """
        )
        conn.commit()


def fetch_all_transactions(db_path: str = DB_PATH) -> List[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        rows = conn.execute("SELECT * FROM transactions ORDER BY arrival_seq ASC").fetchall()
        return [_row_to_tx(row) for row in rows]


def get_next_arrival_seq(db_path: str = DB_PATH) -> int:
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT COALESCE(MAX(arrival_seq), 0) AS max_seq FROM transactions").fetchone()
        return int(row["max_seq"]) + 1


def insert_transaction(record: Dict[str, Any], db_path: str = DB_PATH) -> None:
    lvl = record.get("education_level", "")
    prog = record.get("program", "")
    if not lvl or not prog:
        lvl, prog = infer_level_and_program(prog, record.get("notes", ""), record.get("transaction_type", ""))
        record["education_level"] = lvl
        record["program"] = prog

    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO transactions (
                arrival_seq, queue_number, reference_number, student_id,
                student_name, transaction_type, priority_level, priority_label,
                notes, status, window_name, user_id, followup_email,
                verified_docs, missing_docs, admin_remarks, followup_photos,
                education_level, program, scholarship_type, payment_status,
                amount_paid, or_number, cashier_verified,
                pickup_day, pickup_date, pickup_time, catchup_deadline,
                pickup_items, pickup_claimed, is_demo, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                "",
                record.get("user_id"),
                record.get("followup_email", ""),
                json.dumps(record.get("verified_docs", []), ensure_ascii=False),
                json.dumps(record.get("missing_docs", []), ensure_ascii=False),
                record.get("admin_remarks", ""),
                json.dumps(record.get("followup_photos", []), ensure_ascii=False),
                lvl,
                prog,
                record.get("scholarship_type", "Not Scholar"),
                record.get("payment_status", "Unpaid (Pay at School Cashier)"),
                float(record.get("amount_paid") or 0.0),
                record.get("or_number", ""),
                1 if record.get("cashier_verified") else 0,
                record.get("pickup_day", ""),
                record.get("pickup_date", ""),
                record.get("pickup_time", ""),
                record.get("catchup_deadline", ""),
                record.get("pickup_items", ""),
                1 if record.get("pickup_claimed") else 0,
                1 if record.get("is_demo") else 0,
                record["created_at"],
                record["updated_at"],
            ),
        )
        conn.commit()


def update_transaction_status(
    reference_number: str,
    new_status: str,
    updated_at: Optional[str] = None,
    db_path: str = DB_PATH,
) -> bool:
    timestamp = updated_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection(db_path) as conn:
        cur = conn.execute(
            "UPDATE transactions SET status = ?, updated_at = ? WHERE reference_number = ?",
            (new_status, timestamp, reference_number),
        )
        conn.commit()
        return cur.rowcount > 0


def update_transaction_verification(
    reference_number: str,
    new_status: str,
    verified_docs: List[str],
    missing_docs: List[str],
    admin_remarks: str,
    cashier_verified: bool,
    payment_status: str,
    amount_paid: float,
    or_number: str,
    pickup_day: str,
    pickup_date: str,
    pickup_time: str,
    catchup_deadline: str,
    pickup_items: str,
    updated_at: Optional[str] = None,
    db_path: str = DB_PATH,
) -> bool:
    timestamp = updated_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection(db_path) as conn:
        cur = conn.execute(
            """
            UPDATE transactions
            SET status = ?,
                verified_docs = ?,
                missing_docs = ?,
                admin_remarks = ?,
                cashier_verified = ?,
                payment_status = ?,
                amount_paid = ?,
                or_number = ?,
                pickup_day = ?,
                pickup_date = ?,
                pickup_time = ?,
                catchup_deadline = ?,
                pickup_items = ?,
                updated_at = ?
            WHERE reference_number = ?
            """,
            (
                new_status,
                json.dumps(verified_docs, ensure_ascii=False),
                json.dumps(missing_docs, ensure_ascii=False),
                admin_remarks,
                1 if cashier_verified else 0,
                payment_status,
                float(amount_paid),
                or_number,
                pickup_day,
                pickup_date,
                pickup_time,
                catchup_deadline,
                pickup_items,
                timestamp,
                reference_number,
            ),
        )
        conn.commit()
        return cur.rowcount > 0


def update_transaction_pickup(
    reference_number: str,
    pickup_day: str,
    pickup_date: str,
    pickup_time: str,
    pickup_items: str,
    updated_at: Optional[str] = None,
    db_path: str = DB_PATH,
) -> bool:
    timestamp = updated_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection(db_path) as conn:
        cur = conn.execute(
            """
            UPDATE transactions
            SET pickup_day = ?, pickup_date = ?, pickup_time = ?, pickup_items = ?, updated_at = ?
            WHERE reference_number = ?
            """,
            (pickup_day, pickup_date, pickup_time, pickup_items, timestamp, reference_number),
        )
        conn.commit()
        return cur.rowcount > 0


def update_transaction_pickup_claimed(
    reference_number: str,
    claimed: bool,
    updated_at: Optional[str] = None,
    db_path: str = DB_PATH,
) -> bool:
    timestamp = updated_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection(db_path) as conn:
        cur = conn.execute(
            "UPDATE transactions SET pickup_claimed = ?, updated_at = ? WHERE reference_number = ?",
            (1 if claimed else 0, timestamp, reference_number),
        )
        conn.commit()
        return cur.rowcount > 0


def update_transaction_followup_email(
    reference_number: str,
    followup_email: str,
    updated_at: Optional[str] = None,
    db_path: str = DB_PATH,
) -> bool:
    timestamp = updated_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection(db_path) as conn:
        cur = conn.execute(
            "UPDATE transactions SET followup_email = ?, updated_at = ? WHERE reference_number = ?",
            (followup_email, timestamp, reference_number),
        )
        conn.commit()
        return cur.rowcount > 0


def clear_transactions_by_mode(is_demo: Optional[bool] = None, db_path: str = DB_PATH) -> None:
    with get_connection(db_path) as conn:
        if is_demo is None:
            conn.execute("DELETE FROM transactions")
            conn.execute("DELETE FROM notifications")
        else:
            flag = 1 if is_demo else 0
            conn.execute(
                "DELETE FROM notifications WHERE reference_number IN (SELECT reference_number FROM transactions WHERE is_demo = ?)",
                (flag,),
            )
            conn.execute("DELETE FROM transactions WHERE is_demo = ?", (flag,))
        conn.commit()


def insert_notification(
    user_id: Optional[int],
    reference_number: str,
    recipient_email: str,
    title: str,
    message: str,
    missing_docs: Optional[List[str]] = None,
    email_sent: bool = False,
    db_path: str = DB_PATH,
) -> Dict[str, Any]:
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    docs_json = json.dumps(missing_docs or [], ensure_ascii=False)
    with get_connection(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO notifications (
                user_id, reference_number, recipient_email,
                title, message, missing_docs, email_sent, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                reference_number,
                recipient_email,
                title,
                message,
                docs_json,
                1 if email_sent else 0,
                now_str,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM notifications WHERE id = ?", (cur.lastrowid,)).fetchone()
        item = dict(row)
        item["missing_docs"] = _parse_json_list(item.get("missing_docs"))
        item["email_sent"] = bool(item.get("email_sent"))
        return item


def fetch_notifications_for_user(
    user_id: Optional[int] = None,
    reference_number: Optional[str] = None,
    limit: int = 15,
    db_path: str = DB_PATH,
) -> List[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        if user_id is not None and reference_number:
            rows = conn.execute(
                "SELECT * FROM notifications WHERE user_id = ? OR reference_number = ? ORDER BY id DESC LIMIT ?",
                (user_id, reference_number, limit),
            ).fetchall()
        elif user_id is not None:
            rows = conn.execute(
                "SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT ?",
                (user_id, limit),
            ).fetchall()
        elif reference_number:
            rows = conn.execute(
                "SELECT * FROM notifications WHERE reference_number = ? ORDER BY id DESC LIMIT ?",
                (reference_number, limit),
            ).fetchall()
        else:
            return []

        result = []
        for row in rows:
            item = dict(row)
            item["missing_docs"] = _parse_json_list(item.get("missing_docs"))
            item["email_sent"] = bool(item.get("email_sent"))
            result.append(item)
        return result


def get_user_by_email(email: str, db_path: str = DB_PATH) -> Optional[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM users WHERE LOWER(email) = LOWER(?)", (email.strip(),)).fetchone()
        if not row:
            return None
        d = dict(row)
        d["is_demo"] = bool(d.get("is_demo"))
        return d


def get_user_by_id(user_id: int, db_path: str = DB_PATH) -> Optional[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            return None
        d = dict(row)
        d["is_demo"] = bool(d.get("is_demo"))
        return d


def get_user_by_google_sub(google_sub: str, db_path: str = DB_PATH) -> Optional[Dict[str, Any]]:
    if not google_sub:
        return None
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM users WHERE google_sub = ?", (google_sub,)).fetchone()
        if not row:
            return None
        d = dict(row)
        d["is_demo"] = bool(d.get("is_demo"))
        return d


def fetch_all_users(include_demo: bool = False, db_path: str = DB_PATH) -> List[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        if include_demo:
            rows = conn.execute(
                "SELECT id, full_name, email, student_id, role, auth_provider, is_demo, last_login, created_at FROM users ORDER BY id DESC"
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id, full_name, email, student_id, role, auth_provider, is_demo, last_login, created_at FROM users WHERE is_demo = 0 ORDER BY id DESC"
            ).fetchall()
        res = []
        for row in rows:
            d = dict(row)
            d["is_demo"] = bool(d.get("is_demo"))
            res.append(d)
        return res


def create_user(
    full_name: str,
    email: str,
    student_id: str = "",
    password_hash: str = "",
    role: str = "student",
    auth_provider: str = "local",
    google_sub: str = "",
    is_demo: bool = False,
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
                role, auth_provider, google_sub, is_demo, last_login, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                full_name.strip(),
                clean_email,
                clean_sid,
                password_hash,
                role,
                auth_provider,
                google_sub,
                1 if is_demo else 0,
                now_str,
                now_str,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (cur.lastrowid,)).fetchone()
        d = dict(row)
        d["is_demo"] = bool(d.get("is_demo"))
        return d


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
            is_demo=False,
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
            is_demo=False,
            db_path=db_path,
        )
    if get_user_by_email("student@enrollease.edu", db_path=db_path) is None:
        create_user(
            full_name="Dela Cruz, Juan M. (Demo)",
            email="student@enrollease.edu",
            student_id="2025-00101",
            password_hash=generate_password_hash("student123"),
            role="student",
            auth_provider="demo",
            is_demo=True,
            db_path=db_path,
        )


def seed_demo_transactions(force: bool = False, count: int = 200, db_path: str = DB_PATH) -> int:
    """
    Seeds `count` (default 200) realistic NPC student accounts + transactions strictly
    tagged with `is_demo = 1` so Real Work Accounts NEVER see them.
    """
    with get_connection(db_path) as conn:
        existing_demo = conn.execute("SELECT COUNT(*) AS c FROM transactions WHERE is_demo = 1").fetchone()["c"]
        if not force and existing_demo > 0:
            return 0

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    date_tag = datetime.now().strftime("%Y%m%d")

    last_names = [
        "Santos", "Reyes", "Cruz", "Bautista", "Mendoza", "Dela Cruz", "Villanueva",
        "Aquino", "Navarro", "Torres", "Morales", "Ocampo", "Pascual", "Quizon",
        "Garcia", "Fernandez", "Ramos", "Castillo", "Rivera", "Flores", "Gonzales",
        "Salazar", "Valdez", "Domingo", "Soriano", "Padilla", "Mercado", "Aguilar",
        "Manalo", "Velasco", "Tolentino", "Santiago", "Castro", "De Leon", "Lopez",
    ]
    first_names = [
        "Angelo", "Maria Clara", "Bianca", "Carlo", "Denise", "Ethan", "Faith",
        "Gabriel", "Hannah Mae", "Ivan", "Jasmine", "Kevin", "Lance", "Mia",
        "Nathan", "Olivia", "Paolo", "Queenie", "Rafael", "Sophia", "Tristan",
        "Uriel", "Vanessa", "Warren", "Xander", "Yna", "Zack", "Jericho",
        "Katrina", "Mark Anthony", "Nicole", "Christian", "Aira", "Bryan", "Camille",
    ]
    middle_initials = list("ABCDEFGHJKLMNPRSTV")

    program_pool = [
        ("College", "BSIS", ["1st Year", "2nd Year", "3rd Year", "4th Year"]),
        ("College", "BSA", ["1st Year", "2nd Year", "3rd Year", "4th Year"]),
        ("College", "BSAIS", ["1st Year", "2nd Year", "3rd Year", "4th Year"]),
        ("College", "BSEntrep", ["1st Year", "2nd Year", "3rd Year", "4th Year"]),
        ("College", "BSTM", ["1st Year", "2nd Year", "3rd Year", "4th Year"]),
        ("SHS", "SHS-STEM", ["Grade 11", "Grade 12"]),
        ("SHS", "SHS-ABM", ["Grade 11", "Grade 12"]),
        ("SHS", "SHS-HUMSS", ["Grade 11", "Grade 12"]),
        ("SHS", "SHS-GAS", ["Grade 11", "Grade 12"]),
        ("SHS", "SHS-TVL", ["Grade 11", "Grade 12"]),
        ("JHS", "JHS-Grade 7", ["Grade 7"]),
        ("JHS", "JHS-Grade 8", ["Grade 8"]),
        ("JHS", "JHS-Grade 9", ["Grade 9"]),
        ("JHS", "JHS-Grade 10", ["Grade 10"]),
        ("TESDA", "TESDA-MF", ["TESDA Trainee"]),
    ]

    reqs_by_type = {
        "Continuing": [
            "Signed Clearance from Previous Semester",
            "Previous Semester Grade Evaluation / Copy of Grades",
            "Accomplished Enrollment / Subject Advising Form",
            "Validated CMDI School ID",
        ],
        "New/Freshman": [
            "Accomplished CMDI Admission / Registration Form",
            "Original Report Card (Form 138 / SF9)",
            "PSA Birth Certificate (Photocopy)",
            "Certificate of Good Moral Character",
            "Recent 2x2 ID Pictures (2 pcs) & Form 137 / SF10",
        ],
        "Transferee": [
            "Honorable Dismissal / Transfer Credential",
            "Official Transcript of Records (TOR) / Certified Grades",
            "Certificate of Good Moral Character",
            "PSA Birth Certificate (Photocopy)",
            "Subject Crediting / Evaluation Form",
        ],
        "Shiftee": [
            "Accomplished Course Shifting Request Form",
            "Previous Semester Grade Evaluation / Official Grades",
            "Endorsement from Current & Receiving Program Head / Dean",
            "Guidance Office Shifting / Career Counseling Clearance",
            "Validated CMDI School ID",
        ],
    }

    campuses = [
        "CMDI Bay Campus (Main - Laguna)",
        "CMDI Tagum Campus (Davao del Norte)",
    ]
    student_types = ["Continuing", "New/Freshman", "Transferee", "Shiftee"]
    other_services = [
        "Certificate Request (COR/COG)",
        "Transcript of Records (TOR)",
        "Adding / Dropping of Subjects",
        "Registration Inquiry",
        "Other Registrar Service",
    ]
    pickup_items_by_tx = {
        "Enrollment Assistance": "Certificate of Registration (COR) & Validated School ID",
        "Certificate Request (COR/COG)": "Official COR / Certificate of Grades (COG)",
        "Transcript of Records (TOR)": "Certified Transcript of Records (TOR)",
        "Adding / Dropping of Subjects": "Updated Study Load / Revised COR",
        "Registration Inquiry": "Registrar Assessment Slip",
        "Other Registrar Service": "Requested Registrar Document",
    }
    scholarships = ["Not Scholar", "Half Scholar (50%)", "Full Scholar / DepEd Voucher"]

    rng = random.Random(2026)
    shared_npc_hash = generate_password_hash("npc12345")
    deadline_sat = default_catchup_deadline()
    day_dates = {d: next_date_for_weekday(d, min_days_ahead=1) for d in PICKUP_DAYS}

    with get_connection(db_path) as conn:
        if force:
            conn.execute("DELETE FROM transactions WHERE is_demo = 1")

        max_seq_row = conn.execute("SELECT COALESCE(MAX(arrival_seq), 0) AS m FROM transactions").fetchone()
        start_seq = int(max_seq_row["m"]) + 1

        existing_users = {
            row["email"].lower(): row["id"]
            for row in conn.execute("SELECT id, email FROM users").fetchall()
        }

        npc_user_ids: List[Tuple[int, str, str, str]] = []
        for idx in range(1, count + 1):
            email = f"npc.student{idx:03d}@cmdi.edu.ph"
            sid = f"2026-{10000 + idx}"
            ln = last_names[(idx * 7 + rng.randint(0, 5)) % len(last_names)]
            fn = first_names[(idx * 11 + rng.randint(0, 7)) % len(first_names)]
            mi = middle_initials[idx % len(middle_initials)]
            full_name = f"{ln}, {fn} {mi}."

            if email in existing_users:
                uid = existing_users[email]
            else:
                cur = conn.execute(
                    """
                    INSERT INTO users (
                        full_name, email, student_id, password_hash,
                        role, auth_provider, google_sub, is_demo, last_login, created_at
                    ) VALUES (?, ?, ?, ?, 'student', 'npc-demo', '', 1, ?, ?)
                    """,
                    (full_name, email, sid, shared_npc_hash, now_str, now_str),
                )
                uid = cur.lastrowid
                existing_users[email] = uid

            npc_user_ids.append((uid, full_name, sid, email))

        tx_rows = []
        for idx, (uid, full_name, sid, email) in enumerate(npc_user_ids):
            seq = start_seq + idx
            q_num = f"Q-{seq:04d}"
            ref_num = f"REF-{date_tag}-{seq:04d}"

            lvl, prog, yr_opts = program_pool[idx % len(program_pool)]
            yr = yr_opts[idx % len(yr_opts)]
            campus = campuses[idx % len(campuses)]
            st_type = student_types[idx % len(student_types)]
            full_reqs = reqs_by_type[st_type]

            tx_type = "Enrollment Assistance" if (idx % 10) < 7 else other_services[idx % len(other_services)]

            mod_p = idx % 10
            if mod_p == 0:
                prio = 1
                prio_label = "Priority 1 (PWD / Senior / Pregnant)"
            elif mod_p in (1, 2):
                prio = 2
                prio_label = "Priority 2 (Graduating / Urgent)"
            else:
                prio = 3
                prio_label = "Regular (Standard Schedule)"

            scholarship_type = scholarships[idx % len(scholarships)]
            pickup_day = PICKUP_DAYS[idx % len(PICKUP_DAYS)]
            pickup_date = day_dates[pickup_day]
            pickup_time = PICKUP_TIME_SLOTS[idx % len(PICKUP_TIME_SLOTS)]
            pickup_items = pickup_items_by_tx.get(tx_type, "Certificate of Registration (COR)")
            pickup_claimed = 0
            catchup_deadline = ""

            if scholarship_type == "Full Scholar / DepEd Voucher":
                amount_paid = 0.0
                payment_status = "Fully Covered (Scholar/Voucher)"
                or_number = f"VCH-{202600 + seq}"
                cashier_verified = 1
            elif idx % 4 == 0:
                amount_paid = 0.0
                payment_status = "Unpaid (Pay at School Cashier)"
                or_number = ""
                cashier_verified = 0
            else:
                amount_paid = 500.0 if (idx % 3 != 0) else 250.0
                payment_status = "Initial Downpayment Paid"
                or_number = f"OR-{51000 + seq}"
                cashier_verified = 1 if idx >= 80 else 0

            if idx < 75:
                status = "Waiting"
                verified_docs = list(full_reqs[:-1]) if (idx % 5 == 0) else list(full_reqs)
                missing_docs = [full_reqs[-1]] if (idx % 5 == 0) else []
                if missing_docs or (amount_paid == 0 and scholarship_type != "Full Scholar / DepEd Voucher"):
                    catchup_deadline = deadline_sat
                admin_remarks = "Scheduled for initial physical document and Cashier verification."
            elif idx < 105:
                status = "Needs Follow-Up"
                verified_docs = list(full_reqs[:-2])
                missing_docs = list(full_reqs[-2:])
                catchup_deadline = deadline_sat
                admin_remarks = (
                    f"Missing requirement(s): {', '.join(missing_docs)}. "
                    f"Please submit on or before {deadline_sat}."
                )
            elif idx < 188:
                status = "Completed"
                verified_docs = list(full_reqs)
                missing_docs = []
                if scholarship_type != "Full Scholar / DepEd Voucher" and amount_paid == 0:
                    amount_paid = 500.0
                    payment_status = "Initial Downpayment Paid"
                    or_number = f"OR-{51000 + seq}"
                cashier_verified = 1
                pickup_claimed = 1 if (idx % 3 == 0) else 0
                admin_remarks = (
                    f"Verified and complete. Ready for claiming on {pickup_day}, {pickup_date} ({pickup_time})."
                )
            else:
                status = "Cancelled"
                verified_docs = []
                missing_docs = []
                pickup_day = ""
                pickup_date = ""
                pickup_time = ""
                admin_remarks = "Cancelled duplicate demo request."

            notes = (
                f"Campus: {campus} || Type: {st_type} || Course: {prog} || "
                f"Level: {yr} || Scholar: {scholarship_type} || "
                f"Contact: 0917{1000000 + idx} | Guardian: Guardian of {full_name.split(',')[0]} || "
                f"Docs: {'; '.join(verified_docs)}"
            )
            if missing_docs:
                notes += f" || MissingDocs: {'; '.join(missing_docs)}"

            tx_rows.append(
                (
                    seq,
                    q_num,
                    ref_num,
                    sid,
                    full_name,
                    tx_type,
                    prio,
                    prio_label,
                    notes,
                    status,
                    "",
                    uid,
                    email,
                    json.dumps(verified_docs, ensure_ascii=False),
                    json.dumps(missing_docs, ensure_ascii=False),
                    admin_remarks,
                    "[]",
                    lvl,
                    prog,
                    scholarship_type,
                    payment_status,
                    amount_paid,
                    or_number,
                    cashier_verified,
                    pickup_day,
                    pickup_date,
                    pickup_time,
                    catchup_deadline,
                    pickup_items,
                    pickup_claimed,
                    1,
                    now_str,
                    now_str,
                )
            )

        conn.executemany(
            """
            INSERT INTO transactions (
                arrival_seq, queue_number, reference_number, student_id,
                student_name, transaction_type, priority_level, priority_label,
                notes, status, window_name, user_id, followup_email,
                verified_docs, missing_docs, admin_remarks, followup_photos,
                education_level, program, scholarship_type, payment_status,
                amount_paid, or_number, cashier_verified,
                pickup_day, pickup_date, pickup_time, catchup_deadline,
                pickup_items, pickup_claimed, is_demo, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            tx_rows,
        )
        conn.commit()
        return len(tx_rows)
