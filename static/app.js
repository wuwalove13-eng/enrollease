/* app.js - Frontend Controller for EnrollEase (Desktop + GCash Mobile + Sorted Students) */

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
  const target = e.target.closest(".btn, .tab-btn, .btn-logout, .gcash-quick-btn, .mnav-btn, .level-pill");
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
  toastTimer = setTimeout(() => toast.classList.remove("show"), 4500);
}

function statusPill(status) {
  if (status === "Waiting") return `<span class="pill pill-blue">Waiting</span>`;
  if (status === "Currently Being Served") return `<span class="pill pill-amber">Currently Being Served</span>`;
  if (status === "Needs Follow-Up") return `<span class="pill pill-red">Needs Follow-Up</span>`;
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
// IN-SYSTEM ADMIN / STAFF / DEMO LOGIN MODAL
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

["open-staff-login-btn", "mobile-staff-btn", "mnav-staff-btn"].forEach((id) => {
  const el = document.getElementById(id);
  if (el) el.addEventListener("click", openStaffLoginModal);
});

const closeStaffBtn = document.getElementById("close-staff-login-btn");
if (closeStaffBtn) closeStaffBtn.addEventListener("click", closeStaffLoginModal);

document.querySelectorAll(".js-modal-demo").forEach((btn) => {
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const res = await fetch("/auth/demo-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: btn.dataset.role }),
      });
      const data = await safeJson(res);
      if (!res.ok) {
        showToast(data.error || "Demo switch failed.", true);
        btn.disabled = false;
        return;
      }
      navigateWithFade(data.redirect || "/");
    } catch {
      showToast("Network error switching demo account.", true);
      btn.disabled = false;
    }
  });
});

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
  ["followup_email", "err-followup_email"],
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
// CMDI REQUIREMENTS & STRUCTURED NOTES PARSER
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

function getAllReqsForRecord(r, info) {
  const typeKey = info.studentType && CMDI_REQUIREMENTS[info.studentType] ? info.studentType : null;
  const baseList = typeKey ? [...CMDI_REQUIREMENTS[typeKey]] : [];
  const merged = new Set([
    ...baseList,
    ...(info.docs || []),
    ...(info.missingDocs || []),
    ...(Array.isArray(r.verified_docs) ? r.verified_docs : []),
    ...(Array.isArray(r.missing_docs) ? r.missing_docs : []),
  ]);
  return Array.from(merged);
}

