"""
app.py
Flask Application Logic & REST API for EnrollEase:
Student Enrollment and Registrar Queue Management System.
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
import uuid
from datetime import datetime
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Any, Dict, List, Optional, Tuple

from authlib.integrations.flask_client import OAuth
from flask import Flask, Response, jsonify, redirect, render_template, request, session, url_for
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

from database import (
    clear_all_transactions,
    create_user,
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
    seed_default_accounts,
    seed_demo_transactions,
    update_transaction_followup_email,
    update_transaction_followup_photos,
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

UPLOAD_FOLDER = os.path.join(app.root_path, "static", "uploads")
ALLOWED_IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "webp", "gif"}
MAX_UPLOAD_BYTES = 5 * 1024 * 1024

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
    3: "Regular (First Come, First Served)",
}

VALID_SERVICE_TYPES = [
    "Enrollment Assistance",
    "Registration Inquiry",
    "Certificate Request (COR/COG)",
    "Transcript of Records (TOR)",
    "Adding / Dropping of Subjects",
    "Other Registrar Service",
]

VALID_STATUSES = {
    "Waiting",
    "Currently Being Served",
    "Needs Follow-Up",
    "Completed",
    "Cancelled",
}
VALID_ROLES = {"student", "registrar", "admin"}
VALID_WINDOWS = {"Window 1", "Window 2", "Window 3"}
AVG_MINUTES_PER_STUDENT = 3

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
          <strong style="color:#b91c1c;font-size:13px;">Missing / Follow-Up Requirements:</strong>
          <ul style="margin:8px 0 0 18px;padding:0;color:#7f1d1d;font-size:13px;">{items_html}</ul>
        </div>
        """

    html_body = f"""
    <div style="font-family:Arial,Helvetica,sans-serif;background:#f6f7fb;padding:24px;">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e6f0;">
        <div style="background-color:#0a2472;background:linear-gradient(135deg,#061647,#0a2472);padding:18px 22px;color:#ffffff;border-bottom:3px solid #f5821f;">
          <div style="font-size:18px;font-weight:bold;color:#ffffff;">EnrollEase — CMDI Registrar</div>
          <div style="font-size:12px;color:#fde68a;margin-top:2px;">Student Enrollment &amp; Queue Management System</div>
        </div>
        <div style="padding:22px;">
          <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:{badge_color};color:#ffffff;font-size:12px;font-weight:bold;">
            {safe_badge}
          </span>
          <h2 style="margin:12px 0 10px;color:#061647;font-size:18px;">{safe_headline}</h2>
          {lines_html}
          {missing_html}
          <p style="margin-top:18px;font-size:12px;color:#64748b;border-top:1px solid #e2e6f0;padding-top:12px;">
            You can check your live queue and upload follow-up documents inside your EnrollEase account.
          </p>
        </div>
      </div>
    </div>
    """

    plain_lines = [headline, ""] + body_lines
    if missing_list:
        plain_lines.append("")
        plain_lines.append("Missing / Follow-Up Requirements:")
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

    return False, "Saved in-app notification (set GMAIL_WEBHOOK_URL, SMTP_EMAIL/SMTP_APP_PASSWORD, or BREVO_API_KEY)"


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
    """Initialize SQLite tables, default demo/staff accounts, and sample students if empty."""
    os.makedirs(UPLOAD_FOLDER, exist_ok=True)
    init_db()
    seed_default_accounts()
    seed_demo_transactions(force=False)
    with state_lock:
        rebuild_dsa_from_db()


