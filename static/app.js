/* app.js - Frontend Controller for EnrollEase */

window.addEventListener("load", () => {
  const splash = document.getElementById("splash-screen");
  if (splash) {
    setTimeout(() => splash.classList.add("splash-hide"), 1050);
  }
});

function navigateWithFade(url) {
  document.body.classList.add("page-leaving");
  setTimeout(() => { window.location.href = url; }, 280);
}

// Click Ripple Animation
document.addEventListener("pointerdown", (e) => {
  const target = e.target.closest(".btn, .tab-btn, .btn-logout");
  if (!target || target.disabled) return;
  const rect = target.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height);
  const wave = document.createElement("span");
  wave.className = "ripple-wave";
  wave.style.width = `${size}px`;
  wave.style.height = `${size}px`;
  wave.style.left = `${e.clientX - rect.left - size / 2}px`;
  wave.style.top = `${e.clientY - rect.top - size / 2}px`;
  target.appendChild(wave);
  setTimeout(() => wave.remove(), 580);
});

const logoutBtn = document.querySelector(".btn-logout");
if (logoutBtn) {
  logoutBtn.addEventListener("click", (e) => {
    e.preventDefault();
    navigateWithFade(logoutBtn.getAttribute("href"));
  });
}

function escapeHtml(text) {
  if (text === null || text === undefined) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function safeJson(res) {
  try { return await res.json(); } catch { return {}; }
}

let toastTimer = null;
function showToast(message, isError = false) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.className = isError ? "toast error show" : "toast show";
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3500);
}

function statusPill(status) {
  if (status === "Waiting") return `<span class="pill pill-blue">Waiting</span>`;
  if (status === "Currently Being Served") return `<span class="pill pill-amber">Currently Being Served</span>`;
  if (status === "Completed") return `<span class="pill pill-green">Completed</span>`;
  return `<span class="pill pill-red">Cancelled</span>`;
}

function priorityPill(level) {
  const lvl = Number(level);
  if (lvl === 1) return `<span class="pill pill-red">P1: PWD/Senior/Pregnant</span>`;
  if (lvl === 2) return `<span class="pill pill-amber">P2: Graduating/Urgent</span>`;
  return `<span class="pill pill-blue">P3: Regular (FIFO)</span>`;
}

// =========================================================================
// IN-SYSTEM ADMIN / STAFF LOGIN MODAL
// =========================================================================
function openStaffLoginModal() {
  const modal = document.getElementById("staff-login-modal");
  const errBox = document.getElementById("staff-login-error");
  if (errBox) {
    errBox.textContent = "";
    errBox.classList.add("hidden");
  }
  if (modal) {
    modal.classList.remove("hidden");
    modal.style.display = "flex";
  }
}

function closeStaffLoginModal() {
  const modal = document.getElementById("staff-login-modal");
  if (modal) {
    modal.classList.add("hidden");
    modal.style.display = "none";
  }
}

const openStaffBtn = document.getElementById("open-staff-login-btn");
if (openStaffBtn) openStaffBtn.addEventListener("click", openStaffLoginModal);

const closeStaffBtn = document.getElementById("close-staff-login-btn");
if (closeStaffBtn) closeStaffBtn.addEventListener("click", closeStaffLoginModal);

const toggleStaffCodeBtn = document.getElementById("toggle-staff-code-btn");
const staffAccessCodeInput = document.getElementById("staff-access-code");
if (toggleStaffCodeBtn && staffAccessCodeInput) {
  toggleStaffCodeBtn.addEventListener("click", () => {
    const isHidden = staffAccessCodeInput.type === "password";
    staffAccessCodeInput.type = isHidden ? "text" : "password";
    toggleStaffCodeBtn.textContent = isHidden ? "Hide" : "Show";
  });
}

const staffLoginForm = document.getElementById("staff-login-form");
if (staffLoginForm) {
  staffLoginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("staff-login-error");
    const accessCode = document.getElementById("staff-access-code")?.value.trim() || "";
    const email = document.getElementById("staff-login-email")?.value.trim() || "";
    const password = document.getElementById("staff-login-password")?.value || "";

    if (errBox) {
      errBox.textContent = "";
      errBox.classList.add("hidden");
    }

    if (!accessCode && (!email || !password)) {
      if (errBox) {
        errBox.textContent = "Please enter an access code OR staff email and password.";
        errBox.classList.remove("hidden");
      }
      return;
    }

    try {
      const res = await fetch("/auth/staff-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ access_code: accessCode, email, password }),
      });
      const data = await safeJson(res);
      if (!res.ok) {
        if (errBox) {
          errBox.textContent = data.error || "Staff login failed.";
          errBox.classList.remove("hidden");
        }
        return;
      }
      navigateWithFade(data.redirect || "/");
    } catch {
      if (errBox) {
        errBox.textContent = "Network error while signing in.";
        errBox.classList.remove("hidden");
      }
    }
  });
}

// =========================================================================
// STRICT VALIDATORS (NO NUMBERS IN NAMES + OPTIONAL STUDENT ID)
// =========================================================================
function setFieldError(inputId, errId, msg) {
  const input = document.getElementById(inputId);
  const errEl = document.getElementById(errId);
  if (input) {
    input.classList.remove("input-invalid");
    if (msg) {
      void input.offsetWidth;
      input.classList.add("input-invalid");
    }
  }
  if (errEl) errEl.textContent = msg || "";
  return !msg;
}

function validateHumanName(val, label = "Name") {
  const s = String(val || "").trim();
  if (s.length < 3) return `${label} must be at least 3 characters.`;
  if (/\d/.test(s)) return `${label} must NOT contain numbers (0-9).`;
  if (!/^[A-Za-zÀ-ÿÑñ\s.,'-]+$/.test(s)) return `${label} can only contain letters, spaces, commas, periods, and hyphens.`;
  if ((s.match(/[A-Za-zÀ-ÿÑñ]/g) || []).length < 2) return `Please enter a valid ${label.toLowerCase()}.`;
  return "";
}

function validateStudentId(val, isRequired = false) {
  const s = String(val || "").trim();
  if (!s) return isRequired ? "Student ID is required." : "";
  if (s.length < 4 || s.length > 20) return "Student ID must be 4–20 characters (e.g., 2025-00410).";
  if (!/^[A-Za-z0-9-]+$/.test(s)) return "Only letters, numbers, and hyphens (-) are allowed.";
  if ((s.match(/\d/g) || []).length < 4) return "Student ID must include at least 4 digits (e.g., 2025-00410).";
  return "";
}

function validatePhMobile(val) {
  const cleaned = String(val || "").replace(/[\s-]/g, "");
  if (!cleaned) return "Mobile number is required.";
  if (!/^(09\d{9}|\+639\d{9})$/.test(cleaned)) return "Enter a valid 11-digit PH mobile number (e.g., 09171234567).";
  return "";
}

function validateEmail(val) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(val || "").trim()) ? "" : "Please enter a valid email address.";
}

function isStudentIdRequired() {
  return false;
}

function updateStudentIdRequirement() {
  const label = document.getElementById("student_id_label");
  const input = document.getElementById("student_id");
  if (label) label.textContent = "Student ID (Optional)";
  if (input) input.placeholder = "Optional (e.g., 2025-00410)";
}

function toggleConcernBox() {
  const concernEl = document.getElementById("concern_option");
  const notesLabel = document.getElementById("notes_label");
  const notesEl = document.getElementById("notes");
  if (!concernEl || !notesLabel || !notesEl) return;

  const hasConcern = concernEl.value !== "None";
  notesLabel.textContent = hasConcern
    ? `Describe Your Concern (${concernEl.value}) *`
    : "Additional Details (Optional)";
  notesEl.placeholder = hasConcern
    ? "Please explain your concern clearly (min. 5 characters)..."
    : "Specify document details or concern...";
  if (!hasConcern) setFieldError("notes", "err-notes", "");
}

const studentNameInput = document.getElementById("student_name");
if (studentNameInput) {
  studentNameInput.addEventListener("input", () => {
    setFieldError(
      "student_name",
      "err-student_name",
      /\d/.test(studentNameInput.value) ? "Full name must NOT contain numbers (0-9)." : ""
    );
  });
}