// =========================================================================
// CHECK INFO & ADMIN REQUIREMENT VERIFICATION MODAL
// =========================================================================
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
  const allReqs = getAllReqsForRecord(r, info);
  const verifiedSet = new Set(Array.isArray(r.verified_docs) && r.verified_docs.length > 0 ? r.verified_docs : info.docs);
  const missingSet = new Set(Array.isArray(r.missing_docs) ? r.missing_docs : info.missingDocs);
  const followupPhotos = Array.isArray(r.followup_photos) ? r.followup_photos : [];
  const isCompleted = r.status === "Completed";
  const isCancelled = r.status === "Cancelled";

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
             </div>`
          : ""
      }

      ${
        info.photoUrl
          ? `<div class="info-section-box mt-12">
               <h4>Initial Uploaded Photo ${info.docLabel ? `(${escapeHtml(info.docLabel)})` : ""}</h4>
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

  const followupPhotosHtml =
    followupPhotos.length > 0
      ? `<div class="info-section-box mt-12" style="border-color: #93c5fd; background: var(--sky);">
           <h4>📎 Follow-Up Photos Uploaded by Student (${followupPhotos.length})</h4>
           <div class="followup-gallery mt-12">
             ${followupPhotos
               .map(
                 (p) => `
               <div class="modal-photo-wrap">
                 <div style="font-size:0.82rem;font-weight:700;margin-bottom:6px;">${escapeHtml(p.label)} <span class="subtext">(${escapeHtml(p.uploaded_at || "")})</span></div>
                 <img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.label)}" class="modal-doc-img" style="max-height:220px;" />
                 <div class="mt-12"><a href="${escapeHtml(p.url)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Open Full Size</a></div>
               </div>`
               )
               .join("")}
           </div>
         </div>`
      : "";

  const checklistHtml =
    allReqs.length > 0
      ? `<div class="checklist-box mt-12">
           ${allReqs
             .map((req, idx) => {
               const isMissing = missingSet.has(req);
               const isChecked = !isMissing && verifiedSet.has(req);
               return `
               <label class="checklist-item">
                 <input type="checkbox" class="js-admin-req-cb" value="${escapeHtml(req)}" id="adm-req-${idx}" ${isChecked ? "checked" : ""} />
                 <span>${escapeHtml(req)} ${isMissing ? `<span class="pill pill-red" style="margin-left:6px;">Previously Missing</span>` : ""}</span>
               </label>`;
             })
             .join("")}
         </div>`
      : `<p class="subtext mt-12">Check/uncheck any requirements or enter remarks below to notify the student's Gmail.</p>`;

  const adminVerifyHtml =
    !isCancelled
      ? `<div class="info-section-box mt-12" style="border-color: var(--orange-bright); background: #fffaf5;">
           <h4>Registrar Verification &amp; Gmail Notification</h4>
           <p class="subtext">Check all <strong>completed/verified</strong> requirements. Unchecked items will be marked as <strong>Missing / Follow-Up</strong> and emailed to <code>${escapeHtml(r.followup_email || "student")}</code>.</p>
           ${checklistHtml}
           <div class="form-group mt-12">
             <label for="admin-verify-remarks">Registrar Remarks / Follow-Up Instructions</label>
             <textarea id="admin-verify-remarks" rows="2" placeholder="e.g., Please bring or upload your original Form 138 before Friday...">${escapeHtml(r.admin_remarks || "")}</textarea>
           </div>
           <div class="btn-group mt-12">
             <button type="button" class="btn btn-secondary btn-sm js-admin-verify-btn" data-ref="${escapeHtml(r.reference_number)}" data-action="follow_up" style="background: var(--amber-bg); color: #92400e; border: 1px solid #f59e0b;">
               ⚠ Save Missing Docs &amp; Notify Gmail
             </button>
             <button type="button" class="btn btn-success btn-sm js-admin-verify-btn" data-ref="${escapeHtml(r.reference_number)}" data-action="complete">
               ✓ Confirm Complete &amp; Notify Gmail
             </button>
             ${
               r.status === "Needs Follow-Up"
                 ? `<button type="button" class="btn btn-outline btn-sm js-admin-verify-btn" data-ref="${escapeHtml(r.reference_number)}" data-action="waiting">Return to Waiting Queue</button>`
                 : ""
             }
             ${
               !isCompleted
                 ? `<button type="button" class="btn btn-danger btn-sm js-modal-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Cancelled">Cancel Request</button>`
                 : ""
             }
           </div>
         </div>`
      : "";

  body.innerHTML = `
    <div class="info-section-box">
      <div class="info-kv-grid">
        <div class="info-kv"><span>Queue Number</span><strong>${escapeHtml(r.queue_number)}</strong></div>
        <div class="info-kv"><span>Reference Code</span><code>${escapeHtml(r.reference_number)}</code></div>
        <div class="info-kv"><span>Student Name</span><strong>${escapeHtml(r.student_name)}</strong></div>
        <div class="info-kv"><span>Student ID</span><strong>${escapeHtml(r.student_id)}</strong></div>
        <div class="info-kv"><span>Level / Program</span><strong>${escapeHtml(r.education_level || "—")} • ${escapeHtml(r.program || "—")}</strong></div>
        <div class="info-kv"><span>Follow-Up Gmail</span><strong>${escapeHtml(r.followup_email || "—")}</strong></div>
        <div class="info-kv"><span>Service Type</span><strong>${escapeHtml(r.transaction_type)}</strong></div>
        <div class="info-kv"><span>Counter Window</span><strong>${escapeHtml(r.window_name || "Not Assigned")}</strong></div>
        <div class="info-kv"><span>Priority Lane</span><div>${priorityPill(r.priority_level)}</div></div>
        <div class="info-kv"><span>Current Status</span><div>${statusPill(r.status)}</div></div>
      </div>
    </div>
    ${enrollmentHtml}
    ${followupPhotosHtml}
    ${adminVerifyHtml}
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
// STUDENT ENROLLMENT TRACKER (LOCKED VIEW + FOLLOW-UP UPLOAD)
// =========================================================================
let currentTrackerRef = null;

function renderStudentEnrollmentTracker(data) {
  const trackerSection = document.getElementById("my-enrollment-section");
  const kioskGrid = document.getElementById("kiosk-request-grid");
  const txSelect = document.getElementById("transaction_type");
  if (!trackerSection) return;

  const hasLocked = Boolean(data.has_locked_enrollment && data.my_enrollment);
  const r = data.my_enrollment;
  const notifs = Array.isArray(data.my_notifications) ? data.my_notifications : [];

  if (!hasLocked) {
    trackerSection.classList.add("hidden");
    if (kioskGrid) kioskGrid.classList.remove("hidden");
    if (txSelect) {
      const enrOpt = Array.from(txSelect.options).find((o) => o.value === "Enrollment Assistance");
      if (enrOpt) {
        enrOpt.disabled = false;
        enrOpt.textContent = "Enrollment Assistance";
      }
    }
    currentTrackerRef = null;
    return;
  }

  trackerSection.classList.remove("hidden");
  if (kioskGrid && !kioskGrid.dataset.userExpanded) {
    kioskGrid.classList.add("hidden");
  }

  if (txSelect) {
    const enrOpt = Array.from(txSelect.options).find((o) => o.value === "Enrollment Assistance");
    if (enrOpt) {
      enrOpt.disabled = true;
      enrOpt.textContent = "Enrollment Assistance (Already Enrolled / Locked)";
    }
    if (txSelect.value === "Enrollment Assistance") {
      const nextOpt = Array.from(txSelect.options).find((o) => !o.disabled);
      if (nextOpt) {
        txSelect.value = nextOpt.value;
        toggleEnrollmentPanel();
      }
    }
  }

  const info = parseEnrollmentNotes(r.notes);
  const lockBadge = document.getElementById("tracker-lock-badge");
  const statusEl = document.getElementById("tracker-status-pill");
  const qEl = document.getElementById("tracker-q-num");
  const refEl = document.getElementById("tracker-ref-num");
  const waitWrap = document.getElementById("tracker-wait-badge-wrap");
  const verifyEl = document.getElementById("tracker-verify-code");
  const barcodeEl = document.getElementById("tracker-barcode");
  const metaGrid = document.getElementById("tracker-meta-grid");
  const turnAlert = document.getElementById("tracker-turn-alert");
  const remarksBox = document.getElementById("tracker-remarks-box");
  const checklistEl = document.getElementById("tracker-checklist");
  const emailInput = document.getElementById("tracker-followup-email-input");
  const uploadCard = document.getElementById("tracker-followup-upload-card");
  const photosGallery = document.getElementById("tracker-photos-gallery");
  const notifListEl = document.getElementById("tracker-notifications-list");

  if (lockBadge) {
    lockBadge.className = r.status === "Completed" ? "pill pill-green" : "pill pill-blue";
    lockBadge.textContent = r.status === "Completed" ? "✓ Officially Completed (Fixed)" : "🔒 Enrollment Fixed — Waiting Update";
  }
  if (statusEl) statusEl.innerHTML = statusPill(r.status);
  if (qEl) qEl.textContent = r.queue_number;
  if (refEl) refEl.textContent = r.reference_number;

  const verifyCode = generateSmartVerifyCode(r, info.course || "ENR");
  if (verifyEl) verifyEl.textContent = verifyCode;
  if (barcodeEl) barcodeEl.innerHTML = buildBarcodeSvg(verifyCode);

  if (waitWrap) {
    if (r.status === "Waiting") {
      const ahead = Number(r.ahead_count || 0);
      const mins = Number(r.est_wait_mins || estimateSmartWaitMins(r.transaction_type, r.priority_level));
      waitWrap.innerHTML = `<span class="wait-badge">${ahead} ahead of you • ~${mins} mins wait</span>`;
    } else if (r.status === "Currently Being Served") {
      waitWrap.innerHTML = `<span class="wait-badge" style="background:var(--green-bg);color:var(--green);border-color:#a7f3d0;">Proceed to ${escapeHtml(r.window_name || "Counter")} now!</span>`;
    } else if (r.status === "Needs Follow-Up") {
      waitWrap.innerHTML = `<span class="wait-badge" style="background:var(--red-bg);color:var(--red);border-color:#fecaca;">Action Needed: Missing Requirements</span>`;
    } else {
      waitWrap.innerHTML = `<span class="wait-badge" style="background:var(--green-bg);color:var(--green);border-color:#a7f3d0;">All Requirements Verified ✓</span>`;
    }
  }

  if (turnAlert) {
    if (r.status === "Currently Being Served") {
      turnAlert.className = "turn-alert turn-now";
      turnAlert.innerHTML = `📢 <strong>IT'S YOUR TURN!</strong> Please proceed immediately to <strong>${escapeHtml(r.window_name || "the Registrar Counter")}</strong>.`;
    } else if (r.status === "Waiting" && Number(r.ahead_count) <= 2) {
      turnAlert.className = "turn-alert turn-soon";
      turnAlert.innerHTML = `⏳ <strong>Malapit ka na!</strong> Only <strong>${r.ahead_count}</strong> student(s) ahead of you. Please prepare your documents.`;
    } else if (r.status === "Needs Follow-Up") {
      turnAlert.className = "turn-alert turn-followup";
      turnAlert.innerHTML = `⚠ <strong>Follow-Up Required:</strong> The Registrar flagged missing documents below. Upload a photo below or bring them to the counter.`;
    } else {
      turnAlert.className = "turn-alert hidden";
      turnAlert.innerHTML = "";
    }
  }

  if (metaGrid) {
    metaGrid.innerHTML = `
      <div><strong>Student:</strong> ${escapeHtml(r.student_name)}${r.student_id && r.student_id !== "N/A" ? ` (${escapeHtml(r.student_id)})` : ""}</div>
      ${info.campus ? `<div><strong>Campus:</strong> ${escapeHtml(info.campus)}</div>` : ""}
      ${info.course ? `<div><strong>Course / Level:</strong> ${escapeHtml(info.course)} (${escapeHtml(info.yearLevel)})</div>` : ""}
      <div><strong>Follow-Up Gmail:</strong> ${escapeHtml(r.followup_email || "—")}</div>
      <div><strong>Priority:</strong> ${escapeHtml(r.priority_label)}</div>
      <div><strong>Submitted:</strong> ${escapeHtml(r.created_at)}</div>
    `;
  }

  if (emailInput && currentTrackerRef !== r.reference_number) {
    emailInput.value = r.followup_email || "";
  }
  currentTrackerRef = r.reference_number;

  if (remarksBox) {
    if (r.admin_remarks) {
      remarksBox.classList.remove("hidden");
      remarksBox.style.borderColor = r.status === "Needs Follow-Up" ? "#f59e0b" : "#a7f3d0";
      remarksBox.style.background = r.status === "Needs Follow-Up" ? "var(--amber-bg)" : "var(--green-bg)";
      remarksBox.innerHTML = `
        <h4 style="color:${r.status === "Needs Follow-Up" ? "#92400e" : "var(--green)"};">Registrar Remarks</h4>
        <p class="mt-4">${escapeHtml(r.admin_remarks)}</p>
      `;
    } else {
      remarksBox.classList.add("hidden");
    }
  }

  const allReqs = getAllReqsForRecord(r, info);
  const verifiedSet = new Set(Array.isArray(r.verified_docs) ? r.verified_docs : []);
  const missingSet = new Set(Array.isArray(r.missing_docs) ? r.missing_docs : info.missingDocs);
  const declaredSet = new Set(info.docs || []);

  if (checklistEl) {
    if (allReqs.length === 0) {
      checklistEl.innerHTML = `<span class="subtext">No specific requirement checklist attached.</span>`;
    } else {
      checklistEl.innerHTML = allReqs
        .map((req) => {
          if (r.status === "Completed" || verifiedSet.has(req)) {
            return `<div class="tracker-req-row req-ok"><span>✓ ${escapeHtml(req)}</span><span class="pill pill-green">Verified</span></div>`;
          }
          if (missingSet.has(req)) {
            return `<div class="tracker-req-row req-miss"><span>⚠ ${escapeHtml(req)}</span><span class="pill pill-red">Missing / Kulang</span></div>`;
          }
          if (declaredSet.has(req)) {
            return `<div class="tracker-req-row req-pend"><span>⏳ ${escapeHtml(req)}</span><span class="pill pill-blue">Pending Review</span></div>`;
          }
          return `<div class="tracker-req-row req-miss"><span>⚠ ${escapeHtml(req)}</span><span class="pill pill-amber">To Follow</span></div>`;
        })
        .join("");
    }
  }

  const showUpload = r.status === "Needs Follow-Up" || missingSet.size > 0;
  if (uploadCard) {
    uploadCard.classList.toggle("hidden", !showUpload || r.status === "Completed");
  }

  const followupPhotos = Array.isArray(r.followup_photos) ? r.followup_photos : [];
  if (photosGallery) {
    if (followupPhotos.length > 0 || info.photoUrl) {
      photosGallery.classList.remove("hidden");
      const items = [];
      if (info.photoUrl) {
        items.push(`<a href="${escapeHtml(info.photoUrl)}" target="_blank" rel="noopener" class="doc-tag">📷 ${escapeHtml(info.docLabel || "Initial Photo")}</a>`);
      }
      followupPhotos.forEach((p) => {
        items.push(`<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener" class="doc-tag">📎 ${escapeHtml(p.label)}</a>`);
      });
      photosGallery.innerHTML = `<h4>Uploaded Document Photos</h4><div class="doc-tags-wrap mt-12">${items.join("")}</div>`;
    } else {
      photosGallery.classList.add("hidden");
    }
  }

  if (notifListEl) {
    notifListEl.innerHTML =
      notifs.length === 0
        ? `<div class="subtext">No notifications yet.</div>`
        : notifs
            .slice(0, 6)
            .map(
              (n) => `
          <div class="notif-item">
            <div class="notif-head">
              <strong>${escapeHtml(n.title)}</strong>
              <span class="pill ${n.email_sent ? "pill-green" : "pill-blue"}">${n.email_sent ? "Gmail Sent ✓" : "In-App"}</span>
            </div>
            <div class="subtext">${escapeHtml(n.message)}</div>
            <small class="subtext">${escapeHtml(n.created_at)}</small>
          </div>`
            )
            .join("");
  }
}