def _set_user_session(user: Dict[str, Any]) -> None:
    session.pop("guest", None)
    update_user_last_login(user["id"])
    session["user"] = {
        "id": user["id"],
        "full_name": user["full_name"],
        "email": user["email"],
        "student_id": user.get("student_id", ""),
        "role": user["role"],
        "auth_provider": user.get("auth_provider", "local"),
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


def _compute_queue_position(record: Dict[str, Any]) -> Dict[str, int]:
    if record["status"] != "Waiting":
        return {"ahead_count": 0, "est_wait_mins": 0}

    prio_waiting = [r for r in priority_heap.to_ordered_list() if r["status"] == "Waiting"]
    fifo_waiting = [r for r in fifo_queue.to_list() if r["status"] == "Waiting"]

    ahead = 0
    if record["priority_level"] in (1, 2):
        for item in prio_waiting:
            if item["reference_number"] == record["reference_number"]:
                break
            ahead += 1
    else:
        ahead = len(prio_waiting)
        for item in fifo_waiting:
            if item["reference_number"] == record["reference_number"]:
                break
            ahead += 1

    return {
        "ahead_count": ahead,
        "est_wait_mins": (ahead + 1) * AVG_MINUTES_PER_STUDENT,
    }


def _find_user_enrollment(user_id: int) -> Optional[Dict[str, Any]]:
    matches = [
        r
        for r in hash_by_ref.values()
        if r.get("user_id") == user_id
        and r.get("transaction_type") == "Enrollment Assistance"
        and r.get("status") != "Cancelled"
    ]
    if not matches:
        return None
    matches.sort(key=lambda r: r["arrival_seq"], reverse=True)
    return matches[0]


def _mask_student_name(full_name: str) -> str:
    parts = [p for p in str(full_name or "").strip().split() if p]
    if not parts:
        return "Student"
    masked = []
    for p in parts:
        clean = p.strip(",")
        masked.append(clean if len(clean) <= 1 else clean[0] + "*" * min(3, len(clean) - 1))
    return " ".join(masked)


def _public_board_item(rec: Dict[str, Any], viewer_user_id: int) -> Dict[str, Any]:
    is_owner = rec.get("user_id") == viewer_user_id
    display_name = f"You ({rec['student_name']})" if is_owner else _mask_student_name(rec["student_name"])
    return {
        "queue_number": rec["queue_number"],
        "student_name": display_name,
        "transaction_type": rec["transaction_type"],
        "education_level": rec.get("education_level", ""),
        "program": rec.get("program", ""),
        "priority_level": rec["priority_level"],
        "status": rec["status"],
        "window_name": rec.get("window_name", ""),
        "is_mine": is_owner,
    }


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

    _set_user_session(user)
    return jsonify({"message": "Signed in successfully!", "redirect": url_for("home")})


@app.route("/auth/demo-login", methods=["POST"])
def auth_demo_login():
    """1-Tap Demo Account Sign-In for quick testing on Mobile / iPad / Desktop."""
    data = request.get_json(silent=True) or {}
    role = str(data.get("role", "student")).strip().lower()
    demo_emails = {
        "student": "student@enrollease.edu",
        "registrar": "registrar@enrollease.edu",
        "admin": "admin@enrollease.edu",
    }
    target_email = demo_emails.get(role)
    if not target_email:
        return jsonify({"error": "Invalid demo role."}), 400

    user = get_user_by_email(target_email)
    if user is None:
        seed_default_accounts()
        user = get_user_by_email(target_email)
    if user is None:
        return jsonify({"error": "Demo account unavailable."}), 404

    _set_user_session(user)
    return jsonify({"message": f"Signed in as Demo {role.title()}!", "redirect": url_for("home")})


@app.route("/auth/staff-login", methods=["POST"])
def auth_staff_login():
    data = request.get_json(silent=True) or {}
    access_code = str(data.get("access_code", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if access_code:
        mapped_email = STAFF_ACCESS_CODES.get(access_code)
        if not mapped_email:
            return jsonify({"error": "Invalid Admin / Staff access code."}), 401
        user = get_user_by_email(mapped_email)
        if user is None or user.get("role") not in ("registrar", "admin"):
            return jsonify({"error": "Staff account not found."}), 404
        _set_user_session(user)
        return jsonify({"message": f"Welcome, {user['full_name']}!", "redirect": url_for("home")})

    if not email or not password:
        return jsonify({"error": "Enter an access code OR staff email and password."}), 400

    user = get_user_by_email(email)
    if user is None or not user.get("password_hash") or not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Invalid staff email or password."}), 401

    if user.get("role") not in ("registrar", "admin"):
        return jsonify({"error": "Only Registrar Staff or Admin accounts can sign in here."}), 403

    _set_user_session(user)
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
    )
    _set_user_session(user)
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
            )

    _set_user_session(user)
    return redirect(url_for("home"))


@app.route("/logout", methods=["GET"])
def logout():
    session.clear()
    return redirect(url_for("login_page"))


# ==============================================================================
# QUEUE, SORTED DIRECTORY & TRANSACTION ROUTES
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
        "status": "Waiting",
        "window_name": "",
        "user_id": user_id,
        "followup_email": followup_email.strip().lower(),
        "verified_docs": list(verified_docs or []),
        "missing_docs": list(missing_docs or []),
        "admin_remarks": "",
        "followup_photos": [],
        "education_level": education_level or inferred_lvl,
        "program": program or inferred_prog,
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
    return render_template(
        "index.html",
        service_types=VALID_SERVICE_TYPES,
        user=session["user"],
    )


@app.route("/api/sorted-students", methods=["GET"])
@login_required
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
@login_required
def api_sorted_students():
    """Returns students sorted by Level, Program, Complete/Not Complete, and Year/Grade Level via Merge Sort."""
    level_filter = request.args.get("level", "ALL").strip()
    program_filter = request.args.get("program", "ALL").strip()
    search_q = request.args.get("q", "").strip().lower()
    sort_order = request.args.get("order", "asc").strip().lower()

    current_user = session["user"]
    is_staff = current_user.get("role") in ("registrar", "admin")
    viewer_id = current_user.get("id")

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
        all_records = list(hash_by_ref.values())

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

        is_mine = rec.get("user_id") == viewer_id
        display_name = rec["student_name"] if (is_staff or is_mine) else _mask_student_name(rec["student_name"])

        if search_q:
            hay = f"{display_name} {rec['student_id']} {rec['queue_number']} {prog} {lvl} {yr_lvl} {rec['status']}".lower()
            if search_q not in hay:
                continue

        is_complete = rec["status"] == "Completed"
        enriched.append(
            {
                "queue_number": rec["queue_number"],
                "reference_number": rec["reference_number"],
                "student_id": rec["student_id"] if (is_staff or is_mine) else "•••",
                "student_name": display_name,
                "education_level": lvl,
                "program": prog,
                "year_level": yr_lvl,
                "is_complete": is_complete,
                "transaction_type": rec["transaction_type"],
                "priority_level": rec["priority_level"],
                "status": rec["status"],
                "window_name": rec.get("window_name", ""),
                "is_mine": is_mine,
            }
        )

    # 1) Sort students inside each group (A-Z, Z-A, or Queue #)
    if sort_order == "queue":
        sorted_inner = merge_sort(enriched, key_func=lambda r: r["queue_number"])
    elif sort_order == "desc":
        sorted_inner = merge_sort(enriched, key_func=lambda r: r["student_name"].lower(), reverse=True)
    else:
        sorted_inner = merge_sort(enriched, key_func=lambda r: r["student_name"].lower())

    # 2) Stable Merge Sort by Education Level -> Program -> Complete/Not Complete -> Year Level (1st to 4th)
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
            "is_staff": is_staff,
        }
    )