const guardianInput = document.getElementById("cmdi_guardian");
if (guardianInput) {
  guardianInput.addEventListener("input", () => {
    setFieldError(
      "cmdi_guardian",
      "err-cmdi_guardian",
      /\d/.test(guardianInput.value) ? "Guardian name must NOT contain numbers (0-9)." : ""
    );
  });
}

const mobileInput = document.getElementById("cmdi_mobile");
if (mobileInput) {
  mobileInput.addEventListener("input", () => {
    setFieldError(
      "cmdi_mobile",
      "err-cmdi_mobile",
      /[A-Za-z]/.test(mobileInput.value) ? "Mobile number must not contain letters." : ""
    );
  });
}

[
  ["student_id", "err-student_id"],
  ["cmdi_campus", "err-cmdi_campus"],
  ["cmdi_prev_program", "err-cmdi_prev_program"],
  ["cmdi_program", "err-cmdi_program"],
  ["cmdi_year_level", "err-cmdi_year_level"],
  ["cmdi_doc_photo", "err-cmdi_doc_photo"],
  ["notes", "err-notes"],
].forEach(([inId, errId]) => {
  const el = document.getElementById(inId);
  if (el) {
    el.addEventListener("input", () => setFieldError(inId, errId, ""));
    el.addEventListener("change", () => setFieldError(inId, errId, ""));
  }
});

const concernSelect = document.getElementById("concern_option");
if (concernSelect) {
  concernSelect.addEventListener("change", toggleConcernBox);
  toggleConcernBox();
}

// =========================================================================
// STRUCTURED NOTES PARSER & CHECK INFO MODAL
// =========================================================================
const recordsCacheByRef = new Map();

function parseEnrollmentNotes(notesStr) {
  const raw = String(notesStr || "").trim();
  const parsed = {
    isStructured: false,
    campus: "",
    studentType: "",
    course: "",
    yearLevel: "",
    scholar: "",
    contact: "",
    docs: [],
    missingDocs: [],
    concern: "",
    docLabel: "",
    photoUrl: "",
    extraNotes: "",
    raw,
  };

  if (!raw) return parsed;

  if (raw.includes(" || ")) {
    parsed.isStructured = true;
    raw.split(" || ").forEach((part) => {
      const idx = part.indexOf(": ");
      if (idx === -1) return;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 2).trim();
      if (key === "Campus") parsed.campus = val;
      else if (key === "Type") parsed.studentType = val;
      else if (key === "Course") parsed.course = val;
      else if (key === "Level") parsed.yearLevel = val;
      else if (key === "Scholar") parsed.scholar = val;
      else if (key === "Contact") parsed.contact = val;
      else if (key === "Docs") parsed.docs = val.split(";").map((s) => s.trim()).filter(Boolean);
      else if (key === "MissingDocs") parsed.missingDocs = val.split(";").map((s) => s.trim()).filter(Boolean);
      else if (key === "Concern") parsed.concern = val;
      else if (key === "DocLabel") parsed.docLabel = val;
      else if (key === "Photo") parsed.photoUrl = val;
      else if (key === "Notes") parsed.extraNotes = val;
    });
    return parsed;
  }

  const courseMatch = raw.match(/\|\s*([A-Z0-9\-\>\s:]+)\s*\(([^)]+)\)/i);
  if (courseMatch) {
    parsed.course = courseMatch[1].trim();
    parsed.yearLevel = courseMatch[2].trim();
  }
  return parsed;
}

