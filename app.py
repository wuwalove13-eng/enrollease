"""
app.py
Flask Application Logic & REST API for EnrollEase:
Strict Live Work Mode (0 NPCs) vs Demo Sandbox (200 NPCs), Staff-Only Directory,
Cashier Initial Payment (Max P500), Mon-Sat Scheduling, and Auto-Generated English Gmail Alerts.
"""

import csv
import functools
import html as html_lib
import io
import json
import os
import random
import smtplib
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Any, Dict, List, Optional, Tuple

from authlib.integrations.flask_client import OAuth
from flask import Flask, Response, jsonify, redirect, render_template, request, session, url_for
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

from database import (
    PICKUP_DAYS,
    PICKUP_TIME_SLOTS,
    clear_transactions_by_mode,
    create_user,
    default_catchup_deadline,
    delete_user_by_id,
    fetch_all_transactions,
    fetch_all_users,
    fetch_notifications_for_user,
    get_next_arrival_seq,
    get_user_by_email,
    get_user_by_google_sub,
    get_user_by_id,
    infer_level_and_program,
    init_db,
    insert_notification,
    insert_transaction,
    link_google_sub,
    next_date_for_weekday,
    seed_default_accounts,
    seed_demo_transactions,
    update_transaction_followup_email,
    update_transaction_pickup,
    update_transaction_pickup_claimed,
    update_transaction_status,
    update_transaction_verification,
    update_user_last_login,
    update_user_role,
)
from dsa_core import (
    BinaryMinHeap,
    FIFOQueue,
    HashTable,
    PriorityScheduler,
    binary_search,
    merge_sort,
)


def _load_local_env() -> None:
    env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if not os.path.exists(env_path):
        return
    with open(env_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v


_load_local_env()

app = Flask(__name__)
app.wsgi_app = ProxyFix(app.wsgi_app, x_proto=1, x_host=1)
app.secret_key = os.environ.get("FLASK_SECRET_KEY", "enrollease-dev-secret-key-bsis2")

GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "")

oauth = OAuth(app)
if GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET:
    oauth.register(
        name="google",
        client_id=GOOGLE_CLIENT_ID,
        client_secret=GOOGLE_CLIENT_SECRET,
        server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
        client_kwargs={"scope": "openid email profile"},
    )

PRIORITY_LABELS = {
    1: "Priority 1 (PWD / Senior / Pregnant)",
    2: "Priority 2 (Graduating / Urgent)",
    3: "Regular (Standard Schedule)",
}

VALID_SERVICE_TYPES = [
    "Enrollment Assistance",
    "Registration Inquiry",
    "Certificate Request (COR/COG)",
    "Transcript of Records (TOR)",
    "Adding / Dropping of Subjects",
    "Other Registrar Service",
]

VALID_SCHOLARSHIPS = {
    "Not Scholar",
    "Half Scholar (50%)",
    "Full Scholar / DepEd Voucher",
}

VALID_PICKUP_DAYS = set(PICKUP_DAYS)
VALID_PICKUP_TIMES = set(PICKUP_TIME_SLOTS)

VALID_STATUSES = {
    "Waiting",
    "Needs Follow-Up",
    "Completed",
    "Cancelled",
}
VALID_ROLES = {"student", "registrar", "admin"}
MAX_INITIAL_PAYMENT = 500.0

STAFF_ACCESS_CODES = {
    os.environ.get("ADMIN_ACCESS_CODE", "admin@123"): "admin@enrollease.edu",
    os.environ.get("REGISTRAR_ACCESS_CODE", "registrar@123"): "registrar@enrollease.edu",
}

state_lock = threading.Lock()

fifo_queue = FIFOQueue()
priority_heap = BinaryMinHeap()
hash_by_ref = HashTable(initial_capacity=64)
hash_by_queue = HashTable(initial_capacity=64)
hash_by_student = HashTable(initial_capacity=64)
scheduler = PriorityScheduler(priority_heap, fifo_queue, hash_by_ref)


def _is_demo_session(user: Optional[Dict[str, Any]] = None) -> bool:
    u = user or session.get("user") or {}
    if u.get("is_demo"):
        return True
    if u.get("role") in ("registrar", "admin"):
        return bool(session.get("demo_mode", False))
    return False


# ==============================================================================
# EMAIL NOTIFICATION HELPER (APPS SCRIPT + SMTP + BREVO WITH FALLBACK)
# ==============================================================================
def _http_post_json(url: str, payload: Dict[str, Any], headers: Optional[Dict[str, str]] = None) -> Tuple[int, str]:
    body = json.dumps(payload).encode("utf-8")
    req_headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=body, headers=req_headers, method="POST")
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, resp.read().decode("utf-8", errors="ignore")


def _resolve_recipient_email(record: Dict[str, Any]) -> str:
    email = str(record.get("followup_email", "") or "").strip().lower()
    if email and "@" in email:
        return email
    uid = record.get("user_id")
    if uid:
        u = get_user_by_id(uid)
        if u and u.get("email"):
            return str(u["email"]).strip().lower()
    return ""


def _send_gmail_notification(
    to_email: str,
    subject: str,
    headline: str,
    body_lines: List[str],
    missing_docs: Optional[List[str]] = None,
    badge_text: str = "EnrollEase Update",
    badge_color: str = "#0a2472",
) -> Tuple[bool, str]:
    recipient = str(to_email or "").strip().lower()
    if not recipient or "@" not in recipient:
        return False, "No valid follow-up Gmail provided."

    missing_list = missing_docs or []
    safe_headline = html_lib.escape(headline)
    safe_badge = html_lib.escape(badge_text)
    lines_html = "".join(
        f"<p style='margin:6px 0;color:#1e293b;font-size:14px;'>{html_lib.escape(line)}</p>"
        for line in body_lines
    )

    missing_html = ""
    if missing_list:
        items_html = "".join(f"<li style='margin:4px 0;'>{html_lib.escape(item)}</li>" for item in missing_list)
        missing_html = f"""
        <div style="margin:14px 0;padding:12px 14px;background:#fef2f2;border:1px solid #fecaca;border-left:4px solid #dc2626;border-radius:8px;">
          <strong style="color:#b91c1c;font-size:13px;">Remaining Requirements to Submit (Catch-Up List):</strong>
          <ul style="margin:8px 0 0 18px;padding:0;color:#7f1d1d;font-size:13px;">{items_html}</ul>
        </div>
        """

    html_body = f"""
    <div style="font-family:Arial,Helvetica,sans-serif;background:#f6f7fb;padding:24px;">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e6f0;">
        <div style="background-color:#0a2472;background:linear-gradient(135deg,#061647,#0a2472);padding:18px 22px;color:#ffffff;border-bottom:3px solid #f5821f;">
          <div style="font-size:18px;font-weight:bold;color:#ffffff;">EnrollEase — CMDI Registrar &amp; Cashier</div>
          <div style="font-size:12px;color:#fde68a;margin-top:2px;">Registrar Office Hours: Monday - Saturday, 8:00 AM - 5:00 PM</div>
        </div>
        <div style="padding:22px;">
          <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:{badge_color};color:#ffffff;font-size:12px;font-weight:bold;">
            {safe_badge}
          </span>
          <h2 style="margin:12px 0 10px;color:#061647;font-size:18px;">{safe_headline}</h2>
          {lines_html}
          {missing_html}
          <p style="margin-top:18px;font-size:12px;color:#64748b;border-top:1px solid #e2e6f0;padding-top:12px;">
            Present your Claim Code inside your EnrollEase Digital Pass when visiting the CMDI Registrar (Mon-Sat, 8:00 AM - 5:00 PM).
          </p>
        </div>
      </div>
    </div>
    """

    plain_lines = [headline, ""] + body_lines
    if missing_list:
        plain_lines.append("")
        plain_lines.append("Remaining Requirements to Submit:")
        plain_lines.extend([f"- {m}" for m in missing_list])
    plain_body = "\n".join(plain_lines)

    errors: List[str] = []

    webhook_url = os.environ.get("GMAIL_WEBHOOK_URL", "").strip()
    if webhook_url:
        try:
            status, resp_body = _http_post_json(
                webhook_url,
                {
                    "to": recipient,
                    "recipient": recipient,
                    "subject": subject,
                    "html": html_body,
                    "text": plain_body,
                },
            )
            trimmed = resp_body.strip()
            if trimmed.lower().startswith("<") or "servicelogin" in trimmed.lower():
                errors.append(
                    "Gmail webhook returned HTML/login page (deploy Apps Script with 'Who has access: Anyone')."
                )
            elif 200 <= status < 300:
                try:
                    parsed = json.loads(trimmed) if trimmed else {}
                except Exception:
                    parsed = {}
                if isinstance(parsed, dict) and (
                    parsed.get("ok") is False or parsed.get("success") is False or parsed.get("error")
                ):
                    errors.append(f"Gmail webhook error: {parsed.get('error') or trimmed}")
                else:
                    return True, f"Sent to {recipient} via Gmail"
            else:
                errors.append(f"Gmail webhook HTTP {status}: {trimmed[:180]}")
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="ignore")
            errors.append(f"Gmail webhook HTTP {exc.code}: {err_body[:180]}")
        except Exception as exc:
            errors.append(f"Gmail webhook error: {exc}")

    smtp_email = os.environ.get("SMTP_EMAIL", "").strip()
    smtp_pass = os.environ.get("SMTP_APP_PASSWORD", "").strip()
    if smtp_email and smtp_pass:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = f"EnrollEase CMDI <{smtp_email}>"
        msg["To"] = recipient
        msg.attach(MIMEText(plain_body, "plain", "utf-8"))
        msg.attach(MIMEText(html_body, "html", "utf-8"))
        try:
            with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=6) as server:
                server.login(smtp_email, smtp_pass)
                server.sendmail(smtp_email, [recipient], msg.as_string())
            return True, f"Sent to {recipient} via Gmail SMTP"
        except Exception:
            try:
                with smtplib.SMTP("smtp.gmail.com", 587, timeout=6) as server:
                    server.ehlo()
                    server.starttls()
                    server.login(smtp_email, smtp_pass)
                    server.sendmail(smtp_email, [recipient], msg.as_string())
                return True, f"Sent to {recipient} via Gmail SMTP"
            except Exception as exc:
                errors.append(f"SMTP error: {exc}")

    brevo_key = os.environ.get("BREVO_API_KEY", "").strip()
    if brevo_key:
        sender_email = os.environ.get("BREVO_SENDER_EMAIL", smtp_email).strip()
        if not sender_email:
            errors.append("BREVO_SENDER_EMAIL is not set.")
        else:
            try:
                status, resp_body = _http_post_json(
                    "https://api.brevo.com/v3/smtp/email",
                    {
                        "sender": {"name": "EnrollEase CMDI", "email": sender_email},
                        "replyTo": {"email": sender_email},
                        "to": [{"email": recipient}],
                        "subject": subject,
                        "htmlContent": html_body,
                        "textContent": plain_body,
                    },
                    headers={"api-key": brevo_key},
                )
                if 200 <= status < 300:
                    return True, f"Sent to {recipient} via Brevo"
                errors.append(f"Brevo HTTP {status}: {resp_body[:180]}")
            except urllib.error.HTTPError as exc:
                err_body = exc.read().decode("utf-8", errors="ignore")
                errors.append(f"Brevo HTTP {exc.code}: {err_body[:180]}")
            except Exception as exc:
                errors.append(f"Brevo API error: {exc}")

    if errors:
        detail = " | ".join(errors)
        app.logger.warning("Email send failed for %s: %s", recipient, detail)
        return False, detail

    return False, "Saved in-app notification (configure Gmail webhook, SMTP, or Brevo in .env to send live emails)"


