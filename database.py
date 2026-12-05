"""
database.py
Persistent SQLite Storage Layer for EnrollEase (Transactions + Users + Notifications + Program Sorting).
"""

import json
import os
import re
import sqlite3
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from werkzeug.security import generate_password_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "enrollease.db")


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


def infer_level_and_program(
    program_val: str = "",
    notes_val: str = "",
    tx_type: str = "",
) -> Tuple[str, str]:
    """Determines Education Level (College / SHS / JHS / TESDA / Other) and Program."""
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
    if upper_p.startswith("JHS-") or "GRADE 7" in upper_p or "GRADE 8" in upper_p or "GRADE 9" in upper_p or "GRADE 10" in upper_p:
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
    item.setdefault("window_name", "")
    item["user_id"] = item.get("user_id")
    item["followup_email"] = item.get("followup_email") or ""
    item["admin_remarks"] = item.get("admin_remarks") or ""
    item["verified_docs"] = _parse_json_list(item.get("verified_docs"))
    item["missing_docs"] = _parse_json_list(item.get("missing_docs"))
    item["followup_photos"] = _parse_json_list(item.get("followup_photos"))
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

        # Safe migrations for existing enrollease.db files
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
        ]
        for col_name, col_def in migrations:
            if col_name not in tx_cols:
                conn.execute(f"ALTER TABLE transactions ADD COLUMN {col_name} {col_def}")

        user_cols = {row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "last_login" not in user_cols:
            conn.execute("ALTER TABLE users ADD COLUMN last_login TEXT DEFAULT ''")

        conn.commit()


def fetch_all_transactions(db_path: str = DB_PATH) -> List[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM transactions ORDER BY arrival_seq ASC"
        ).fetchall()
        return [_row_to_tx(row) for row in rows]


def get_next_arrival_seq(db_path: str = DB_PATH) -> int:
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT COALESCE(MAX(arrival_seq), 0) AS max_seq FROM transactions"
        ).fetchone()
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
                education_level, program, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                record.get("user_id"),
                record.get("followup_email", ""),
                json.dumps(record.get("verified_docs", []), ensure_ascii=False),
                json.dumps(record.get("missing_docs", []), ensure_ascii=False),
                record.get("admin_remarks", ""),
                json.dumps(record.get("followup_photos", []), ensure_ascii=False),
                lvl,
                prog,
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


def update_transaction_verification(
    reference_number: str,
    new_status: str,
    verified_docs: List[str],
    missing_docs: List[str],
    admin_remarks: str,
    updated_at: Optional[str] = None,
    db_path: str = DB_PATH,
) -> bool:
    timestamp = updated_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection(db_path) as conn:
        cur = conn.execute(
            """
            UPDATE transactions
            SET status = ?, verified_docs = ?, missing_docs = ?, admin_remarks = ?, updated_at = ?
            WHERE reference_number = ?
            """,
            (
                new_status,
                json.dumps(verified_docs, ensure_ascii=False),
                json.dumps(missing_docs, ensure_ascii=False),
                admin_remarks,
                timestamp,
                reference_number,
            ),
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
            """
            UPDATE transactions
            SET followup_email = ?, updated_at = ?
            WHERE reference_number = ?
            """,
            (followup_email, timestamp, reference_number),
        )
        conn.commit()
        return cur.rowcount > 0


def update_transaction_followup_photos(
    reference_number: str,
    followup_photos: List[Dict[str, str]],
    updated_at: Optional[str] = None,
    db_path: str = DB_PATH,
) -> bool:
    timestamp = updated_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection(db_path) as conn:
        cur = conn.execute(
            """
            UPDATE transactions
            SET followup_photos = ?, updated_at = ?
            WHERE reference_number = ?
            """,
            (json.dumps(followup_photos, ensure_ascii=False), timestamp, reference_number),
        )
        conn.commit()
        return cur.rowcount > 0


def clear_all_transactions(db_path: str = DB_PATH) -> None:
    with get_connection(db_path) as conn:
        conn.execute("DELETE FROM transactions")
        conn.execute("DELETE FROM notifications")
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
                """
                SELECT * FROM notifications
                WHERE user_id = ? OR reference_number = ?
                ORDER BY id DESC LIMIT ?
                """,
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
    if get_user_by_email("student@enrollease.edu", db_path=db_path) is None:
        create_user(
            full_name="Dela Cruz, Juan M. (Demo)",
            email="student@enrollease.edu",
            student_id="2025-00101",
            password_hash=generate_password_hash("student123"),
            role="student",
            auth_provider="local",
            db_path=db_path,
        )


