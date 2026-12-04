"""
app.py
Flask Application Logic & REST API for EnrollEase:
Student Enrollment and Registrar Queue Management System.
"""

import csv
import functools
import io
import os
import random
import threading
import time
import uuid
from datetime import datetime
from typing import Any, Dict, List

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
    get_next_arrival_seq,
    get_user_by_email,
    get_user_by_google_sub,
    get_user_by_id,
    init_db,
    insert_transaction,
    link_google_sub,
    seed_default_accounts,
    update_transaction_status,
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

# Google OAuth 2.0 Credentials (read from environment variables)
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

VALID_STATUSES = {"Waiting", "Currently Being Served", "Completed", "Cancelled"}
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
    """Initialize SQLite tables, default staff/admin accounts, and load real records."""
    os.makedirs(UPLOAD_FOLDER, exist_ok=True)
    init_db()
    seed_default_accounts()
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


@app.route("/auth/staff-login", methods=["POST"])
def auth_staff_login():
    """In-system login endpoint for Admin and Registrar Staff."""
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
    """Public registration creates Student accounts only (Student ID is optional)."""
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
# QUEUE & TRANSACTION ROUTES (PUBLIC KIOSK + MONITOR, STAFF CONTROLS PROTECTED)
# ==============================================================================
def _create_new_request(
    student_id: str,
    student_name: str,
    transaction_type: str,
    priority_level: int,
    notes: str,
) -> Dict[str, Any]:
    seq = get_next_arrival_seq()
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    queue_number = f"Q-{seq:04d}"
    reference_number = f"REF-{datetime.now().strftime('%Y%m%d')}-{seq:04d}"

    while hash_by_ref.contains(reference_number):
        seq += 1
        queue_number = f"Q-{seq:04d}"
        reference_number = f"REF-{datetime.now().strftime('%Y%m%d')}-{seq:04d}"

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
    }
    key_func = valid_sort_keys.get(sort_by, valid_sort_keys["arrival_seq"])
    reverse = order.lower() == "desc"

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

    return jsonify(
        {
            "currently_serving": currently_serving,
            "priority_waiting": priority_waiting,
            "fifo_waiting": fifo_waiting,
            "transactions": sorted_records,
            "stats": counts,
            "by_type": by_type,
            "service_breakdown": by_type,
            "dsa_metrics": dsa_metrics,
            "dsa_visual": dsa_visual,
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
    student_id = str(data.get("student_id", "")).strip()
    student_name = str(data.get("student_name", "")).strip()
    transaction_type = str(data.get("transaction_type", "")).strip()
    notes = str(data.get("notes", "")).strip()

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

    with state_lock:
        record = _create_new_request(
            student_id=student_id or "N/A",
            student_name=student_name,
            transaction_type=transaction_type,
            priority_level=priority_level,
            notes=notes,
        )
        position_info = _compute_queue_position(record)

    queue_used = (
        "Priority Queue (Binary Min-Heap)"
        if priority_level in (1, 2)
        else "Regular Lane (FIFO Queue)"
    )
    return (
        jsonify(
            {
                "message": "Queue number generated successfully.",
                "record": record,
                "routed_to": queue_used,
                "position": position_info,
            }
        ),
        201,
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

    return jsonify({"message": f"Updated {record['queue_number']} to {new_status}.", "record": record})


@app.route("/api/search", methods=["GET"])
@login_required
def api_search():
    query = request.args.get("q", "").strip().upper()
    method = request.args.get("method", "hash").strip().lower()

    if not query:
        return jsonify({"error": "Please enter a Student ID, Queue Number, or Reference Number."}), 400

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
            item = dict(rec)
            item.update(_compute_queue_position(rec))
            enriched_results.append(item)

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
            "Service Type",
            "Priority",
            "Status",
            "Window",
            "Notes",
            "Created At",
            "Updated At",
        ]
    )
    for r in records:
        writer.writerow(
            [
                r["queue_number"],
                r["reference_number"],
                r["student_id"],
                r["student_name"],
                r["transaction_type"],
                r["priority_label"],
                r["status"],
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