function ensureCheckInfoModal() {
  let modal = document.getElementById("check-info-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "check-info-modal";
    modal.className = "modal-backdrop hidden";
    modal.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <div>
            <h2 id="check-info-title">Student Transaction &amp; Enrollment Info</h2>
            <p class="subtext" id="check-info-subtitle">Detailed verification record</p>
          </div>
          <button type="button" id="close-check-info-btn" class="btn btn-secondary btn-sm">✕ Close</button>
        </div>
        <div id="check-info-body" class="modal-body"></div>
      </div>`;
    document.body.appendChild(modal);
  }
  return modal;
}

function openCheckInfoModal(refNumber) {
  const modal = ensureCheckInfoModal();
  const body = document.getElementById("check-info-body");
  const subtitle = document.getElementById("check-info-subtitle");
  if (!modal || !body) return;

  let r = recordsCacheByRef.get(refNumber);
  if (!r && latestQueueState && Array.isArray(latestQueueState.transactions)) {
    r = latestQueueState.transactions.find((item) => item.reference_number === refNumber);
  }
  if (!r) {
    showToast("Record details not found. Please refresh the page.", true);
    return;
  }

  if (subtitle) subtitle.textContent = `${r.queue_number} • Reference: ${r.reference_number}`;

  const info = parseEnrollmentNotes(r.notes);
  const canAct = r.status === "Waiting" || r.status === "Currently Being Served";

  let enrollmentHtml = "";
  if (info.isStructured) {
    enrollmentHtml = `
      ${
        info.concern
          ? `<div class="info-section-box mt-12" style="border-color: #fcd34d; background: var(--amber-bg);">
               <h4 style="color: #92400e;">💬 Student Concern Reported</h4>
               <p class="mt-4"><strong>${escapeHtml(info.concern)}</strong></p>
               ${info.extraNotes ? `<p class="mt-4">${escapeHtml(info.extraNotes)}</p>` : ""}
             </div>`
          : ""
      }

      ${
        info.campus || info.course
          ? `<div class="info-section-box mt-12">
               <h4>CMDI Enrollment &amp; Course Information</h4>
               <div class="info-kv-grid mt-12">
                 <div class="info-kv"><span>CMDI Campus</span><strong>${escapeHtml(info.campus || "—")}</strong></div>
                 <div class="info-kv"><span>Student Type</span><strong>${escapeHtml(info.studentType || "—")}</strong></div>
                 <div class="info-kv"><span>Course / Program</span><strong>${escapeHtml(info.course || "—")}</strong></div>
                 <div class="info-kv"><span>Year / Grade Level</span><strong>${escapeHtml(info.yearLevel || "—")}</strong></div>
                 <div class="info-kv"><span>Contact &amp; Guardian</span><strong>${escapeHtml(info.contact || "—")}</strong></div>
                 <div class="info-kv"><span>Scholar / Voucher</span><strong>${escapeHtml(info.scholar || "No")}</strong></div>
               </div>
               ${
                 info.docs.length > 0
                   ? `<div class="mt-12"><div class="info-sublabel">Ready / Checked Requirements:</div><div class="doc-tags-wrap">${info.docs.map((d) => `<span class="doc-tag">✓ ${escapeHtml(d)}</span>`).join("")}</div></div>`
                   : ""
               }
               ${
                 info.missingDocs.length > 0
                   ? `<div class="mt-12"><div class="info-sublabel" style="color: var(--red);">Missing / Kulang Requirements (To Follow):</div><div class="doc-tags-wrap">${info.missingDocs.map((d) => `<span class="doc-tag-missing">⚠ Kulang: ${escapeHtml(d)}</span>`).join("")}</div></div>`
                   : ""
               }
               ${
                 !info.concern && info.extraNotes
                   ? `<div class="mt-12"><div class="info-sublabel">Additional Student Notes:</div><p>${escapeHtml(info.extraNotes)}</p></div>`
                   : ""
               }
             </div>`
          : ""
      }

      ${
        info.photoUrl
          ? `<div class="info-section-box mt-12">
               <h4>Uploaded Requirement Photo ${info.docLabel ? `(${escapeHtml(info.docLabel)})` : ""}</h4>
               <div class="modal-photo-wrap mt-12">
                 <img src="${escapeHtml(info.photoUrl)}" alt="Uploaded Requirement Document" class="modal-doc-img" />
                 <div class="mt-12"><a href="${escapeHtml(info.photoUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Open Full Size Image</a></div>
               </div>
             </div>`
          : ""
      }`;
  } else {
    enrollmentHtml = `
      <div class="info-section-box mt-12">
        <h4>Transaction Notes / Details</h4>
        <p class="mt-12">${r.notes ? escapeHtml(r.notes) : `<span class="subtext">No additional details provided.</span>`}</p>
      </div>`;
  }

  body.innerHTML = `
    <div class="info-section-box">
      <div class="info-kv-grid">
        <div class="info-kv"><span>Queue Number</span><strong>${escapeHtml(r.queue_number)}</strong></div>
        <div class="info-kv"><span>Reference Code</span><code>${escapeHtml(r.reference_number)}</code></div>
        <div class="info-kv"><span>Student Name</span><strong>${escapeHtml(r.student_name)}</strong></div>
        <div class="info-kv"><span>Student ID</span><strong>${escapeHtml(r.student_id)}</strong></div>
        <div class="info-kv"><span>Service Type</span><strong>${escapeHtml(r.transaction_type)}</strong></div>
        <div class="info-kv"><span>Counter Window</span><strong>${escapeHtml(r.window_name || "Not Assigned")}</strong></div>
        <div class="info-kv"><span>Priority Lane</span><div>${priorityPill(r.priority_level)}</div></div>
        <div class="info-kv"><span>Current Status</span><div>${statusPill(r.status)}</div></div>
        <div class="info-kv"><span>Submitted At</span><strong>${escapeHtml(r.created_at)}</strong></div>
        <div class="info-kv"><span>Last Updated</span><strong>${escapeHtml(r.updated_at || r.created_at)}</strong></div>
      </div>
    </div>
    ${enrollmentHtml}
    ${
      canAct
        ? `<div class="btn-group mt-16">
             <button type="button" class="btn btn-success js-modal-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Completed">Mark Completed</button>
             <button type="button" class="btn btn-danger js-modal-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Cancelled">Cancel Request</button>
           </div>`
        : ""
    }
  `;

  modal.classList.remove("hidden");
  modal.style.display = "flex";
}

function closeCheckInfoModal() {
  const modal = document.getElementById("check-info-modal");
  if (modal) {
    modal.classList.add("hidden");
    modal.style.display = "none";
  }
}

document.addEventListener("click", (e) => {
  if (e.target.id === "close-check-info-btn" || e.target.id === "check-info-modal") {
    closeCheckInfoModal();
  }
  if (e.target.id === "staff-login-modal") {
    closeStaffLoginModal();
  }
});

// =========================================================================
// VOICE ANNOUNCEMENT CONTROLLER
// =========================================================================
let voiceEnabled = true;
let initialServingSynced = false;
const announcedServingKeys = new Set();

const voiceToggleBtn = document.getElementById("voice-toggle-btn");
if (voiceToggleBtn) {
  voiceToggleBtn.addEventListener("click", () => {
    voiceEnabled = !voiceEnabled;
    voiceToggleBtn.textContent = voiceEnabled ? "Voice Sound: ON" : "Voice Sound: OFF";
    if (!voiceEnabled && "speechSynthesis" in window) window.speechSynthesis.cancel();
    showToast(voiceEnabled ? "Voice announcements enabled." : "Voice announcements muted.");
  });
}

function speakServingTicket(record) {
  if (!voiceEnabled || !("speechSynthesis" in window) || !record) return;
  try {
    const windowText = record.window_name ? ` Please proceed to ${record.window_name}.` : " Please proceed to the counter.";
    const queueSpoken = String(record.queue_number || "").replace("-", " ");
    const utterance = new SpeechSynthesisUtterance(
      `Now serving queue number ${queueSpoken}, ${record.student_name}.${windowText}`
    );
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
  } catch {}
}

function syncServingAnnouncements(currentlyServing = []) {
  const currentKeys = new Set(currentlyServing.map((r) => `${r.reference_number}|${r.window_name || ""}`));
  if (!initialServingSynced) {
    currentKeys.forEach((k) => announcedServingKeys.add(k));
    initialServingSynced = true;
    return;
  }
  currentlyServing.forEach((r) => {
    const key = `${r.reference_number}|${r.window_name || ""}`;
    if (!announcedServingKeys.has(key)) {
      announcedServingKeys.add(key);
      speakServingTicket(r);
    }
  });
  Array.from(announcedServingKeys).forEach((k) => {
    if (!currentKeys.has(k)) announcedServingKeys.delete(k);
  });
}

// =========================================================================
// TAB SWITCHING & MAIN STATE LOADER
// =========================================================================
let tabSwitchTimer = null;
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.classList.contains("active")) return;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    const currentPanel = document.querySelector(".tab-panel.active");
    const targetTab = btn.dataset.tab;
    const nextPanel = document.getElementById(`tab-${targetTab}`);

    if (tabSwitchTimer) clearTimeout(tabSwitchTimer);
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("fading-out"));

    const afterSwitch = () => (targetTab === "admin" ? loadAdminUsers() : loadState());

    if (currentPanel && currentPanel !== nextPanel) {
      currentPanel.classList.remove("active");
      currentPanel.classList.add("fading-out");
      tabSwitchTimer = setTimeout(() => {
        currentPanel.classList.remove("fading-out");
        if (nextPanel) nextPanel.classList.add("active");
        afterSwitch();
      }, 180);
    } else if (nextPanel) {
      nextPanel.classList.add("active");
      afterSwitch();
    }
  });
});

let latestQueueState = null;

async function loadState() {
  const sortByEl = document.getElementById("sort-by");
  const sortOrderEl = document.getElementById("sort-order");
  const filterStatusEl = document.getElementById("filter-status");
  const filterTypeEl = document.getElementById("filter-type");

  const params = new URLSearchParams({
    sort_by: sortByEl ? sortByEl.value : "arrival_seq",
    order: sortOrderEl ? sortOrderEl.value : "desc",
    status: filterStatusEl ? filterStatusEl.value : "ALL",
    transaction_type: filterTypeEl ? filterTypeEl.value : "ALL",
  });

  try {
    const res = await fetch(`/api/state?${params.toString()}`);
    if (res.status === 401) { navigateWithFade("/login"); return; }
    if (!res.ok) return;

    const data = await safeJson(res);
    latestQueueState = data;

    [
      ...(data.transactions || []),
      ...(data.currently_serving || []),
      ...(data.priority_waiting || []),
      ...(data.fifo_waiting || []),
    ].forEach((r) => {
      if (r && r.reference_number) recordsCacheByRef.set(r.reference_number, r);
    });

    syncServingAnnouncements(data.currently_serving || []);
    renderMonitor(data);
    renderRegistrar(data);
    renderServiceBreakdown(data);
    renderDsaMetrics(data.dsa_metrics, data);
  } catch (err) {
    console.error("Failed to fetch state:", err);
  }
}

function renderMonitor(data) {
  const servingEl = document.getElementById("now-serving-grid");
  if (!servingEl) return;

  const currentlyServing = data.currently_serving || [];
  const priorityWaiting = data.priority_waiting || [];
  const fifoWaiting = data.fifo_waiting || [];

  servingEl.innerHTML =
    currentlyServing.length === 0
      ? `<div class="empty-cell">No student currently at the counter. Waiting for registrar to call next...</div>`
      : currentlyServing
          .map(
            (r) => `
      <div class="serving-item">
        <div class="serving-q">${escapeHtml(r.queue_number)}</div>
        <strong>${escapeHtml(r.student_name)}${r.student_id && r.student_id !== "N/A" ? ` (${escapeHtml(r.student_id)})` : ""}</strong>
        <span>${escapeHtml(r.transaction_type)}</span>
        <div class="btn-group">
          ${r.window_name ? `<span class="pill pill-green">${escapeHtml(r.window_name)}</span>` : ""}
          ${priorityPill(r.priority_level)}
        </div>
      </div>`
          )
          .join("");

  const prioEl = document.getElementById("monitor-priority-list");
  if (prioEl) {
    prioEl.innerHTML =
      priorityWaiting.length === 0
        ? `<div class="empty-cell">No waiting priority requests.</div>`
        : priorityWaiting
            .map(
              (r) => `
        <div class="queue-item">
          <div><strong>${escapeHtml(r.queue_number)}</strong> — ${escapeHtml(r.student_name)}<div class="subtext">${escapeHtml(r.transaction_type)}</div></div>
          ${priorityPill(r.priority_level)}
        </div>`
            )
            .join("");
  }

  const fifoEl = document.getElementById("monitor-fifo-list");
  if (fifoEl) {
    fifoEl.innerHTML =
      fifoWaiting.length === 0
        ? `<div class="empty-cell">No waiting regular requests.</div>`
        : fifoWaiting
            .map(
              (r, idx) => `
        <div class="queue-item">
          <div><strong>#${idx + 1} • ${escapeHtml(r.queue_number)}</strong> — ${escapeHtml(r.student_name)}<div class="subtext">${escapeHtml(r.transaction_type)}</div></div>
          <span class="pill pill-blue">Waiting</span>
        </div>`
            )
            .join("");
  }
}

function renderRegistrar(data) {
  const totalEl = document.getElementById("stat-total");
  if (!totalEl) return;

  const stats = data.stats || {};
  totalEl.textContent = stats.total ?? 0;
  document.getElementById("stat-waiting").textContent = stats.waiting ?? 0;
  document.getElementById("stat-serving").textContent = stats.serving ?? 0;
  document.getElementById("stat-completed").textContent = stats.completed ?? 0;
  document.getElementById("stat-cancelled").textContent = stats.cancelled ?? 0;

  const regServing = document.getElementById("registrar-serving-list");
  const currentlyServing = data.currently_serving || [];
  if (regServing) {
    regServing.innerHTML =
      currentlyServing.length === 0
        ? `<div class="empty-cell">No active student at counter. Click "Call Next Student" to serve the next request.</div>`
        : currentlyServing
            .map((r) => {
              const info = parseEnrollmentNotes(r.notes);
              return `
          <div class="serving-item">
            <div class="serving-q">${escapeHtml(r.queue_number)}</div>
            <strong>${escapeHtml(r.student_name)} (${escapeHtml(r.student_id)})</strong>
            <span>${escapeHtml(r.transaction_type)}${info.course ? ` • <strong>${escapeHtml(info.course)}</strong>` : ""}</span>
            ${info.missingDocs.length > 0 ? `<div><span class="pill pill-red">⚠ May Kulang (${info.missingDocs.length})</span></div>` : ""}
            ${info.concern ? `<div><span class="pill pill-amber">💬 May Concern</span></div>` : ""}
            ${r.window_name ? `<div><span class="pill pill-green">${escapeHtml(r.window_name)}</span></div>` : ""}
            <small>Ref: ${escapeHtml(r.reference_number)}</small>
            <div class="btn-group mt-12">
              <button type="button" class="btn btn-outline btn-sm js-check-info-btn" data-ref="${escapeHtml(r.reference_number)}">Check Info</button>
              <button type="button" class="btn btn-success btn-sm js-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Completed">Mark Completed</button>
              <button type="button" class="btn btn-danger btn-sm js-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Cancelled">Cancel</button>
            </div>
          </div>`;
            })
            .join("");
  }

  const tbody = document.getElementById("transactions-tbody");
  if (!tbody) return;

  const transactions = data.transactions || [];
  if (transactions.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No transaction records found.</td></tr>`;
    return;
  }

  tbody.innerHTML = transactions
    .map((r) => {
      const info = parseEnrollmentNotes(r.notes);
      const badges = [];
      if (info.course) badges.push(`<span class="pill pill-blue">${escapeHtml(info.course)}</span>`);
      if (info.photoUrl) badges.push(`<span class="pill pill-green">📷 Photo</span>`);
      if (info.missingDocs.length > 0) badges.push(`<span class="pill pill-red">⚠ May Kulang</span>`);
      if (info.concern) badges.push(`<span class="pill pill-amber">💬 Concern</span>`);
      const courseTag = badges.length ? `<div class="mt-4 btn-group">${badges.join("")}</div>` : "";

      let statusActions = "";
      if (r.status === "Waiting" || r.status === "Currently Being Served") {
        statusActions = `
          <button type="button" class="btn btn-success btn-sm js-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Completed">Complete</button>
          <button type="button" class="btn btn-danger btn-sm js-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Cancelled">Cancel</button>
        `;
      }

      return `
        <tr>
          <td><strong>${escapeHtml(r.queue_number)}</strong></td>
          <td><code>${escapeHtml(r.reference_number)}</code></td>
          <td><strong>${escapeHtml(r.student_name)}</strong><br/><small class="subtext">${escapeHtml(r.student_id)}</small></td>
          <td><strong>${escapeHtml(r.transaction_type)}</strong>${courseTag}</td>
          <td>${priorityPill(r.priority_level)}</td>
          <td>${statusPill(r.status)}</td>
          <td>${r.window_name ? `<span class="pill pill-green">${escapeHtml(r.window_name)}</span>` : `<span class="subtext">—</span>`}</td>
          <td>${escapeHtml(r.created_at)}</td>
          <td>
            <div class="btn-group">
              <button type="button" class="btn btn-outline btn-sm js-check-info-btn" data-ref="${escapeHtml(r.reference_number)}">Check Info</button>
              ${statusActions}
            </div>
          </td>
        </tr>`;
    })
    .join("");
}