@app.route("/api/state", methods=["GET"])
@login_required
def api_get_state():
    sort_by = request.args.get("sort_by", "arrival_seq")
    order = request.args.get("order", "desc")
    filter_status = request.args.get("status", "ALL")
    filter_type = request.args.get("transaction_type", "ALL")

    valid_sort_keys = {
        "arrival_seq": lambda r: r["arrival_seq"],
        "queue_number": lambda r: r["queue_number"],
        "created_at": lambda r: r["created_at"],
        "transaction_type": lambda r: r["transaction_type"],
        "status": lambda r: r["status"],
        "priority_level": lambda r: (r["priority_level"], r["arrival_seq"]),
        "program": lambda r: (r.get("education_level", ""), r.get("program", ""), r["student_name"].lower()),
    }
    key_func = valid_sort_keys.get(sort_by, valid_sort_keys["arrival_seq"])
    reverse = order.lower() == "desc"
    current_user = session["user"]
    is_staff = current_user.get("role") in ("registrar", "admin")

    try:
        tx_limit = max(1, min(int(request.args.get("limit", 150)), 1000))
    except (TypeError, ValueError):
        tx_limit = 150

    with state_lock:
        all_records = hash_by_ref.values()

        priority_waiting = [
            rec for rec in priority_heap.to_ordered_list() if rec["status"] == "Waiting"
        ]
        fifo_waiting = [
            rec for rec in fifo_queue.to_list() if rec["status"] == "Waiting"
        ]

        currently_serving = [
            rec for rec in all_records if rec["status"] == "Currently Being Served"
        ]
        currently_serving = merge_sort(
            currently_serving, key_func=lambda r: r["updated_at"], reverse=True
        )

        filtered = all_records
        if filter_status != "ALL":
            filtered = [r for r in filtered if r["status"] == filter_status]
        if filter_type != "ALL":
            filtered = [r for r in filtered if r["transaction_type"] == filter_type]

        sorted_records = merge_sort(filtered, key_func=key_func, reverse=reverse)

        counts = {
            "total": len(all_records),
            "waiting": 0,
            "serving": 0,
            "followup": 0,
            "completed": 0,
            "cancelled": 0,
        }
        by_type: Dict[str, int] = {stype: 0 for stype in VALID_SERVICE_TYPES}
        for rec in all_records:
            st = rec["status"]
            if st == "Waiting":
                counts["waiting"] += 1
            elif st == "Currently Being Served":
                counts["serving"] += 1
            elif st == "Needs Follow-Up":
                counts["followup"] += 1
            elif st == "Completed":
                counts["completed"] += 1
            elif st == "Cancelled":
                counts["cancelled"] += 1

            t = rec["transaction_type"]
            by_type[t] = by_type.get(t, 0) + 1

        dsa_metrics = {
            "fifo_size": len(fifo_waiting),
            "heap_size": len(priority_waiting),
            "hash_entries": hash_by_ref.size(),
            "hash_capacity": hash_by_ref.capacity,
            "hash_load_factor": hash_by_ref.load_factor(),
            "bucket_snapshot": hash_by_ref.bucket_snapshot(limit=10),
        }

        dsa_visual = {
            "fifo_chain": [
                {"queue_number": r["queue_number"], "student_name": r["student_name"]}
                for r in fifo_waiting[:10]
            ],
            "heap_nodes": [
                {
                    "queue_number": r["queue_number"],
                    "priority_level": r["priority_level"],
                    "arrival_seq": r["arrival_seq"],
                    "student_name": r["student_name"],
                }
                for r in priority_waiting[:10]
            ],
            "hash_buckets": hash_by_ref.bucket_snapshot(limit=10),
        }

        my_enrollment = None
        has_locked_enrollment = False
        my_notifications: List[Dict[str, Any]] = []
        if current_user.get("role") == "student":
            found_enr = _find_user_enrollment(current_user["id"])
            if found_enr is not None:
                has_locked_enrollment = True
                my_enrollment = dict(found_enr)
                my_enrollment.update(_compute_queue_position(found_enr))
                my_notifications = fetch_notifications_for_user(
                    user_id=current_user["id"],
                    reference_number=found_enr["reference_number"],
                )
            else:
                my_notifications = fetch_notifications_for_user(user_id=current_user["id"])

    if is_staff:
        transactions_payload = sorted_records[:tx_limit]
        serving_payload = currently_serving
        prio_payload = priority_waiting
        fifo_payload = fifo_waiting
        dsa_metrics_payload = dsa_metrics
        dsa_visual_payload = dsa_visual
    else:
        own_records = [r for r in sorted_records if r.get("user_id") == current_user["id"]]
        transactions_payload = own_records[:50]
        serving_payload = [_public_board_item(r, current_user["id"]) for r in currently_serving[:20]]
        prio_payload = [_public_board_item(r, current_user["id"]) for r in priority_waiting[:15]]
        fifo_payload = [_public_board_item(r, current_user["id"]) for r in fifo_waiting[:15]]
        dsa_metrics_payload = {}
        dsa_visual_payload = {}

    return jsonify(
        {
            "currently_serving": serving_payload,
            "priority_waiting": prio_payload,
            "fifo_waiting": fifo_payload,
            "waiting_counts": {
                "priority": len(priority_waiting),
                "fifo": len(fifo_waiting),
            },
            "transactions": transactions_payload,
            "total_matching_transactions": len(sorted_records) if is_staff else len(transactions_payload),
            "stats": counts,
            "by_type": by_type,
            "service_breakdown": by_type,
            "dsa_metrics": dsa_metrics_payload,
            "dsa_visual": dsa_visual_payload,
            "my_enrollment": my_enrollment,
            "has_locked_enrollment": has_locked_enrollment,
            "my_notifications": my_notifications,
        }
    )