def _compose_auto_english_email(
    record: Dict[str, Any],
    action: str,
    missing_docs: List[str],
    cashier_verified: bool,
    amount_paid: float,
    scholarship_type: str,
    pickup_day: str,
    pickup_date: str,
    pickup_time: str,
    catchup_deadline: str,
    pickup_items: str,
    extra_remarks: str = "",
) -> Tuple[str, str, List[str], str, str]:
    code = record["queue_number"]
    ref = record["reference_number"]
    name = record["student_name"]
    service = record["transaction_type"]
    is_full_scholar = scholarship_type == "Full Scholar / DepEd Voucher"

    if cashier_verified:
        cashier_line = (
            "Cashier Status: Verified (Full Scholar / DepEd Voucher)."
            if is_full_scholar
            else f"Cashier Status: Verified (Initial Payment: PHP {amount_paid:,.2f}"
            + (f", OR# {record.get('or_number')}" if record.get("or_number") else "")
            + ")."
        )
    else:
        cashier_line = (
            "Cashier Notice: Initial enrollment payment (maximum PHP 500.00) is still pending verification. "
            "Please settle or verify this at the CMDI Cashier."
        )

    if action == "complete":
        subject = f"[EnrollEase] Enrollment Verified — Claim on {pickup_day}, {pickup_date} ({code})"
        headline = f"Verified & Ready for Claiming on {pickup_day}, {pickup_date}"
        lines = [
            f"Hello {name},",
            f"Your {service} request (Claim Code: {code} | Ref: {ref}) has been verified and marked Complete by the CMDI Registrar.",
            f"Scholarship Category: {scholarship_type}",
            cashier_line,
            f"Scheduled Campus Visit: {pickup_day}, {pickup_date} ({pickup_time}) — Registrar Hours: Mon-Sat, 8:00 AM - 5:00 PM.",
            f"Document(s) to Claim: {pickup_items}.",
            f"Simply present your Claim Code ({code}) upon arrival at the CMDI Registrar—no long waiting line needed.",
        ]
        if extra_remarks:
            lines.append(f"Additional Registrar Note: {extra_remarks}")
        return subject, headline, lines, f"Ready: {pickup_day}", "#059669"

    subject = f"[EnrollEase] Action Required: Remaining Requirements ({code})"
    headline = "Missing Requirements / Cashier Follow-Up Required"
    deadline_txt = catchup_deadline or default_catchup_deadline()
    lines = [
        f"Hello {name},",
        f"The CMDI Registrar has reviewed your {service} submission (Claim Code: {code} | Ref: {ref}).",
    ]
    if missing_docs:
        lines.append(
            f"You have not yet submitted the following required physical document(s). "
            f"Please submit them on or before {deadline_txt} (Mon-Sat, 8:00 AM - 5:00 PM) to finalize your enrollment and claim your COR:"
        )
    lines.append(f"Scholarship Category: {scholarship_type}")
    lines.append(cashier_line)
    if pickup_day and pickup_date:
        lines.append(f"Assigned Campus Submission Date: {pickup_day}, {pickup_date} ({pickup_time}).")
    lines.append(f"Catch-Up Deadline: {deadline_txt} (Present Claim Code {code} at the CMDI Registrar).")
    if extra_remarks:
        lines.append(f"Additional Registrar Note: {extra_remarks}")
    return subject, headline, lines, "Action Required", "#d97706"


# ==============================================================================
# DSA INDEXING & STATE HELPERS
# ==============================================================================
def _index_in_hash_tables(record: Dict[str, Any]) -> None:
    hash_by_ref.insert(record["reference_number"].upper(), record)
    hash_by_queue.insert(record["queue_number"].upper(), record)

    sid = record["student_id"].upper().strip()
    if not sid or sid in ("N/A", "NO-ID", "NEW-APPLICANT", "TRANSFEREE"):
        return

    existing_list = hash_by_student.get(sid)
    if existing_list is None:
        hash_by_student.insert(sid, [record])
    else:
        replaced = False
        for i, item in enumerate(existing_list):
            if item["reference_number"] == record["reference_number"]:
                existing_list[i] = record
                replaced = True
                break
        if not replaced:
            existing_list.append(record)


def _enqueue_if_waiting(record: Dict[str, Any]) -> None:
    if record["status"] != "Waiting":
        return
    if record["priority_level"] in (1, 2):
        priority_heap.insert(record["priority_level"], record["arrival_seq"], record)
    else:
        fifo_queue.enqueue(record)


def rebuild_dsa_from_db() -> None:
    global fifo_queue, priority_heap, hash_by_ref, hash_by_queue, hash_by_student, scheduler

    fifo_queue = FIFOQueue()
    priority_heap = BinaryMinHeap()
    hash_by_ref = HashTable(initial_capacity=64)
    hash_by_queue = HashTable(initial_capacity=64)
    hash_by_student = HashTable(initial_capacity=64)
    scheduler = PriorityScheduler(priority_heap, fifo_queue, hash_by_ref)

    records = fetch_all_transactions()
    for rec in records:
        _index_in_hash_tables(rec)
        _enqueue_if_waiting(rec)


def initialize_system() -> None:
    """Initialize SQLite tables, default accounts, and 200 demo NPCs in Demo Sandbox only."""
    init_db()
    seed_default_accounts()
    seed_demo_transactions(force=False, count=200)
    with state_lock:
        rebuild_dsa_from_db()


def _set_user_session(user: Dict[str, Any], demo_mode: Optional[bool] = None) -> None:
    session.pop("guest", None)
    update_user_last_login(user["id"])
    is_demo_user = bool(user.get("is_demo"))
    if demo_mode is None:
        demo_mode = is_demo_user
    session.pop("is_demo_portal", None)
    session["demo_mode"] = bool(demo_mode)
    session["user"] = {
        "id": user["id"],
        "full_name": user["full_name"],
        "email": user["email"],
        "student_id": user.get("student_id", ""),
        "role": user["role"],
        "auth_provider": user.get("auth_provider", "local"),
        "is_demo": is_demo_user,
    }


def login_required(view_func):
    @functools.wraps(view_func)
    def wrapped(*args, **kwargs):
        if "user" not in session:
            if request.path.startswith("/api/"):
                return jsonify({"error": "Please sign in first."}), 401
            return redirect(url_for("login_page"))
        return view_func(*args, **kwargs)
    return wrapped


def staff_required(view_func):
    @functools.wraps(view_func)
    def wrapped(*args, **kwargs):
        if "user" not in session:
            return jsonify({"error": "Staff or Admin sign in required."}), 401
        if session["user"].get("role") not in ("registrar", "admin"):
            return jsonify({"error": "Staff or Admin access required."}), 403
        return view_func(*args, **kwargs)
    return wrapped


def admin_required(view_func):
    @functools.wraps(view_func)
    def wrapped(*args, **kwargs):
        if "user" not in session:
            return jsonify({"error": "Admin sign in required."}), 401
        if session["user"].get("role") != "admin":
            return jsonify({"error": "Admin access required."}), 403
        return view_func(*args, **kwargs)
    return wrapped