const toggleOtherServiceBtn = document.getElementById("toggle-other-service-btn");
if (toggleOtherServiceBtn) {
  toggleOtherServiceBtn.addEventListener("click", () => {
    const grid = document.getElementById("kiosk-request-grid");
    if (!grid) return;
    const isHidden = grid.classList.contains("hidden");
    if (isHidden) {
      grid.dataset.userExpanded = "1";
      grid.classList.remove("hidden");
      toggleOtherServiceBtn.textContent = "Hide Other Service Form";
      grid.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      delete grid.dataset.userExpanded;
      grid.classList.add("hidden");
      toggleOtherServiceBtn.textContent = "Request Other Service (COR / TOR / Inquiry)";
    }
  });
}

const saveEmailBtn = document.getElementById("tracker-save-email-btn");
if (saveEmailBtn) {
  saveEmailBtn.addEventListener("click", async () => {
    const input = document.getElementById("tracker-followup-email-input");
    if (!input || !currentTrackerRef) return;
    const email = input.value.trim();
    const err = validateEmail(email);
    if (err) {
      showToast(err, true);
      return;
    }
    try {
      const res = await fetch(`/api/requests/${encodeURIComponent(currentTrackerRef)}/followup-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ followup_email: email }),
      });
      const data = await safeJson(res);
      showToast(res.ok ? (data.message || "Follow-up Gmail updated!") : (data.error || "Failed to update Gmail."), !res.ok);
      if (res.ok) loadState();
    } catch {
      showToast("Network error updating Gmail.", true);
    }
  });
}

const trackerFollowupForm = document.getElementById("tracker-followup-form");
if (trackerFollowupForm) {
  trackerFollowupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentTrackerRef) return;
    const labelEl = document.getElementById("tracker-followup-doc-label");
    const fileEl = document.getElementById("tracker-followup-photo");
    const btn = document.getElementById("tracker-followup-btn");
    const file = fileEl?.files?.[0];
    if (!file) {
      showToast("Please select a photo to upload.", true);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast("Photo must be 5MB or smaller.", true);
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = "Uploading...";
    }

    try {
      const fd = new FormData();
      fd.append("doc_label", labelEl?.value.trim() || "Follow-Up Document");
      fd.append("file", file);
      const res = await fetch(`/api/requests/${encodeURIComponent(currentTrackerRef)}/followup-upload`, {
        method: "POST",
        body: fd,
      });
      const data = await safeJson(res);
      if (!res.ok) {
        showToast(data.error || "Upload failed.", true);
        return;
      }
      e.target.reset();
      showToast(data.message || "Follow-up photo uploaded!");
      loadState();
    } catch {
      showToast("Network error uploading photo.", true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Upload Follow-Up Photo";
      }
    }
  });
}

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
  const currentKeys = new Set(currentlyServing.map((r) => `${r.reference_number || r.queue_number}|${r.window_name || ""}`));
  if (!initialServingSynced) {
    currentKeys.forEach((k) => announcedServingKeys.add(k));
    initialServingSynced = true;
    return;
  }
  currentlyServing.forEach((r) => {
    const key = `${r.reference_number || r.queue_number}|${r.window_name || ""}`;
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
// UNIFIED TAB SWITCHING (DESKTOP TABS + GCASH MOBILE NAV)
// =========================================================================
let tabSwitchTimer = null;
function switchToTab(targetTab) {
  const nextPanel = document.getElementById(`tab-${targetTab}`);
  if (!nextPanel) return;

  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === targetTab);
  });
  document.querySelectorAll(".mnav-btn[data-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === targetTab);
  });

  const currentPanel = document.querySelector(".tab-panel.active");
  if (currentPanel === nextPanel) {
    if (targetTab === "sorted") loadSortedStudents();
    return;
  }

  if (tabSwitchTimer) clearTimeout(tabSwitchTimer);
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("fading-out"));

  const afterSwitch = () => {
    if (targetTab === "admin") loadAdminUsers();
    else if (targetTab === "sorted") loadSortedStudents();
    else loadState();
  };

  if (currentPanel && currentPanel !== nextPanel) {
    currentPanel.classList.remove("active");
    currentPanel.classList.add("fading-out");
    tabSwitchTimer = setTimeout(() => {
      currentPanel.classList.remove("fading-out");
      nextPanel.classList.add("active");
      afterSwitch();
    }, 180);
  } else {
    nextPanel.classList.add("active");
    afterSwitch();
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchToTab(btn.dataset.tab));
});
document.querySelectorAll(".js-mobile-nav").forEach((btn) => {
  btn.addEventListener("click", () => switchToTab(btn.dataset.tab));
});

// =========================================================================
// AUTO-SLIDE NAV TABS (PING-PONG BACK & FORTH, PAUSES ON TOUCH/CLICK)
// =========================================================================
function initAutoSlideNavTabs() {
  const navInner = document.querySelector(".nav-tabs .nav-inner");
  if (!navInner) return;

  let direction = 1;
  let virtualScroll = navInner.scrollLeft || 0;
  let pauseUntil = Date.now() + 1200;
  let lastTime = performance.now();

  const pauseTemporarily = (ms = 3200) => {
    pauseUntil = Date.now() + ms;
    virtualScroll = navInner.scrollLeft;
  };

  navInner.addEventListener("touchstart", () => pauseTemporarily(4000), { passive: true });
  navInner.addEventListener("touchend", () => pauseTemporarily(3000), { passive: true });
  navInner.addEventListener("pointerdown", () => pauseTemporarily(4000), { passive: true });
  navInner.addEventListener("mouseenter", () => pauseTemporarily(60000));
  navInner.addEventListener("mouseleave", () => pauseTemporarily(1500));
  navInner.addEventListener("wheel", () => pauseTemporarily(3000), { passive: true });

  navInner.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      pauseTemporarily(4000);
      btn.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    });
  });

  function step(now) {
    const dt = Math.min(40, now - lastTime);
    lastTime = now;

    const maxScroll = navInner.scrollWidth - navInner.clientWidth;
    if (maxScroll > 4 && Date.now() >= pauseUntil) {
      virtualScroll += direction * (dt * 0.032); // smooth ping-pong speed
      if (virtualScroll >= maxScroll) {
        virtualScroll = maxScroll;
        direction = -1;
        pauseUntil = Date.now() + 1100;
      } else if (virtualScroll <= 0) {
        virtualScroll = 0;
        direction = 1;
        pauseUntil = Date.now() + 1100;
      }
      navInner.scrollLeft = virtualScroll;
    } else if (Date.now() < pauseUntil) {
      virtualScroll = navInner.scrollLeft;
    }

    requestAnimationFrame(step);
  }

  requestAnimationFrame(step);
}
initAutoSlideNavTabs();

// =========================================================================
// SORTED STUDENTS DIRECTORY (PROGRAM FOLDERS -> COMPLETE / NOT COMPLETE -> YR)
// =========================================================================
let activeSortedLevel = "ALL";
let latestSortedPayload = null;
const sortedFolderState = {
  programKey: null,   // e.g. "College||BSIS"
  statusGroup: null,  // "complete" | "incomplete" | null
  collapsedYears: new Set(),
};

function renderStudentRowHtml(st, idx, isStaff) {
  return `
    <div class="queue-item">
      <div>
        <strong>${idx + 1}. ${escapeHtml(st.student_name)}</strong>
        <div class="subtext">
          <code>${escapeHtml(st.queue_number)}</code> • ID: ${escapeHtml(st.student_id)} • ${escapeHtml(st.year_level || "—")} • ${escapeHtml(st.transaction_type)}
          ${st.window_name ? ` • <strong>${escapeHtml(st.window_name)}</strong>` : ""}
        </div>
      </div>
      <div class="btn-group">
        ${statusPill(st.status)}
        ${
          isStaff
            ? `<button type="button" class="btn btn-outline btn-sm js-check-info-btn" data-ref="${escapeHtml(st.reference_number)}">Info</button>`
            : ""
        }
      </div>
    </div>`;
}

function renderSortedFolderView() {
  const container = document.getElementById("sorted-directory-container");
  if (!container || !latestSortedPayload) return;

  const data = latestSortedPayload;
  const students = Array.isArray(data.students) ? data.students : [];
  const isStaff = Boolean(data.is_staff);
  const searchVal = document.getElementById("sorted-search-input")?.value.trim() || "";

  if (students.length === 0) {
    container.innerHTML = `<div class="empty-cell">No students found for this level/program filter.</div>`;
    return;
  }

  // Group into Map: "Level||Program" -> array of students (already sorted by Merge Sort)
  const programMap = new Map();
  students.forEach((st) => {
    const lvl = st.education_level || "Other Services";
    const prog = st.program || "Other";
    const key = `${lvl}||${prog}`;
    if (!programMap.has(key)) {
      programMap.set(key, { level: lvl, program: prog, items: [] });
    }
    programMap.get(key).items.push(st);
  });

  // Reset opened folder if filter changed and that folder no longer exists
  if (sortedFolderState.programKey && !programMap.has(sortedFolderState.programKey)) {
    sortedFolderState.programKey = null;
    sortedFolderState.statusGroup = null;
  }

  // VIEW 3: INSIDE COMPLETE OR NOT COMPLETE -> SHOW 1ST TO 4TH YEAR SORTED LISTS
  if (sortedFolderState.programKey && sortedFolderState.statusGroup) {
    const folder = programMap.get(sortedFolderState.programKey);
    const wantComplete = sortedFolderState.statusGroup === "complete";
    const filtered = folder.items.filter((s) => Boolean(s.is_complete) === wantComplete);
    const labelText = wantComplete ? "✅ Complete" : "⏳ Not Complete";

    const byYear = new Map();
    filtered.forEach((s) => {
      const yr = s.year_level || "Unspecified Level";
      if (!byYear.has(yr)) byYear.set(yr, []);
      byYear.get(yr).push(s);
    });

    let yearsHtml = "";
    if (byYear.size === 0) {
      yearsHtml = `<div class="empty-cell">No ${wantComplete ? "complete" : "incomplete"} students in ${escapeHtml(folder.program)} yet.</div>`;
    } else {
      byYear.forEach((list, yr) => {
        const yearKey = `${sortedFolderState.programKey}|${sortedFolderState.statusGroup}|${yr}`;
        const isCollapsed = sortedFolderState.collapsedYears.has(yearKey);
        yearsHtml += `
          <div class="year-folder-block">
            <button type="button" class="year-folder-header js-toggle-year-folder" data-year-key="${escapeHtml(yearKey)}">
              <span>${isCollapsed ? "📁" : "📂"} ${escapeHtml(yr)}</span>
              <span class="pill ${wantComplete ? "pill-green" : "pill-amber"}">${list.length} student(s) ${isCollapsed ? "▸" : "▾"}</span>
            </button>
            <div class="year-folder-body ${isCollapsed ? "hidden" : ""}">
              ${list.map((st, idx) => renderStudentRowHtml(st, idx, isStaff)).join("")}
            </div>
          </div>`;
      });
    }

    container.innerHTML = `
      <div class="sorted-breadcrumb">
        <div class="sorted-crumb-path">
          <button type="button" class="sorted-crumb-link js-crumb-root">📁 All Programs</button>
          <span>›</span>
          <button type="button" class="sorted-crumb-link js-crumb-prog">${escapeHtml(folder.program)}</button>
          <span>›</span>
          <span>${labelText}</span>
        </div>
        <button type="button" class="btn btn-outline btn-sm js-crumb-prog">← Back to ${escapeHtml(folder.program)}</button>
      </div>
      ${yearsHtml}
    `;
    return;
  }

  // VIEW 2: INSIDE A PROGRAM FOLDER -> SHOW 2 BOXES (COMPLETE vs NOT COMPLETE)
  if (sortedFolderState.programKey) {
    const folder = programMap.get(sortedFolderState.programKey);
    const completeList = folder.items.filter((s) => Boolean(s.is_complete));
    const incompleteList = folder.items.filter((s) => !Boolean(s.is_complete));

    const buildYearSummary = (list) => {
      if (list.length === 0) return `<span class="subtext">0 students</span>`;
      const counts = new Map();
      list.forEach((s) => {
        const yr = s.year_level || "Unspecified";
        counts.set(yr, (counts.get(yr) || 0) + 1);
      });
      return Array.from(counts.entries())
        .map(([yr, c]) => `<span class="pill pill-blue">${escapeHtml(yr)}: ${c}</span>`)
        .join("");
    };

    container.innerHTML = `
      <div class="sorted-breadcrumb">
        <div class="sorted-crumb-path">
          <button type="button" class="sorted-crumb-link js-crumb-root">📁 All Programs</button>
          <span>›</span>
          <span>📂 ${escapeHtml(folder.program)} (${escapeHtml(folder.level)})</span>
        </div>
        <button type="button" class="btn btn-outline btn-sm js-crumb-root">← Back to Programs</button>
      </div>

      <div class="status-boxes-grid">
        <button type="button" class="status-folder-box box-complete js-open-status-box" data-status-group="complete">
          <div class="status-box-head">
            <span class="status-box-title">✅ Complete (1st–4th Yr / Levels)</span>
            <strong class="status-box-count">${completeList.length}</strong>
          </div>
          <p class="subtext">Tap to view sorted Complete students per year level</p>
          <div class="folder-stats">${buildYearSummary(completeList)}</div>
        </button>

        <button type="button" class="status-folder-box box-incomplete js-open-status-box" data-status-group="incomplete">
          <div class="status-box-head">
            <span class="status-box-title">⏳ Not Complete (1st–4th Yr / Levels)</span>
            <strong class="status-box-count">${incompleteList.length}</strong>
          </div>
          <p class="subtext">Tap to view sorted Waiting / Follow-Up students per year level</p>
          <div class="folder-stats">${buildYearSummary(incompleteList)}</div>
        </button>
      </div>
    `;
    return;
  }

  // VIEW 1: PROGRAM FOLDERS GROUPED BY EDUCATION LEVEL
  const byLevel = new Map();
  programMap.forEach((folder, key) => {
    if (!byLevel.has(folder.level)) byLevel.set(folder.level, []);
    byLevel.get(folder.level).push({ key, ...folder });
  });

  let html = "";
  byLevel.forEach((folders, lvl) => {
    const lvlTotal = folders.reduce((sum, f) => sum + f.items.length, 0);
    html += `
      <div class="sorted-level-block">
        <div class="sorted-level-header">
          <span>🎓 ${escapeHtml(lvl)}</span>
          <span class="pill pill-blue">${folders.length} Folder(s) • ${lvlTotal} Student(s)</span>
        </div>
        <div class="sorted-folder-grid">
          ${folders
            .map((f) => {
              const compCount = f.items.filter((s) => Boolean(s.is_complete)).length;
              const incCount = f.items.length - compCount;
              return `
                <button type="button" class="folder-card js-open-program-folder" data-program-key="${escapeHtml(f.key)}">
                  <div class="folder-card-top">
                    <span class="folder-title">📁 ${escapeHtml(f.program)}</span>
                    <span class="pill pill-blue">${f.items.length}</span>
                  </div>
                  <div class="folder-stats">
                    <span class="pill pill-green">✓ ${compCount} Complete</span>
                    <span class="pill pill-amber">⏳ ${incCount} Not Complete</span>
                  </div>
                </button>`;
            })
            .join("")}
        </div>
      </div>`;
  });

  if (searchVal) {
    html += `
      <div class="sorted-level-block mt-16">
        <div class="sorted-level-header">
          <span>🔍 Matching Students for "${escapeHtml(searchVal)}"</span>
          <span class="pill pill-blue">${students.length} Match(es)</span>
        </div>
        <div class="sorted-prog-list">
          ${students.map((st, idx) => renderStudentRowHtml(st, idx, isStaff)).join("")}
        </div>
      </div>`;
  }

  container.innerHTML = html;
}

async function loadSortedStudents() {
  const container = document.getElementById("sorted-directory-container");
  if (!container) return;

  const progFilterEl = document.getElementById("sorted-program-filter");
  const orderEl = document.getElementById("sorted-order-select");
  const searchEl = document.getElementById("sorted-search-input");
  const badgeEl = document.getElementById("sorted-total-badge");

  const params = new URLSearchParams({
    level: activeSortedLevel,
    program: progFilterEl ? progFilterEl.value : "ALL",
    q: searchEl ? searchEl.value.trim() : "",
    order: orderEl ? orderEl.value : "asc",
  });

  try {
    const res = await fetch(`/api/sorted-students?${params.toString()}`);
    if (!res.ok) return;
    const data = await safeJson(res);
    latestSortedPayload = data;

    if (badgeEl) badgeEl.textContent = `${data.total ?? 0} Students`;

    if (progFilterEl && data.programs_by_level) {
      const currentVal = progFilterEl.value;
      let progList = [];
      if (activeSortedLevel === "ALL") {
        Object.values(data.programs_by_level).forEach((arr) => progList.push(...arr));
      } else {
        progList = data.programs_by_level[activeSortedLevel] || [];
      }
      const uniqueProgs = Array.from(new Set(progList));
      progFilterEl.innerHTML =
        `<option value="ALL">All Programs / Strands</option>` +
        uniqueProgs.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("");
      if (uniqueProgs.includes(currentVal)) progFilterEl.value = currentVal;
    }

    renderSortedFolderView();
  } catch (err) {
    console.error("Failed to load sorted directory:", err);
  }
}

document.addEventListener("click", (e) => {
  const openProgBtn = e.target.closest(".js-open-program-folder");
  if (openProgBtn) {
    sortedFolderState.programKey = openProgBtn.dataset.programKey || null;
    sortedFolderState.statusGroup = null;
    renderSortedFolderView();
    return;
  }

  const openStatusBtn = e.target.closest(".js-open-status-box");
  if (openStatusBtn) {
    sortedFolderState.statusGroup = openStatusBtn.dataset.statusGroup || null;
    sortedFolderState.collapsedYears.clear();
    renderSortedFolderView();
    return;
  }

  if (e.target.closest(".js-crumb-root")) {
    sortedFolderState.programKey = null;
    sortedFolderState.statusGroup = null;
    renderSortedFolderView();
    return;
  }

  if (e.target.closest(".js-crumb-prog")) {
    sortedFolderState.statusGroup = null;
    renderSortedFolderView();
    return;
  }

  const yearToggleBtn = e.target.closest(".js-toggle-year-folder");
  if (yearToggleBtn) {
    const yk = yearToggleBtn.dataset.yearKey;
    if (yk) {
      if (sortedFolderState.collapsedYears.has(yk)) sortedFolderState.collapsedYears.delete(yk);
      else sortedFolderState.collapsedYears.add(yk);
      renderSortedFolderView();
    }
  }
});

document.querySelectorAll("#sorted-level-pills .level-pill").forEach((pill) => {
  pill.addEventListener("click", () => {
    document.querySelectorAll("#sorted-level-pills .level-pill").forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");
    activeSortedLevel = pill.dataset.level || "ALL";
    sortedFolderState.programKey = null;
    sortedFolderState.statusGroup = null;
    const pf = document.getElementById("sorted-program-filter");
    if (pf) pf.value = "ALL";
    loadSortedStudents();
  });
});

["sorted-program-filter", "sorted-order-select"].forEach((id) => {
  const el = document.getElementById(id);
  if (el) el.addEventListener("change", loadSortedStudents);
});

const sortedSearchInput = document.getElementById("sorted-search-input");
if (sortedSearchInput) {
  sortedSearchInput.addEventListener("input", loadSortedStudents);
}

const seedDemoBtn = document.getElementById("seed-demo-students-btn");
if (seedDemoBtn) {
  seedDemoBtn.addEventListener("click", async () => {
    seedDemoBtn.disabled = true;
    try {
      const res = await fetch("/api/demo/seed", { method: "POST" });
      const data = await safeJson(res);
      showToast(res.ok ? (data.message || "Sample students loaded!") : (data.error || "Failed."), !res.ok);
      if (res.ok) {
        await loadState();
        await loadSortedStudents();
      }
    } catch {
      showToast("Network error loading sample students.", true);
    } finally {
      seedDemoBtn.disabled = false;
    }
  });
}
// =========================================================================
// MAIN STATE LOADER
// =========================================================================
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

    const mobileServingEl = document.getElementById("mobile-now-serving");
    if (mobileServingEl) {
      const servingList = data.currently_serving || [];
      mobileServingEl.textContent = servingList.length
        ? servingList.slice(0, 2).map((s) => `${s.queue_number}${s.window_name ? " (" + s.window_name + ")" : ""}`).join(" • ")
        : "Waiting for next call";
    }

    syncServingAnnouncements(data.currently_serving || []);
    renderStudentEnrollmentTracker(data);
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
        <span>${escapeHtml(r.transaction_type)}${r.program ? ` • ${escapeHtml(r.program)}` : ""}</span>
        <div class="btn-group">
          ${r.window_name ? `<span class="pill pill-green">${escapeHtml(r.window_name)}</span>` : ""}
          ${priorityPill(r.priority_level)}
        </div>
      </div>`
          )
          .join("");

  const totalPrio = data.waiting_counts?.priority ?? priorityWaiting.length;
  const prioEl = document.getElementById("monitor-priority-list");
  if (prioEl) {
    prioEl.innerHTML =
      priorityWaiting.length === 0
        ? `<div class="empty-cell">No waiting priority requests.</div>`
        : priorityWaiting
            .map(
              (r) => `
        <div class="queue-item">
          <div><strong>${escapeHtml(r.queue_number)}</strong> — ${escapeHtml(r.student_name)}<div class="subtext">${escapeHtml(r.transaction_type)}${r.program ? ` • ${escapeHtml(r.program)}` : ""}</div></div>
          ${priorityPill(r.priority_level)}
        </div>`
            )
            .join("") +
          (totalPrio > priorityWaiting.length
            ? `<div class="subtext" style="text-align:center;padding:6px;">Showing next ${priorityWaiting.length} of ${totalPrio} waiting</div>`
            : "");
  }

  const totalFifo = data.waiting_counts?.fifo ?? fifoWaiting.length;
  const fifoEl = document.getElementById("monitor-fifo-list");
  if (fifoEl) {
    fifoEl.innerHTML =
      fifoWaiting.length === 0
        ? `<div class="empty-cell">No waiting regular requests.</div>`
        : fifoWaiting
            .map(
              (r, idx) => `
        <div class="queue-item">
          <div><strong>#${idx + 1} • ${escapeHtml(r.queue_number)}</strong> — ${escapeHtml(r.student_name)}<div class="subtext">${escapeHtml(r.transaction_type)}${r.program ? ` • ${escapeHtml(r.program)}` : ""}</div></div>
          <span class="pill pill-blue">Waiting</span>
        </div>`
            )
            .join("") +
          (totalFifo > fifoWaiting.length
            ? `<div class="subtext" style="text-align:center;padding:6px;">Showing next ${fifoWaiting.length} of ${totalFifo} waiting</div>`
            : "");
  }
}

function renderRegistrar(data) {
  const totalEl = document.getElementById("stat-total");
  if (!totalEl) return;

  const stats = data.stats || {};
  totalEl.textContent = stats.total ?? 0;
  document.getElementById("stat-waiting").textContent = stats.waiting ?? 0;
  document.getElementById("stat-serving").textContent = stats.serving ?? 0;
  const followupEl = document.getElementById("stat-followup");
  if (followupEl) followupEl.textContent = stats.followup ?? 0;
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
              const missingCount = (r.missing_docs && r.missing_docs.length) || info.missingDocs.length;
              return `
          <div class="serving-item">
            <div class="serving-q">${escapeHtml(r.queue_number)}</div>
            <strong>${escapeHtml(r.student_name)} (${escapeHtml(r.student_id)})</strong>
            <span>${escapeHtml(r.transaction_type)}${info.course ? ` • <strong>${escapeHtml(info.course)}</strong>` : ""}</span>
            ${missingCount > 0 ? `<div><span class="pill pill-red">⚠ May Kulang (${missingCount})</span></div>` : ""}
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
      const missingCount = (r.missing_docs && r.missing_docs.length) || info.missingDocs.length;
      const followupPhotosCount = (r.followup_photos && r.followup_photos.length) || 0;
      const badges = [];
      if (info.course || r.program) badges.push(`<span class="pill pill-blue">${escapeHtml(info.course || r.program)}</span>`);
      if (info.photoUrl) badges.push(`<span class="pill pill-green">📷 Photo</span>`);
      if (followupPhotosCount > 0) badges.push(`<span class="pill pill-blue">📎 ${followupPhotosCount} Follow-Up</span>`);
      if (missingCount > 0) badges.push(`<span class="pill pill-red">⚠ ${missingCount} Kulang</span>`);
      if (info.concern) badges.push(`<span class="pill pill-amber">💬 Concern</span>`);
      const courseTag = badges.length ? `<div class="mt-4 btn-group">${badges.join("")}</div>` : "";

      let statusActions = "";
      if (r.status === "Waiting" || r.status === "Currently Being Served" || r.status === "Needs Follow-Up") {
        statusActions = `
          <button type="button" class="btn btn-success btn-sm js-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Completed">Complete</button>
          <button type="button" class="btn btn-danger btn-sm js-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Cancelled">Cancel</button>
        `;
      }

      return `
        <tr>
          <td><strong>${escapeHtml(r.queue_number)}</strong></td>
          <td><code>${escapeHtml(r.reference_number)}</code></td>
          <td><strong>${escapeHtml(r.student_name)}</strong><br/><small class="subtext">${escapeHtml(r.student_id)}${r.followup_email ? ` • ${escapeHtml(r.followup_email)}` : ""}</small></td>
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
// ENROLLMENT FORM HELPERS & BARCODE
// =========================================================================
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
    const followupEmail = document.getElementById("followup_email")?.value.trim() || "";
    const txType = document.getElementById("transaction_type").value;
    const priorityLevel = Number(document.getElementById("priority_level").value);
    const concernVal = document.getElementById("concern_option")?.value || "None";
    const extraNotes = document.getElementById("notes").value.trim();
    const submitBtn = document.getElementById("submit-request-btn");

    const okSid = setFieldError("student_id", "err-student_id", validateStudentId(rawSid, false));
    const okName = setFieldError("student_name", "err-student_name", validateHumanName(studentName, "Full Name"));
    const okEmail = setFieldError("followup_email", "err-followup_email", validateEmail(followupEmail));
    let okNotes = true;
    if (concernVal !== "None" && extraNotes.length < 5) {
      okNotes = setFieldError("notes", "err-notes", "Please describe your concern (at least 5 characters).");
    }

    if (!okSid || !okName || !okEmail || !okNotes) {
      showToast("Please fix the highlighted fields.", true);
      return;
    }

    const finalStudentId = rawSid || "N/A";
    let finalNotes = extraNotes;
    let programCodeForTicket = "REG";
    let selectedProgram = "";
    let uploadedPhotoUrl = "";
    let docLabel = "";
    let checkedReqs = [];
    let missingReqs = [];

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
      checkedReqs = allReqBoxes.filter((cb) => cb.checked).map((cb) => cb.value);
      missingReqs = allReqBoxes.filter((cb) => !cb.checked).map((cb) => cb.value);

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
      selectedProgram = program;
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
          followup_email: followupEmail,
          transaction_type: txType,
          priority_level: priorityLevel,
          program: selectedProgram,
          notes: finalNotes,
          checked_docs: checkedReqs,
          missing_docs: missingReqs,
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
        (data.position && data.position.est_wait_mins !== undefined
          ? `Estimated Wait: ~${data.position.est_wait_mins} mins`
          : `Estimated Wait: ~${smartWait} mins`);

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
            <div><strong>Follow-Up Gmail:</strong> ${escapeHtml(r.followup_email)}</div>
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

      const kioskGrid = document.getElementById("kiosk-request-grid");
      if (kioskGrid && txType === "Enrollment Assistance") {
        delete kioskGrid.dataset.userExpanded;
      }

      e.target.reset();
      const previewWrap = document.getElementById("cmdi-photo-preview-wrap");
      if (previewWrap) previewWrap.classList.add("hidden");
      updateStudentIdRequirement();
      toggleEnrollmentPanel();
      toggleConcernBox();
      showToast(
        data.email_sent
          ? `Issued ${r.queue_number}! ${data.email_detail || ""}`
          : `Issued ${r.queue_number} (Email warning: ${data.email_detail || "not sent"})`,
        false
      );
      loadState();
      loadSortedStudents();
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
// REGISTRAR ACTIONS: CALL NEXT, UPDATE STATUS, VERIFY DOCS, SEARCH, RESET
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
    showToast(data.message || `Updated to ${newStatus}`, data.email_sent === false);
    loadState();
    loadSortedStudents();
  } catch {
    showToast("Failed to update transaction status.", true);
  }
}
window.updateStatus = updateStatus;
window.openCheckInfoModal = openCheckInfoModal;

async function submitAdminVerification(refNum, action, triggerBtn) {
  const cbs = Array.from(document.querySelectorAll(".js-admin-req-cb"));
  const verifiedDocs = cbs.filter((c) => c.checked).map((c) => c.value);
  const missingDocs = cbs.filter((c) => !c.checked).map((c) => c.value);
  const remarks = document.getElementById("admin-verify-remarks")?.value.trim() || "";

  if (triggerBtn) triggerBtn.disabled = true;

  try {
    const res = await fetch(`/api/requests/${encodeURIComponent(refNum)}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        verified_docs: action === "complete" ? [...verifiedDocs, ...missingDocs] : verifiedDocs,
        missing_docs: action === "complete" ? [] : missingDocs,
        admin_remarks: remarks,
      }),
    });
    const data = await safeJson(res);
    if (!res.ok) {
      showToast(data.error || "Verification update failed.", true);
      if (triggerBtn) triggerBtn.disabled = false;
      return;
    }
    showToast(data.message || "Saved & notified student!", data.email_sent === false);
    closeCheckInfoModal();
    loadState();
    loadSortedStudents();
  } catch {
    showToast("Network error saving verification.", true);
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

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
  const adminVerifyBtn = e.target.closest(".js-admin-verify-btn");
  if (adminVerifyBtn && adminVerifyBtn.dataset.ref && adminVerifyBtn.dataset.action) {
    submitAdminVerification(adminVerifyBtn.dataset.ref, adminVerifyBtn.dataset.action, adminVerifyBtn);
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
      currentTrackerRef = null;
      showToast(data.message || "Queue cleared.");
      loadState();
      loadSortedStudents();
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
loadSortedStudents();
if (document.getElementById("admin-users-tbody")) loadAdminUsers();
setInterval(() => {
  loadState();
  if (document.getElementById("tab-sorted")?.classList.contains("active")) {
    loadSortedStudents();
  }
}, 5000);