function renderServiceBreakdown(data) {
  const container = document.getElementById("service-breakdown");
  if (!container) return;

  let counts = {};
  if (data.service_breakdown && typeof data.service_breakdown === "object" && !Array.isArray(data.service_breakdown)) {
    counts = data.service_breakdown;
  } else if (Array.isArray(data.service_breakdown)) {
    data.service_breakdown.forEach((item) => {
      counts[item.transaction_type || item.label || "Other"] = Number(item.count || 0);
    });
  } else {
    (data.transactions || []).forEach((r) => {
      const t = r.transaction_type || "Other";
      counts[t] = (counts[t] || 0) + 1;
    });
  }

  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, c]) => sum + c, 0);
  if (entries.length === 0 || total === 0) {
    container.innerHTML = `<div class="empty-cell">No service data recorded yet.</div>`;
    return;
  }

  container.innerHTML = entries
    .map(([service, count]) => {
      const pct = Math.round((count / total) * 100);
      return `
        <div class="breakdown-row">
          <div class="breakdown-head"><span>${escapeHtml(service)}</span><span>${count} (${pct}%)</span></div>
          <div class="breakdown-track"><div class="breakdown-fill" style="width: ${pct}%"></div></div>
        </div>`;
    })
    .join("");
}

function renderDsaMetrics(metrics, data = {}) {
  const fifoEl = document.getElementById("dsa-fifo-size");
  if (!fifoEl || !metrics) return;

  fifoEl.textContent = metrics.fifo_size ?? 0;
  document.getElementById("dsa-heap-size").textContent = metrics.heap_size ?? 0;
  document.getElementById("dsa-hash-entries").textContent = metrics.hash_entries ?? 0;
  document.getElementById("dsa-hash-load").textContent = `${metrics.hash_capacity ?? 0} (${metrics.hash_load_factor ?? 0})`;

  const heapBox = document.getElementById("visual-heap");
  if (heapBox) {
    const heapItems = metrics.heap_preview || data.priority_waiting || [];
    heapBox.innerHTML =
      heapItems.length === 0
        ? `<span class="subtext">Heap is currently empty.</span>`
        : heapItems
            .slice(0, 12)
            .map((item, idx) => {
              const q = typeof item === "string" ? item : item.queue_number;
              const p = typeof item === "object" && item.priority_level ? ` (P${item.priority_level})` : "";
              const rootCls = idx === 0 ? " root-node" : "";
              const arrow = idx < Math.min(heapItems.length, 12) - 1 ? `<span class="node-arrow">→</span>` : "";
              return `<span class="node-chip${rootCls}">${escapeHtml(q)}${escapeHtml(p)}</span>${arrow}`;
            })
            .join("");
  }

  const fifoBox = document.getElementById("visual-fifo");
  if (fifoBox) {
    const fifoItems = metrics.fifo_preview || data.fifo_waiting || [];
    fifoBox.innerHTML =
      fifoItems.length === 0
        ? `<span class="subtext">FIFO Queue is currently empty.</span>`
        : fifoItems
            .slice(0, 12)
            .map((item, idx) => {
              const q = typeof item === "string" ? item : item.queue_number;
              const arrow = idx < Math.min(fifoItems.length, 12) - 1 ? `<span class="node-arrow">→</span>` : "";
              return `<span class="node-chip">${escapeHtml(q)}</span>${arrow}`;
            })
            .join("");
  }

  const hashBox = document.getElementById("visual-hash");
  if (hashBox) {
    const buckets = metrics.hash_buckets || metrics.bucket_snapshot || [];
    hashBox.innerHTML =
      buckets.length === 0
        ? `<span class="subtext">No indexed records in Hash Table yet.</span>`
        : buckets
            .map(
              (b) => `
          <div class="hash-bucket">
            <strong>Bucket #${escapeHtml(b.bucket_index)}</strong>
            <div class="subtext">${(b.keys || []).map((k) => `<code>${escapeHtml(k)}</code>`).join(" → ")}</div>
          </div>`
            )
            .join("");
  }
}

