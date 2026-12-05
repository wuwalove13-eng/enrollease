/* app.js - Frontend Controller for EnrollEase (Live vs Demo Isolation + Staff-Only Directory) */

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
  const target = e.target.closest(".btn, .tab-btn, .btn-logout, .gcash-quick-btn, .mnav-btn, .level-pill, .pickup-day-pill");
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

function statusPill(status, pickupClaimed = false) {
  if (pickupClaimed) return `<span class="pill pill-green">Claimed ✓</span>`;
  if (status === "Waiting") return `<span class="pill pill-blue">Pending Review</span>`;
  if (status === "Needs Follow-Up") return `<span class="pill pill-red">Needs Follow-Up</span>`;
  if (status === "Completed") return `<span class="pill pill-green">Verified / Ready</span>`;
  return `<span class="pill pill-red">Cancelled</span>`;
}

function priorityPill(level) {
  const lvl = Number(level);
  if (lvl === 1) return `<span class="pill pill-red">P1: PWD/Senior/Pregnant</span>`;
  if (lvl === 2) return `<span class="pill pill-amber">P2: Graduating/Urgent</span>`;
  return `<span class="pill pill-blue">P3: Regular</span>`;
}

function formatPeso(val) {
  const num = Number(val || 0);
  return `PHP ${num.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// =========================================================================
// RESTRICTED ADMIN / REGISTRAR PIN MODAL
// =========================================================================
function openStaffLoginModal() {
  const modal = document.getElementById("staff-login-modal");
  const errBox = document.getElementById("staff-login-error");
  const pinInput = document.getElementById("staff-access-code");
  if (errBox) {
    errBox.textContent = "";
    errBox.classList.add("hidden");
  }
  if (modal) {
    modal.classList.remove("hidden");
    modal.style.display = "flex";
    if (pinInput) pinInput.focus();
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
        errBox.textContent = "Please enter the authorized PIN code or staff email and password.";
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
          errBox.textContent = data.error || "Authentication failed.";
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
// LIVE WORK MODE <-> DEMO SANDBOX (200 NPCs) TOGGLE FOR STAFF / ADMIN
// =========================================================================
async function toggleDemoMode(enableDemo) {
  try {
    const res = await fetch("/api/demo/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ demo_mode: enableDemo }),
    });
    const data = await safeJson(res);
    if (!res.ok) {
      showToast(data.error || "Failed to switch mode.", true);
      return;
    }
    recordsCacheByRef.clear();
    sortedFolderState.programKey = null;
    sortedFolderState.statusGroup = null;
    showToast(data.message || "Mode switched.");
    await loadState();
    await loadSortedStudents();
    if (document.getElementById("admin-users-tbody")) loadAdminUsers();
  } catch {
    showToast("Network error switching mode.", true);
  }
}

const topDemoToggleBtn = document.getElementById("toggle-demo-mode-btn");
if (topDemoToggleBtn) {
  topDemoToggleBtn.addEventListener("click", () => {
    const currentlyDemo = topDemoToggleBtn.dataset.demo === "1";
    toggleDemoMode(!currentlyDemo);
  });
}

const bannerDemoToggleBtn = document.getElementById("banner-toggle-demo-btn");
if (bannerDemoToggleBtn) {
  bannerDemoToggleBtn.addEventListener("click", () => {
    const currentlyDemo = topDemoToggleBtn?.dataset.demo === "1";
    toggleDemoMode(!currentlyDemo);
  });
}

// =========================================================================
// STRICT VALIDATORS (100% ENGLISH, MAX PHP 500 INITIAL PAYMENT)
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
  if (s.length < 4 || s.length > 20) return "Student ID must be 4-20 characters (e.g., 2025-00410).";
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
  ["cmdi_amount_paid", "err-cmdi_amount_paid"],
  ["cmdi_or_number", "err-cmdi_or_number"],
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

function updateCashierControls() {
  const scholEl = document.getElementById("cmdi_scholarship");
  const modeEl = document.getElementById("cmdi_payment_mode");
  const fieldsWrap = document.getElementById("cmdi-payment-fields");
  const noteEl = document.getElementById("cmdi-scholarship-note");
  const amtEl = document.getElementById("cmdi_amount_paid");
  if (!scholEl || !modeEl || !fieldsWrap) return;

  const isFullScholar = scholEl.value === "Full Scholar / DepEd Voucher";
  if (isFullScholar) {
    modeEl.disabled = true;
    fieldsWrap.classList.add("hidden");
    if (amtEl) amtEl.value = "0";
    if (noteEl) {
      noteEl.textContent = "Full Scholar / DepEd Voucher selected: Tuition and initial enrollment downpayment are covered upon voucher/scholarship verification.";
    }
    return;
  }

  modeEl.disabled = false;
  const showPaidFields = modeEl.value === "paid";
  fieldsWrap.classList.toggle("hidden", !showPaidFields);
  if (noteEl) {
    noteEl.textContent = scholEl.value === "Half Scholar (50%)"
      ? "Half Scholar (50% tuition discount): Initial enrollment payment is up to PHP 500.00 maximum upon enrollment."
      : "Regular Student (Not Scholar): Initial enrollment payment is up to PHP 500.00 maximum upon enrollment.";
  }
}

const cmdiScholarEl = document.getElementById("cmdi_scholarship");
const cmdiPayModeEl = document.getElementById("cmdi_payment_mode");
if (cmdiScholarEl) cmdiScholarEl.addEventListener("change", updateCashierControls);
if (cmdiPayModeEl) cmdiPayModeEl.addEventListener("change", updateCashierControls);
updateCashierControls();

// =========================================================================
// CMDI PHYSICAL REQUIREMENTS & STRUCTURED NOTES PARSER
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
      else if (key === "Notes") parsed.extraNotes = val;
    });
    return parsed;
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
// CHECK INFO, CASHIER & ZERO-TYPING AUTO-GMAIL VERIFICATION MODAL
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
            <h2 id="check-info-title">Student Verification, Cashier &amp; Schedule</h2>
            <p class="subtext" id="check-info-subtitle">Complete student verification record</p>
          </div>
          <button type="button" id="close-check-info-btn" class="btn btn-secondary btn-sm">Close</button>
        </div>
        <div id="check-info-body" class="modal-body"></div>
      </div>`;
    document.body.appendChild(modal);
  }
  return modal;
}