def _pick_least_loaded_schedule(all_recs: List[Dict[str, Any]]) -> Tuple[str, str, str]:
    day_loads = {
        d: sum(1 for r in all_recs if r.get("pickup_day") == d and not r.get("pickup_claimed") and r["status"] != "Cancelled")
        for d in PICKUP_DAYS
    }
    chosen_day = min(PICKUP_DAYS, key=lambda d: day_loads[d])
    chosen_date = next_date_for_weekday(chosen_day, min_days_ahead=1)
    am_count = sum(1 for r in all_recs if r.get("pickup_day") == chosen_day and r.get("pickup_time") == PICKUP_TIME_SLOTS[0])
    pm_count = sum(1 for r in all_recs if r.get("pickup_day") == chosen_day and r.get("pickup_time") == PICKUP_TIME_SLOTS[1])
    chosen_time = PICKUP_TIME_SLOTS[0] if am_count <= pm_count else PICKUP_TIME_SLOTS[1]
    return chosen_day, chosen_date, chosen_time


def _find_user_enrollment(user_id: int, demo_mode: bool) -> Optional[Dict[str, Any]]:
    matches = [
        r
        for r in hash_by_ref.values()
        if r.get("user_id") == user_id
        and bool(r.get("is_demo")) == demo_mode
        and r.get("transaction_type") == "Enrollment Assistance"
        and r.get("status") != "Cancelled"
    ]
    if not matches:
        return None
    matches.sort(key=lambda r: r["arrival_seq"], reverse=True)
    return matches[0]


# ==============================================================================
# AUTHENTICATION ROUTES
# ==============================================================================
@app.route("/login", methods=["GET"])
def login_page():
    if "user" in session:
        return redirect(url_for("home"))
    error = request.args.get("error", "")
    google_enabled = bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)
    return render_template("login.html", error=error, google_enabled=google_enabled)


@app.route("/auth/login", methods=["POST"])
def auth_login():
    data = request.get_json(silent=True) or {}
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if not email or not password:
        return jsonify({"error": "Please enter your email and password."}), 400

    user = get_user_by_email(email)
    if user is None:
        return jsonify({"error": "Invalid email or password."}), 401

    if not user.get("password_hash"):
        return jsonify(
            {"error": "This account uses Google Sign-In. Please click 'Continue with Google'."}
        ), 400

    if not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Invalid email or password."}), 401

    # Real logins start in pure Live Work Mode (demo_mode=False) unless user itself is a demo user
    _set_user_session(user, demo_mode=bool(user.get("is_demo")))
    return jsonify({"message": "Signed in successfully!", "redirect": url_for("home")})


@app.route("/demo", methods=["GET"])
def demo_page():
    return render_template("demo.html")


@app.route("/auth/demo-login", methods=["POST"])
def auth_demo_login():
    """Isolated Demo Sandbox Sign-In (200 NPCs)."""
    data = request.get_json(silent=True) or {}
    role = str(data.get("role", "student")).strip().lower()
    email_map = {
        "student": "student@enrollease.edu",
        "registrar": "registrar@enrollease.edu",
        "admin": "admin@enrollease.edu",
    }
    target_email = email_map.get(role)
    if not target_email:
        return jsonify({"error": "Invalid demo role."}), 400

    user = get_user_by_email(target_email)
    if user is None:
        seed_default_accounts()
        user = get_user_by_email(target_email)
    if user is None:
        return jsonify({"error": "Demo account unavailable."}), 404

    seed_demo_transactions(force=False, count=200)
    with state_lock:
        rebuild_dsa_from_db()
    _set_user_session(user, demo_mode=True)
    session["is_demo_portal"] = True
    return jsonify({"message": f"Signed in to Demo Sandbox as {role.title()}!", "redirect": url_for("home")})