// =========================================================================
// CMDI ENROLLMENT, SHIFTING, MISSING DOCS, PHOTO UPLOAD & BARCODE
// =========================================================================
const CMDI_REQUIREMENTS = {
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
};

function isEnrollmentService(serviceName) {
  const s = String(serviceName || "").toLowerCase();
  return s.includes("enroll") || s.includes("shift") || s.includes("admission");
}

function generateSmartVerifyCode(record, programCode = "GEN") {
  const raw = `${record.reference_number || ""}|${record.queue_number || ""}|${record.student_id || ""}`;
  let hash = 5381;
  for (let i = 0; i < raw.length; i++) hash = ((hash << 5) + hash + raw.charCodeAt(i)) >>> 0;
  const hexTag = hash.toString(16).toUpperCase().padStart(6, "0").slice(0, 6);
  const cleanProg = String(programCode || "GEN").replace(/[^A-Z0-9]/gi, "").toUpperCase();
  return `CMDI-${cleanProg}-${record.queue_number}-${hexTag}`;
}

function buildBarcodeSvg(codeText) {
  const bars = [];
  let x = 4;
  for (let i = 0; i < codeText.length; i++) {
    const code = codeText.charCodeAt(i);
    const w1 = (code % 3) + 1;
    const gap = ((code >> 2) % 2) + 1;
    const w2 = ((code >> 4) % 2) + 1;
    bars.push(`<rect x="${x}" y="2" width="${w1}" height="32" fill="#0f172a"/>`);
    x += w1 + gap;
    bars.push(`<rect x="${x}" y="2" width="${w2}" height="32" fill="#0f172a"/>`);
    x += w2 + 2;
  }
  return `<svg width="${x + 4}" height="36" viewBox="0 0 ${x + 4} 36" aria-label="Verification Barcode">${bars.join("")}</svg>`;
}

function estimateSmartWaitMins(txType, priorityLevel) {
  const state = latestQueueState || {};
  const prioList = state.priority_waiting || [];
  const fifoList = state.fifo_waiting || [];
  const durationFor = (typeStr) => {
    const t = String(typeStr || "").toLowerCase();
    if (t.includes("shift") || t.includes("enroll")) return 8;
    if (t.includes("tor") || t.includes("transcript")) return 6;
    return 4;
  };
  let aheadMins = 0;
  if (Number(priorityLevel) <= 2) {
    prioList.filter((r) => Number(r.priority_level) <= Number(priorityLevel)).forEach((r) => { aheadMins += durationFor(r.transaction_type); });
  } else {
    prioList.forEach((r) => { aheadMins += durationFor(r.transaction_type); });
    fifoList.forEach((r) => { aheadMins += durationFor(r.transaction_type); });
  }
  return Math.max(3, Math.round(aheadMins / 2));
}

function updateMissingRequirementsSummary() {
  const summaryEl = document.getElementById("cmdi-missing-summary");
  const incompleteWrap = document.getElementById("cmdi-incomplete-wrap");
  const allowCb = document.getElementById("cmdi_allow_incomplete");
  const boxes = Array.from(document.querySelectorAll(".js-cmdi-req"));
  if (!summaryEl || boxes.length === 0) return;

  const checked = boxes.filter((b) => b.checked);
  const missing = boxes.filter((b) => !b.checked).map((b) => b.value);

  if (missing.length === 0) {
    summaryEl.className = "req-status-summary req-status-complete mt-12";
    summaryEl.innerHTML = `✓ Complete Requirements (${checked.length}/${boxes.length} ready).`;
    if (incompleteWrap) incompleteWrap.classList.add("hidden");
    if (allowCb) allowCb.checked = false;
  } else {
    summaryEl.className = "req-status-summary req-status-missing mt-12";
    summaryEl.innerHTML = `⚠ <strong>May Kulang (${checked.length}/${boxes.length} ready):</strong> ${escapeHtml(missing.join(", "))}`;
    if (incompleteWrap) incompleteWrap.classList.remove("hidden");
  }
}

function renderEnrollmentChecklist() {
  const typeEl = document.getElementById("cmdi_student_type");
  const box = document.getElementById("cmdi-checklist-box");
  const shifteeGroup = document.getElementById("shiftee-from-group");
  const progLabel = document.getElementById("cmdi_program_label");
  if (!typeEl || !box) return;

  const isShiftee = typeEl.value === "Shiftee";
  if (shifteeGroup) shifteeGroup.classList.toggle("hidden", !isShiftee);
  if (progLabel) {
    progLabel.textContent = isShiftee ? "Target / New Course (Shifting Into) *" : "Desired Program / Course / Strand *";
  }

  const list = CMDI_REQUIREMENTS[typeEl.value] || [];
  box.innerHTML = list
    .map(
      (req, i) => `
      <label class="checklist-item">
        <input type="checkbox" class="js-cmdi-req" value="${escapeHtml(req)}" id="req-${i}" />
        <span>${escapeHtml(req)}</span>
      </label>`
    )
    .join("");

  box.querySelectorAll(".js-cmdi-req").forEach((cb) => cb.addEventListener("change", updateMissingRequirementsSummary));
  updateMissingRequirementsSummary();
}

function toggleEnrollmentPanel() {
  const txTypeEl = document.getElementById("transaction_type");
  const panel = document.getElementById("enrollment-req-panel");
  if (!txTypeEl || !panel) return;

  if (isEnrollmentService(txTypeEl.value)) {
    panel.classList.remove("hidden");
    renderEnrollmentChecklist();
  } else {
    panel.classList.add("hidden");
  }
}

const txTypeSelect = document.getElementById("transaction_type");
if (txTypeSelect) {
  txTypeSelect.addEventListener("change", toggleEnrollmentPanel);
  toggleEnrollmentPanel();
}

const cmdiTypeSelect = document.getElementById("cmdi_student_type");
if (cmdiTypeSelect) {
  cmdiTypeSelect.addEventListener("change", () => {
    updateStudentIdRequirement();
    renderEnrollmentChecklist();
  });
  updateStudentIdRequirement();
}

const docPhotoInput = document.getElementById("cmdi_doc_photo");
if (docPhotoInput) {
  docPhotoInput.addEventListener("change", () => {
    const wrap = document.getElementById("cmdi-photo-preview-wrap");
    const img = document.getElementById("cmdi-photo-preview");
    const nameEl = document.getElementById("cmdi-photo-name");
    const file = docPhotoInput.files && docPhotoInput.files[0];

    if (!file || !wrap || !img) {
      if (wrap) wrap.classList.add("hidden");
      return;
    }
    if (!file.type.startsWith("image/")) {
      setFieldError("cmdi_doc_photo", "err-cmdi_doc_photo", "Only image files (JPG, PNG, WEBP) are allowed.");
      docPhotoInput.value = "";
      wrap.classList.add("hidden");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFieldError("cmdi_doc_photo", "err-cmdi_doc_photo", "Photo must be 5MB or smaller.");
      docPhotoInput.value = "";
      wrap.classList.add("hidden");
      return;
    }

    setFieldError("cmdi_doc_photo", "err-cmdi_doc_photo", "");
    const reader = new FileReader();
    reader.onload = (ev) => {
      img.src = ev.target.result;
      if (nameEl) nameEl.textContent = `${file.name} (${Math.round(file.size / 1024)} KB)`;
      wrap.classList.remove("hidden");
    };
    reader.readAsDataURL(file);
  });
}

