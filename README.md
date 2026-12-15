# VitaCall: Mobile-Accessible Health Request & Monitoring System
### University of Science and Technology of Southern Philippines (USTP) — Villanueva Campus
**Project Proposal Implementation — Group 1**  
*Submitted To: Ms. Norvilyn M. Malingin & Ms. Trisha B. Posadas*  
*Submitted By: Betco, Venus | Datu-imam, Baby Manis | Go, Franz Clyde Rian | Maniscan, Jelly Quen | Pagtalunan, Harvey Lloyd*

---

## 🌟 Overview

**VitaCall** is a secure, responsive, mobile-first web application designed for college students living in boarding houses and dormitories in Villanueva, Misamis Oriental. When students fall ill with acute conditions (fever, flu, gastroenteritis), they often lack transportation, energy, or companions to visit the campus clinic.

VitaCall bridges this gap by allowing students to request on-site boarding house checkups, routing requests through a **Doctor-led Triage & Validation Workflow**, enabling campus nurses to conduct on-site vitals assessments, and empowering the Campus Physician to diagnose, prescribe, digitally sign, and issue **tamper-resistant, verifiable digital medical certificates** — while providing **comprehensive system administration, AES-256 encryption at rest, security monitoring, and real-time analytics**.

---

## 🚀 Quick Start

The app runs on port `3000`.