@app.route("/api/upload-doc", methods=["POST"])
@login_required
def api_upload_doc():
    file = request.files.get("file")
    if file is None or not file.filename:
        return jsonify({"error": "No image file provided."}), 400

    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        return jsonify({"error": "Only JPG, PNG, WEBP, or GIF images are allowed."}), 400

    file.seek(0, os.SEEK_END)
    size = file.tell()
    file.seek(0)
    if size > MAX_UPLOAD_BYTES:
        return jsonify({"error": "Photo must be 5MB or smaller."}), 400

    os.makedirs(UPLOAD_FOLDER, exist_ok=True)
    safe_base = secure_filename(file.filename.rsplit(".", 1)[0]) or "doc"
    unique_name = f"{datetime.now().strftime('%Y%m%d%H%M%S')}_{uuid.uuid4().hex[:8]}_{safe_base}.{ext}"
    file.save(os.path.join(UPLOAD_FOLDER, unique_name))

    return jsonify({"url": url_for("static", filename=f"uploads/{unique_name}")}), 201


@app.route("/api/requests", methods=["POST"])
@login_required
def api_create_request():
    data = request.get_json(silent=True) or {}
    current_user = session["user"]
    student_id = str(data.get("student_id", "")).strip()
    student_name = str(data.get("student_name", "")).strip()
    transaction_type = str(data.get("transaction_type", "")).strip()
    notes = str(data.get("notes", "")).strip()
    program = str(data.get("program", "")).strip()
    education_level = str(data.get("education_level", "")).strip()
    followup_email = str(data.get("followup_email", "")).strip().lower() or current_user.get("email", "").lower()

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
        return jsonify({"error": "Please provide a valid Gmail address for follow-up updates."}), 400

    with state_lock:
        if transaction_type == "Enrollment Assistance" and current_user.get("role") == "student":
            existing_enr = _find_user_enrollment(current_user["id"])
            if existing_enr is not None:
                return jsonify(
                    {
                        "error": (
                            f"Your account already has an Enrollment record ({existing_enr['queue_number']}). "
                            "You cannot enroll again on this account—please wait for Registrar updates."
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
            verified_docs=[],
            missing_docs=[str(x) for x in missing_docs],
            education_level=education_level,
            program=program,
        )
        position_info = _compute_queue_position(record)

    queue_used = (
        "Priority Queue (Binary Min-Heap)"
        if priority_level in (1, 2)
        else "Regular Lane (FIFO Queue)"
    )

    body_lines = [
        f"Hi {record['student_name']}, your {record['transaction_type']} request has been submitted!",
        f"Queue Number: {record['queue_number']}",
        f"Reference Code: {record['reference_number']}",
        f"Lane: {record['priority_label']}",
    ]
    if checked_docs:
        body_lines.append(f"Documents Declared Ready ({len(checked_docs)}): {', '.join(checked_docs)}")
    if missing_docs:
        body_lines.append("Note: You marked some documents as 'To Follow'. Please bring or upload them for Registrar verification.")
    else:
        body_lines.append("Status: Waiting for Registrar counter verification.")

    email_sent, email_detail = _send_gmail_notification(
        to_email=followup_email,
        subject=f"[EnrollEase] Queue Ticket {record['queue_number']} — {record['transaction_type']}",
        headline="Your Enrollment / Queue Request is Confirmed!",
        body_lines=body_lines,
        missing_docs=[str(x) for x in missing_docs],
        badge_text=f"Ticket {record['queue_number']}",
        badge_color="#0a2472",
    )

    notif_msg = (
        f"Ticket {record['queue_number']} ({record['reference_number']}) submitted. "
        + (f"Marked To Follow: {', '.join(missing_docs)}." if missing_docs else "Waiting for Registrar review.")
    )
    insert_notification(
        user_id=current_user["id"],
        reference_number=record["reference_number"],
        recipient_email=followup_email,
        title="Request Submitted Successfully",
        message=notif_msg,
        missing_docs=[str(x) for x in missing_docs],
        email_sent=email_sent,
    )

    return (
        jsonify(
            {
                "message": "Queue number generated successfully.",
                "record": record,
                "routed_to": queue_used,
                "position": position_info,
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


@app.route("/api/requests/<reference_number>/followup-upload", methods=["POST"])
@login_required
def api_followup_upload(reference_number: str):
    current_user = session["user"]
    doc_label = str(request.form.get("doc_label", "")).strip() or "Follow-Up Document"
    file = request.files.get("file")

    if file is None or not file.filename:
        return jsonify({"error": "Please select an image file to upload."}), 400

    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        return jsonify({"error": "Only JPG, PNG, WEBP, or GIF images are allowed."}), 400

    file.seek(0, os.SEEK_END)
    size = file.tell()
    file.seek(0)
    if size > MAX_UPLOAD_BYTES:
        return jsonify({"error": "Photo must be 5MB or smaller."}), 400

    with state_lock:
        record = hash_by_ref.get(reference_number.upper())
        if record is None:
            return jsonify({"error": "Reference number not found."}), 404
        if current_user.get("role") not in ("registrar", "admin") and record.get("user_id") != current_user["id"]:
            return jsonify({"error": "Unauthorized to upload to this record."}), 403

        os.makedirs(UPLOAD_FOLDER, exist_ok=True)
        safe_base = secure_filename(file.filename.rsplit(".", 1)[0]) or "followup"
        unique_name = f"followup_{datetime.now().strftime('%Y%m%d%H%M%S')}_{uuid.uuid4().hex[:8]}_{safe_base}.{ext}"
        file.save(os.path.join(UPLOAD_FOLDER, unique_name))
        photo_url = url_for("static", filename=f"uploads/{unique_name}")

        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        photos = list(record.get("followup_photos") or [])
        photos.append({"label": doc_label, "url": photo_url, "uploaded_at": now_str})
        record["followup_photos"] = photos
        record["updated_at"] = now_str
        update_transaction_followup_photos(record["reference_number"], photos, now_str)

    insert_notification(
        user_id=record.get("user_id"),
        reference_number=record["reference_number"],
        recipient_email=_resolve_recipient_email(record),
        title="Follow-Up Photo Uploaded",
        message=f"You uploaded '{doc_label}'. Waiting for Registrar review.",
        missing_docs=record.get("missing_docs", []),
        email_sent=False,
    )

    return jsonify({"message": f"Uploaded '{doc_label}' for Registrar review!", "record": record}), 201


@app.route("/api/requests/<reference_number>/verify", methods=["POST"])
@staff_required
def api_verify_request(reference_number: str):
    data = request.get_json(silent=True) or {}
    action = str(data.get("action", "follow_up")).strip().lower()
    verified_docs = [str(x) for x in (data.get("verified_docs") or []) if str(x).strip()]
    missing_docs = [str(x) for x in (data.get("missing_docs") or []) if str(x).strip()]
    admin_remarks = str(data.get("admin_remarks", "")).strip()

    if action not in ("follow_up", "complete", "waiting"):
        return jsonify({"error": "Invalid verification action."}), 400

    with state_lock:
        record = hash_by_ref.get(reference_number.upper())
        if record is None:
            return jsonify({"error": "Reference number not found."}), 404

        old_status = record["status"]
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        if action == "complete":
            new_status = "Completed"
            missing_docs = []
        elif action == "waiting":
            new_status = "Waiting"
        else:
            new_status = "Needs Follow-Up"

        record["status"] = new_status
        record["verified_docs"] = verified_docs
        record["missing_docs"] = missing_docs
        record["admin_remarks"] = admin_remarks
        record["updated_at"] = now_str

        update_transaction_verification(
            reference_number=record["reference_number"],
            new_status=new_status,
            verified_docs=verified_docs,
            missing_docs=missing_docs,
            admin_remarks=admin_remarks,
            updated_at=now_str,
        )

        if new_status == "Waiting" and old_status != "Waiting":
            _enqueue_if_waiting(record)

    recipient = _resolve_recipient_email(record)
    email_sent = False
    email_detail = "Status updated."

    if action == "complete":
        lines = [
            f"Congratulations, {record['student_name']}!",
            f"Your {record['transaction_type']} ({record['queue_number']} / {record['reference_number']}) has been CONFIRMED COMPLETE by the CMDI Registrar.",
            "All required documents have been verified.",
        ]
        if admin_remarks:
            lines.append(f"Registrar Note: {admin_remarks}")
        email_sent, email_detail = _send_gmail_notification(
            to_email=recipient,
            subject=f"[EnrollEase] Requirements Complete — {record['queue_number']}",
            headline="Enrollment Requirements Confirmed Complete!",
            body_lines=lines,
            missing_docs=[],
            badge_text="Completed ✓",
            badge_color="#059669",
        )
        insert_notification(
            user_id=record.get("user_id"),
            reference_number=record["reference_number"],
            recipient_email=recipient,
            title="Requirements Confirmed Complete!",
            message=(admin_remarks or "All enrollment requirements have been verified and marked Complete by the Registrar."),
            missing_docs=[],
            email_sent=email_sent,
        )
    elif action == "follow_up":
        lines = [
            f"Hi {record['student_name']}, the CMDI Registrar reviewed your {record['transaction_type']} ({record['queue_number']}).",
            "Please check the missing / follow-up requirements listed below and upload them in your EnrollEase tracker or bring them to the Registrar.",
        ]
        if admin_remarks:
            lines.append(f"Registrar Remarks: {admin_remarks}")
        email_sent, email_detail = _send_gmail_notification(
            to_email=recipient,
            subject=f"[EnrollEase] Action Needed: Follow-Up Requirements ({record['queue_number']})",
            headline="Follow-Up Requirements Needed",
            body_lines=lines,
            missing_docs=missing_docs,
            badge_text="Needs Follow-Up",
            badge_color="#d97706",
        )
        summary_msg = (
            f"Missing: {', '.join(missing_docs)}. " if missing_docs else "Registrar requested a follow-up. "
        ) + (f"Note: {admin_remarks}" if admin_remarks else "")
        insert_notification(
            user_id=record.get("user_id"),
            reference_number=record["reference_number"],
            recipient_email=recipient,
            title="Registrar Follow-Up Needed",
            message=summary_msg.strip(),
            missing_docs=missing_docs,
            email_sent=email_sent,
        )

    return jsonify(
        {
            "message": f"Updated {record['queue_number']} ({new_status}). {email_detail}",
            "record": record,
            "email_sent": email_sent,
            "email_detail": email_detail,
        }
    )


@app.route("/api/queue/call-next", methods=["POST"])
@staff_required
def api_call_next():
    data = request.get_json(silent=True) or {}
    window_name = str(data.get("window_name", "Window 1")).strip()
    if window_name not in VALID_WINDOWS:
        window_name = "Window 1"

    with state_lock:
        next_record, source = scheduler.call_next()
        if next_record is None:
            return jsonify({"message": "No waiting students in queue.", "record": None}), 200

        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        next_record["status"] = "Currently Being Served"
        next_record["window_name"] = window_name
        next_record["updated_at"] = now_str
        update_transaction_status(
            next_record["reference_number"],
            "Currently Being Served",
            now_str,
            window_name=window_name,
        )

    return jsonify(
        {
            "message": f"Now serving {next_record['queue_number']} at {window_name}",
            "record": next_record,
            "source_structure": source,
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

        if new_status == "Waiting":
            record["window_name"] = ""
            update_transaction_status(record["reference_number"], "Waiting", now_str, window_name="")
            if old_status != "Waiting":
                _enqueue_if_waiting(record)
        else:
            update_transaction_status(record["reference_number"], new_status, now_str)

    recipient = _resolve_recipient_email(record)
    email_sent = True
    email_detail = ""
    if new_status == "Completed" and recipient:
        email_sent, email_detail = _send_gmail_notification(
            to_email=recipient,
            subject=f"[EnrollEase] Request Completed — {record['queue_number']}",
            headline="Your Registrar Transaction is Complete!",
            body_lines=[
                f"Hi {record['student_name']}, your {record['transaction_type']} ({record['queue_number']}) has been marked Completed.",
                "Thank you for using EnrollEase!",
            ],
            badge_text="Completed ✓",
            badge_color="#059669",
        )
        insert_notification(
            user_id=record.get("user_id"),
            reference_number=record["reference_number"],
            recipient_email=recipient,
            title="Transaction Completed",
            message=f"Your {record['transaction_type']} ({record['queue_number']}) was marked Completed.",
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


@app.route("/api/search", methods=["GET"])
@login_required
def api_search():
    query = request.args.get("q", "").strip().upper()
    method = request.args.get("method", "hash").strip().lower()

    if not query:
        return jsonify({"error": "Please enter a Student ID, Queue Number, or Reference Number."}), 400

    current_user = session["user"]
    is_staff = current_user.get("role") in ("registrar", "admin")
    viewer_id = current_user.get("id")

    with state_lock:
        start = time.perf_counter()
        results: List[Dict[str, Any]] = []

        if method == "binary":
            all_records = hash_by_ref.values()
            if query.startswith("Q-"):
                sorted_recs = merge_sort(all_records, key_func=lambda r: r["queue_number"])
                found = binary_search(sorted_recs, query, key_func=lambda r: r["queue_number"])
                if found:
                    results = [found]
            elif query.startswith("REF-"):
                sorted_recs = merge_sort(all_records, key_func=lambda r: r["reference_number"])
                found = binary_search(sorted_recs, query, key_func=lambda r: r["reference_number"])
                if found:
                    results = [found]
            else:
                sorted_recs = merge_sort(all_records, key_func=lambda r: r["student_id"])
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
                if found:
                    results = [found]
            elif query.startswith("Q-"):
                found = hash_by_queue.get(query)
                if found:
                    results = [found]
            else:
                found_list = hash_by_student.get(query)
                if found_list:
                    results = list(found_list)

            elapsed_ms = (time.perf_counter() - start) * 1000
            algo_info = {
                "algorithm": "Custom Hash Table Lookup",
                "complexity": "O(1) average, O(n) worst case",
                "elapsed_ms": round(elapsed_ms, 4),
            }

        enriched_results = []
        for rec in results:
            if is_staff or rec.get("user_id") == viewer_id:
                item = dict(rec)
                item.update(_compute_queue_position(rec))
                enriched_results.append(item)
            else:
                if not (query.startswith("Q-") or query.startswith("REF-")):
                    continue
                pos = _compute_queue_position(rec)
                enriched_results.append(
                    {
                        "queue_number": rec["queue_number"],
                        "reference_number": rec["reference_number"],
                        "transaction_type": rec["transaction_type"],
                        "status": rec["status"],
                        "window_name": rec.get("window_name", ""),
                        "ahead_count": pos["ahead_count"],
                        "est_wait_mins": pos["est_wait_mins"],
                    }
                )

    return jsonify({"query": query, "results": enriched_results, "meta": algo_info})


@app.route("/api/export/csv", methods=["GET"])
@staff_required
def api_export_csv():
    with state_lock:
        records = merge_sort(hash_by_ref.values(), key_func=lambda r: r["arrival_seq"], reverse=False)

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Queue Number",
            "Reference Number",
            "Student ID",
            "Student Name",
            "Level",
            "Program / Strand",
            "Follow-Up Gmail",
            "Service Type",
            "Priority",
            "Status",
            "Missing Docs",
            "Admin Remarks",
            "Window",
            "Notes",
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
                r["priority_label"],
                r["status"],
                "; ".join(r.get("missing_docs", [])),
                r.get("admin_remarks", ""),
                r.get("window_name", ""),
                r.get("notes", ""),
                r["created_at"],
                r["updated_at"],
            ]
        )

    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=enrollease_report.csv"},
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


@app.route("/api/demo/seed", methods=["POST"])
@staff_required
def api_seed_demo():
    with state_lock:
        added = seed_demo_transactions(force=True)
        rebuild_dsa_from_db()
    return jsonify({"message": f"Loaded {added} sample students across College, SHS, and JHS!"})


@app.route("/api/queue/clear", methods=["POST"])
@app.route("/api/demo/reset", methods=["POST"])
@admin_required
def api_clear_queue():
    with state_lock:
        clear_all_transactions()
        rebuild_dsa_from_db()
    return jsonify({"message": "All queue records cleared and reset."})


# ==============================================================================
# ADMIN-ONLY USER MANAGEMENT ROUTES
# ==============================================================================
@app.route("/api/admin/users", methods=["GET"])
@admin_required
def api_admin_list_users():
    users = fetch_all_users()
    summary = {
        "total": len(users),
        "students": sum(1 for u in users if u["role"] == "student"),
        "staff": sum(1 for u in users if u["role"] in ("registrar", "admin")),
        "google": sum(1 for u in users if u["auth_provider"] == "google"),
    }
    return jsonify({"users": users, "summary": summary})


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