const reqForm = document.getElementById("request-form");
if (reqForm) {
  reqForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const studentType = document.getElementById("cmdi_student_type")?.value || "Continuing";
    const rawSid = document.getElementById("student_id").value.trim().toUpperCase();
    const studentName = document.getElementById("student_name").value.trim();
    const txType = document.getElementById("transaction_type").value;
    const priorityLevel = Number(document.getElementById("priority_level").value);
    const concernVal = document.getElementById("concern_option")?.value || "None";
    const extraNotes = document.getElementById("notes").value.trim();
    const submitBtn = document.getElementById("submit-request-btn");

    const okSid = setFieldError("student_id", "err-student_id", validateStudentId(rawSid, false));
    const okName = setFieldError("student_name", "err-student_name", validateHumanName(studentName, "Full Name"));
    let okNotes = true;
    if (concernVal !== "None" && extraNotes.length < 5) {
      okNotes = setFieldError("notes", "err-notes", "Please describe your concern (at least 5 characters).");
    }

    if (!okSid || !okName || !okNotes) {
      showToast("Please fix the highlighted fields.", true);
      return;
    }

    const finalStudentId = rawSid || "N/A";
    let finalNotes = extraNotes;
    let programCodeForTicket = "REG";
    let uploadedPhotoUrl = "";
    let docLabel = "";

    if (isEnrollmentService(txType)) {
      const campus = document.getElementById("cmdi_campus")?.value || "";
      const prevProgram = document.getElementById("cmdi_prev_program")?.value || "";
      const program = document.getElementById("cmdi_program")?.value || "";
      const yearLevel = document.getElementById("cmdi_year_level")?.value || "";
      const mobile = document.getElementById("cmdi_mobile")?.value.trim() || "";
      const guardian = document.getElementById("cmdi_guardian")?.value.trim() || "";
      const isScholar = document.getElementById("cmdi_scholar")?.checked;
      const allowIncomplete = document.getElementById("cmdi_allow_incomplete")?.checked;
      docLabel = document.getElementById("cmdi_doc_type")?.value || "Required Document";
      const photoFile = document.getElementById("cmdi_doc_photo")?.files?.[0];

      const vCampus = setFieldError("cmdi_campus", "err-cmdi_campus", campus ? "" : "Please select a CMDI campus.");
      const vProg = setFieldError("cmdi_program", "err-cmdi_program", program ? "" : "Please select a CMDI course/strand.");
      const vYear = setFieldError("cmdi_year_level", "err-cmdi_year_level", yearLevel ? "" : "Please select year/grade level.");
      const vMob = setFieldError("cmdi_mobile", "err-cmdi_mobile", validatePhMobile(mobile));
      const vGuard = setFieldError("cmdi_guardian", "err-cmdi_guardian", validateHumanName(guardian, "Guardian Name"));

      let vPrev = true;
      if (studentType === "Shiftee") {
        if (!prevProgram) vPrev = setFieldError("cmdi_prev_program", "err-cmdi_prev_program", "Select your current course.");
        else if (prevProgram === program) vPrev = setFieldError("cmdi_prev_program", "err-cmdi_prev_program", "Current and target course cannot be the same.");
      }

      if (!vCampus || !vProg || !vYear || !vMob || !vGuard || !vPrev) {
        showToast("Please fix the highlighted enrollment fields.", true);
        return;
      }

      const allReqBoxes = Array.from(document.querySelectorAll(".js-cmdi-req"));
      const checkedReqs = allReqBoxes.filter((cb) => cb.checked).map((cb) => cb.value);
      const missingReqs = allReqBoxes.filter((cb) => !cb.checked).map((cb) => cb.value);

      if (missingReqs.length > 0 && !allowIncomplete) {
        showToast("May kulang ka pang requirements! I-check lahat o i-tick ang 'May Kulang / To Follow'.", true);
        return;
      }

      if (!photoFile) {
        setFieldError("cmdi_doc_photo", "err-cmdi_doc_photo", "Required: Upload a photo of your document (e.g., Birth Certificate).");
        showToast("Please upload a photo of your required document before queuing.", true);
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Uploading document photo...";
      }

      try {
        const formData = new FormData();
        formData.append("file", photoFile);
        const upRes = await fetch("/api/upload-doc", { method: "POST", body: formData });
        const upData = await safeJson(upRes);
        if (!upRes.ok || !upData.url) {
          showToast(upData.error || "Failed to upload document photo.", true);
          if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Get My Queue Number"; }
          return;
        }
        uploadedPhotoUrl = upData.url;
      } catch {
        showToast("Network error uploading document photo.", true);
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Get My Queue Number"; }
        return;
      }

      programCodeForTicket = program;
      const courseFlow = studentType === "Shiftee" ? `SHIFT: ${prevProgram} -> ${program}` : program;
      const parts = [
        `Campus: ${campus}`,
        `Type: ${studentType}`,
        `Course: ${courseFlow}`,
        `Level: ${yearLevel}`,
        `Scholar: ${isScholar ? "Yes (CARD Scholar / DepEd Voucher)" : "No"}`,
        `Contact: ${mobile} | Guardian: ${guardian}`,
        `Docs: ${checkedReqs.join("; ")}`,
      ];
      if (missingReqs.length > 0) parts.push(`MissingDocs: ${missingReqs.join("; ")}`);
      if (concernVal !== "None") parts.push(`Concern: ${concernVal}`);
      parts.push(`DocLabel: ${docLabel}`, `Photo: ${uploadedPhotoUrl}`);
      if (extraNotes) parts.push(`Notes: ${extraNotes}`);
      finalNotes = parts.join(" || ");
    } else if (concernVal !== "None") {
      const parts = [`Type: ${studentType}`, `Concern: ${concernVal}`];
      if (extraNotes) parts.push(`Notes: ${extraNotes}`);
      finalNotes = parts.join(" || ");
    }

    try {
      const res = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          student_id: finalStudentId,
          student_name: studentName,
          transaction_type: txType,
          priority_level: priorityLevel,
          notes: finalNotes,
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) {
        showToast(data.error || "Unable to submit request.", true);
        return;
      }

      const r = data.record;
      const smartWait = estimateSmartWaitMins(r.transaction_type, r.priority_level);
      const waitInfo =
        data.estimated_wait_text ||
        (data.estimated_wait_mins !== undefined ? `Estimated Wait: ~${data.estimated_wait_mins} mins` : `Estimated Wait: ~${smartWait} mins`);

      const verifyCode = generateSmartVerifyCode(r, programCodeForTicket);
      const parsed = parseEnrollmentNotes(r.notes);

      document.getElementById("ticket-preview").innerHTML = `
        <div class="ticket-card">
          <div class="ticket-q">${escapeHtml(r.queue_number)}</div>
          <div class="ticket-ref">Reference: <code>${escapeHtml(r.reference_number)}</code></div>
          ${statusPill(r.status)}
          <div><span class="wait-badge">${escapeHtml(waitInfo)}</span></div>
          <div><span class="ticket-verify-code">${escapeHtml(verifyCode)}</span></div>
          <div class="ticket-barcode">${buildBarcodeSvg(verifyCode)}</div>
          <div class="ticket-details">
            <div><strong>Student:</strong> ${escapeHtml(r.student_name)}${r.student_id && r.student_id !== "N/A" ? ` (${escapeHtml(r.student_id)})` : ""}</div>
            <div><strong>Service:</strong> ${escapeHtml(r.transaction_type)}</div>
            ${parsed.course ? `<div><strong>Course / Level:</strong> ${escapeHtml(parsed.course)} (${escapeHtml(parsed.yearLevel)})</div>` : ""}
            ${parsed.campus ? `<div><strong>Campus:</strong> ${escapeHtml(parsed.campus)}</div>` : ""}
            ${parsed.concern ? `<div><strong>Concern:</strong> ${escapeHtml(parsed.concern)}</div>` : ""}
            ${parsed.photoUrl ? `<div><strong>Uploaded Proof:</strong> ${escapeHtml(parsed.docLabel || "Document")} ✓</div>` : ""}
            ${parsed.missingDocs.length > 0 ? `<div style="color: var(--red);"><strong>⚠ Kulang / To Follow:</strong> ${escapeHtml(parsed.missingDocs.join(", "))}</div>` : ""}
            <div><strong>Priority:</strong> ${escapeHtml(r.priority_label)}</div>
            <div><strong>Routed To:</strong> ${escapeHtml(data.routed_to || "Queue System")}</div>
            <div><strong>Submitted:</strong> ${escapeHtml(r.created_at)}</div>
          </div>
          <div class="mt-12 no-print">
            <button type="button" class="btn btn-outline btn-sm" onclick="window.print()">Print / Save Ticket Slip</button>
          </div>
        </div>`;

      e.target.reset();
      const previewWrap = document.getElementById("cmdi-photo-preview-wrap");
      if (previewWrap) previewWrap.classList.add("hidden");
      updateStudentIdRequirement();
      toggleEnrollmentPanel();
      toggleConcernBox();
      showToast(`Issued ${r.queue_number} (${verifyCode})!`);
      loadState();
    } catch {
      showToast("Network error while submitting request.", true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Get My Queue Number";
      }
    }
  });
}