function updateAutoEmailPreview(r) {
  const previewBox = document.getElementById("admin-auto-preview");
  if (!previewBox || !r) return;

  const cbs = Array.from(document.querySelectorAll(".js-admin-req-cb"));
  const missingDocs = cbs.filter((c) => !c.checked).map((c) => c.value);
  const cashierVerified = Boolean(document.getElementById("adm-cashier-verified")?.checked);
  const amountPaid = Number(document.getElementById("adm-amount-paid")?.value || 0);
  const pickupDay = document.getElementById("adm-pickup-day")?.value || r.pickup_day || "Monday";
  const pickupTime = document.getElementById("adm-pickup-time")?.value || r.pickup_time || "8:00 AM - 12:00 PM";
  const deadline = document.getElementById("adm-catchup-deadline")?.value || r.catchup_deadline || "Next Saturday";
  const pickupItems = document.getElementById("adm-pickup-items")?.value || r.pickup_items || "Certificate of Registration (COR)";

  const isComplete = missingDocs.length === 0 && cashierVerified;
  const cashierTxt = cashierVerified
    ? (r.scholarship_type === "Full Scholar / DepEd Voucher"
        ? "Verified (Full Scholar / DepEd Voucher)"
        : `Verified (${formatPeso(amountPaid)})`)
    : "Pending Cashier verification (Max PHP 500.00 initial payment)";

  if (isComplete) {
    previewBox.innerHTML = `
      <strong>Auto-Generated Email Preview (Complete &amp; Ready):</strong><br/>
      "Hello ${escapeHtml(r.student_name)}, your ${escapeHtml(r.transaction_type)} (${escapeHtml(r.queue_number)}) is verified!
      Cashier: ${escapeHtml(cashierTxt)}. Please visit the CMDI Registrar on <strong>${escapeHtml(pickupDay)} (${escapeHtml(pickupTime)})</strong>
      and present Claim Code <strong>${escapeHtml(r.queue_number)}</strong> to claim: <strong>${escapeHtml(pickupItems)}</strong>."
    `;
  } else {
    const missingLine = missingDocs.length > 0
      ? `Remaining missing requirement(s): <strong>${escapeHtml(missingDocs.join(", "))}</strong>.`
      : "All listed documents checked.";
    previewBox.innerHTML = `
      <strong>Auto-Generated Email Preview (Follow-Up / Catch-Up Notice):</strong><br/>
      "Hello ${escapeHtml(r.student_name)}, your ${escapeHtml(r.transaction_type)} (${escapeHtml(r.queue_number)}) requires follow-up.
      ${missingLine} Cashier: ${escapeHtml(cashierTxt)}.
      Please submit remaining items on or before <strong>${escapeHtml(deadline)}</strong> (Mon–Sat, 8:00 AM – 5:00 PM)."
    `;
  }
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

  if (subtitle) subtitle.textContent = `Claim Code: ${r.queue_number} • Reference: ${r.reference_number}`;

  const info = parseEnrollmentNotes(r.notes);
  const allReqs = getAllReqsForRecord(r, info);
  const verifiedSet = new Set(Array.isArray(r.verified_docs) && r.verified_docs.length > 0 ? r.verified_docs : info.docs);
  const missingSet = new Set(Array.isArray(r.missing_docs) ? r.missing_docs : info.missingDocs);
  const isCancelled = r.status === "Cancelled";

  const daysList = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const dayOptions = daysList
    .map((d) => `<option value="${d}" ${(r.pickup_day || "Monday") === d ? "selected" : ""}>${d}</option>`)
    .join("");
  const timeOptions = ["8:00 AM - 12:00 PM", "1:00 PM - 5:00 PM"]
    .map((t) => `<option value="${t}" ${(r.pickup_time || "8:00 AM - 12:00 PM") === t ? "selected" : ""}>${t}</option>`)
    .join("");

  const enrollmentHtml = info.isStructured
    ? `
      ${
        info.concern
          ? `<div class="info-section-box mt-12" style="border-color: #fcd34d; background: var(--amber-bg);">
               <h4 style="color: #92400e;">Student Concern Reported</h4>
               <p class="mt-4"><strong>${escapeHtml(info.concern)}</strong></p>
               ${info.extraNotes ? `<p class="mt-4">${escapeHtml(info.extraNotes)}</p>` : ""}
             </div>`
          : ""
      }
      <div class="info-section-box mt-12">
        <h4>CMDI Enrollment &amp; Contact Information</h4>
        <div class="info-kv-grid mt-12">
          <div class="info-kv"><span>CMDI Campus</span><strong>${escapeHtml(info.campus || "—")}</strong></div>
          <div class="info-kv"><span>Student Type</span><strong>${escapeHtml(info.studentType || "—")}</strong></div>
          <div class="info-kv"><span>Course / Program</span><strong>${escapeHtml(info.course || r.program || "—")}</strong></div>
          <div class="info-kv"><span>Year / Grade Level</span><strong>${escapeHtml(info.yearLevel || "—")}</strong></div>
          <div class="info-kv"><span>Contact &amp; Guardian</span><strong>${escapeHtml(info.contact || "—")}</strong></div>
          <div class="info-kv"><span>Scholarship</span><strong>${escapeHtml(r.scholarship_type || info.scholar || "Not Scholar")}</strong></div>
        </div>
      </div>`
    : `
      <div class="info-section-box mt-12">
        <h4>Transaction Notes / Details</h4>
        <p class="mt-12">${r.notes ? escapeHtml(r.notes) : `<span class="subtext">No additional details provided.</span>`}</p>
      </div>`;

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
                 <span>${escapeHtml(req)} ${isMissing ? `<span class="pill pill-red" style="margin-left:6px;">Missing</span>` : ""}</span>
               </label>`;
             })
             .join("")}
         </div>`
      : `<p class="subtext mt-12">No physical requirement checklist attached to this service type.</p>`;

  const adminVerifyHtml =
    !isCancelled
      ? `<div class="info-section-box mt-12" style="border-color: var(--orange-bright); background: #fffaf5;">
           <h4>Cashier Payment, Physical Checklist &amp; Zero-Typing Gmail Notification</h4>
           <p class="subtext">Simply check/uncheck verified items and Cashier payment below. The system automatically composes the Gmail update for <code>${escapeHtml(r.followup_email || "student")}</code>.</p>

           <div class="info-section-box mt-12" style="background:#fff;">
             <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
               <strong>Cashier Initial Payment Verification (Max PHP 500.00)</strong>
               <span class="pill ${r.cashier_verified ? "pill-green" : "pill-amber"}">${escapeHtml(r.scholarship_type || "Not Scholar")}</span>
             </div>
             <div class="grid-2 mt-12">
               <div class="form-group">
                 <label for="adm-amount-paid">Initial Amount Paid (PHP 0 – 500)</label>
                 <input type="number" id="adm-amount-paid" min="0" max="500" step="1" value="${escapeHtml(Number(r.amount_paid || 0))}" />
               </div>
               <div class="form-group">
                 <label for="adm-or-number">Official Receipt (OR) Number</label>
                 <input type="text" id="adm-or-number" value="${escapeHtml(r.or_number || "")}" placeholder="e.g., OR-51234" />
               </div>
             </div>
             <label class="consent-check mt-12">
               <input type="checkbox" id="adm-cashier-verified" ${r.cashier_verified ? "checked" : ""} />
               <span><strong>Cashier Payment Verified</strong> (Check if initial payment or full scholarship/voucher is cleared)</span>
             </label>
           </div>

           <div class="grid-2 mt-12">
             <div class="form-group">
               <label for="adm-pickup-day">Assigned Campus Day (Mon–Sat)</label>
               <select id="adm-pickup-day">${dayOptions}</select>
             </div>
             <div class="form-group">
               <label for="adm-pickup-time">Time Window (8AM–5PM)</label>
               <select id="adm-pickup-time">${timeOptions}</select>
             </div>
           </div>

           <div class="grid-2 mt-12">
             <div class="form-group">
               <label for="adm-pickup-items">Documents to Release</label>
               <input type="text" id="adm-pickup-items" value="${escapeHtml(r.pickup_items || "Certificate of Registration (COR) & Validated School ID")}" />
             </div>
             <div class="form-group">
               <label for="adm-catchup-deadline">Catch-Up Deadline (if missing items)</label>
               <input type="date" id="adm-catchup-deadline" value="${escapeHtml(r.catchup_deadline || "")}" />
             </div>
           </div>

           ${checklistHtml}

           <div id="admin-auto-preview" class="auto-preview-box mt-12"></div>

           <div class="form-group mt-12">
             <label for="admin-verify-remarks">Optional Extra Note (Leave blank to use 100% auto-generated message)</label>
             <input type="text" id="admin-verify-remarks" placeholder="Optional additional note..." />
           </div>

           <div class="btn-group mt-12">
             <button type="button" class="btn btn-secondary btn-sm js-admin-verify-btn" data-ref="${escapeHtml(r.reference_number)}" data-action="follow_up" style="background: var(--amber-bg); color: #92400e; border: 1px solid #f59e0b;">
               Send Follow-Up List to Gmail
             </button>
             <button type="button" class="btn btn-success btn-sm js-admin-verify-btn" data-ref="${escapeHtml(r.reference_number)}" data-action="complete">
               Confirm Complete &amp; Notify Gmail
             </button>
             <button type="button" class="btn btn-primary btn-sm js-admin-verify-btn" data-ref="${escapeHtml(r.reference_number)}" data-action="complete" data-next="1">
               Approve &amp; Next Student →
             </button>
             <button type="button" class="btn btn-outline btn-sm js-toggle-claim-btn" data-ref="${escapeHtml(r.reference_number)}" data-claimed="${r.pickup_claimed ? "0" : "1"}">
               ${r.pickup_claimed ? "Unmark Claimed" : "Mark COR Claimed ✓"}
             </button>
             ${
               r.status !== "Completed"
                 ? `<button type="button" class="btn btn-danger btn-sm js-modal-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Cancelled">Cancel</button>`
                 : ""
             }
           </div>
         </div>`
      : "";

  body.innerHTML = `
    <div class="info-section-box">
      <div class="info-kv-grid">
        <div class="info-kv"><span>Claim Code</span><strong>${escapeHtml(r.queue_number)}</strong></div>
        <div class="info-kv"><span>Reference Code</span><code>${escapeHtml(r.reference_number)}</code></div>
        <div class="info-kv"><span>Student Name</span><strong>${escapeHtml(r.student_name)}</strong></div>
        <div class="info-kv"><span>Student ID</span><strong>${escapeHtml(r.student_id)}</strong></div>
        <div class="info-kv"><span>Level / Program</span><strong>${escapeHtml(r.education_level || "—")} • ${escapeHtml(r.program || "—")}</strong></div>
        <div class="info-kv"><span>Gmail</span><strong>${escapeHtml(r.followup_email || "—")}</strong></div>
        <div class="info-kv"><span>Service Type</span><strong>${escapeHtml(r.transaction_type)}</strong></div>
        <div class="info-kv"><span>Campus Date</span><strong>${escapeHtml(r.pickup_day ? `${r.pickup_day}, ${r.pickup_date}` : "Not Scheduled")}</strong></div>
        <div class="info-kv"><span>Priority</span><div>${priorityPill(r.priority_level)}</div></div>
        <div class="info-kv"><span>Status</span><div>${statusPill(r.status, r.pickup_claimed)}</div></div>
      </div>
    </div>
    ${enrollmentHtml}
    ${adminVerifyHtml}
  `;

  updateAutoEmailPreview(r);
  body.querySelectorAll(".js-admin-req-cb, #adm-cashier-verified, #adm-amount-paid, #adm-pickup-day, #adm-pickup-time, #adm-catchup-deadline, #adm-pickup-items")
    .forEach((el) => {
      el.addEventListener("change", () => updateAutoEmailPreview(r));
      el.addEventListener("input", () => updateAutoEmailPreview(r));
    });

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
// STUDENT DIGITAL CLAIM PASS & SCHEDULE TRACKER
// =========================================================================
let currentTrackerRef = null;

function renderStudentEnrollmentTracker(data) {
  const trackerSection = document.getElementById("my-enrollment-section");
  const kioskGrid = document.getElementById("kiosk-request-grid");
  const txSelect = document.getElementById("transaction_type");
  const mobileHeroEl = document.getElementById("mobile-hero-status");
  if (!trackerSection) return;

  const hasLocked = Boolean(data.has_locked_enrollment && data.my_enrollment);
  const r = data.my_enrollment;
  const notifs = Array.isArray(data.my_notifications) ? data.my_notifications : [];

  if (!hasLocked) {
    trackerSection.classList.add("hidden");
    if (kioskGrid) kioskGrid.classList.remove("hidden");
    if (mobileHeroEl) mobileHeroEl.textContent = "Pre-Enrollment Open";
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

  if (mobileHeroEl) {
    mobileHeroEl.textContent = r.pickup_day
      ? `${r.queue_number} • ${r.pickup_day} (${r.pickup_date})`
      : r.queue_number;
  }

  if (txSelect) {
    const enrOpt = Array.from(txSelect.options).find((o) => o.value === "Enrollment Assistance");
    if (enrOpt) {
      enrOpt.disabled = true;
      enrOpt.textContent = "Enrollment Assistance (Already Submitted)";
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
  const schedBadgeWrap = document.getElementById("tracker-schedule-badge-wrap");
  const verifyEl = document.getElementById("tracker-verify-code");
  const barcodeEl = document.getElementById("tracker-barcode");
  const metaGrid = document.getElementById("tracker-meta-grid");
  const turnAlert = document.getElementById("tracker-turn-alert");
  const schedCard = document.getElementById("tracker-schedule-card");
  const cashierCard = document.getElementById("tracker-cashier-card");
  const remarksBox = document.getElementById("tracker-remarks-box");
  const checklistEl = document.getElementById("tracker-checklist");
  const emailInput = document.getElementById("tracker-followup-email-input");
  const notifListEl = document.getElementById("tracker-notifications-list");

  if (lockBadge) {
    lockBadge.className = r.status === "Completed" ? "pill pill-green" : "pill pill-blue";
    lockBadge.textContent = r.pickup_claimed
      ? "COR Claimed ✓"
      : (r.status === "Completed" ? "Verified — Ready for Claiming" : "Pre-Enrollment Active");
  }
  if (statusEl) statusEl.innerHTML = statusPill(r.status, r.pickup_claimed);
  if (qEl) qEl.textContent = r.queue_number;
  if (refEl) refEl.textContent = r.reference_number;

  const verifyCode = generateSmartVerifyCode(r, info.course || r.program || "ENR");
  if (verifyEl) verifyEl.textContent = verifyCode;
  if (barcodeEl) barcodeEl.innerHTML = buildBarcodeSvg(verifyCode);

  if (schedBadgeWrap) {
    schedBadgeWrap.innerHTML = r.pickup_day
      ? `<span class="wait-badge">${escapeHtml(r.pickup_day)}, ${escapeHtml(r.pickup_date)} • ${escapeHtml(r.pickup_time)}</span>`
      : `<span class="wait-badge">Pending Schedule Assignment</span>`;
  }

  const missingSet = new Set(Array.isArray(r.missing_docs) ? r.missing_docs : info.missingDocs);

  if (turnAlert) {
    if (r.pickup_claimed) {
      turnAlert.className = "turn-alert turn-now";
      turnAlert.innerHTML = `<strong>Enrollment Finalized &amp; Claimed!</strong> You have claimed your ${escapeHtml(r.pickup_items || "COR")}.`;
    } else if (r.status === "Completed") {
      turnAlert.className = "turn-alert turn-now";
      turnAlert.innerHTML = `<strong>Ready for School Claiming!</strong> Visit the CMDI Registrar on <strong>${escapeHtml(r.pickup_day)}, ${escapeHtml(r.pickup_date)} (${escapeHtml(r.pickup_time)})</strong> and present Claim Code <strong>${escapeHtml(r.queue_number)}</strong>.`;
    } else if (r.status === "Needs Follow-Up" || missingSet.size > 0) {
      turnAlert.className = "turn-alert turn-followup";
      turnAlert.innerHTML = `<strong>Catch-Up Required:</strong> You have ${missingSet.size} remaining physical requirement(s) to submit on or before <strong>${escapeHtml(r.catchup_deadline || "Saturday")}</strong> to finalize your enrollment.`;
    } else {
      turnAlert.className = "turn-alert turn-soon";
      turnAlert.innerHTML = `<strong>Scheduled for Physical Submission:</strong> Bring your physical photocopies and originals on <strong>${escapeHtml(r.pickup_day)}, ${escapeHtml(r.pickup_date)} (${escapeHtml(r.pickup_time)})</strong> and present Claim Code <strong>${escapeHtml(r.queue_number)}</strong>.`;
    }
  }

  if (schedCard) {
    schedCard.style.borderColor = "#93c5fd";
    schedCard.style.background = "var(--sky)";
    schedCard.innerHTML = `
      <h4>Campus Submission &amp; COR Claiming Schedule</h4>
      <div class="info-kv-grid mt-12">
        <div class="info-kv"><span>Assigned Day &amp; Date</span><strong>${escapeHtml(r.pickup_day ? `${r.pickup_day}, ${r.pickup_date}` : "Pending")}</strong></div>
        <div class="info-kv"><span>Time Window</span><strong>${escapeHtml(r.pickup_time || "8:00 AM - 5:00 PM")}</strong></div>
        <div class="info-kv"><span>Document(s) to Claim</span><strong>${escapeHtml(r.pickup_items || "COR & School ID")}</strong></div>
        <div class="info-kv"><span>Registrar Hours</span><strong>Mon–Sat, 8:00 AM – 5:00 PM</strong></div>
      </div>
      ${
        r.catchup_deadline
          ? `<div class="mt-12" style="color:var(--red);font-size:0.84rem;font-weight:700;">
               Catch-Up Deadline for Pending Items / Payment: ${escapeHtml(r.catchup_deadline)}
             </div>`
          : ""
      }
    `;
  }

  if (cashierCard) {
    const isCleared = Boolean(r.cashier_verified);
    cashierCard.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
        <h4>Scholarship &amp; Cashier Initial Payment</h4>
        <span class="pill ${isCleared ? "pill-green" : "pill-amber"}">${isCleared ? "Cashier Verified ✓" : "Pending Cashier"}</span>
      </div>
      <div class="info-kv-grid mt-12">
        <div class="info-kv"><span>Scholarship</span><strong>${escapeHtml(r.scholarship_type || "Not Scholar")}</strong></div>
        <div class="info-kv"><span>Initial Payment</span><strong>${escapeHtml(formatPeso(r.amount_paid))}</strong></div>
        <div class="info-kv"><span>Payment Status</span><strong>${escapeHtml(r.payment_status || "Unpaid")}</strong></div>
        <div class="info-kv"><span>Official Receipt #</span><strong>${escapeHtml(r.or_number || "Pay at Cashier")}</strong></div>
      </div>
    `;
  }

  if (metaGrid) {
    metaGrid.innerHTML = `
      <div><strong>Student:</strong> ${escapeHtml(r.student_name)}${r.student_id && r.student_id !== "N/A" ? ` (${escapeHtml(r.student_id)})` : ""}</div>
      ${info.campus ? `<div><strong>Campus:</strong> ${escapeHtml(info.campus)}</div>` : ""}
      ${(info.course || r.program) ? `<div><strong>Program / Level:</strong> ${escapeHtml(info.course || r.program)} (${escapeHtml(info.yearLevel || "—")})</div>` : ""}
      <div><strong>Gmail:</strong> ${escapeHtml(r.followup_email || "—")}</div>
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
        <h4 style="color:${r.status === "Needs Follow-Up" ? "#92400e" : "var(--green)"};">Registrar Status Summary</h4>
        <p class="mt-4">${escapeHtml(r.admin_remarks)}</p>
      `;
    } else {
      remarksBox.classList.add("hidden");
    }
  }

  const allReqs = getAllReqsForRecord(r, info);
  const verifiedSet = new Set(Array.isArray(r.verified_docs) ? r.verified_docs : []);

  if (checklistEl) {
    if (allReqs.length === 0) {
      checklistEl.innerHTML = `<span class="subtext">No specific physical requirement checklist attached.</span>`;
    } else {
      checklistEl.innerHTML = allReqs
        .map((req) => {
          if (r.status === "Completed" || (!missingSet.has(req) && verifiedSet.has(req))) {
            return `<div class="tracker-req-row req-ok"><span>✓ ${escapeHtml(req)}</span><span class="pill pill-green">${r.status === "Completed" ? "Verified" : "Ready to Bring"}</span></div>`;
          }
          return `<div class="tracker-req-row req-miss"><span>⚠ ${escapeHtml(req)}</span><span class="pill pill-red">Missing — Must Catch Up</span></div>`;
        })
        .join("");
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

const mobileJumpPassBtn = document.getElementById("mobile-jump-pass-btn");
if (mobileJumpPassBtn) {
  mobileJumpPassBtn.addEventListener("click", () => {
    switchToTab("kiosk");
    const target = document.getElementById("my-enrollment-section")?.classList.contains("hidden")
      ? document.getElementById("ticket-preview")
      : document.getElementById("my-enrollment-section");
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

// =========================================================================
// UNIFIED TAB SWITCHING & AUTO-SLIDE NAV TABS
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
      virtualScroll += direction * (dt * 0.032);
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
// STAFF-ONLY STUDENT DIRECTORY (PROGRAM FOLDERS -> COMPLETE / PENDING -> YR)
// =========================================================================
let activeSortedLevel = "ALL";
let latestSortedPayload = null;
const sortedFolderState = {
  programKey: null,
  statusGroup: null,
  collapsedYears: new Set(),
};

function renderStudentRowHtml(st, idx, isStaff) {
  return `
    <div class="queue-item">
      <div>
        <strong>${idx + 1}. ${escapeHtml(st.student_name)}</strong>
        <div class="subtext">
          <code>${escapeHtml(st.queue_number)}</code> • ID: ${escapeHtml(st.student_id)} • ${escapeHtml(st.year_level || "—")} • ${escapeHtml(st.transaction_type)}
          ${st.pickup_day ? ` • <strong>${escapeHtml(st.pickup_day)} (${escapeHtml(st.pickup_date || "")})</strong>` : ""}
        </div>
      </div>
      <div class="btn-group">
        ${statusPill(st.status, st.pickup_claimed)}
        ${
          isStaff
            ? `<button type="button" class="btn btn-outline btn-sm js-check-info-btn" data-ref="${escapeHtml(st.reference_number)}">Check Info</button>`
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
    container.innerHTML = `<div class="empty-cell">No students found in this mode/filter yet.</div>`;
    return;
  }

  const programMap = new Map();
  students.forEach((st) => {
    const lvl = st.education_level || "Other Services";
    const prog = st.program || "Other";
    const key = `${lvl}||${prog}`;
    if (!programMap.has(key)) programMap.set(key, { level: lvl, program: prog, items: [] });
    programMap.get(key).items.push(st);
  });

  if (sortedFolderState.programKey && !programMap.has(sortedFolderState.programKey)) {
    sortedFolderState.programKey = null;
    sortedFolderState.statusGroup = null;
  }

  if (sortedFolderState.programKey && sortedFolderState.statusGroup) {
    const folder = programMap.get(sortedFolderState.programKey);
    const wantComplete = sortedFolderState.statusGroup === "complete";
    const filtered = folder.items.filter((s) => Boolean(s.is_complete) === wantComplete);
    const labelText = wantComplete ? "Complete" : "Pending / Not Complete";

    const byYear = new Map();
    filtered.forEach((s) => {
      const yr = s.year_level || "Unspecified Level";
      if (!byYear.has(yr)) byYear.set(yr, []);
      byYear.get(yr).push(s);
    });

    let yearsHtml = "";
    if (byYear.size === 0) {
      yearsHtml = `<div class="empty-cell">No ${wantComplete ? "complete" : "pending"} students in ${escapeHtml(folder.program)} yet.</div>`;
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
          <button type="button" class="sorted-crumb-link js-crumb-root">All Programs</button>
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
          <button type="button" class="sorted-crumb-link js-crumb-root">All Programs</button>
          <span>›</span>
          <span>${escapeHtml(folder.program)} (${escapeHtml(folder.level)})</span>
        </div>
        <button type="button" class="btn btn-outline btn-sm js-crumb-root">← Back to Programs</button>
      </div>

      <div class="status-boxes-grid">
        <button type="button" class="status-folder-box box-complete js-open-status-box" data-status-group="complete">
          <div class="status-box-head">
            <span class="status-box-title">Complete (Verified)</span>
            <strong class="status-box-count">${completeList.length}</strong>
          </div>
          <p class="subtext">Click to view verified students by year level</p>
          <div class="folder-stats">${buildYearSummary(completeList)}</div>
        </button>

        <button type="button" class="status-folder-box box-incomplete js-open-status-box" data-status-group="incomplete">
          <div class="status-box-head">
            <span class="status-box-title">Pending / Not Complete</span>
            <strong class="status-box-count">${incompleteList.length}</strong>
          </div>
          <p class="subtext">Click to view pending or follow-up students by year level</p>
          <div class="folder-stats">${buildYearSummary(incompleteList)}</div>
        </button>
      </div>
    `;
    return;
  }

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
          <span>${escapeHtml(lvl)}</span>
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
                    <span class="pill pill-green">${compCount} Complete</span>
                    <span class="pill pill-amber">${incCount} Pending</span>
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
          <span>Matching Students for "${escapeHtml(searchVal)}"</span>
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
if (sortedSearchInput) sortedSearchInput.addEventListener("input", loadSortedStudents);

// =========================================================================
// MAIN STATE LOADER & REGISTRAR WORKFLOW
// =========================================================================
let latestQueueState = null;
let activeTriage = "ALL";
let activePickupDay = "ALL";

async function loadState() {
  const sortByEl = document.getElementById("sort-by");
  const sortOrderEl = document.getElementById("sort-order");
  const filterStatusEl = document.getElementById("filter-status");
  const filterTypeEl = document.getElementById("filter-type");
  const tableSearchEl = document.getElementById("reg-table-search");

  const params = new URLSearchParams({
    sort_by: sortByEl ? sortByEl.value : "arrival_seq",
    order: sortOrderEl ? sortOrderEl.value : "desc",
    status: filterStatusEl ? filterStatusEl.value : "ALL",
    transaction_type: filterTypeEl ? filterTypeEl.value : "ALL",
    triage: activeTriage,
    pickup_day: activePickupDay,
    q: tableSearchEl ? tableSearchEl.value.trim() : "",
  });

  try {
    const res = await fetch(`/api/state?${params.toString()}`);
    if (res.status === 401) { navigateWithFade("/login"); return; }
    if (!res.ok) return;

    const data = await safeJson(res);
    latestQueueState = data;

    (data.transactions || []).forEach((r) => {
      if (r && r.reference_number) recordsCacheByRef.set(r.reference_number, r);
    });

    renderStudentEnrollmentTracker(data);
    renderRegistrar(data);
    renderServiceBreakdown(data);
    renderDsaMetrics(data.dsa_metrics, data);
  } catch (err) {
    console.error("Failed to fetch state:", err);
  }
}

function renderRegistrar(data) {
  const totalEl = document.getElementById("stat-total");
  if (!totalEl) return;

  const isDemo = Boolean(data.demo_mode);
  const topBtn = document.getElementById("toggle-demo-mode-btn");
  const bannerBtn = document.getElementById("banner-toggle-demo-btn");
  const bannerTitle = document.getElementById("staff-mode-title");
  const bannerSub = document.getElementById("staff-mode-sub");

  if (topBtn) {
    topBtn.dataset.demo = isDemo ? "1" : "0";
    topBtn.textContent = isDemo ? "Exit Demo (Go Live)" : "Demo Sandbox (200 NPCs)";
    topBtn.className = `btn btn-sm ${isDemo ? "btn-primary" : "btn-secondary"}`;
  }
  if (bannerBtn) {
    bannerBtn.textContent = isDemo ? "Switch Back to Live Work Mode" : "Open Demo Sandbox (200 NPCs)";
    bannerBtn.className = `btn btn-sm ${isDemo ? "btn-outline" : "btn-primary"}`;
  }
  if (bannerTitle) {
    bannerTitle.textContent = isDemo ? "DEMO SANDBOX ACTIVE (200 NPCs)" : "LIVE WORK MODE (Real Students Only — 0 NPCs)";
  }
  if (bannerSub) {
    bannerSub.textContent = isDemo
      ? "Showing isolated Demo Sandbox data. Real Google/student enrollments are kept completely separate."
      : "Clean production database showing only real enrolled students. Switch to Demo Sandbox anytime to test with 200 NPCs.";
  }

  const stats = data.stats || {};
  totalEl.textContent = stats.total ?? 0;
  document.getElementById("stat-waiting").textContent = stats.waiting ?? 0;
  document.getElementById("stat-followup").textContent = stats.followup ?? 0;
  document.getElementById("stat-completed").textContent = stats.completed ?? 0;
  document.getElementById("stat-claimed").textContent = stats.claimed ?? 0;
  document.getElementById("stat-cancelled").textContent = stats.cancelled ?? 0;

  const mobileHeroEl = document.getElementById("mobile-hero-status");
  if (mobileHeroEl) {
    const modeTag = isDemo ? "DEMO" : "LIVE";
    mobileHeroEl.textContent = `${modeTag}: ${stats.waiting ?? 0} Pending • ${stats.completed ?? 0} Verified`;
  }

  const tc = data.triage_counts || {};
  const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val ?? 0; };
  setTxt("tc-all", tc.all);
  setTxt("tc-waiting", tc.waiting);
  setTxt("tc-followup", tc.needs_followup);
  setTxt("tc-unpaid", tc.unpaid_cashier);
  setTxt("tc-ready", tc.ready_pickup);
  setTxt("tc-claimed", tc.claimed);

  const dayCounts = data.pickup_day_counts || {};
  ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].forEach((d) => {
    const dc = dayCounts[d] || {};
    setTxt(`pd-${d}`, dc.pending ?? 0);
  });

  const tbody = document.getElementById("transactions-tbody");
  if (!tbody) return;

  const transactions = data.transactions || [];
  if (transactions.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">${isDemo ? "No demo records match filter." : "No real students enrolled yet (Live Work Mode)."}</td></tr>`;
    return;
  }

  tbody.innerHTML = transactions
    .map((r) => {
      const info = parseEnrollmentNotes(r.notes);
      const missingCount = (r.missing_docs && r.missing_docs.length) || info.missingDocs.length;
      const cashierPill = r.cashier_verified
        ? `<span class="pill pill-green">${r.scholarship_type === "Full Scholar / DepEd Voucher" ? "Voucher Verified" : `Paid ${formatPeso(r.amount_paid)} ✓`}</span>`
        : `<span class="pill pill-amber">${Number(r.amount_paid || 0) > 0 ? `${formatPeso(r.amount_paid)} (Unverified)` : "Pay at Cashier"}</span>`;

      const progTag = info.course || r.program
        ? `<span class="pill pill-blue">${escapeHtml(info.course || r.program)}</span>`
        : "";
      const missTag = missingCount > 0
        ? `<span class="pill pill-red">${missingCount} Missing</span>`
        : "";

      const schedCell = r.pickup_day
        ? `<strong>${escapeHtml(r.pickup_day)}</strong><br/><small class="subtext">${escapeHtml(r.pickup_date || "")} • ${escapeHtml(r.pickup_time || "")}</small>`
        : `<span class="subtext">Unscheduled</span>`;

      let actionBtns = `<button type="button" class="btn btn-outline btn-sm js-check-info-btn" data-ref="${escapeHtml(r.reference_number)}">Check Info</button>`;
      if (r.status === "Waiting" || r.status === "Needs Follow-Up") {
        actionBtns += `<button type="button" class="btn btn-success btn-sm js-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Completed">Complete</button>`;
      } else if (r.status === "Completed" && !r.pickup_claimed) {
        actionBtns += `<button type="button" class="btn btn-primary btn-sm js-toggle-claim-btn" data-ref="${escapeHtml(r.reference_number)}" data-claimed="1">Claim ✓</button>`;
      }

      return `
        <tr>
          <td><strong>${escapeHtml(r.queue_number)}</strong><br/><small class="subtext"><code>${escapeHtml(r.reference_number)}</code></small></td>
          <td><strong>${escapeHtml(r.student_name)}</strong><br/><small class="subtext">${escapeHtml(r.student_id)}${r.followup_email ? ` • ${escapeHtml(r.followup_email)}` : ""}</small></td>
          <td><strong>${escapeHtml(r.transaction_type)}</strong><div class="mt-4 btn-group">${progTag}${missTag}</div></td>
          <td><div><strong>${escapeHtml(r.scholarship_type || "Not Scholar")}</strong></div><div class="mt-4">${cashierPill}</div></td>
          <td>${statusPill(r.status, r.pickup_claimed)}</td>
          <td>${schedCell}</td>
          <td><div class="btn-group">${actionBtns}</div></td>
        </tr>`;
    })
    .join("");
}

function renderServiceBreakdown(data) {
  const container = document.getElementById("service-breakdown");
  if (!container) return;

  const counts = data.service_breakdown || {};
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, c]) => sum + Number(c || 0), 0);
  if (entries.length === 0 || total === 0) {
    container.innerHTML = `<div class="empty-cell">No service data recorded yet.</div>`;
    return;
  }

  container.innerHTML = entries
    .map(([service, count]) => {
      const pct = Math.round((Number(count) / total) * 100);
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
  if (!fifoEl || !metrics || Object.keys(metrics).length === 0) return;

  fifoEl.textContent = metrics.fifo_size ?? 0;
  document.getElementById("dsa-heap-size").textContent = metrics.heap_size ?? 0;
  document.getElementById("dsa-hash-entries").textContent = metrics.hash_entries ?? 0;
  document.getElementById("dsa-hash-load").textContent = `${metrics.hash_capacity ?? 0} (${metrics.hash_load_factor ?? 0})`;

  const heapBox = document.getElementById("visual-heap");
  if (heapBox) {
    const heapItems = data.priority_waiting || [];
    heapBox.innerHTML =
      heapItems.length === 0
        ? `<span class="subtext">Heap is currently empty.</span>`
        : heapItems
            .slice(0, 12)
            .map((item, idx) => {
              const q = item.queue_number;
              const p = item.priority_level ? ` (P${item.priority_level})` : "";
              const rootCls = idx === 0 ? " root-node" : "";
              const arrow = idx < Math.min(heapItems.length, 12) - 1 ? `<span class="node-arrow">→</span>` : "";
              return `<span class="node-chip${rootCls}">${escapeHtml(q)}${escapeHtml(p)}</span>${arrow}`;
            })
            .join("");
  }

  const fifoBox = document.getElementById("visual-fifo");
  if (fifoBox) {
    const fifoItems = data.fifo_waiting || [];
    fifoBox.innerHTML =
      fifoItems.length === 0
        ? `<span class="subtext">FIFO Queue is currently empty.</span>`
        : fifoItems
            .slice(0, 12)
            .map((item, idx) => {
              const arrow = idx < Math.min(fifoItems.length, 12) - 1 ? `<span class="node-arrow">→</span>` : "";
              return `<span class="node-chip">${escapeHtml(item.queue_number)}</span>${arrow}`;
            })
            .join("");
  }

  const hashBox = document.getElementById("visual-hash");
  if (hashBox) {
    const buckets = metrics.bucket_snapshot || [];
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
// STUDENT ENROLLMENT FORM HELPERS & BARCODE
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
    summaryEl.innerHTML = `All Physical Requirements Ready (${checked.length}/${boxes.length} checked). You will receive your Monday–Saturday submission &amp; claiming date immediately.`;
    if (incompleteWrap) incompleteWrap.classList.add("hidden");
    if (allowCb) allowCb.checked = false;
  } else {
    summaryEl.className = "req-status-summary req-status-missing mt-12";
    summaryEl.innerHTML = `<strong>Pending Requirements (${checked.length}/${boxes.length} ready):</strong> You will need to catch up and submit: ${escapeHtml(missing.join(", "))}.`;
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
    let scholarshipType = "Not Scholar";
    let paymentStatus = "Unpaid (Pay at School Cashier)";
    let amountPaid = 0;
    let orNumber = "";
    let checkedReqs = [];
    let missingReqs = [];

    if (isEnrollmentService(txType)) {
      const campus = document.getElementById("cmdi_campus")?.value || "";
      const prevProgram = document.getElementById("cmdi_prev_program")?.value || "";
      const program = document.getElementById("cmdi_program")?.value || "";
      const yearLevel = document.getElementById("cmdi_year_level")?.value || "";
      const mobile = document.getElementById("cmdi_mobile")?.value.trim() || "";
      const guardian = document.getElementById("cmdi_guardian")?.value.trim() || "";
      const allowIncomplete = document.getElementById("cmdi_allow_incomplete")?.checked;

      scholarshipType = document.getElementById("cmdi_scholarship")?.value || "Not Scholar";
      const payMode = document.getElementById("cmdi_payment_mode")?.value || "unpaid";
      const rawAmt = document.getElementById("cmdi_amount_paid")?.value || "0";
      orNumber = (document.getElementById("cmdi_or_number")?.value || "").trim().toUpperCase();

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

      let vPay = true;
      if (scholarshipType === "Full Scholar / DepEd Voucher") {
        paymentStatus = "Fully Covered (Scholar/Voucher)";
        amountPaid = 0;
      } else if (payMode === "paid") {
        amountPaid = Number(rawAmt);
        if (Number.isNaN(amountPaid) || amountPaid <= 0 || amountPaid > 500) {
          vPay = setFieldError("cmdi_amount_paid", "err-cmdi_amount_paid", "Enter an amount between PHP 1.00 and PHP 500.00 maximum.");
        } else {
          paymentStatus = "Initial Downpayment Paid";
        }
      } else {
        paymentStatus = "Unpaid (Pay at School Cashier)";
        amountPaid = 0;
      }

      if (!vCampus || !vProg || !vYear || !vMob || !vGuard || !vPrev || !vPay) {
        showToast("Please fix the highlighted enrollment or Cashier fields.", true);
        return;
      }

      const allReqBoxes = Array.from(document.querySelectorAll(".js-cmdi-req"));
      checkedReqs = allReqBoxes.filter((cb) => cb.checked).map((cb) => cb.value);
      missingReqs = allReqBoxes.filter((cb) => !cb.checked).map((cb) => cb.value);

      if (missingReqs.length > 0 && !allowIncomplete) {
        showToast("You have unchecked requirements. Please check all items or acknowledge the Pending Requirements box.", true);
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
        `Scholar: ${scholarshipType}`,
        `Contact: ${mobile} | Guardian: ${guardian}`,
        `Docs: ${checkedReqs.join("; ")}`,
      ];
      if (missingReqs.length > 0) parts.push(`MissingDocs: ${missingReqs.join("; ")}`);
      if (concernVal !== "None") parts.push(`Concern: ${concernVal}`);
      if (extraNotes) parts.push(`Notes: ${extraNotes}`);
      finalNotes = parts.join(" || ");
    } else if (concernVal !== "None") {
      const parts = [`Type: ${studentType}`, `Concern: ${concernVal}`];
      if (extraNotes) parts.push(`Notes: ${extraNotes}`);
      finalNotes = parts.join(" || ");
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Scheduling...";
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
          scholarship_type: scholarshipType,
          payment_status: paymentStatus,
          amount_paid: amountPaid,
          or_number: orNumber,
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
      const verifyCode = generateSmartVerifyCode(r, programCodeForTicket);
      const parsed = parseEnrollmentNotes(r.notes);

      document.getElementById("ticket-preview").innerHTML = `
        <div class="ticket-card">
          <div class="subtext" style="font-weight:700;text-transform:uppercase;">Express Claim Code</div>
          <div class="ticket-q">${escapeHtml(r.queue_number)}</div>
          <div class="ticket-ref">Reference: <code>${escapeHtml(r.reference_number)}</code></div>
          ${statusPill(r.status, r.pickup_claimed)}
          <div><span class="wait-badge">${escapeHtml(r.pickup_day)}, ${escapeHtml(r.pickup_date)} • ${escapeHtml(r.pickup_time)}</span></div>
          <div><span class="ticket-verify-code">${escapeHtml(verifyCode)}</span></div>
          <div class="ticket-barcode">${buildBarcodeSvg(verifyCode)}</div>
          <div class="ticket-details">
            <div><strong>Student:</strong> ${escapeHtml(r.student_name)}${r.student_id && r.student_id !== "N/A" ? ` (${escapeHtml(r.student_id)})` : ""}</div>
            <div><strong>Gmail:</strong> ${escapeHtml(r.followup_email)}</div>
            <div><strong>Service:</strong> ${escapeHtml(r.transaction_type)}</div>
            ${parsed.course ? `<div><strong>Program / Level:</strong> ${escapeHtml(parsed.course)} (${escapeHtml(parsed.yearLevel)})</div>` : ""}
            <div><strong>Scholarship:</strong> ${escapeHtml(r.scholarship_type)}</div>
            <div><strong>Cashier Initial Payment:</strong> ${escapeHtml(formatPeso(r.amount_paid))} (${escapeHtml(r.payment_status)})</div>
            ${r.catchup_deadline ? `<div style="color: var(--red);"><strong>Catch-Up Deadline:</strong> ${escapeHtml(r.catchup_deadline)}</div>` : ""}
            ${parsed.missingDocs.length > 0 ? `<div style="color: var(--red);"><strong>Pending Items:</strong> ${escapeHtml(parsed.missingDocs.join(", "))}</div>` : ""}
            <div><strong>Registrar Hours:</strong> Monday – Saturday, 8:00 AM – 5:00 PM</div>
          </div>
          <div class="mt-12 no-print">
            <button type="button" class="btn btn-outline btn-sm" onclick="window.print()">Print / Save Claim Pass</button>
          </div>
        </div>`;

      const kioskGrid = document.getElementById("kiosk-request-grid");
      if (kioskGrid && txType === "Enrollment Assistance") {
        delete kioskGrid.dataset.userExpanded;
      }

      e.target.reset();
      updateStudentIdRequirement();
      toggleEnrollmentPanel();
      toggleConcernBox();
      updateCashierControls();
      showToast(
        data.email_sent
          ? `Claim Code ${r.queue_number} scheduled for ${r.pickup_day}, ${r.pickup_date}!`
          : `Claim Code ${r.queue_number} scheduled (${data.email_detail || "Saved in tracker"})`,
        false
      );
      loadState();
    } catch {
      showToast("Network error while submitting request.", true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Submit & Get My Campus Schedule";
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
    box.innerHTML = `<span class="text-red">Enter a Claim Code, Reference #, or Student ID.</span>`;
    return;
  }
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&method=hash`);
    const data = await safeJson(res);
    if (!res.ok || !data.results || data.results.length === 0) {
      box.innerHTML = `<span class="text-red">No matching claim pass found for your account.</span>`;
      return;
    }
    box.innerHTML = data.results
      .map(
        (r) => `
      <div class="queue-item mt-12">
        <div>
          <strong>${escapeHtml(r.queue_number)}</strong> — ${escapeHtml(r.transaction_type)}
          ${r.pickup_day ? `<div class="subtext">Scheduled: ${escapeHtml(r.pickup_day)}, ${escapeHtml(r.pickup_date || "")} (${escapeHtml(r.pickup_time || "")})</div>` : ""}
        </div>
        ${statusPill(r.status, r.pickup_claimed)}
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
// REGISTRAR / ADMIN ACTIONS (EXPRESS CODE LOOKUP, TRIAGE, MON-SAT, VERIFY)
// =========================================================================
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

async function toggleClaimed(refNum, claimed) {
  try {
    const res = await fetch(`/api/requests/${encodeURIComponent(refNum)}/pickup-claimed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ claimed }),
    });
    const data = await safeJson(res);
    if (!res.ok) { showToast(data.error || "Update failed.", true); return; }
    showToast(data.message || "Updated claim status!");
    loadState();
    loadSortedStudents();
  } catch {
    showToast("Failed to update claim status.", true);
  }
}

window.updateStatus = updateStatus;
window.openCheckInfoModal = openCheckInfoModal;

async function submitAdminVerification(refNum, action, triggerBtn, openNext = false) {
  const cbs = Array.from(document.querySelectorAll(".js-admin-req-cb"));
  const verifiedDocs = cbs.filter((c) => c.checked).map((c) => c.value);
  const missingDocs = cbs.filter((c) => !c.checked).map((c) => c.value);
  const remarks = document.getElementById("admin-verify-remarks")?.value.trim() || "";
  const cashierVerified = Boolean(document.getElementById("adm-cashier-verified")?.checked);
  const amountPaid = Number(document.getElementById("adm-amount-paid")?.value || 0);
  const orNumber = document.getElementById("adm-or-number")?.value.trim() || "";
  const pickupDay = document.getElementById("adm-pickup-day")?.value || "";
  const pickupTime = document.getElementById("adm-pickup-time")?.value || "";
  const catchupDeadline = document.getElementById("adm-catchup-deadline")?.value || "";
  const pickupItems = document.getElementById("adm-pickup-items")?.value.trim() || "";

  if (Number.isNaN(amountPaid) || amountPaid < 0 || amountPaid > 500) {
    showToast("Cashier initial payment must be between PHP 0.00 and PHP 500.00 maximum.", true);
    return;
  }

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
        cashier_verified: action === "complete" ? true : cashierVerified,
        amount_paid: amountPaid,
        or_number: orNumber,
        pickup_day: pickupDay,
        pickup_time: pickupTime,
        catchup_deadline: catchupDeadline,
        pickup_items: pickupItems,
      }),
    });
    const data = await safeJson(res);
    if (!res.ok) {
      showToast(data.error || "Verification update failed.", true);
      if (triggerBtn) triggerBtn.disabled = false;
      return;
    }
    showToast(data.message || "Saved & notified student!", data.email_sent === false);
    await loadState();
    loadSortedStudents();

    if (openNext && latestQueueState && Array.isArray(latestQueueState.transactions)) {
      const nextPending = latestQueueState.transactions.find(
        (t) => t.reference_number !== refNum && (t.status === "Waiting" || t.status === "Needs Follow-Up")
      );
      if (nextPending) {
        openCheckInfoModal(nextPending.reference_number);
        return;
      }
      showToast("All visible pending students have been reviewed!");
    }
    closeCheckInfoModal();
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
  const claimBtn = e.target.closest(".js-toggle-claim-btn");
  if (claimBtn) {
    if (claimBtn.dataset.ref) {
      toggleClaimed(claimBtn.dataset.ref, claimBtn.dataset.claimed === "1");
      if (claimBtn.closest("#check-info-modal")) closeCheckInfoModal();
    }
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
    submitAdminVerification(
      adminVerifyBtn.dataset.ref,
      adminVerifyBtn.dataset.action,
      adminVerifyBtn,
      adminVerifyBtn.dataset.next === "1"
    );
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
  if (!q) { showToast("Enter a Claim Code (Q-XXXX), Reference #, or Student ID.", true); return; }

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
      <div class="express-result-card mt-12">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <strong style="font-size:1.05rem;color:var(--navy);">${escapeHtml(r.queue_number)}</strong> —
            <strong>${escapeHtml(r.student_name)}</strong> (${escapeHtml(r.student_id)})
          </div>
          ${statusPill(r.status, r.pickup_claimed)}
        </div>
        <div class="subtext">
          ${escapeHtml(r.program || "—")} • ${escapeHtml(r.transaction_type)} •
          Scholarship: <strong>${escapeHtml(r.scholarship_type || "Not Scholar")}</strong> •
          Cashier: <strong>${formatPeso(r.amount_paid)} ${r.cashier_verified ? "(Verified)" : "(Pending)"}</strong>
        </div>
        <div class="subtext">
          Campus Schedule: <strong>${escapeHtml(r.pickup_day ? `${r.pickup_day}, ${r.pickup_date} (${r.pickup_time})` : "Unscheduled")}</strong> •
          Release: <strong>${escapeHtml(r.pickup_items || "COR & School ID")}</strong>
        </div>
        <div class="btn-group mt-4">
          <button type="button" class="btn btn-outline btn-sm js-check-info-btn" data-ref="${escapeHtml(r.reference_number)}">Check Info / Verify</button>
          ${r.status !== "Completed" && r.status !== "Cancelled" ? `<button type="button" class="btn btn-success btn-sm js-status-btn" data-ref="${escapeHtml(r.reference_number)}" data-status="Completed">Quick Complete</button>` : ""}
          ${r.status === "Completed" && !r.pickup_claimed ? `<button type="button" class="btn btn-primary btn-sm js-toggle-claim-btn" data-ref="${escapeHtml(r.reference_number)}" data-claimed="1">Mark COR Claimed ✓</button>` : ""}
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

document.querySelectorAll("#triage-pill-row .triage-pill").forEach((pill) => {
  pill.addEventListener("click", () => {
    document.querySelectorAll("#triage-pill-row .triage-pill").forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");
    activeTriage = pill.dataset.triage || "ALL";
    loadState();
  });
});

document.querySelectorAll("#pickup-day-strip .pickup-day-pill").forEach((pill) => {
  pill.addEventListener("click", () => {
    document.querySelectorAll("#pickup-day-strip .pickup-day-pill").forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");
    activePickupDay = pill.dataset.day || "ALL";
    loadState();
  });
});

["filter-status", "filter-type", "sort-by", "sort-order"].forEach((id) => {
  const el = document.getElementById(id);
  if (el) el.addEventListener("change", loadState);
});

const regTableSearch = document.getElementById("reg-table-search");
if (regTableSearch) regTableSearch.addEventListener("input", loadState);

const batchScheduleBtn = document.getElementById("batch-schedule-btn");
if (batchScheduleBtn) {
  batchScheduleBtn.addEventListener("click", async () => {
    batchScheduleBtn.disabled = true;
    try {
      const res = await fetch("/api/requests/batch-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await safeJson(res);
      showToast(res.ok ? (data.message || "Balanced across Monday–Saturday!") : (data.error || "Scheduling failed."), !res.ok);
      if (res.ok) loadState();
    } catch {
      showToast("Network error scheduling records.", true);
    } finally {
      batchScheduleBtn.disabled = false;
    }
  });
}

async function handleSeedDemo(btn) {
  btn.disabled = true;
  try {
    const res = await fetch("/api/demo/seed", { method: "POST" });
    const data = await safeJson(res);
    showToast(res.ok ? (data.message || "Loaded 200 Demo NPCs!") : (data.error || "Failed."), !res.ok);
    if (res.ok) {
      await loadState();
      await loadSortedStudents();
      if (document.getElementById("admin-users-tbody")) loadAdminUsers();
    }
  } catch {
    showToast("Network error loading sample students.", true);
  } finally {
    btn.disabled = false;
  }
}

["seed-demo-students-btn", "seed-demo-reg-btn"].forEach((id) => {
  const btn = document.getElementById(id);
  if (btn) btn.addEventListener("click", () => handleSeedDemo(btn));
});

const resetBtn = document.getElementById("reset-demo-btn");
if (resetBtn) {
  resetBtn.addEventListener("click", async () => {
    if (!confirm("Clear all records in the current mode?")) return;
    try {
      const res = await fetch("/api/demo/reset", { method: "POST" });
      const data = await safeJson(res);
      if (!res.ok) { showToast(data.error || "Reset failed.", true); return; }
      recordsCacheByRef.clear();
      currentTrackerRef = null;
      showToast(data.message || "Records cleared.");
      loadState();
      loadSortedStudents();
    } catch {
      showToast("Failed to reset records.", true);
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
                                           