- **Web Application URL:** [http://localhost:3000](http://localhost:3000)

### To run manually:
```bash
npm install
npm start
```

### To run tests and build checks:
```bash
# Run automated test suite (uses an isolated temporary database via VITACALL_DATA_DIR; never touches data/)
npm test

# Run build / syntax compilation check
npm run build
```

---

## 🩺 1. Role Model & End-to-End Checkup Workflow

### 👨‍⚕️ Campus Doctor (`role: 'doctor'` — Dr. Roberto Santos, MD)
- **Pending Triage Queue & Nurse Assignment**: New student checkup requests arrive in the Doctor's **Pending Triage Queue**, where the doctor reviews symptoms/urgency and assigns the request to an active Campus Nurse (`POST /api/requests/:id/assign`).
- **Live Triage, Nurse Dispatch & Validation Queue**: Real-time `GET /api/live-sync` polling (every 5 seconds when visible; paused on hidden tabs) updates the Doctor's **Live Nurse Dispatch & Availability** panel, request status badges (`En Route`, `In Progress`), compact dispatch progress strips, open triage/reassignment nurse selector option labels (showing prioritized real-time activity: Off Duty, 🔴 En Route with boarding house, 🟠 On-site / In Progress, 🟡 Assigned / waiting, 🟢 Available plus open count, while preserving current selections and typed triage notes), and counters automatically with row flash highlights and instant in-app notifications when a nurse marks **En Route** or **In Progress**. Assigning a busy (`En Route` or `In Progress`) nurse prompts via an in-page confirmation dialog, while off-duty nurses remain blocked client-side and server-side (`409`).
- **Clinical Validation, Diagnosis & Prescription**: Reviews the nurse's on-site checkup findings (vital signs, physical observations, and nurse notes) and enters the **Official Clinical Diagnosis**, **Prescribed Medication**, care recommendations, excused dates, certificate validity date, and physician remarks.
- **Digital Signature Pad (Draw, Upload & 1-Click Apply)**: The doctor can draw or upload their digital signature on their Profile (`#profSignatureCanvas`) and apply it to certificates with one click (`applySavedDoctorSignatureOneClick()`).
- **Weekly Shift Schedule & Leave / Unavailable Dates**: The doctor manages their weekly duty hours and leave/unavailable date ranges in Doctor Settings (`#doctorScheduleSection`), exposed via `GET /api/doctor/availability`.
- **Sign & Send to Student**: Only the doctor can click **Sign & Send to Student** (`POST /api/requests/:id/doctor-validate` / `POST /api/certificates/:id/sign-and-send`), which seals the final certificate with a keyed HMAC-SHA256 integrity hash (re-verified on view and public QR lookup), generates the official QR code, marks the request complete, and sends the notification to the student.
- **Return to Nurse**: If corrections are needed on the nurse's checkup findings, the doctor can click **Return to Nurse** (`POST /api/requests/:id/return-to-nurse`) with a revision note so the nurse can fix and resubmit the checkup.

### 🩺 Campus Nurse / Health Personnel (`role: 'personnel'` — Nurse Sarah Alcantara, RN)
- **Assigned Patients Only**: Nurses only see their own assigned patients (`GET /api/requests`); they cannot view the pending triage queue or assign requests to themselves.
- **Strict Step-by-Step Field Workflow**: Nurses must follow the steps in strict order:
  1. **Assigned** →
  2. **En Route** →
  3. **In Progress** →
  4. **Record On-Site Checkup** (`POST /api/requests/:id/clinical-record`).
- **Scope of Practice Enforcement (UI & Server)**: During the on-site checkup, nurses can only record **vital signs**, **physical observations**, and **nurse notes**. They are blocked on both the screen and the server (`403 Forbidden` + `NURSE_DIAGNOSIS_REJECTED` audit log) from entering a clinical diagnosis or prescribing medication.
- **Draft Certificate Creation**: Submitting a checkup creates a **draft certificate** (`status: 'draft'`) and moves the request to **Awaiting Doctor Validation** (`status: 'awaiting_doctor'`). The student is not notified yet and cannot view the draft.

### 🎓 Student / Requester (`role: 'requester'` — Harvey Lloyd Pagtalunan)
- **6-Step Progress Tracker & Live Timeline**: The student's active request tracker includes the **Doctor Validation** step (`Request Received` → `Nurse Assigned` → `En Route` → `On-Site Checkup` → `Doctor Validation` → `Completed`) along with a live timestamped timeline.
- **Instant Notification with Open Certificate Button**: Students only receive the `"Your medical certificate is ready"` notification (featuring an **Open Certificate** button) after the doctor signs and sends it.
- **Draft Protection & Direct A4 PDF Download**: Students can never view or download unfinished drafts. Once signed and issued, every student certificate includes a **Download PDF** button that generates a complete, high-resolution A4 PDF certificate.

### 🛡️ Admin / Clinic Director (`role: 'admin'` — Mr. Franz Cruz)
- **Full Oversight & Certificate Revocation**: Retains full oversight across all 8 Admin Console modules (Overview & Analytics, User Management, Immutable Audit Logs, Reports & Exports, Security Management, Data & Backups, Announcements, and System Settings) plus **Certificate Revocation** (`POST /api/admin/certificates/:id/revoke`).
- **Separation of Duties**: Administrators cannot sign or send medical certificates on a doctor's behalf (`403 Forbidden` + `UNAUTHORIZED_SIGN_ATTEMPT` audit log).

---

## 🔒 2. Security, Encryption at Rest & Reliability

- **Session & Authentication Policy (Matches Project Proposal)**:
  - **JWT Expiry**: `12 hours` (`TOKEN_TTL = '12h'` in `lib/config.js`, with matching 12-hour `HttpOnly` auth and CSRF cookie lifetimes in `lib/middleware.js`).
  - **Inactivity Auto-Logout**: `30 minutes` by default (`sessionTimeoutMinutes: 30` in `lib/db.js`), adjustable by the Administrator in System Settings (`PUT /api/admin/settings`) and enforced both server-side and client-side.
  - **Account Lockout**: Automatic account lockout after `5` consecutive failed login attempts for `15 minutes` by default (`maxFailedLoginAttempts: 5`, `lockoutDurationMinutes: 15`, adjustable by the Administrator).
  - **Accessible Password Visibility Toggle & Dedicated Change Password Accordions**: Every password input provides an accessible show/hide toggle (`44px` minimum mobile touch target, `aria-pressed`, resetting and clearing cleanly on modal close/submit/logout). Every role changes its password exclusively through a dedicated **Change Password** Settings accordion (`POST /api/auth/change-password`) with current-password verification, complexity validation, lockout protection, and automatic invalidation of other active sessions (keeping profile/settings saves decoupled).
  - **Clinic-Assisted Password Reset Flow**: Users submit a reset request with their email (`POST /api/auth/forgot-password`), which always returns a neutral confirmation without revealing account existence and logs a pending ticket on the Admin Dashboard (showing the user's name, role, email, registered mobile number, and request time). After verifying the user's identity, the Administrator generates a one-time temporary password (shown once) to send via text message to the mobile number on file, closes the ticket, revokes active sessions, and enforces password change on next login (`mustChangePassword: true` → `403 PASSWORD_CHANGE_REQUIRED` until updated), with full audit logging.
  - **Strict Profile Picture Validation**: Server-side regex (`/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/`) and `300,000`-character limit checked before mutating user records, paired with DOM-safe `createElement('img')` rendering (no `innerHTML` interpolation).
- **AES-256-GCM Encryption at Rest**: Sensitive medical fields — including `diagnosis`, `prescribedMedication`, `prescriptionAndCare`, `nurseNotes`, `symptomsObserved`, and `doctorSignature` — are encrypted at rest (`ENC:v1:...`) in `data/vitacall-db.json` using AES-256-GCM.
- **Privacy-Preserving Public QR Verification (`GET /api/verify-certificate/:code`)**: Public verification only succeeds for doctor-signed, valid certificates (rejecting drafts and revoked certificates) and **never** exposes clinical diagnosis, prescribed medication, vitals, or nurse notes.
- **Tamper-Evident Audit Trail**: Every major action (`TRIAGE_ASSIGNED`, `UNAUTHORIZED_NURSE_ASSIGN_ATTEMPT`, `NURSE_DIAGNOSIS_REJECTED`, `DRAFT_CERTIFICATE_CREATED`, `DOCTOR_VALIDATED_CHECKUP`, `CERTIFICATE_SIGNED_AND_SENT`, `CHECKUP_RETURNED_TO_NURSE`, `DOCTOR_SIGNATURE_UPDATED`, `CERTIFICATE_REVOKED`, `UNAUTHORIZED_SIGN_ATTEMPT`, `PASSWORD_RESET_TICKET_CREATED`, `PASSWORD_RESET_TICKET_CLOSED`, `BACKUP_RESTORED`, `BOOTSTRAP_ADMIN_CREATED`) is recorded with a keyed HMAC-SHA256 hash chain in the immutable audit trail (with automatic archival when exceeding 1,000 entries). *Note: Existing historical audit entries are kept untouched so their cryptographic HMAC hash chain remains verifiable, while all new audit entries and notifications scrub personal names, emails, phones, and boarding house addresses in favor of record IDs.*
- **Standalone Encrypted Backups**: Database snapshots (`POST /api/admin/backups` and scheduled automatic backups) are stored as standalone whole-file **AES-256-GCM** encrypted `.enc` files (`mode 0o600`) inside `data/backups/`, with only metadata and SHA-256 checksums kept in `vitacall-db.json`. Restoring requires administrator password re-entry, verifies the SHA-256 hash and GCM auth tag, and creates an automatic pre-restore safety backup first.
- **COR-Based Student Verification & Data Minimization**:
  - Newly self-registered student accounts start with `verificationStatus: "unverified"` (seeded/existing demo students and staff accounts remain verified). Unverified, pending, or rejected students are blocked server-side (`403 ACCOUNT_UNVERIFIED`) from submitting `POST /api/requests`, logged as `UNVERIFIED_REQUEST_BLOCKED` in security and audit logs.
  - Students upload a Certificate of Registration (COR) (`POST /api/verification/cor`, rate-limited to 5 uploads/hour/user, max 2 MB, validated strictly via magic bytes for JPG, PNG, WebP, or PDF). The file is encrypted at rest with AES-256-GCM inside `data/cor-uploads/` (`mode 0o600`) with zero static/public exposure.
  - Only Administrators can list pending submissions (`GET /api/admin/verifications`), view the decrypted COR (`GET /api/admin/verifications/:userId/cor`), and submit an Approve/Reject decision (`POST /api/admin/verifications/:userId/decision`; rejection requires a reason). Upon approval or rejection, the stored encrypted COR file is immediately deleted on disk in the same operation (data minimization), keeping only status, timestamp, reviewer, and optional rejection reason.
- **Automated Test Suite**: 66/66 tests in `test/unit.test.js` (running against an isolated temporary database via `VITACALL_DATA_DIR`, leaving the real `data/` folder untouched) covering RBAC, CSRF, strict self-hosted CSP, HMAC tampering detection, standalone encrypted backups, non-destructive Firestore sync, production admin bootstrap, PII redaction, doctor schedule/leave & nurse duty-status enforcement, accessible accordion Settings/Profile UI, password show/hide toggles & dedicated Change Password across all roles, clinic-assisted password reset tickets, real-time 5s Doctor/Nurse/Student live-sync, prioritized triage nurse activity dropdowns & dispatch notifications, profile picture validation, mobile bottom-nav & sidebar highlighting, scoped admin toolbar actions, COR-based student verification, certificate PDF lookup/layout & isolation, announcement role targeting & date validation, cloud health/CORS readiness, and proposal security defaults.

### User Record Data Dictionary Notes (Verification Fields)
| Field | Type | Description |
| :--- | :--- | :--- |
| `verificationStatus` | `string` (`unverified` \| `pending` \| `verified` \| `rejected`) | Account COR verification state for `requester` users (`verified` for staff and migrated/seeded accounts). |
| `verifiedAt` | `string \| null` | ISO-8601 timestamp when an Administrator approved the student's COR submission. |
| `verifiedBy` | `string \| null` | Reviewer user ID / display identifier of the Administrator who issued the verification decision. |
| `verificationRejectReason` | `string \| null` | Mandatory reason provided by the Administrator when rejecting a COR submission (cleared upon re-upload or approval). |

---

## 🚀 3. Cloud Deployment (Render / Railway / Fly.io) & First-Run Production Bootstrap

VitaCall runs as a unified Node.js/Express application serving both the frontend (`public/`) and REST API (`/api/*`). Because it requires a Node runtime, `npm start` can be hosted directly from GitHub (`gofranz305/vtacall_2`) on **Render**, **Railway**, or **Fly.io** without opening VS Code.

### Hosting via Render (Blueprint included in `render.yaml`)
1. Generate three distinct **64-character hex keys** (32 bytes each):
   ```bash
   node -e "const c=require('crypto'); console.log('VITACALL_JWT_SECRET='+c.randomBytes(32).toString('hex')+'\nVITACALL_ENCRYPTION_KEY='+c.randomBytes(32).toString('hex')+'\nVITACALL_HMAC_KEY='+c.randomBytes(32).toString('hex'))"
   ```
2. Push your repo to GitHub, open [Render Dashboard](https://dashboard.render.com), choose **New → Blueprint** (or **New → Web Service**), and select `gofranz305/vtacall_2` (`main`).
3. Confirm the commands (`Build Command: npm install && npm run build`, `Start Command: npm start`, `Health Check Path: /api/health`) and enter the environment variables prompted by [render.yaml](file:///c:/vtacall_2/render.yaml):
   - `NODE_ENV=production`
   - `VITACALL_JWT_SECRET`, `VITACALL_ENCRYPTION_KEY`, `VITACALL_HMAC_KEY` (64-char hex keys from step 1)
   - `BOOTSTRAP_ADMIN_EMAIL` (your clinic director email) and `BOOTSTRAP_ADMIN_NAME="Clinic Director"`
   - Optional: set `VITACALL_DATA_DIR=/var/data` if you attach a persistent disk on Render/Railway/Fly.io so `vitacall-db.json` and encrypted `.enc` backups persist across restarts and redeploys. (Render's free tier uses an ephemeral disk, so data resets on redeploy/spin-down without a persistent volume.)

### First-Run Admin Bootstrap Behavior
In production (`NODE_ENV=production`), VitaCall refuses to start unless `VITACALL_JWT_SECRET`, `VITACALL_ENCRYPTION_KEY`, and `VITACALL_HMAC_KEY` are all set to 64-character hex keys, and does **not** seed demo accounts.

To bootstrap the initial Clinic Director / Administrator on first startup:
1. Set `BOOTSTRAP_ADMIN_EMAIL` (and optionally `BOOTSTRAP_ADMIN_NAME`) in your host's environment variables before starting the server.
2. On first startup when zero admin accounts exist, VitaCall creates one admin account with `mustChangePassword=true` and prints the random one-time temporary password **once to the server console / deploy logs** (never written to audit logs or disk files).
3. Sign in with that temporary password; all API endpoints except `/api/auth/change-password` and `/api/auth/logout` return `403 PASSWORD_CHANGE_REQUIRED` until you set a new strong password. Subsequent restarts ignore `BOOTSTRAP_ADMIN_EMAIL`.

---

## 🛡️ 4. Privacy & Philippine Data Privacy Act (RA 10173)

Health and clinical records are classified as **Sensitive Personal Information** under the **Philippine Data Privacy Act of 2012 (Republic Act No. 10173)**.

- **Cloud Sync Disabled by Default**: Firestore cloud synchronization is **OFF by default** (`FIREBASE_SYNC_ENABLED=false`). When enabled, only allowlisted collections (`requests`, `clinicalRecords`, `certificates` in their AES-256-GCM encrypted form, `announcements`, and minimal user role metadata without password hashes or PII) are synchronized using incremental SHA-256 change detection and non-destructive soft deletes (`deletedAt`).
- **Before Enabling Cloud Sync in Production**:
  1. **Obtain Explicit Consent**: Ensure students review and accept the RA 10173 Data Privacy Consent checkbox at registration.
  2. **Data Processing Agreement (DPA)**: Execute an institutional Data Processing Agreement with your cloud provider.
  3. **Deliberate Region Selection**: Configure your cloud storage region deliberately (e.g., `asia-southeast1`) in accordance with institutional data residency policies.
  4. **DPO Approval**: Confirm deployment architecture and retention policies with your academic adviser or the University Data Protection Officer (DPO).