async function runKioskLookup() {
  const input = document.getElementById("kiosk-lookup-input");
  const box = document.getElementById("kiosk-lookup-result");
  if (!input || !box) return;
  const q = input.value.trim();
  if (!q) {
    box.innerHTML = `<span class="text-red">Enter a Queue Number, Reference #, or Student ID.</span>`;
    return;
  }
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&method=hash`);
    const data = await safeJson(res);
    if (!res.ok || !data.results || data.results.length === 0) {
      box.innerHTML = `<span class="text-red">No matching ticket found.</span>`;
      return;
    }
    box.innerHTML = data.results
      .map(
        (r) => `
      <div class="queue-item mt-12">
        <div><strong>${escapeHtml(r.queue_number)}</strong> — ${escapeHtml(r.transaction_type)}${r.window_name ? `<div class="subtext">Counter: ${escapeHtml(r.window_name)}</div>` : ""}</div>
        ${statusPill(r.status)}
      </div>`
      )
      .join("");
  } catch {
    box.innerHTML = `<span class="text-red">Lookup failed. Please try again.</span>`;
  }
}

const kioskLookupBtn = document.getElementById("kiosk-lookup-btn");
if (kioskLookupBtn) kioskLookupBtn.addEventListener("click", runKioskLookup);

const kioskLookupInput = document.getElementById("kiosk-lookup-input");
if (kioskLookupInput) {
  kioskLookupInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); runKioskLookup(); }
  });
}

// =========================================================================
// REGISTRAR ACTIONS: CALL NEXT, UPDATE STATUS, CHECK INFO, SEARCH, RESET
// =========================================================================
const callNextBtn = document.getElementById("call-next-btn");
if (callNextBtn) {
  callNextBtn.addEventListener("click", async () => {
    const windowSelect = document.getElementById("call-window-select");
    const windowName = windowSelect ? windowSelect.value : "Window 1";
    try {
      const res = await fetch("/api/queue/call-next", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ window_name: windowName }),
      });
      const data = await safeJson(res);
      if (!res.ok) { showToast(data.error || "Action failed.", true); return; }
      showToast(data.record ? `${data.message} [via ${data.source_structure}]` : "No waiting students in queue.", !data.record);
      loadState();
    } catch {
      showToast("Failed to call next student.", true);
    }
  });
}

async function updateStatus(refNum, newStatus) {
  try {
    const res = await fetch(`/api/requests/${encodeURIComponent(refNum)}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: newStatus }),
    });
    const data = await safeJson(res);
    if (!res.ok) { showToast(data.error || "Update failed.", true); return; }
    showToast(data.message || `Updated to ${newStatus}`);
    loadState();
  } catch {
    showToast("Failed to update transaction status.", true);
  }
}
window.updateStatus = updateStatus;
window.openCheckInfoModal = openCheckInfoModal;

document.addEventListener("click", (e) => {
  const statusBtn = e.target.closest(".js-status-btn");
  if (statusBtn) {
    if (statusBtn.dataset.ref && statusBtn.dataset.status) updateStatus(statusBtn.dataset.ref, statusBtn.dataset.status);
    return;
  }
  const modalStatusBtn = e.target.closest(".js-modal-status-btn");
  if (modalStatusBtn) {
    if (modalStatusBtn.dataset.ref && modalStatusBtn.dataset.status) {
      updateStatus(modalStatusBtn.dataset.ref, modalStatusBtn.dataset.status);
      closeCheckInfoModal();
    }
    return;
  }
  const checkInfoBtn = e.target.closest(".js-check-info-btn");
  if (checkInfoBtn && checkInfoBtn.dataset.ref) openCheckInfoModal(checkInfoBtn.dataset.ref);
});

async function runRegistrarSearch() {
  const input = document.getElementById("reg-search-input");
  const methodEl = document.getElementById("reg-search-method");
  const resBox = document.getElementById("reg-search-results");
  const badge = document.getElementById("search-meta-badge");
  if (!input || !methodEl || !resBox || !badge) return;

  const q = input.value.trim();
  if (!q) { showToast("Enter a Reference #, Queue #, or Student ID.", true); return; }

  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&method=${encodeURIComponent(methodEl.value)}`);
    const data = await safeJson(res);
    if (!res.ok) { showToast(data.error || "Invalid search.", true); return; }
    if (data.meta) badge.textContent = `${data.meta.algorithm} (${data.meta.elapsed_ms} ms)`;

    const results = data.results || [];
    results.forEach((r) => { if (r && r.reference_number) recordsCacheByRef.set(r.reference_number, r); });

    resBox.innerHTML =
      results.length === 0
        ? `<div class="empty-cell">No records matched "${escapeHtml(data.query || q)}".</div>`
        : results
            .map(
              (r) => `
      <div class="queue-item">
        <div>
          <strong>${escapeHtml(r.queue_number)}</strong> (<code>${escapeHtml(r.reference_number)}</code>) —
          ${escapeHtml(r.student_name)} [${escapeHtml(r.student_id)}]
          <div class="subtext">${escapeHtml(r.transaction_type)} • ${escapeHtml(r.created_at)}</div>
        </div>
        <div class="btn-group">
          ${statusPill(r.status)}
          <button type="button" class="btn btn-outline btn-sm js-check-info-btn" data-ref="${escapeHtml(r.reference_number)}">Check Info</button>
        </div>
      </div>`
            )
            .join("");
  } catch {
    showToast("Search request failed.", true);
  }
}

const regSearchBtn = document.getElementById("reg-search-btn");
if (regSearchBtn) regSearchBtn.addEventListener("click", runRegistrarSearch);

const regSearchInput = document.getElementById("reg-search-input");
if (regSearchInput) {
  regSearchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); runRegistrarSearch(); }
  });
}

["filter-status", "filter-type", "sort-by", "sort-order"].forEach((id) => {
  const el = document.getElementById(id);
  if (el) el.addEventListener("change", loadState);
});

const resetBtn = document.getElementById("reset-demo-btn");
if (resetBtn) {
  resetBtn.addEventListener("click", async () => {
    if (!confirm("Clear all registrar transactions and reset queues?")) return;
    try {
      const res = await fetch("/api/demo/reset", { method: "POST" });
      const data = await safeJson(res);
      if (!res.ok) { showToast(data.error || "Reset failed.", true); return; }
      announcedServingKeys.clear();
      recordsCacheByRef.clear();
      showToast(data.message || "Queue cleared.");
      loadState();
    } catch {
      showToast("Failed to reset queue.", true);
    }
  });
}

// =========================================================================
// BENCHMARK / SPEED TEST RUNNER
// =========================================================================
const benchBtn = document.getElementById("run-benchmark-btn");
if (benchBtn) {
  benchBtn.addEventListener("click", async () => {
    const tbody = document.getElementById("benchmark-tbody");
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">Running 500 &amp; 1,000 record benchmarks...</td></tr>`;
    try {
      const res = await fetch("/api/benchmark", { method: "POST" });
      const data = await safeJson(res);
      if (!res.ok || !data.benchmarks || data.benchmarks.length < 2) {
        tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">Benchmark failed to run.</td></tr>`;
        showToast(data.error || "Benchmark failed.", true);
        return;
      }
      const [b500, b1000] = data.benchmarks;
      const rows = [
        ["FIFO Queue Enqueue (N items)", "O(1) per op", b500.fifo_enqueue_ms, b1000.fifo_enqueue_ms],
        ["FIFO Queue Dequeue (N items)", "O(1) per op", b500.fifo_dequeue_ms, b1000.fifo_dequeue_ms],
        ["Hash Table Insert (N items)", "O(1) avg per op", b500.hash_insert_ms, b1000.hash_insert_ms],
        ["Hash Table Lookup (N lookups)", "O(1) avg per op", b500.hash_lookup_ms, b1000.hash_lookup_ms],
        ["Binary Heap Insert (N items)", "O(log n) per op", b500.heap_insert_ms, b1000.heap_insert_ms],
        ["Binary Heap Extract-Min (N items)", "O(log n) per op", b500.heap_extract_ms, b1000.heap_extract_ms],
        ["Merge Sort (N items)", "O(n log n)", b500.merge_sort_ms, b1000.merge_sort_ms],
        ["Binary Search (N lookups on sorted)", "O(log n) per op", b500.binary_search_ms, b1000.binary_search_ms],
      ];
      tbody.innerHTML = rows
        .map(([op, comp, m500, m1000]) => `<tr><td><strong>${op}</strong></td><td><code>${comp}</code></td><td>${m500} ms</td><td>${m1000} ms</td></tr>`)
        .join("");
      showToast("Speed test completed successfully!");
    } catch {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">Network error running benchmark.</td></tr>`;
      showToast("Network error running benchmark.", true);
    }
  });
}