@app.route("/auth/staff-login", methods=["POST"])
def auth_staff_login():
    data = request.get_json(silent=True) or {}
    access_code = str(data.get("access_code", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if access_code:
        mapped_email = STAFF_ACCESS_CODES.get(access_code)
        if not mapped_email:
            return jsonify({"error": "Invalid Admin / Registrar PIN Code."}), 401
        user = get_user_by_email(mapped_email)
        if user is None or user.get("role") not in ("registrar", "admin"):
            return jsonify({"error": "Staff account not found."}), 404
        # Always start staff in clean Live Work Mode (0 NPCs) until they toggle Demo Sandbox
        _set_user_session(user, demo_mode=False)
        return jsonify({"message": f"Welcome, {user['full_name']}!", "redirect": url_for("home")})

    if not email or not password:
        return jsonify({"error": "Enter your PIN Code OR Staff email and password."}), 400

    user = get_user_by_email(email)
    if user is None or not user.get("password_hash") or not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Invalid staff email or password."}), 401

    if user.get("role") not in ("registrar", "admin"):
        return jsonify({"error": "Only Registrar Staff or Administrator accounts can sign in here."}), 403

    _set_user_session(user, demo_mode=False)
    return jsonify({"message": f"Welcome, {user['full_name']}!", "redirect": url_for("home")})


@app.route("/auth/signup", methods=["POST"])
def auth_signup():
    data = request.get_json(silent=True) or {}
    full_name = str(data.get("full_name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    student_id = str(data.get("student_id", "")).strip().upper()
    password = str(data.get("password", ""))
    confirm_password = str(data.get("confirm_password", ""))

    if len(full_name) < 2:
        return jsonify({"error": "Please enter your full name."}), 400
    if "@" not in email or "." not in email:
        return jsonify({"error": "Please enter a valid email address."}), 400
    if student_id and len(student_id) < 4:
        return jsonify({"error": "If provided, Student ID must be at least 4 characters."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters long."}), 400
    if password != confirm_password:
        return jsonify({"error": "Passwords do not match."}), 400

    if get_user_by_email(email) is not None:
        return jsonify({"error": "An account with this email already exists. Please sign in."}), 409

    user = create_user(
        full_name=full_name,
        email=email,
        student_id=student_id,
        password_hash=generate_password_hash(password),
        role="student",
        auth_provider="local",
        is_demo=False,
    )
    _set_user_session(user, demo_mode=False)
    return jsonify({"message": "Student account created!", "redirect": url_for("home")}), 201


@app.route("/auth/google", methods=["GET"])
def auth_google():
    if not (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET):
        return redirect(url_for("login_page", error="Google Sign-In is not configured yet."))
    redirect_uri = url_for("auth_google_callback", _external=True)
    return oauth.google.authorize_redirect(redirect_uri)


@app.route("/auth/google/callback", methods=["GET"])
def auth_google_callback():
    if not (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET):
        return redirect(url_for("login_page", error="Google Sign-In is not configured."))

    try:
        token = oauth.google.authorize_access_token()
        userinfo = token.get("userinfo")
        if not userinfo:
            userinfo = oauth.google.userinfo()
    except Exception:
        return redirect(url_for("login_page", error="Google sign-in failed or was cancelled."))

    google_sub = str(userinfo.get("sub", "")).strip()
    email = str(userinfo.get("email", "")).strip().lower()
    full_name = str(userinfo.get("name", "")).strip() or email.split("@")[0]

    if not email:
        return redirect(url_for("login_page", error="Could not retrieve email from Google account."))

    user = get_user_by_google_sub(google_sub)
    if user is None:
        existing_by_email = get_user_by_email(email)
        if existing_by_email is not None:
            if google_sub and not existing_by_email.get("google_sub"):
                link_google_sub(existing_by_email["id"], google_sub)
            user = existing_by_email
        else:
            user = create_user(
                full_name=full_name,
                email=email,
                student_id="",
                password_hash="",
                role="student",
                auth_provider="google",
                google_sub=google_sub,
                is_demo=False,
            )

    # Real Google users ALWAYS use pure Live Work Mode (demo_mode=False)
    _set_user_session(user, demo_mode=False)
    return redirect(url_for("home"))


@app.route("/logout", methods=["GET"])
def logout():
    session.clear()
    return redirect(url_for("login_page"))


# ==============================================================================
# PRE-ENROLLMENT, CLAIM PASS & STAFF-ONLY DIRECTORY ROUTES
# ==============================================================================
def _create_new_request(
    student_id: str,
    student_name: str,
    transaction_type: str,
    priority_level: int,
    notes: str,
    user_id: Optional[int] = None,
    followup_email: str = "",
    verified_docs: Optional[List[str]] = None,
    missing_docs: Optional[List[str]] = None,
    education_level: str = "",
    program: str = "",
    scholarship_type: str = "Not Scholar",
    payment_status: str = "Unpaid (Pay at School Cashier)",
    amount_paid: float = 0.0,
    or_number: str = "",
    is_demo: bool = False,
) -> Dict[str, Any]:
    seq = get_next_arrival_seq()
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    queue_number = f"Q-{seq:04d}"
    reference_number = f"REF-{datetime.now().strftime('%Y%m%d')}-{seq:04d}"

    while hash_by_ref.contains(reference_number):
        seq += 1
        queue_number = f"Q-{seq:04d}"
        reference_number = f"REF-{datetime.now().strftime('%Y%m%d')}-{seq:04d}"

    inferred_lvl, inferred_prog = infer_level_and_program(program, notes, transaction_type)
    clean_sid = student_id.strip().upper() or "N/A"
    m_docs = [str(x) for x in (missing_docs or []) if str(x).strip()]
    v_docs = [str(x) for x in (verified_docs or []) if str(x).strip()]

    mode_recs = [r for r in hash_by_ref.values() if bool(r.get("is_demo")) == bool(is_demo)]
    pickup_day, pickup_date, pickup_time = _pick_least_loaded_schedule(mode_recs)
    pickup_items = (
        "Certificate of Registration (COR) & Validated School ID"
        if transaction_type == "Enrollment Assistance"
        else transaction_type
    )

    is_full_scholar = scholarship_type == "Full Scholar / DepEd Voucher"
    needs_cashier = (not is_full_scholar) and (amount_paid <= 0)
    needs_followup = len(m_docs) > 0
    initial_status = "Needs Follow-Up" if needs_followup else "Waiting"
    catchup_deadline = default_catchup_deadline() if (needs_followup or needs_cashier) else ""

    if needs_followup:
        auto_remark = (
            f"Incomplete requirements on submission: {', '.join(m_docs)}. "
            f"Please submit all remaining items on or before {catchup_deadline} (Mon-Sat, 8:00 AM - 5:00 PM)."
        )
    else:
        auto_remark = (
            f"Scheduled for physical requirement check and document claiming on "
            f"{pickup_day}, {pickup_date} ({pickup_time})."
        )

    record = {
        "arrival_seq": seq,
        "queue_number": queue_number,
        "reference_number": reference_number,
        "student_id": clean_sid,
        "student_name": student_name.strip(),
        "transaction_type": transaction_type,
        "priority_level": priority_level,
        "priority_label": PRIORITY_LABELS[priority_level],
        "notes": notes.strip(),
        "status": initial_status,
        "window_name": "",
        "user_id": user_id,
        "followup_email": followup_email.strip().lower(),
        "verified_docs": v_docs,
        "missing_docs": m_docs,
        "admin_remarks": auto_remark,
        "followup_photos": [],
        "education_level": education_level or inferred_lvl,
        "program": program or inferred_prog,
        "scholarship_type": scholarship_type,
        "payment_status": payment_status,
        "amount_paid": float(amount_paid),
        "or_number": or_number.strip(),
        "cashier_verified": is_full_scholar,
        "pickup_day": pickup_day,
        "pickup_date": pickup_date,
        "pickup_time": pickup_time,
        "catchup_deadline": catchup_deadline,
        "pickup_items": pickup_items,
        "pickup_claimed": False,
        "is_demo": bool(is_demo),
        "created_at": now_str,
        "updated_at": now_str,
    }
    insert_transaction(record)
    _index_in_hash_tables(record)
    _enqueue_if_waiting(record)
    return record


@app.route("/")
@login_required
def home() -> str:
    demo_mode = _is_demo_session(session["user"])
    return render_template(
        "index.html",
        service_types=VALID_SERVICE_TYPES,
        user=session["user"],
        demo_mode=demo_mode,
    )


def _extract_year_level(notes_val: str, program_val: str) -> str:
    for part in str(notes_val or "").split(" || "):
        if part.strip().startswith("Level:"):
            val = part.split(":", 1)[1].strip()
            if val:
                return val
    up = str(program_val or "").upper()
    for g in ("GRADE 7", "GRADE 8", "GRADE 9", "GRADE 10", "GRADE 11", "GRADE 12"):
        if g in up:
            return g.title()
    if "TESDA" in up:
        return "TESDA Trainee"
    return "Unspecified Level"


@app.route("/api/sorted-students", methods=["GET"])
@staff_required
def api_sorted_students():
    """Staff/Admin ONLY: Returns students sorted by Level, Program, Complete/Not Complete, and Year Level."""
    level_filter = request.args.get("level", "ALL").strip()
    program_filter = request.args.get("program", "ALL").strip()
    search_q = request.args.get("q", "").strip().lower()
    sort_order = request.args.get("order", "asc").strip().lower()
    demo_mode = _is_demo_session(session["user"])

    level_rank = {"College": 1, "SHS": 2, "JHS": 3, "TESDA": 4, "Other Services": 5}
    year_rank = {
        "1st Year": 1,
        "2nd Year": 2,
        "3rd Year": 3,
        "4th Year": 4,
        "Grade 11": 5,
        "Grade 12": 6,
        "Grade 7": 7,
        "Grade 8": 8,
        "Grade 9": 9,
        "Grade 10": 10,
        "TESDA Trainee": 11,
        "Unspecified Level": 99,
    }

    with state_lock:
        all_records = [r for r in hash_by_ref.values() if bool(r.get("is_demo")) == demo_mode]

    enriched: List[Dict[str, Any]] = []
    available_programs: Dict[str, List[str]] = {}

    for rec in all_records:
        lvl, prog = infer_level_and_program(rec.get("program", ""), rec.get("notes", ""), rec.get("transaction_type", ""))
        yr_lvl = _extract_year_level(rec.get("notes", ""), prog)

        available_programs.setdefault(lvl, [])
        if prog and prog not in available_programs[lvl]:
            available_programs[lvl].append(prog)

        if level_filter != "ALL" and lvl.lower() != level_filter.lower():
            continue
        if program_filter != "ALL" and prog.lower() != program_filter.lower():
            continue

        if search_q:
            hay = f"{rec['student_name']} {rec['student_id']} {rec['queue_number']} {prog} {lvl} {yr_lvl} {rec['status']} {rec.get('pickup_day', '')}".lower()
            if search_q not in hay:
                continue

        is_complete = rec["status"] == "Completed"
        enriched.append(
            {
                "queue_number": rec["queue_number"],
                "reference_number": rec["reference_number"],
                "student_id": rec["student_id"],
                "student_name": rec["student_name"],
                "education_level": lvl,
                "program": prog,
                "year_level": yr_lvl,
                "is_complete": is_complete,
                "transaction_type": rec["transaction_type"],
                "priority_level": rec["priority_level"],
                "status": rec["status"],
                "pickup_day": rec.get("pickup_day", ""),
                "pickup_date": rec.get("pickup_date", ""),
                "pickup_time": rec.get("pickup_time", ""),
                "pickup_claimed": bool(rec.get("pickup_claimed")),
            }
        )

    if sort_order == "queue":
        sorted_inner = merge_sort(enriched, key_func=lambda r: r["queue_number"])
    elif sort_order == "desc":
        sorted_inner = merge_sort(enriched, key_func=lambda r: r["student_name"].lower(), reverse=True)
    else:
        sorted_inner = merge_sort(enriched, key_func=lambda r: r["student_name"].lower())

    sorted_list = merge_sort(
        sorted_inner,
        key_func=lambda r: (
            level_rank.get(r["education_level"], 9),
            r["program"].upper(),
            0 if r["is_complete"] else 1,
            year_rank.get(r["year_level"], 50),
        ),
    )

    grouped: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    for item in sorted_list:
        grouped.setdefault(item["education_level"], {}).setdefault(item["program"], []).append(item)

    for lvl in available_programs:
        available_programs[lvl] = merge_sort(available_programs[lvl], key_func=lambda s: s.upper())

    return jsonify(
        {
            "total": len(sorted_list),
            "students": sorted_list,
            "grouped": grouped,
            "programs_by_level": available_programs,
            "is_staff": True,
            "demo_mode": demo_mode,
        }
    )


@app.route("/api/state", methods=["GET"])
@login_required
def api_get_state():
    sort_by = request.args.get("sort_by", "arrival_seq")
    order = request.args.get("order", "desc")
    filter_status = request.args.get("status", "ALL")
    filter_type = request.args.get("transaction_type", "ALL")
    filter_triage = request.args.get("triage", "ALL")
    filter_pickup_day = request.args.get("pickup_day", "ALL")
    search_q = request.args.get("q", "").strip().lower()

    valid_sort_keys = {
        "arrival_seq": lambda r: r["arrival_seq"],
        "queue_number": lambda r: r["queue_number"],
        "created_at": lambda r: r["created_at"],
        "transaction_type": lambda r: r["transaction_type"],
        "status": lambda r: r["status"],
        "priority_level": lambda r: (r["priority_level"], r["arrival_seq"]),
        "program": lambda r: (r.get("education_level", ""), r.get("program", ""), r["student_name"].lower()),
        "pickup_day": lambda r: (
            PICKUP_DAYS.index(r["pickup_day"]) if r.get("pickup_day") in VALID_PICKUP_DAYS else 99,
            r["arrival_seq"],
        ),
    }
    key_func = valid_sort_keys.get(sort_by, valid_sort_keys["arrival_seq"])
    reverse = order.lower() == "desc"
    current_user = session["user"]
    is_staff = current_user.get("role") in ("registrar", "admin")
    demo_mode = _is_demo_session(current_user)

    try:
        tx_limit = max(1, min(int(request.args.get("limit", 500)), 2000))
    except (TypeError, ValueError):
        tx_limit = 500

    with state_lock:
        all_records = [r for r in hash_by_ref.values() if bool(r.get("is_demo")) == demo_mode]
        priority_waiting = [
            rec for rec in priority_heap.to_ordered_list()
            if rec["status"] == "Waiting" and bool(rec.get("is_demo")) == demo_mode
        ]
        fifo_waiting = [
            rec for rec in fifo_queue.to_list()
            if rec["status"] == "Waiting" and bool(rec.get("is_demo")) == demo_mode
        ]

        counts = {"total": len(all_records), "waiting": 0, "followup": 0, "completed": 0, "cancelled": 0, "claimed": 0}
        triage_counts = {"all": len(all_records), "waiting": 0, "needs_followup": 0, "unpaid_cashier": 0, "ready_pickup": 0, "claimed": 0}
        pickup_day_counts = {d: {"total": 0, "pending": 0, "claimed": 0} for d in PICKUP_DAYS}
        by_type: Dict[str, int] = {stype: 0 for stype in VALID_SERVICE_TYPES}

        for rec in all_records:
            st = rec["status"]
            if st == "Waiting":
                counts["waiting"] += 1
                triage_counts["waiting"] += 1
            elif st == "Needs Follow-Up":
                counts["followup"] += 1
                triage_counts["needs_followup"] += 1
            elif st == "Completed":
                counts["completed"] += 1
                if rec.get("pickup_claimed"):
                    counts["claimed"] += 1
                    triage_counts["claimed"] += 1
                else:
                    triage_counts["ready_pickup"] += 1
            elif st == "Cancelled":
                counts["cancelled"] += 1

            if st != "Cancelled" and not rec.get("cashier_verified"):
                triage_counts["unpaid_cashier"] += 1

            p_day = rec.get("pickup_day", "")
            if p_day in pickup_day_counts and st != "Cancelled":
                pickup_day_counts[p_day]["total"] += 1
                if rec.get("pickup_claimed"):
                    pickup_day_counts[p_day]["claimed"] += 1
                else:
                    pickup_day_counts[p_day]["pending"] += 1

            t = rec["transaction_type"]
            by_type[t] = by_type.get(t, 0) + 1

        filtered = all_records
        if filter_status != "ALL":
            filtered = [r for r in filtered if r["status"] == filter_status]
        if filter_type != "ALL":
            filtered = [r for r in filtered if r["transaction_type"] == filter_type]
        if filter_pickup_day != "ALL":
            filtered = [r for r in filtered if r.get("pickup_day") == filter_pickup_day]
        if filter_triage != "ALL":
            if filter_triage == "waiting":
                filtered = [r for r in filtered if r["status"] == "Waiting"]
            elif filter_triage == "needs_followup":
                filtered = [r for r in filtered if r["status"] == "Needs Follow-Up"]
            elif filter_triage == "unpaid_cashier":
                filtered = [r for r in filtered if r["status"] != "Cancelled" and not r.get("cashier_verified")]
            elif filter_triage == "ready_pickup":
                filtered = [r for r in filtered if r["status"] == "Completed" and not r.get("pickup_claimed")]
            elif filter_triage == "claimed":
                filtered = [r for r in filtered if r.get("pickup_claimed")]

        if search_q:
            filtered = [
                r
                for r in filtered
                if search_q
                in f"{r['queue_number']} {r['reference_number']} {r['student_id']} {r['student_name']} {r.get('program', '')} {r.get('pickup_day', '')} {r.get('or_number', '')} {r['transaction_type']}".lower()
            ]

        sorted_records = merge_sort(filtered, key_func=key_func, reverse=reverse)

        dsa_metrics = {
            "fifo_size": len(fifo_waiting),
            "heap_size": len(priority_waiting),
            "hash_entries": len(all_records),
            "hash_capacity": hash_by_ref.capacity,
            "hash_load_factor": round(len(all_records) / hash_by_ref.capacity, 3),
            "bucket_snapshot": hash_by_ref.bucket_snapshot(limit=10),
        }

        my_enrollment = None
        has_locked_enrollment = False
        my_notifications: List[Dict[str, Any]] = []
        if current_user.get("role") == "student":
            found_enr = _find_user_enrollment(current_user["id"], demo_mode)
            if found_enr is not None:
                has_locked_enrollment = True
                my_enrollment = dict(found_enr)
                my_notifications = fetch_notifications_for_user(
                    user_id=current_user["id"],
                    reference_number=found_enr["reference_number"],
                )
            else:
                my_notifications = fetch_notifications_for_user(user_id=current_user["id"])

    if is_staff:
        transactions_payload = sorted_records[:tx_limit]
        prio_payload = priority_waiting
        fifo_payload = fifo_waiting
        dsa_metrics_payload = dsa_metrics
    else:
        own_records = [r for r in sorted_records if r.get("user_id") == current_user["id"]]
        transactions_payload = own_records[:50]
        prio_payload = []
        fifo_payload = []
        dsa_metrics_payload = {}

    return jsonify(
        {
            "demo_mode": demo_mode,
            "priority_waiting": prio_payload,
            "fifo_waiting": fifo_payload,
            "transactions": transactions_payload,
            "total_matching_transactions": len(sorted_records) if is_staff else len(transactions_payload),
            "stats": counts if is_staff else {},
            "triage_counts": triage_counts if is_staff else {},
            "pickup_day_counts": pickup_day_counts if is_staff else {},
            "by_type": by_type if is_staff else {},
            "service_breakdown": by_type if is_staff else {},
            "dsa_metrics": dsa_metrics_payload,
            "my_enrollment": my_enrollment,
            "has_locked_enrollment": has_locked_enrollment,
            "my_notifications": my_notifications,
        }
    )


@app.route("/api/requests", methods=["POST"])
@login_required
def api_create_request():
    data = request.get_json(silent=True) or {}
    current_user = session["user"]
    demo_mode = _is_demo_session(current_user)

    student_id = str(data.get("student_id", "")).strip()
    student_name = str(data.get("student_name", "")).strip()
    transaction_type = str(data.get("transaction_type", "")).strip()
    notes = str(data.get("notes", "")).strip()
    program = str(data.get("program", "")).strip()
    education_level = str(data.get("education_level", "")).strip()
    followup_email = str(data.get("followup_email", "")).strip().lower() or current_user.get("email", "").lower()

    scholarship_type = str(data.get("scholarship_type", "Not Scholar")).strip()
    if scholarship_type not in VALID_SCHOLARSHIPS:
        scholarship_type = "Not Scholar"

    payment_status = str(data.get("payment_status", "Unpaid (Pay at School Cashier)")).strip()
    or_number = str(data.get("or_number", "")).strip().upper()

    try:
        amount_paid = float(data.get("amount_paid", 0) or 0)
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid initial payment amount."}), 400

    if amount_paid < 0 or amount_paid > MAX_INITIAL_PAYMENT:
        return jsonify({"error": "Initial enrollment payment must be between PHP 0.00 and PHP 500.00 maximum."}), 400

    if scholarship_type == "Full Scholar / DepEd Voucher":
        payment_status = "Fully Covered (Scholar/Voucher)"
        amount_paid = 0.0
    elif amount_paid > 0:
        payment_status = "Initial Downpayment Paid"
    else:
        payment_status = "Unpaid (Pay at School Cashier)"

    checked_docs = data.get("checked_docs") if isinstance(data.get("checked_docs"), list) else []
    missing_docs = data.get("missing_docs") if isinstance(data.get("missing_docs"), list) else []

    try:
        priority_level = int(data.get("priority_level", 3))
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid priority level."}), 400

    if student_id and student_id.upper() != "N/A" and len(student_id) < 4:
        return jsonify({"error": "If provided, Student ID must be at least 4 characters."}), 400
    if not student_name or len(student_name) < 2:
        return jsonify({"error": "Please enter the student's full name."}), 400
    if transaction_type not in VALID_SERVICE_TYPES:
        return jsonify({"error": "Please select a valid service type."}), 400
    if priority_level not in PRIORITY_LABELS:
        return jsonify({"error": "Priority level must be 1, 2, or 3."}), 400
    if not followup_email or "@" not in followup_email or "." not in followup_email:
        return jsonify({"error": "Please provide a valid Gmail address for enrollment updates."}), 400

    with state_lock:
        if transaction_type == "Enrollment Assistance" and current_user.get("role") == "student":
            existing_enr = _find_user_enrollment(current_user["id"], demo_mode)
            if existing_enr is not None:
                return jsonify(
                    {
                        "error": (
                            f"Your account already has an Enrollment record ({existing_enr['queue_number']}). "
                            "Please check your Digital Claim Pass for your assigned date and updates."
                        )
                    }
                ), 409

        record = _create_new_request(
            student_id=student_id or "N/A",
            student_name=student_name,
            transaction_type=transaction_type,
            priority_level=priority_level,
            notes=notes,
            user_id=current_user["id"],
            followup_email=followup_email,
            verified_docs=[str(x) for x in checked_docs],
            missing_docs=[str(x) for x in missing_docs],
            education_level=education_level,
            program=program,
            scholarship_type=scholarship_type,
            payment_status=payment_status,
            amount_paid=amount_paid,
            or_number=or_number,
            is_demo=demo_mode,
        )

    body_lines = [
        f"Hello {record['student_name']}, your {record['transaction_type']} submission has been recorded.",
        f"Claim Code: {record['queue_number']} | Reference Code: {record['reference_number']}",
        f"Assigned Campus Date: {record['pickup_day']}, {record['pickup_date']} ({record['pickup_time']})",
        "Registrar Office Hours: Monday - Saturday, 8:00 AM - 5:00 PM",
        f"Scholarship Category: {record['scholarship_type']} | Cashier Payment: {record['payment_status']} (PHP {record['amount_paid']:,.2f})",
    ]
    if checked_docs:
        body_lines.append(f"Physical Requirements to Bring ({len(checked_docs)}): {', '.join(checked_docs)}")
    if record["missing_docs"]:
        body_lines.append(
            f"IMPORTANT: You have remaining missing requirement(s). Please complete and submit them on or before {record['catchup_deadline']} to finalize your enrollment."
        )
    else:
        body_lines.append("Please bring all physical photocopies/originals on your scheduled date and present your Claim Code at the CMDI Registrar.")

    email_sent, email_detail = _send_gmail_notification(
        to_email=followup_email,
        subject=f"[EnrollEase] Claim Pass {record['queue_number']} — {record['pickup_day']}, {record['pickup_date']}",
        headline="Your Pre-Enrollment & Campus Schedule Pass is Ready!",
        body_lines=body_lines,
        missing_docs=record["missing_docs"],
        badge_text=f"Claim Code {record['queue_number']}",
        badge_color="#0a2472",
    )

    notif_msg = (
        f"Claim Code {record['queue_number']} assigned for {record['pickup_day']}, {record['pickup_date']} ({record['pickup_time']}). "
        + (
            f"Catch-up required by {record['catchup_deadline']} for: {', '.join(record['missing_docs'])}."
            if record["missing_docs"]
            else "All requirements declared ready for campus submission."
        )
    )
    insert_notification(
        user_id=current_user["id"],
        reference_number=record["reference_number"],
        recipient_email=followup_email,
        title=f"Pre-Enrollment Scheduled ({record['pickup_day']}, {record['pickup_date']})",
        message=notif_msg,
        missing_docs=record["missing_docs"],
        email_sent=email_sent,
    )

    return (
        jsonify(
            {
                "message": "Pre-enrollment scheduled successfully.",
                "record": record,
                "email_sent": email_sent,
                "email_detail": email_detail,
            }
        ),
        201,
    )


@app.route("/api/requests/<reference_number>/followup-email", methods=["POST"])
@login_required
def api_update_followup_email(reference_number: str):
    data = request.get_json(silent=True) or {}
    new_email = str(data.get("followup_email", "")).strip().lower()
    current_user = session["user"]

    if not new_email or "@" not in new_email or "." not in new_email:
        return jsonify({"error": "Please enter a valid Gmail address."}), 400

    with state_lock:
        record = hash_by_ref.get(reference_number.upper())
        if record is None:
            return jsonify({"error": "Reference number not found."}), 404
        if current_user.get("role") not in ("registrar", "admin") and record.get("user_id") != current_user["id"]:
            return jsonify({"error": "Unauthorized to update this record."}), 403

        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        record["followup_email"] = new_email
        record["updated_at"] = now_str
        update_transaction_followup_email(record["reference_number"], new_email, now_str)

    return jsonify({"message": f"Follow-up Gmail updated to {new_email}.", "record": record})


@app.route("/api/requests/<reference_number>/verify", methods=["POST"])
@staff_required
def api_verify_request(reference_number: str):
    data = request.get_json(silent=True) or {}
    action = str(data.get("action", "follow_up")).strip().lower()
    verified_docs = [str(x) for x in (data.get("verified_docs") or []) if str(x).strip()]
    missing_docs = [str(x) for x in (data.get("missing_docs") or []) if str(x).strip()]
    extra_remarks = str(data.get("admin_remarks", "")).strip()

    cashier_verified = bool(data.get("cashier_verified", False))
    or_number = str(data.get("or_number", "")).strip().upper()
    pickup_day = str(data.get("pickup_day", "")).strip()
    pickup_time = str(data.get("pickup_time", "")).strip()
    catchup_deadline = str(data.get("catchup_deadline", "")).strip()
    pickup_items = str(data.get("pickup_items", "")).strip()

    try:
        amount_paid = float(data.get("amount_paid", 0) or 0)
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid Cashier payment amount."}), 400

    if amount_paid < 0 or amount_paid > MAX_INITIAL_PAYMENT:
        return jsonify({"error": "Cashier initial payment cannot exceed PHP 500.00."}), 400
    if action not in ("follow_up", "complete", "waiting"):
        return jsonify({"error": "Invalid verification action."}), 400
    if pickup_day and pickup_day not in VALID_PICKUP_DAYS:
        return jsonify({"error": "Campus date must be Monday to Saturday."}), 400

    with state_lock:
        record = hash_by_ref.get(reference_number.upper())
        if record is None:
            return jsonify({"error": "Reference number not found."}), 404

        old_status = record["status"]
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        mode_recs = [r for r in hash_by_ref.values() if bool(r.get("is_demo")) == bool(record.get("is_demo"))]
        scholarship_type = record.get("scholarship_type", "Not Scholar")
        is_full_scholar = scholarship_type == "Full Scholar / DepEd Voucher"

        if not pickup_day:
            pickup_day = record.get("pickup_day") or _pick_least_loaded_schedule(mode_recs)[0]
        pickup_date = next_date_for_weekday(pickup_day, min_days_ahead=1)
        if not pickup_time or pickup_time not in VALID_PICKUP_TIMES:
            pickup_time = record.get("pickup_time") or PICKUP_TIME_SLOTS[0]
        if not pickup_items:
            pickup_items = record.get("pickup_items") or (
                "Certificate of Registration (COR) & Validated School ID"
                if record["transaction_type"] == "Enrollment Assistance"
                else record["transaction_type"]
            )

        if is_full_scholar:
            payment_status = "Fully Covered (Scholar/Voucher)"
            amount_paid = 0.0
        elif cashier_verified or amount_paid > 0:
            payment_status = "Initial Downpayment Paid"
        else:
            payment_status = "Unpaid (Pay at School Cashier)"

        if action == "complete":
            new_status = "Completed"
            missing_docs = []
            cashier_verified = True if (is_full_scholar or cashier_verified or amount_paid > 0) else False
            catchup_deadline = ""
        elif action == "waiting":
            new_status = "Waiting"
            catchup_deadline = catchup_deadline or (default_catchup_deadline() if (missing_docs or not cashier_verified) else "")
        else:
            new_status = "Needs Follow-Up"
            catchup_deadline = catchup_deadline or default_catchup_deadline()

        subject, headline, body_lines, badge_text, badge_color = _compose_auto_english_email(
            record={**record, "or_number": or_number},
            action=action if action != "waiting" else "follow_up",
            missing_docs=missing_docs,
            cashier_verified=cashier_verified,
            amount_paid=amount_paid,
            scholarship_type=scholarship_type,
            pickup_day=pickup_day,
            pickup_date=pickup_date,
            pickup_time=pickup_time,
            catchup_deadline=catchup_deadline,
            pickup_items=pickup_items,
            extra_remarks=extra_remarks,
        )

        auto_remark_summary = " ".join(body_lines[1:4])
        if extra_remarks:
            auto_remark_summary += f" Note: {extra_remarks}"

        record["status"] = new_status
        record["verified_docs"] = verified_docs
        record["missing_docs"] = missing_docs
        record["admin_remarks"] = auto_remark_summary
        record["cashier_verified"] = cashier_verified
        record["payment_status"] = payment_status
        record["amount_paid"] = amount_paid
        record["or_number"] = or_number
        record["pickup_day"] = pickup_day
        record["pickup_date"] = pickup_date
        record["pickup_time"] = pickup_time
        record["catchup_deadline"] = catchup_deadline
        record["pickup_items"] = pickup_items
        record["updated_at"] = now_str

        update_transaction_verification(
            reference_number=record["reference_number"],
            new_status=new_status,
            verified_docs=verified_docs,
            missing_docs=missing_docs,
            admin_remarks=auto_remark_summary,
            cashier_verified=cashier_verified,
            payment_status=payment_status,
            amount_paid=amount_paid,
            or_number=or_number,
            pickup_day=pickup_day,
            pickup_date=pickup_date,
            pickup_time=pickup_time,
            catchup_deadline=catchup_deadline,
            pickup_items=pickup_items,
            updated_at=now_str,
        )

        if new_status == "Waiting" and old_status != "Waiting":
            _enqueue_if_waiting(record)

    recipient = _resolve_recipient_email(record)
    email_sent, email_detail = _send_gmail_notification(
        to_email=recipient,
        subject=subject,
        headline=headline,
        body_lines=body_lines,
        missing_docs=missing_docs,
        badge_text=badge_text,
        badge_color=badge_color,
    )

    notif_title = (
        f"Verified! Claim on {pickup_day}, {pickup_date}"
        if new_status == "Completed"
        else f"Follow-Up Required (Deadline: {catchup_deadline})"
    )
    notif_msg = (
        f"Claim {pickup_items} on {pickup_day}, {pickup_date} ({pickup_time}) using Claim Code {record['queue_number']}."
        if new_status == "Completed"
        else (
            (f"Missing requirement(s): {', '.join(missing_docs)}. " if missing_docs else "")
            + (f"Cashier: {payment_status}. " if not cashier_verified else "")
            + f"Submit by {catchup_deadline}."
        ).strip()
    )
    insert_notification(
        user_id=record.get("user_id"),
        reference_number=record["reference_number"],
        recipient_email=recipient,
        title=notif_title,
        message=notif_msg,
        missing_docs=missing_docs,
        email_sent=email_sent,
    )

    return jsonify(
        {
            "message": f"Saved {record['queue_number']} ({new_status}). {email_detail}",
            "record": record,
            "email_sent": email_sent,
            "email_detail": email_detail,
        }
    )


@app.route("/api/requests/<reference_number>/status", methods=["POST"])
@staff_required
def api_update_status(reference_number: str):
    data = request.get_json(silent=True) or {}
    new_status = str(data.get("status", "")).strip()
    if new_status not in VALID_STATUSES:
        return jsonify({"error": "Invalid status value."}), 400

    with state_lock:
        record = hash_by_ref.get(reference_number.upper())
        if record is None:
            return jsonify({"error": "Reference number not found."}), 404

        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        old_status = record["status"]
        record["status"] = new_status
        record["updated_at"] = now_str

        if new_status == "Completed":
            mode_recs = [r for r in hash_by_ref.values() if bool(r.get("is_demo")) == bool(record.get("is_demo"))]
            if not record.get("pickup_day"):
                p_day, p_date, p_time = _pick_least_loaded_schedule(mode_recs)
                record["pickup_day"] = p_day
                record["pickup_date"] = p_date
                record["pickup_time"] = p_time
            elif not record.get("pickup_date"):
                record["pickup_date"] = next_date_for_weekday(record["pickup_day"], min_days_ahead=1)
            if not record.get("pickup_items"):
                record["pickup_items"] = (
                    "Certificate of Registration (COR) & Validated School ID"
                    if record["transaction_type"] == "Enrollment Assistance"
                    else record["transaction_type"]
                )
            record["missing_docs"] = []
            record["catchup_deadline"] = ""
            record["cashier_verified"] = True
            update_transaction_verification(
                reference_number=record["reference_number"],
                new_status="Completed",
                verified_docs=record.get("verified_docs", []),
                missing_docs=[],
                admin_remarks=f"Verified and complete. Claim on {record['pickup_day']}, {record['pickup_date']} ({record['pickup_time']}).",
                cashier_verified=True,
                payment_status=record.get("payment_status", "Initial Downpayment Paid"),
                amount_paid=record.get("amount_paid", 0.0),
                or_number=record.get("or_number", ""),
                pickup_day=record["pickup_day"],
                pickup_date=record["pickup_date"],
                pickup_time=record["pickup_time"],
                catchup_deadline="",
                pickup_items=record["pickup_items"],
                updated_at=now_str,
            )
        else:
            update_transaction_status(record["reference_number"], new_status, now_str)
            if new_status == "Waiting" and old_status != "Waiting":
                _enqueue_if_waiting(record)

    recipient = _resolve_recipient_email(record)
    email_sent = True
    email_detail = ""
    if new_status == "Completed" and recipient:
        subject, headline, body_lines, badge_text, badge_color = _compose_auto_english_email(
            record=record,
            action="complete",
            missing_docs=[],
            cashier_verified=True,
            amount_paid=record.get("amount_paid", 0.0),
            scholarship_type=record.get("scholarship_type", "Not Scholar"),
            pickup_day=record.get("pickup_day", "Monday"),
            pickup_date=record.get("pickup_date", ""),
            pickup_time=record.get("pickup_time", PICKUP_TIME_SLOTS[0]),
            catchup_deadline="",
            pickup_items=record.get("pickup_items", "Certificate of Registration (COR)"),
        )
        email_sent, email_detail = _send_gmail_notification(
            to_email=recipient,
            subject=subject,
            headline=headline,
            body_lines=body_lines,
            missing_docs=[],
            badge_text=badge_text,
            badge_color=badge_color,
        )
        insert_notification(
            user_id=record.get("user_id"),
            reference_number=record["reference_number"],
            recipient_email=recipient,
            title=f"Completed! Claim on {record.get('pickup_day', '')}, {record.get('pickup_date', '')}",
            message=f"Present Claim Code {record['queue_number']} at the CMDI Registrar (Mon-Sat, 8:00 AM - 5:00 PM).",
            missing_docs=[],
            email_sent=email_sent,
        )

    msg = f"Updated {record['queue_number']} to {new_status}."
    if email_detail:
        msg = f"{msg} {email_detail}"

    return jsonify(
        {
            "message": msg,
            "record": record,
            "email_sent": email_sent,
            "email_detail": email_detail,
        }
    )


@app.route("/api/requests/<reference_number>/pickup-claimed", methods=["POST"])
@staff_required
def api_toggle_pickup_claimed(reference_number: str):
    data = request.get_json(silent=True) or {}
    claimed = bool(data.get("claimed", True))

    with state_lock:
        record = hash_by_ref.get(reference_number.upper())
        if record is None:
            return jsonify({"error": "Reference number not found."}), 404

        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        record["pickup_claimed"] = claimed
        record["updated_at"] = now_str
        update_transaction_pickup_claimed(record["reference_number"], claimed, now_str)

    return jsonify(
        {
            "message": f"Marked {record['queue_number']} as {'Claimed' if claimed else 'Pending Claim'}.",
            "record": record,
        }
    )


@app.route("/api/requests/batch-schedule", methods=["POST"])
@staff_required
def api_batch_schedule():
    data = request.get_json(silent=True) or {}
    forced_day = str(data.get("pickup_day", "")).strip()
    forced_time = str(data.get("pickup_time", PICKUP_TIME_SLOTS[0])).strip() or PICKUP_TIME_SLOTS[0]
    demo_mode = _is_demo_session(session["user"])

    if forced_day and forced_day not in VALID_PICKUP_DAYS:
        return jsonify({"error": "Invalid campus day (must be Monday to Saturday)."}), 400

    with state_lock:
        all_recs = [r for r in hash_by_ref.values() if bool(r.get("is_demo")) == demo_mode]
        day_loads = {
            d: sum(1 for r in all_recs if r.get("pickup_day") == d and not r.get("pickup_claimed") and r["status"] != "Cancelled")
            for d in PICKUP_DAYS
        }

        targets = [
            r for r in all_recs
            if r["status"] != "Cancelled" and (not r.get("pickup_day") or not r.get("pickup_date"))
        ]

        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        scheduled_count = 0
        for idx, rec in enumerate(targets):
            day = forced_day or min(PICKUP_DAYS, key=lambda d: day_loads[d])
            day_loads[day] += 1
            p_date = next_date_for_weekday(day, min_days_ahead=1)
            time_slot = forced_time if forced_day else PICKUP_TIME_SLOTS[idx % 2]
            items = rec.get("pickup_items") or (
                "Certificate of Registration (COR) & Validated School ID"
                if rec["transaction_type"] == "Enrollment Assistance"
                else rec["transaction_type"]
            )

            rec["pickup_day"] = day
            rec["pickup_date"] = p_date
            rec["pickup_time"] = time_slot
            rec["pickup_items"] = items
            rec["updated_at"] = now_str
            update_transaction_pickup(
                reference_number=rec["reference_number"],
                pickup_day=day,
                pickup_date=p_date,
                pickup_time=time_slot,
                pickup_items=items,
                updated_at=now_str,
            )
            scheduled_count += 1

    return jsonify({"message": f"Balanced and scheduled {scheduled_count} student record(s) across Monday-Saturday!"})


@app.route("/api/search", methods=["GET"])
@login_required
def api_search():
    query = request.args.get("q", "").strip().upper()
    method = request.args.get("method", "hash").strip().lower()

    if not query:
        return jsonify({"error": "Please enter a Claim Code (Q-XXXX), Reference Number, or Student ID."}), 400

    current_user = session["user"]
    is_staff = current_user.get("role") in ("registrar", "admin")
    demo_mode = _is_demo_session(current_user)
    viewer_id = current_user.get("id")

    with state_lock:
        start = time.perf_counter()
        results: List[Dict[str, Any]] = []
        mode_records = [r for r in hash_by_ref.values() if bool(r.get("is_demo")) == demo_mode]

        if method == "binary":
            if query.startswith("Q-"):
                sorted_recs = merge_sort(mode_records, key_func=lambda r: r["queue_number"])
                found = binary_search(sorted_recs, query, key_func=lambda r: r["queue_number"])
                if found:
                    results = [found]
            elif query.startswith("REF-"):
                sorted_recs = merge_sort(mode_records, key_func=lambda r: r["reference_number"])
                found = binary_search(sorted_recs, query, key_func=lambda r: r["reference_number"])
                if found:
                    results = [found]
            else:
                sorted_recs = merge_sort(mode_records, key_func=lambda r: r["student_id"])
                found = binary_search(sorted_recs, query, key_func=lambda r: r["student_id"])
                if found:
                    results = [r for r in sorted_recs if r["student_id"] == query]

            elapsed_ms = (time.perf_counter() - start) * 1000
            algo_info = {
                "algorithm": "Merge Sort + Binary Search",
                "complexity": "O(n log n) sort + O(log n) search",
                "elapsed_ms": round(elapsed_ms, 4),
            }
        else:
            if query.startswith("REF-"):
                found = hash_by_ref.get(query)
                if found and bool(found.get("is_demo")) == demo_mode:
                    results = [found]
            elif query.startswith("Q-"):
                found = hash_by_queue.get(query)
                if found and bool(found.get("is_demo")) == demo_mode:
                    results = [found]
            else:
                found_list = hash_by_student.get(query)
                if found_list:
                    results = [r for r in found_list if bool(r.get("is_demo")) == demo_mode]

            elapsed_ms = (time.perf_counter() - start) * 1000
            algo_info = {
                "algorithm": "Custom Hash Table Lookup",
                "complexity": "O(1) average, O(n) worst case",
                "elapsed_ms": round(elapsed_ms, 4),
            }

        enriched_results = []
        for rec in results:
            if is_staff or rec.get("user_id") == viewer_id:
                enriched_results.append(dict(rec))

    return jsonify({"query": query, "results": enriched_results, "meta": algo_info})


@app.route("/api/export/csv", methods=["GET"])
@staff_required
def api_export_csv():
    demo_mode = _is_demo_session(session["user"])
    with state_lock:
        mode_recs = [r for r in hash_by_ref.values() if bool(r.get("is_demo")) == demo_mode]
        records = merge_sort(mode_recs, key_func=lambda r: r["arrival_seq"], reverse=False)

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Claim Code",
            "Reference Number",
            "Student ID",
            "Student Name",
            "Level",
            "Program / Strand",
            "Follow-Up Gmail",
            "Service Type",
            "Scholarship",
            "Payment Status",
            "Initial Payment (PHP)",
            "OR Number",
            "Cashier Verified",
            "Status",
            "Campus Day (Mon-Sat)",
            "Campus Date",
            "Time Slot",
            "Catch-Up Deadline",
            "Claim Items",
            "Claimed",
            "Missing Docs",
            "Created At",
            "Updated At",
        ]
    )
    for r in records:
        lvl, prog = infer_level_and_program(r.get("program", ""), r.get("notes", ""), r.get("transaction_type", ""))
        writer.writerow(
            [
                r["queue_number"],
                r["reference_number"],
                r["student_id"],
                r["student_name"],
                lvl,
                prog,
                r.get("followup_email", ""),
                r["transaction_type"],
                r.get("scholarship_type", "Not Scholar"),
                r.get("payment_status", ""),
                f"{r.get('amount_paid', 0):.2f}",
                r.get("or_number", ""),
                "Yes" if r.get("cashier_verified") else "No",
                r["status"],
                r.get("pickup_day", ""),
                r.get("pickup_date", ""),
                r.get("pickup_time", ""),
                r.get("catchup_deadline", ""),
                r.get("pickup_items", ""),
                "Claimed" if r.get("pickup_claimed") else "Pending",
                "; ".join(r.get("missing_docs", [])),
                r["created_at"],
                r["updated_at"],
            ]
        )

    fname = "enrollease_demo_report.csv" if demo_mode else "enrollease_live_report.csv"
    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": f"attachment; filename={fname}"},
    )


@app.route("/api/benchmark", methods=["POST"])
@staff_required
def api_run_benchmark():
    dataset_sizes = [500, 1000]
    benchmark_results = []

    for n in dataset_sizes:
        synthetic = []
        for i in range(1, n + 1):
            synthetic.append(
                {
                    "arrival_seq": i,
                    "queue_number": f"Q-{i:04d}",
                    "reference_number": f"REF-20261202-{i:04d}",
                    "student_id": f"2025-{i:05d}",
                    "priority_level": random.choice([1, 2, 3]),
                    "transaction_type": random.choice(VALID_SERVICE_TYPES),
                    "created_at": f"2026-12-02 09:{(i % 60):02d}:00",
                }
            )
        shuffled = list(synthetic)
        random.shuffle(shuffled)

        q = FIFOQueue()
        t0 = time.perf_counter()
        for item in synthetic:
            q.enqueue(item)
        t_enqueue = (time.perf_counter() - t0) * 1000

        t0 = time.perf_counter()
        while not q.is_empty():
            q.dequeue()
        t_dequeue = (time.perf_counter() - t0) * 1000

        ht = HashTable(initial_capacity=32)
        t0 = time.perf_counter()
        for item in synthetic:
            ht.insert(item["reference_number"], item)
        t_ht_insert = (time.perf_counter() - t0) * 1000

        t0 = time.perf_counter()
        for item in synthetic:
            ht.get(item["reference_number"])
        t_ht_lookup = (time.perf_counter() - t0) * 1000

        heap = BinaryMinHeap()
        t0 = time.perf_counter()
        for item in shuffled:
            heap.insert(item["priority_level"], item["arrival_seq"], item)
        t_heap_insert = (time.perf_counter() - t0) * 1000

        t0 = time.perf_counter()
        while not heap.is_empty():
            heap.extract_min()
        t_heap_extract = (time.perf_counter() - t0) * 1000

        t0 = time.perf_counter()
        sorted_data = merge_sort(shuffled, key_func=lambda x: x["queue_number"])
        t_merge_sort = (time.perf_counter() - t0) * 1000

        t0 = time.perf_counter()
        for item in synthetic:
            binary_search(sorted_data, item["queue_number"], key_func=lambda x: x["queue_number"])
        t_binary_search = (time.perf_counter() - t0) * 1000

        benchmark_results.append(
            {
                "n": n,
                "fifo_enqueue_ms": round(t_enqueue, 3),
                "fifo_dequeue_ms": round(t_dequeue, 3),
                "hash_insert_ms": round(t_ht_insert, 3),
                "hash_lookup_ms": round(t_ht_lookup, 3),
                "heap_insert_ms": round(t_heap_insert, 3),
                "heap_extract_ms": round(t_heap_extract, 3),
                "merge_sort_ms": round(t_merge_sort, 3),
                "binary_search_ms": round(t_binary_search, 3),
            }
        )

    return jsonify({"benchmarks": benchmark_results})


@app.route("/api/demo/mode", methods=["POST"])
@staff_required
def api_toggle_demo_mode():
    """Allows Staff/Admin to switch cleanly between Live Work Data (0 NPCs) and Demo Sandbox (200 NPCs)."""
    data = request.get_json(silent=True) or {}
    enable_demo = bool(data.get("demo_mode", not bool(session.get("demo_mode", False))))
    session["demo_mode"] = enable_demo

    if enable_demo:
        with state_lock:
            seed_demo_transactions(force=False, count=200)
            rebuild_dsa_from_db()
        return jsonify({"demo_mode": True, "message": "Switched to Demo Sandbox (200 NPCs)."})

    return jsonify({"demo_mode": False, "message": "Switched to Live Work Mode (Real Students Only)."})


@app.route("/api/demo/seed", methods=["POST"])
@staff_required
def api_seed_demo():
    session["demo_mode"] = True
    with state_lock:
        added = seed_demo_transactions(force=True, count=200)
        rebuild_dsa_from_db()
    return jsonify({"demo_mode": True, "message": f"Loaded {added} Demo NPCs inside Demo Sandbox!"})


@app.route("/api/queue/clear", methods=["POST"])
@app.route("/api/demo/reset", methods=["POST"])
@admin_required
def api_clear_queue():
    demo_mode = _is_demo_session(session["user"])
    with state_lock:
        clear_transactions_by_mode(is_demo=demo_mode)
        rebuild_dsa_from_db()
    label = "Demo Sandbox" if demo_mode else "Live Work"
    return jsonify({"message": f"Cleared all {label} records."})


# ==============================================================================
# ADMIN-ONLY USER MANAGEMENT ROUTES
# ==============================================================================
@app.route("/api/admin/users", methods=["GET"])
@admin_required
def api_admin_list_users():
    demo_mode = _is_demo_session(session["user"])
    users = fetch_all_users(include_demo=demo_mode)
    summary = {
        "total": len(users),
        "students": sum(1 for u in users if u["role"] == "student"),
        "staff": sum(1 for u in users if u["role"] in ("registrar", "admin")),
        "google": sum(1 for u in users if u["auth_provider"] == "google"),
    }
    return jsonify({"users": users, "summary": summary, "demo_mode": demo_mode})


@app.route("/api/admin/users", methods=["POST"])
@admin_required
def api_admin_create_user():
    data = request.get_json(silent=True) or {}
    full_name = str(data.get("full_name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    student_id = str(data.get("student_id", "")).strip().upper()
    role = str(data.get("role", "registrar")).strip().lower()
    password = str(data.get("password", ""))

    if len(full_name) < 2:
        return jsonify({"error": "Please enter full name."}), 400
    if "@" not in email or "." not in email:
        return jsonify({"error": "Please enter a valid email address."}), 400
    if role not in VALID_ROLES:
        return jsonify({"error": "Invalid role."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters."}), 400
    if get_user_by_email(email) is not None:
        return jsonify({"error": "Email already registered."}), 409

    user = create_user(
        full_name=full_name,
        email=email,
        student_id=student_id,
        password_hash=generate_password_hash(password),
        role=role,
        auth_provider="local",
        is_demo=False,
    )
    return jsonify({"message": f"Created {role} account for {user['full_name']}.", "user": user}), 201


@app.route("/api/admin/users/<int:user_id>/role", methods=["POST"])
@admin_required
def api_admin_update_role(user_id: int):
    if user_id == session["user"]["id"]:
        return jsonify({"error": "You cannot change your own role while logged in."}), 400
    data = request.get_json(silent=True) or {}
    new_role = str(data.get("role", "")).strip().lower()
    if new_role not in VALID_ROLES:
        return jsonify({"error": "Invalid role."}), 400
    if get_user_by_id(user_id) is None:
        return jsonify({"error": "Account not found."}), 404

    update_user_role(user_id, new_role)
    return jsonify({"message": f"Updated account role to {new_role}."})


@app.route("/api/admin/users/<int:user_id>", methods=["DELETE"])
@admin_required
def api_admin_delete_user(user_id: int):
    if user_id == session["user"]["id"]:
        return jsonify({"error": "You cannot delete your own active Admin account."}), 400
    if not delete_user_by_id(user_id):
        return jsonify({"error": "Account not found."}), 404
    return jsonify({"message": "Account removed."})


@app.route("/about")
def about_page():
    return render_template("about.html")


@app.route("/privacy")
def privacy_page():
    return render_template("privacy.html")


initialize_system()

if __name__ == "__main__":
    app.run(debug=True, host="127.0.0.1", port=5000)