def seed_demo_transactions(force: bool = False, db_path: str = DB_PATH) -> int:
    """Seeds sample students across College, SHS, and JHS if DB is empty (or when forced)."""
    if not force and len(fetch_all_transactions(db_path=db_path)) > 0:
        return 0

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    date_tag = datetime.now().strftime("%Y%m%d")
    start_seq = get_next_arrival_seq(db_path=db_path)

    samples = [
        ("2025-00102", "Santos, Maria Clara", "College", "BSIS", "2nd Year", "Waiting", "", ["Form 138"], []),
        ("2025-00103", "Reyes, Angelo P.", "College", "BSIS", "1st Year", "Completed", "Window 1", ["Form 138", "PSA Birth Cert"], []),
        ("2025-00104", "Mendoza, Bianca L.", "College", "BSA", "3rd Year", "Currently Being Served", "Window 1", ["Clearance"], []),
        ("2025-00105", "Villanueva, Carlo R.", "College", "BSAIS", "2nd Year", "Waiting", "", ["Grade Evaluation"], []),
        ("2025-00106", "Aquino, Denise F.", "College", "BSEntrep", "1st Year", "Needs Follow-Up", "", ["PSA Birth Cert"], ["Certificate of Good Moral Character"]),
        ("2025-00107", "Navarro, Ethan G.", "College", "BSTM", "4th Year", "Completed", "Window 2", ["Clearance", "School ID"], []),
        ("2025-00201", "Bautista, Faith A.", "SHS", "SHS-STEM", "Grade 11", "Waiting", "", ["Form 138", "PSA Birth Cert"], []),
        ("2025-00202", "Cruz, Gabriel T.", "SHS", "SHS-ABM", "Grade 12", "Currently Being Served", "Window 2", ["Clearance"], []),
        ("2025-00203", "Lim, Hannah Mae C.", "SHS", "SHS-HUMSS", "Grade 11", "Waiting", "", ["PSA Birth Cert"], ["Form 137 / SF10"]),
        ("2025-00204", "Torres, Ivan D.", "SHS", "SHS-TVL", "Grade 12", "Completed", "Window 3", ["Clearance", "Grade Evaluation"], []),
        ("2025-00301", "Morales, Jasmine K.", "JHS", "JHS-Grade 7", "Grade 7", "Waiting", "", ["Grade 6 Card", "PSA Birth Cert"], []),
        ("2025-00302", "Ocampo, Kevin B.", "JHS", "JHS-Grade 8", "Grade 8", "Completed", "Window 3", ["Report Card"], []),
        ("2025-00303", "Pascual, Lance E.", "JHS", "JHS-Grade 9", "Grade 9", "Waiting", "", ["Clearance"], []),
        ("2025-00304", "Quizon, Mia R.", "JHS", "JHS-Grade 10", "Grade 10", "Needs Follow-Up", "", ["Report Card"], ["ID Picture"]),
    ]

    inserted = 0
    for offset, (sid, name, lvl, prog, yr, status, win, verified, missing) in enumerate(samples):
        seq = start_seq + offset
        notes = (
            f"Campus: CMDI Bay Campus (Main - Laguna) || Type: Continuing || Course: {prog} || "
            f"Level: {yr} || Scholar: No || Contact: 09170000{seq:03d} | Guardian: Parent Demo || "
            f"Docs: {'; '.join(verified)}"
        )
        if missing:
            notes += f" || MissingDocs: {'; '.join(missing)}"

        insert_transaction(
            {
                "arrival_seq": seq,
                "queue_number": f"Q-{seq:04d}",
                "reference_number": f"REF-{date_tag}-{seq:04d}",
                "student_id": sid,
                "student_name": name,
                "transaction_type": "Enrollment Assistance",
                "priority_level": 1 if offset % 5 == 0 else 3,
                "priority_label": "Priority 1 (PWD / Senior / Pregnant)" if offset % 5 == 0 else "Regular (First Come, First Served)",
                "notes": notes,
                "status": status,
                "window_name": win,
                "user_id": None,
                "followup_email": "",
                "verified_docs": verified,
                "missing_docs": missing,
                "admin_remarks": "Sample demo student" if missing else "",
                "followup_photos": [],
                "education_level": lvl,
                "program": prog,
                "created_at": now_str,
                "updated_at": now_str,
            },
            db_path=db_path,
        )
        inserted += 1
    return inserted