// =========================================================================
// ADMIN ACCOUNT MANAGEMENT
// =========================================================================
async function loadAdminUsers() {
  const tbody = document.getElementById("admin-users-tbody");
  if (!tbody) return;
  try {
    const res = await fetch("/api/admin/users");
    if (res.status === 401) return;
    const data = await safeJson(res);
    if (!res.ok) { showToast(data.error || "Unable to load users.", true); return; }

    const users = (data.users || []).slice().sort((a, b) => {
      const roleOrder = { admin: 1, registrar: 2, student: 3 };
      const diff = (roleOrder[a.role] || 9) - (roleOrder[b.role] || 9);
      return diff !== 0 ? diff : String(a.full_name || "").localeCompare(String(b.full_name || ""));
    });

    const totalEl = document.getElementById("admin-total-users");
    const stuEl = document.getElementById("admin-student-users");
    const staffEl = document.getElementById("admin-staff-users");
    const googleEl = document.getElementById("admin-google-users");

    if (totalEl) totalEl.textContent = users.length;
    if (stuEl) stuEl.textContent = users.filter((u) => u.role === "student").length;
    if (staffEl) staffEl.textContent = users.filter((u) => u.role === "registrar" || u.role === "admin").length;
    if (googleEl) googleEl.textContent = users.filter((u) => u.auth_provider === "google").length;

    tbody.innerHTML =
      users.length === 0
        ? `<tr><td colspan="8" class="empty-cell">No registered accounts found.</td></tr>`
        : users
            .map(
              (u) => `
      <tr>
        <td>#${escapeHtml(u.id)}</td>
        <td><strong>${escapeHtml(u.full_name)}</strong></td>
        <td>${escapeHtml(u.email)}</td>
        <td>${u.student_id ? escapeHtml(u.student_id) : `<span class="subtext">—</span>`}</td>
        <td>
          <select class="js-user-role-select" data-user-id="${escapeHtml(u.id)}" style="width: auto; padding: 5px 8px; font-size: 0.8rem;">
            <option value="student" ${u.role === "student" ? "selected" : ""}>Student</option>
            <option value="registrar" ${u.role === "registrar" ? "selected" : ""}>Registrar</option>
            <option value="admin" ${u.role === "admin" ? "selected" : ""}>Admin</option>
          </select>
        </td>
        <td><span class="pill ${u.auth_provider === "google" ? "pill-green" : "pill-blue"}">${escapeHtml(u.auth_provider)}</span></td>
        <td>${escapeHtml(u.last_login || u.created_at || "—")}</td>
        <td><button type="button" class="btn btn-danger btn-sm js-delete-user-btn" data-user-id="${escapeHtml(u.id)}" data-user-email="${escapeHtml(u.email)}">Delete</button></td>
      </tr>`
            )
            .join("");
  } catch (err) {
    console.error("Failed to fetch admin users:", err);
  }
}

const adminCreateForm = document.getElementById("admin-create-user-form");
if (adminCreateForm) {
  adminCreateForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fullName = document.getElementById("adm-name").value.trim();
    const email = document.getElementById("adm-email").value.trim();
    const sid = document.getElementById("adm-sid").value.trim().toUpperCase();
    const role = document.getElementById("adm-role").value;
    const password = document.getElementById("adm-pass").value;

    const nameErr = validateHumanName(fullName, "Full Name");
    if (nameErr) { showToast(nameErr, true); return; }
    const emailErr = validateEmail(email);
    if (emailErr) { showToast(emailErr, true); return; }
    if (sid) {
      const sidErr = validateStudentId(sid, false);
      if (sidErr) { showToast(sidErr, true); return; }
    }
    if (password.length < 6) { showToast("Password must be at least 6 characters.", true); return; }

    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: fullName, email, student_id: sid, role, password }),
      });
      const data = await safeJson(res);
      if (!res.ok) { showToast(data.error || "Could not create account.", true); return; }
      e.target.reset();
      showToast(data.message || "Account created successfully.");
      loadAdminUsers();
    } catch {
      showToast("Network error creating account.", true);
    }
  });
}

const refreshUsersBtn = document.getElementById("refresh-users-btn");
if (refreshUsersBtn) refreshUsersBtn.addEventListener("click", loadAdminUsers);

document.addEventListener("change", async (e) => {
  const roleSelect = e.target.closest(".js-user-role-select");
  if (!roleSelect) return;
  try {
    const res = await fetch(`/api/admin/users/${encodeURIComponent(roleSelect.dataset.userId)}/role`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: roleSelect.value }),
    });
    const data = await safeJson(res);
    showToast(res.ok ? (data.message || "User role updated.") : (data.error || "Failed to update role."), !res.ok);
    loadAdminUsers();
  } catch {
    showToast("Network error updating role.", true);
    loadAdminUsers();
  }
});

document.addEventListener("click", async (e) => {
  const delBtn = e.target.closest(".js-delete-user-btn");
  if (!delBtn) return;
  if (!confirm(`Delete account "${delBtn.dataset.userEmail}"?`)) return;
  try {
    const res = await fetch(`/api/admin/users/${encodeURIComponent(delBtn.dataset.userId)}`, { method: "DELETE" });
    const data = await safeJson(res);
    showToast(res.ok ? (data.message || "Account deleted.") : (data.error || "Failed to delete account."), !res.ok);
    if (res.ok) loadAdminUsers();
  } catch {
    showToast("Network error deleting account.", true);
  }
});

// INITIAL LOAD + 5s AUTO-REFRESH
loadState();
if (document.getElementById("admin-users-tbody")) loadAdminUsers();
setInterval(loadState, 5000);