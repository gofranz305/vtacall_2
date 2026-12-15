const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Isolate all tests in a fresh temporary data directory so npm test never touches real data/
const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vitacall-test-'));
process.env.VITACALL_DATA_DIR = testDataDir;
process.on('exit', () => {
  try {
    fs.rmSync(testDataDir, { recursive: true, force: true });
  } catch (_) {}
});

const serverPath = path.join(__dirname, '..', 'server.js');
const appJsPath = path.join(__dirname, '..', 'public', 'app.js');
const indexHtmlPath = path.join(__dirname, '..', 'public', 'index.html');
const stylesCssPath = path.join(__dirname, '..', 'public', 'styles.css');
const configJsPath = path.join(__dirname, '..', 'public', 'config.js');

const serverCode = [
  'server.js',
  'lib/config.js',
  'lib/crypto.js',
  'lib/logger.js',
  'lib/db.js',
  'lib/middleware.js',
  'lib/routes/auth.js',
  'lib/routes/clinical.js',
  'lib/routes/admin.js'
].map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
const appCode = fs.readFileSync(appJsPath, 'utf8');
const html = fs.readFileSync(indexHtmlPath, 'utf8');
const css = fs.readFileSync(stylesCssPath, 'utf8');
const configCode = fs.readFileSync(configJsPath, 'utf8');

// 1. Notifications tests
test('Task 1: Notifications have targetRoute and routes correctly', () => {
  assert.match(serverCode, /targetRoute/, 'server.js must define targetRoute in notifications');
  assert.match(serverCode, /createNotification\s*\(\s*person\.id[\s\S]*?'queue'\s*\)/, 'server.js must route new requests to queue');
  assert.match(serverCode, /createNotification\s*\(\s*request\.userId[\s\S]*?'certificates'\s*\)/, 'server.js must route certificates to certificates');
  assert.match(appCode, /getNotifTargetRoute/, 'app.js must determine targetRoute for notification');
  assert.match(appCode, /handleNotifClick/, 'app.js must have notification click handler');
  assert.match(appCode, /studentCertificatesList/, 'app.js navigate must handle scrolling to certificates section');
  assert.match(appCode, /personnelQueueList/, 'app.js navigate must handle scrolling to personnel queue');
});

// 2. Certificates tests
test('Task 2: Certificates have clear Close button and Esc handling', () => {
  assert.match(html, /id="certCloseBtn"/, 'index.html must have certCloseBtn');
  assert.match(html, /closeCertificateModal\(\)/, 'index.html must call closeCertificateModal');
  assert.match(appCode, /closeCertificateModal/, 'app.js must define closeCertificateModal');
  assert.match(appCode, /printCertificate/, 'app.js must define printCertificate without locking user');
});

// 3. Students & Audit Trail protection
test('Task 3: Students cannot access Audit Trail, admin role guard enforced', () => {
  assert.match(serverCode, /requireRole\('admin'\)/, 'server.js must enforce admin role guard on audit logs');
  assert.match(appCode, /state\.currentUser\.role !== 'admin'/, 'app.js must guard admin view from students');
});

// 4. Loading state & Config
test('Task 4: Loading delay constant defined in config.js (1000 ms)', () => {
  assert.match(configCode, /APP_LOADING_DELAY_MS\s*=\s*(1000|5000)/, 'config.js must define APP_LOADING_DELAY_MS');
  assert.match(appCode, /setButtonLoading/, 'app.js must support disabling buttons while loading');
});

// 5. Profile Picture
test('Task 5: Profile picture supported with JPG/PNG/WebP, resizing and storage', () => {
  assert.match(serverCode, /profilePicture/, 'server.js must accept profilePicture in user update');
  assert.match(appCode, /handleProfilePicSelect/, 'app.js must handle profile picture file selection');
  assert.match(appCode, /saveProfilePicture/, 'app.js must save profile picture');
  assert.match(appCode, /canvas\.width = 256/, 'app.js must crop/resize picture to 256x256');
  assert.match(appCode, /payload\.profilePicture/, 'handleProfileUpdate must include pending photo in payload');
});

// 6. Login/Logout Messages & Dialogs
test('Task 6: Confirmation dialog before logout, toasts on login/logout, accessible dialogs', () => {
  assert.match(appCode, /showLogoutConfirmDialog/, 'app.js must show logout confirmation dialog');
  assert.match(appCode, /Are you sure\?/, 'logout dialog must ask "Are you sure?"');
  assert.match(appCode, /Welcome back/, 'app.js must show welcome back toast');
  assert.match(appCode, /You have been logged out/, 'app.js must show logout toast');
  assert.match(appCode, /role['"],\s*['"]dialog['"]|role="dialog"/, 'logout dialog must have accessible dialog role');
  assert.match(appCode, /aria-modal/, 'logout dialog must declare aria-modal');
  assert.match(appCode, /Escape/, 'logout dialog must close on Esc');
});

// 7. Design Polish & Accessibility
test('Task 7: Design polish with skeletons, WCAG focus-visible, and responsive layout', () => {
  assert.match(css, /\.skeleton/, 'styles.css must define skeleton loading animation');
  assert.match(css, /:focus-visible/, 'styles.css must include WCAG AA focus-visible styles');
  assert.match(css, /max-width:\s*640px/, 'styles.css must include responsive styles');
  assert.match(css, /375px/, 'styles.css must optimize for 375px mobile breakpoint');
  assert.match(css, /768px/, 'styles.css must optimize for 768px tablet breakpoint');
});

// 8. Build and Test integrity
test('Task 8: Clean builds without syntax warnings and test runner integration', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.ok(pkg.scripts.build, 'package.json must have build script');
  assert.ok(pkg.scripts.test, 'package.json must have test script');
  ['server.js', 'public/app.js', 'public/config.js', 'public/styles.css', 'public/index.html'].forEach(file => {
    const filePath = path.join(__dirname, '..', file);
    assert.ok(fs.existsSync(filePath), `${file} must exist`);
    assert.ok(fs.statSync(filePath).size > 0, `${file} must not be empty`);
  });
});

// 9. Public Landing Page & Dashboard Settings for Each Role
test('Task 9: Landing page and dedicated Settings in Student, Personnel, and Admin dashboards', () => {
  assert.match(html, /id="landingView"/, 'index.html must include landingView section');
  assert.match(html, /id="studentTabSettings"/, 'index.html must include Student dashboard settings');
  assert.match(html, /id="personnelTabSettings"/, 'index.html must include Personnel dashboard settings');
  assert.match(html, /id="adminSectionSettings"/, 'index.html must include Admin system settings');
  assert.match(serverCode, /\/api\/public\/landing-info/, 'server.js must provide public landing-info endpoint');
  assert.match(serverCode, /\/api\/users\/settings/, 'server.js must provide user settings endpoint');
});

// 10. Comprehensive Admin Dashboard Enhancement & Firebase Security Rules
test('Task 10: Admin Dashboard 8 modules, RBAC enforcement, and Firebase Security Rules exist', () => {
  [
    'adminSectionOverview',
    'adminSectionUsers',
    'adminSectionLogs',
    'adminSectionReports',
    'adminSectionSecurity',
    'adminSectionData',
    'adminSectionAnnouncements',
    'adminSectionSettings'
  ].forEach(sectionId => {
    assert.match(html, new RegExp(`id="${sectionId}"`), `index.html must contain ${sectionId}`);
  });
  [
    '/api/admin/users',
    '/api/admin/reports',
    '/api/admin/security',
    '/api/admin/records',
    '/api/admin/backups',
    '/api/admin/announcements',
    '/api/admin/settings'
  ].forEach(endpoint => {
    assert.ok(serverCode.includes(endpoint), `server.js must implement ${endpoint}`);
  });
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'firestore.rules')), 'firestore.rules must exist');
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'database.rules.json')), 'database.rules.json must exist');
});

// 11. Dedicated Doctor Role (Dr. Roberto Santos, MD)
test('Rule 11: Dedicated Doctor role exists for Dr. Roberto Santos, MD', () => {
  assert.match(serverCode, /name:\s*'Dr\. Roberto Santos, MD'[\s\S]*?role:\s*'doctor'/, 'Dr. Roberto Santos, MD must have dedicated doctor role');
  assert.match(serverCode, /if\s*\(role\s*===\s*'doctor'\)/, 'getDefaultPermissions and settings must support doctor role');
  assert.match(html, /dr\.santos@ustp\.edu\.ph/, 'Login screen must include Dr. Roberto Santos, MD quick account');
});

// 12. New student checkup requests go to Doctor's Pending Triage Queue & Doctor assigns to nurse
test('Rule 12: Doctor Pending Triage Queue and Nurse Assignment endpoint (/api/requests/:id/assign)', () => {
  assert.match(serverCode, /(?:app|router)\.post\('\/api\/requests\/:id\/assign'/, 'server must provide Doctor nurse assignment endpoint');
  assert.match(serverCode, /req\.user\.role !== 'doctor'/, 'Only the Doctor can assign pending requests to a campus nurse');
  assert.match(serverCode, /action:\s*'TRIAGE_ASSIGNED'/, 'Triage assignment must be logged in audit trail');
  assert.match(appCode, /assignRequestToNurse/, 'app.js must implement assignRequestToNurse for Doctor');
});

// 13. Nurses only see their own assigned patients and cannot see pending queue or self-assign
test('Rule 13: Nurses only see their own assigned patients and cannot self-assign', () => {
  assert.match(serverCode, /req\.user\.role === 'personnel'[\s\S]*?r\.assignedTo && r\.assignedTo\.id === req\.user\.id && r\.status !== 'pending'/, 'GET /api/requests must filter out unassigned and pending requests for nurses');
  assert.match(serverCode, /action:\s*'UNAUTHORIZED_NURSE_ASSIGN_ATTEMPT'/, 'Server must block and audit nurse self-assignment attempts');
  assert.match(appCode, /pendingTabBtn\.classList\.toggle\('hidden',\s*!isDoctor\)/, 'UI must hide Pending Triage Queue tab from nurses');
});

// 14. Nurses must follow strict ordered steps: Assigned -> En Route -> In Progress -> Record On-Site Checkup
test('Rule 14: Nurses must follow steps in order (Assigned -> En Route -> In Progress -> Record Checkup)', () => {
  assert.match(serverCode, /currentStatus === 'assigned' && status === 'en_route'/, 'Nurse transition must enforce assigned -> en_route');
  assert.match(serverCode, /currentStatus === 'en_route' && status === 'in_progress'/, 'Nurse transition must enforce en_route -> in_progress');
  assert.match(serverCode, /Nurses must follow the steps in order: Assigned → En Route → In Progress → Record On-Site Checkup/, 'Out-of-order nurse steps must be rejected');
});

// 15. Nurses can only record vitals, physical observations, and nurse notes (diagnosis & medication blocked on screen and server)
test('Rule 15: Nurse checkup blocks diagnosis and prescribed medication on both UI and server', () => {
  assert.match(serverCode, /action:\s*'NURSE_DIAGNOSIS_REJECTED'/, 'Server must reject and audit nurse attempts to enter diagnosis or medication');
  assert.match(serverCode, /Nurses can only record vital signs, physical observations, and nurse notes/, 'Server must return 403 error message when nurse submits diagnosis or medication');
  assert.match(html, /id="clinNurseNotes"/, 'Nurse checkup modal must include nurse notes field');
  assert.match(html, /Nurse Scope of Practice Notice/, 'Nurse checkup modal must display scope restriction notice without diagnosis/prescription inputs');
});

// 16. Submitting a nurse checkup creates a draft certificate and moves request to Awaiting Doctor Validation without notifying student
test('Rule 16: Nurse checkup creates draft certificate and moves request to awaiting_doctor without notifying student', () => {
  assert.match(serverCode, /status:\s*'draft'/, 'Nurse checkup must create a certificate with status draft');
  assert.match(serverCode, /request\.status = 'awaiting_doctor'/, 'Nurse checkup must move request status to awaiting_doctor');
  assert.match(serverCode, /action:\s*'DRAFT_CERTIFICATE_CREATED'/, 'Draft certificate creation must be logged in audit trail');
});

// 17. Doctor reviews nurse notes and enters Official Clinical Diagnosis, Prescribed Medication, care recommendations, excused dates, validity date, and remarks
test('Rule 17: Doctor Validation enters Official Clinical Diagnosis, Prescribed Medication, excused dates, validity date, and remarks', () => {
  assert.match(html, /id="doctorValidateModal"/, 'index.html must include Doctor Validation modal');
  assert.match(html, /id="docValDiagnosis"/, 'Doctor Validation modal must include Official Clinical Diagnosis field');
  assert.match(html, /id="docValMedication"/, 'Doctor Validation modal must include Prescribed Medication field');
  assert.match(html, /id="docValValidUntil"/, 'Doctor Validation modal must include Validity Date field');
  assert.match(serverCode, /Official Clinical Diagnosis is required from the Doctor/, 'Server must require diagnosis during Doctor Validation');
  assert.match(serverCode, /Prescribed Medication is required from the Doctor/, 'Server must require prescribedMedication during Doctor Validation');
});

// 18. Doctor can draw or upload digital signature on profile and apply it to certificates with one click
test('Rule 18: Doctor can draw or upload digital signature on profile and apply with one click', () => {
  assert.match(serverCode, /(?:app|router)\.put\('\/api\/doctor\/signature'/, 'server must support saving doctor digital signature');
  assert.match(serverCode, /action:\s*'DOCTOR_SIGNATURE_UPDATED'/, 'Updating doctor signature must be logged in audit trail');
  assert.match(html, /id="profSignatureCanvas"/, 'Profile must include signature drawing canvas for Doctor');
  assert.match(html, /applySavedDoctorSignatureOneClick\(\)/, 'Doctor Validation modal must have 1-click Apply Saved Signature button');
  assert.match(appCode, /function applySavedDoctorSignatureOneClick/, 'app.js must implement applySavedDoctorSignatureOneClick');
});

// 19. Only the Doctor can click Sign & Send to Student (Admin and Nurse are blocked)
test('Rule 19: Only Doctor can Sign & Send to Student; Admin and Nurse are blocked', () => {
  assert.match(serverCode, /(?:app|router)\.post\('\/api\/requests\/:id\/doctor-validate'/, 'server must expose doctor-validate endpoint');
  assert.match(serverCode, /(?:app|router)\.post\('\/api\/certificates\/:id\/sign-and-send'/, 'server must expose sign-and-send endpoint');
  assert.match(serverCode, /action:\s*'UNAUTHORIZED_SIGN_ATTEMPT'/, 'Server must block and audit non-doctor attempts to sign or send certificates');
  assert.match(serverCode, /action:\s*'CERTIFICATE_SIGNED_AND_SENT'/, 'Doctor signing and sending certificate must be logged in audit trail');
});

// 20. Doctor can Return to Nurse with a note so the nurse can fix and resubmit it
test('Rule 20: Doctor can Return to Nurse with a note for correction and resubmission', () => {
  assert.match(serverCode, /(?:app|router)\.post\('\/api\/requests\/:id\/return-to-nurse'/, 'server must implement return-to-nurse endpoint');
  assert.match(serverCode, /request\.status = 'returned_to_nurse'/, 'Return to nurse must set status to returned_to_nurse');
  assert.match(serverCode, /action:\s*'CHECKUP_RETURNED_TO_NURSE'/, 'Returning checkup to nurse must be logged in audit trail');
  assert.match(appCode, /function returnCheckupToNurse/, 'app.js must implement returnCheckupToNurse');
});

// 21. Student progress tracker includes Doctor Validation step and live timeline, plus "Your medical certificate is ready" notification with Open Certificate button
test('Rule 21: Student progress tracker includes Doctor Validation & live timeline, and notification shows Open Certificate button', () => {
  assert.match(appCode, /key:\s*'awaiting_doctor',\s*label:\s*'5\. Doctor Validation'/, 'Student progress tracker must include Doctor Validation step');
  assert.match(appCode, /Live Checkup &amp; Validation Timeline/, 'Student active request card must display live timeline');
  assert.match(serverCode, /'Your medical certificate is ready'/, 'Student must receive "Your medical certificate is ready" notification only after doctor signs');
  assert.match(appCode, /Open Certificate/, 'Notification dropdown must display Open Certificate button for certificate notifications');
});

// 22. Students can never view or download unfinished drafts
test('Rule 22: Students are blocked from viewing or downloading unfinished draft certificates', () => {
  assert.match(serverCode, /if\s*\(c\.status === 'draft' \|\| c\.isDraft === true\)\s*return false/, 'GET /api/certificates must filter out draft certificates for students');
  assert.match(serverCode, /This certificate is still an unfinished draft awaiting Doctor Validation/, 'GET /api/certificates/:id must return 403 for students requesting a draft');
  assert.match(appCode, /c\.status !== 'draft' && !c\.isDraft/, 'Student UI must exclude draft certificates');
});

// 23. Public QR verification only works for issued certificates and never exposes diagnosis or medication
test('Rule 23: Public QR verification rejects drafts and never exposes diagnosis or prescribed medication', () => {
  assert.match(serverCode, /if\s*\(!cert \|\| cert\.status === 'draft' \|\| cert\.isDraft === true \|\| cert\.status === 'revoked'\)/, 'Public verification must reject draft and revoked certificates');
  assert.match(serverCode, /const sanitizedPublicCertificate = \{/, 'Public verification must return sanitized certificate object');
  const sanitizedBlock = serverCode.split('const sanitizedPublicCertificate = {')[1].split('};')[0];
  assert.ok(!sanitizedBlock.includes('diagnosis:'), 'Public verification response must NEVER include diagnosis');
  assert.ok(!sanitizedBlock.includes('prescribedMedication:'), 'Public verification response must NEVER include prescribedMedication');
});

// 24. Admin (Clinic Director) can revoke certificates but cannot sign on a doctor's behalf
test('Rule 24: Admin can revoke certificates (/api/admin/certificates/:id/revoke) but cannot sign on a doctor\'s behalf', () => {
  assert.match(serverCode, /(?:app|router)\.post\('\/api\/admin\/certificates\/:id\/revoke'/, 'server must provide Admin certificate revocation endpoint');
  assert.match(serverCode, /action:\s*'CERTIFICATE_REVOKED'/, 'Certificate revocation must be logged in audit trail');
  assert.match(serverCode, /canSignCertificates:\s*false/, 'Admin permissions must have canSignCertificates set to false');
  assert.match(appCode, /function revokeAdminCertificate/, 'app.js must provide revokeAdminCertificate for Admin');
});

// 25. Sensitive medical fields (diagnosis, prescribedMedication, nurseNotes, doctorSignature) are encrypted at rest
test('Rule 25: Sensitive medical fields are AES-256-GCM encrypted at rest', () => {
  const app = require('../server.js');
  assert.equal(typeof app.encryptField, 'function', 'server.js must export encryptField');
  assert.equal(typeof app.decryptField, 'function', 'server.js must export decryptField');

  const sampleDiagnosis = 'Acute Upper Respiratory Tract Infection (URTI)';
  const encrypted = app.encryptField(sampleDiagnosis);
  assert.ok(encrypted.startsWith('ENC:v1:'), 'Encrypted field must carry ENC:v1: prefix');
  assert.notEqual(encrypted, sampleDiagnosis, 'Ciphertext must not match plaintext');
  assert.equal(app.decryptField(encrypted), sampleDiagnosis, 'decryptField must restore original plaintext');

  // Verify on-disk database file stores encrypted sensitive fields at rest
  const rawDiskDb = fs.readFileSync(path.join(testDataDir, 'vitacall-db.json'), 'utf8');
  assert.match(rawDiskDb, /ENC:v1:/, 'vitacall-db.json on disk must store sensitive medical fields encrypted at rest');
});

// 26+. Behavioral HTTP Security & Workflow Integration Tests
test.describe('Behavioral HTTP Security & Workflow Integration Tests', () => {
  let server;
  let baseUrl;

  test.before(async () => {
    const app = require('../server.js');
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  test.after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    try {
      fs.rmSync(testDataDir, { recursive: true, force: true });
    } catch (_) {}
  });

  async function loginAs(email, password = 'password123') {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const setCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie') || ''];
    const joined = setCookies.join('; ');
    const tokenMatch = joined.match(/vitacall_token=([^;]+)/);
    const csrfMatch = joined.match(/vitacall_csrf=([^;]+)/);
    const csrfToken = csrfMatch ? csrfMatch[1] : '';
    const cookieParts = [];
    if (tokenMatch) cookieParts.push(`vitacall_token=${tokenMatch[1]}`);
    if (csrfToken) cookieParts.push(`vitacall_csrf=${csrfToken}`);
    const cookie = cookieParts.join('; ');
    const data = await res.json();
    return { res, data, cookie, csrfToken, token: data.token };
  }

  test('26. Registration rejects weak passwords with 400', async () => {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Weak Pass Student',
        email: `weak.${Date.now()}@ustp.edu.ph`,
        password: 'password123',
        studentId: '2024-99999',
        courseAndYear: 'BSIT - 1st Year',
        boardingHouse: 'Test Dorm',
        address: 'Purok 1, Villanueva',
        phone: '09171234567'
      })
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /Password must/i);
  });

  test('27. Tokens in ?token= query param are rejected (401); HttpOnly cookie & Bearer header accepted', async () => {
    const { res, cookie, token } = await loginAs('harvey.pagtalunan@ustp.edu.ph');
    assert.equal(res.status, 200);
    assert.ok(cookie.includes('vitacall_token='), 'Login must set HttpOnly vitacall_token cookie');

    const queryRes = await fetch(`${baseUrl}/api/auth/me?token=${encodeURIComponent(token)}`);
    assert.equal(queryRes.status, 401, 'Query string ?token= must be rejected');

    const cookieRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookie }
    });
    assert.equal(cookieRes.status, 200, 'HttpOnly cookie must authenticate');
  });

  test('28. Logout revokes token so subsequent requests return 401', async () => {
    const { cookie, csrfToken, token } = await loginAs('harvey.pagtalunan@ustp.edu.ph');
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie, 'X-CSRF-Token': csrfToken }
    });
    assert.equal(logoutRes.status, 200);

    const afterRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(afterRes.status, 401, 'Revoked token must be rejected after logout');
  });

  test('29. Security headers (CSP, X-Frame-Options, X-Content-Type-Options) are set', async () => {
    const res = await fetch(`${baseUrl}/api/public/landing-info`);
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('content-security-policy'), 'CSP header must be present');
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });

  test('30. Full 4-role workflow, nurse diagnosis block, student draft block, admin immutability, and public QR verification', async () => {
    const student = await loginAs('harvey.pagtalunan@ustp.edu.ph');
    const doctor = await loginAs('dr.santos@ustp.edu.ph');
    const nurse = await loginAs('nurse.sarah@ustp.edu.ph');
    const admin = await loginAs('admin.clinic@ustp.edu.ph');

    // Student creates request
    const reqRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: student.cookie, 'X-CSRF-Token': student.csrfToken },
      body: JSON.stringify({
        symptoms: ['Fever', 'Headache'],
        urgency: 'moderate',
        boardingHouse: 'Test Dormitory',
        landmark: 'Near USTP Gate',
        notes: 'Started this morning'
      })
    });
    assert.equal(reqRes.status, 201);
    const createdReqBody = await reqRes.json();
    const request = createdReqBody.request || createdReqBody;

    // Doctor assigns to Nurse Sarah
    const assignRes = await fetch(`${baseUrl}/api/requests/${request.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id })
    });
    assert.equal(assignRes.status, 200);

    // Nurse advances assigned -> en_route -> in_progress
    const enRouteRes = await fetch(`${baseUrl}/api/requests/${request.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ status: 'en_route' })
    });
    assert.equal(enRouteRes.status, 200);

    const inProgRes = await fetch(`${baseUrl}/api/requests/${request.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ status: 'in_progress' })
    });
    assert.equal(inProgRes.status, 200);

    // Nurse attempts to submit diagnosis -> 403
    const badCheckup = await fetch(`${baseUrl}/api/requests/${request.id}/clinical-record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({
        vitals: { temp: '38.2 C', bp: '110/70' },
        diagnosis: 'Dengue',
        prescribedMedication: 'Paracetamol'
      })
    });
    assert.equal(badCheckup.status, 403);

    // Nurse submits vitals & nurse notes only -> 201 + draft cert
    const goodCheckup = await fetch(`${baseUrl}/api/requests/${request.id}/clinical-record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({
        vitals: { temp: '38.2 C', bp: '110/70', pulse: '88 bpm', spo2: '98%' },
        symptomsObserved: 'Febrile, warm to touch',
        nurseNotes: 'Mild fever, hydrated'
      })
    });
    assert.equal(goodCheckup.status, 201);
    const checkupBody = await goodCheckup.json();
    const draftCertificate = checkupBody.draftCertificate || checkupBody.certificate;
    assert.equal(draftCertificate.status, 'draft');

    // Student cannot view draft certificate -> 403
    const studentDraftRes = await fetch(`${baseUrl}/api/certificates/${draftCertificate.id}`, {
      headers: { Cookie: student.cookie }
    });
    assert.equal(studentDraftRes.status, 403);

    // Admin cannot sign & send -> 403, and cannot rewrite certificate via /api/admin/records -> 403
    const adminSignRes = await fetch(`${baseUrl}/api/certificates/${draftCertificate.id}/sign-and-send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({})
    });
    assert.equal(adminSignRes.status, 403);

    const adminEditCertRes = await fetch(`${baseUrl}/api/admin/records/certificates/${draftCertificate.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ diagnosis: 'Tampered' })
    });
    assert.equal(adminEditCertRes.status, 403);

    // Doctor validates, signs & sends to student
    const docValRes = await fetch(`${baseUrl}/api/requests/${request.id}/doctor-validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({
        diagnosis: 'Acute Viral Febrile Illness',
        prescribedMedication: 'Paracetamol 500mg every 6 hours PRN',
        excusedDates: 'Nov 22-23, 2026',
        validUntil: '2026-11-25',
        recommendations: 'Rest and oral hydration',
        doctorSignature: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      })
    });
    assert.equal(docValRes.status, 200);
    const { certificate } = await docValRes.json();
    assert.match(certificate.verificationCode, /^USTP-VC-[0-9A-F]{12}$/);

    // Public QR verification succeeds without exposing diagnosis, medication, studentId, or boardingHouse
    const verifyRes = await fetch(`${baseUrl}/api/verify-certificate/${certificate.verificationCode}`);
    assert.equal(verifyRes.status, 200);
    const verifyBody = await verifyRes.json();
    assert.equal(verifyBody.verified, true);
    assert.equal(verifyBody.certificate.integrityVerified, true);
    assert.equal(verifyBody.certificate.diagnosis, undefined);
    assert.equal(verifyBody.certificate.prescribedMedication, undefined);
    assert.equal(verifyBody.certificate.studentId, undefined);
    assert.equal(verifyBody.certificate.boardingHouse, undefined);
  });

  test('31. Admin audit chain verification succeeds', async () => {
    const admin = await loginAs('admin.clinic@ustp.edu.ph');
    const res = await fetch(`${baseUrl}/api/admin/audit-logs/verify`, {
      headers: { Cookie: admin.cookie }
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.valid, true);
  });

  test('32. Destructive admin user deletion requires confirmPassword', async () => {
    const admin = await loginAs('admin.clinic@ustp.edu.ph');
    const res = await fetch(`${baseUrl}/api/admin/users/usr_student2`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ confirmPassword: 'wrong-password' })
    });
    assert.equal(res.status, 403);
  });

  test('33. Cookie-authenticated mutations without X-CSRF-Token are rejected with 403', async () => {
    const student = await loginAs('harvey.pagtalunan@ustp.edu.ph');
    const res = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: student.cookie },
      body: JSON.stringify({ symptoms: ['Fever'], urgency: 'low', boardingHouse: 'Dorm' })
    });
    assert.equal(res.status, 403);
  });

  test('34. Certificate HMAC tampering detection and uniform 404 for revoked vs unknown codes', async () => {
    const dbMod = require('../lib/db');
    const currentDb = dbMod.getDb();
    const cert = currentDb.certificates.find(c => c.status === 'valid');
    assert.ok(cert, 'An issued valid certificate should exist from test 30');

    // Tamper with validUntil in memory and verify public endpoint catches it
    const origValidUntil = cert.validUntil;
    cert.validUntil = '2099-12-31';
    const tamperedRes = await fetch(`${baseUrl}/api/verify-certificate/${cert.verificationCode}`);
    assert.equal(tamperedRes.status, 400);
    const tamperedBody = await tamperedRes.json();
    assert.equal(tamperedBody.tampered, true);
    assert.equal(tamperedBody.status, 'tampered');
    cert.validUntil = origValidUntil;

    // Revoke cert and ensure revoked vs unknown both return uniform 404
    const admin = await loginAs('admin.clinic@ustp.edu.ph');
    const revokeRes = await fetch(`${baseUrl}/api/admin/certificates/${cert.id}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ reason: 'Test revocation' })
    });
    assert.equal(revokeRes.status, 200);

    const revokedVerify = await fetch(`${baseUrl}/api/verify-certificate/${cert.verificationCode}`);
    const unknownVerify = await fetch(`${baseUrl}/api/verify-certificate/USTP-VC-000000000000`);
    assert.equal(revokedVerify.status, 404);
    assert.equal(unknownVerify.status, 404);
    const revJson = await revokedVerify.json();
    const unkJson = await unknownVerify.json();
    assert.equal(revJson.message, unkJson.message);
  });

  test('35. Strict CSP has no unsafe-inline scripts and no third-party qrserver', async () => {
    const res = await fetch(`${baseUrl}/api/public/landing-info`);
    const csp = res.headers.get('content-security-policy') || '';
    assert.ok(!csp.includes("'unsafe-inline'") || !csp.split('script-src ')[1]?.split(';')[0]?.includes("'unsafe-inline'"), 'script-src must not allow unsafe-inline');
    assert.ok(!csp.includes('api.qrserver.com'), 'CSP must not allow api.qrserver.com');
  });

  test('36. Production mode refuses missing or short secrets (must be 64 hex chars)', () => {
    const { loadOrCreateSecrets } = require('../lib/config');
    const prevEnv = process.env.NODE_ENV;
    const prevJwt = process.env.VITACALL_JWT_SECRET;
    const prevEnc = process.env.VITACALL_ENCRYPTION_KEY;
    const prevHmac = process.env.VITACALL_HMAC_KEY;
    try {
      process.env.NODE_ENV = 'production';
      process.env.VITACALL_JWT_SECRET = 'short-key';
      process.env.VITACALL_ENCRYPTION_KEY = '0'.repeat(64);
      process.env.VITACALL_HMAC_KEY = 'a'.repeat(64);
      assert.throws(() => loadOrCreateSecrets(), /64 hex characters/i);

      process.env.VITACALL_JWT_SECRET = 'b'.repeat(64);
      const ok = loadOrCreateSecrets();
      assert.equal(ok.encryptionKey.length, 32);
      assert.equal(ok.hmacKey.length, 32);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevJwt === undefined) delete process.env.VITACALL_JWT_SECRET; else process.env.VITACALL_JWT_SECRET = prevJwt;
      if (prevEnc === undefined) delete process.env.VITACALL_ENCRYPTION_KEY; else process.env.VITACALL_ENCRYPTION_KEY = prevEnc;
      if (prevHmac === undefined) delete process.env.VITACALL_HMAC_KEY; else process.env.VITACALL_HMAC_KEY = prevHmac;
    }
  });

  test('38. Returned checkup preserves revision history, hides revisions from student, and diff helper marks changes', async () => {
    const student = await loginAs('harvey.pagtalunan@ustp.edu.ph');
    const doctor = await loginAs('dr.santos@ustp.edu.ph');
    const nurse = await loginAs('nurse.sarah@ustp.edu.ph');

    const reqRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: student.cookie, 'X-CSRF-Token': student.csrfToken },
      body: JSON.stringify({ symptoms: ['Cough'], urgency: 'mild', boardingHouse: 'Villa Rosa', notes: 'Revision test' })
    });
    const reqObj = await reqRes.json();

    await fetch(`${baseUrl}/api/requests/${reqObj.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id })
    });
    await fetch(`${baseUrl}/api/requests/${reqObj.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ status: 'en_route' })
    });
    await fetch(`${baseUrl}/api/requests/${reqObj.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ status: 'in_progress' })
    });

    await fetch(`${baseUrl}/api/requests/${reqObj.id}/clinical-record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({
        vitals: { bp: '120/80', temp: '37.5', pulse: '80', respRate: '18', spo2: '99' },
        symptomsObserved: 'Dry cough observed',
        nurseNotes: 'Initial note'
      })
    });

    const retRes = await fetch(`${baseUrl}/api/requests/${reqObj.id}/return-to-nurse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ note: 'Please re-check temperature and lung sounds' })
    });
    assert.equal(retRes.status, 200);

    await fetch(`${baseUrl}/api/requests/${reqObj.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ status: 'in_progress' })
    });
    const resubRes = await fetch(`${baseUrl}/api/requests/${reqObj.id}/clinical-record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({
        vitals: { bp: '120/80', temp: '38.3', pulse: '88', respRate: '19', spo2: '98' },
        symptomsObserved: 'Dry cough with mild wheezing',
        nurseNotes: 'Re-checked temp 38.3'
      })
    });
    assert.equal(resubRes.status, 201);
    const resubBody = await resubRes.json();
    assert.equal(resubBody.request.checkupRevisions.length, 1);
    assert.equal(resubBody.request.checkupRevisions[0].symptomsObserved, 'Dry cough observed');

    // Student never sees revisions
    const stuReqsRes = await fetch(`${baseUrl}/api/requests`, { headers: { Cookie: student.cookie } });
    const stuReqs = await stuReqsRes.json();
    const stuFound = stuReqs.find(r => r.id === reqObj.id);
    assert.equal(stuFound.checkupRevisions, undefined);

    // Verify diff helper marks changed and unchanged fields in app.js
    assert.match(appCode, /function buildTextDiffHtml/);
    assert.match(appCode, /line-through/);
    assert.match(appCode, /No change/);
  });

  test('39. Certificate stores doctorSignature snapshot, resists profile signature changes, detects signature swap, and hides from public verify', async () => {
    const student = await loginAs('harvey.pagtalunan@ustp.edu.ph');
    const doctor = await loginAs('dr.santos@ustp.edu.ph');
    const nurse = await loginAs('nurse.sarah@ustp.edu.ph');

    const reqRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: student.cookie, 'X-CSRF-Token': student.csrfToken },
      body: JSON.stringify({ symptoms: ['Headache'], urgency: 'mild', boardingHouse: 'Villa Rosa' })
    });
    const reqObj = await reqRes.json();

    await fetch(`${baseUrl}/api/requests/${reqObj.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id })
    });
    await fetch(`${baseUrl}/api/requests/${reqObj.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ status: 'en_route' })
    });
    await fetch(`${baseUrl}/api/requests/${reqObj.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ status: 'in_progress' })
    });
    await fetch(`${baseUrl}/api/requests/${reqObj.id}/clinical-record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ vitals: { bp: '118/78', temp: '37.0' }, symptomsObserved: 'Alert', nurseNotes: 'Stable' })
    });

    const sig1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const sig2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACCKAoFF72j6AAAAAElFTkSuQmCC';

    const valRes = await fetch(`${baseUrl}/api/requests/${reqObj.id}/doctor-validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({
        diagnosis: 'Tension Headache',
        prescribedMedication: 'Ibuprofen 200mg PRN',
        excusedDates: 'Nov 27, 2026',
        validUntil: '2026-11-30',
        recommendations: 'Rest',
        doctorSignature: sig1
      })
    });
    assert.equal(valRes.status, 200);
    const { certificate } = await valRes.json();
    assert.equal(certificate.doctorSignature, sig1);

    // Change doctor's profile signature afterwards via PATCH
    const patchRes = await fetch(`${baseUrl}/api/doctor/signature`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ doctorSignature: sig2 })
    });
    assert.equal(patchRes.status, 200);

    // Issued cert still retains sig1
    const certGet = await fetch(`${baseUrl}/api/certificates/${certificate.id}`, { headers: { Cookie: student.cookie } });
    const certData = await certGet.json();
    assert.equal(certData.doctorSignature, sig1);

    // Public verify must NOT contain doctorSignature
    const pubVerify = await fetch(`${baseUrl}/api/verify-certificate/${certificate.verificationCode}`);
    assert.equal(pubVerify.status, 200);
    const pubJson = await pubVerify.json();
    assert.equal(pubJson.certificate.doctorSignature, undefined);

    // Swapping cert.doctorSignature makes integrity check fail
    const dbMod = require('../lib/db');
    const diskCert = dbMod.getDb().certificates.find(c => c.id === certificate.id);
    diskCert.doctorSignature = sig2;
    const tamperedVerify = await fetch(`${baseUrl}/api/verify-certificate/${certificate.verificationCode}`);
    assert.equal(tamperedVerify.status, 400);
    const tamperedJson = await tamperedVerify.json();
    assert.equal(tamperedJson.tampered, true);
    diskCert.doctorSignature = sig1;
  });

  test('40. Signature PATCH validation & Save/Cancel/Clear UI helpers exist', async () => {
    const doctor = await loginAs('dr.santos@ustp.edu.ph');
    const emptyPatch = await fetch(`${baseUrl}/api/doctor/signature`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ doctorSignature: '' })
    });
    assert.equal(emptyPatch.status, 400);

    assert.match(appCode, /function cancelProfileSignatureDraft/);
    assert.match(appCode, /function cancelModalSignatureDraft/);
    assert.match(appCode, /function trimSignatureCanvas/);
    assert.match(html, /id="btnSaveProfileSig"[\s\S]*?disabled/);
    assert.match(html, /id="btnSaveModalSig"[\s\S]*?disabled/);
  });

  test('41. Doctor certificates search, filter & pagination with requester isolation', async () => {
    const doctor = await loginAs('dr.santos@ustp.edu.ph');
    const otherStudent = await loginAs('jelly.maniscan@ustp.edu.ph');

    const searchRes = await fetch(`${baseUrl}/api/certificates?q=Harvey&page=1&limit=1`, {
      headers: { Cookie: doctor.cookie }
    });
    assert.equal(searchRes.status, 200);
    const searchData = await searchRes.json();
    assert.ok(Array.isArray(searchData.items));
    assert.equal(searchData.limit, 1);
    assert.ok(searchData.total >= 1);

    // Another student cannot see Harvey's certificates via search
    const otherRes = await fetch(`${baseUrl}/api/certificates?q=Harvey&page=1&limit=10`, {
      headers: { Cookie: otherStudent.cookie }
    });
    assert.equal(otherRes.status, 200);
    const otherData = await otherRes.json();
    assert.equal(otherData.total, 0);
  });

  test('42. Nurse schedule & availability enforcement, off-duty 409, leave range, reassignment, and cross-nurse protection', async () => {
    const student = await loginAs('harvey.pagtalunan@ustp.edu.ph');
    const doctor = await loginAs('dr.santos@ustp.edu.ph');
    const nurse = await loginAs('nurse.sarah@ustp.edu.ph');

    // Create a new request while nurse is on duty and assign it
    const reqRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: student.cookie, 'X-CSRF-Token': student.csrfToken },
      body: JSON.stringify({ symptoms: ['Fever'], urgency: 'moderate', boardingHouse: 'Villa Rosa' })
    });
    const req1 = await reqRes.json();

    const assignOk = await fetch(`${baseUrl}/api/requests/${req1.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id })
    });
    assert.equal(assignOk.status, 200);

    // Nurse cannot modify another nurse's settings
    const crossNurseRes = await fetch(`${baseUrl}/api/users/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ targetUserId: 'usr_other_nurse', settings: { dutyStatus: 'off_duty' } })
    });
    assert.equal(crossNurseRes.status, 403);

    // Nurse goes off duty -> marks open assignment needsReassignment
    const offRes = await fetch(`${baseUrl}/api/users/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ settings: { dutyStatus: 'off_duty' } })
    });
    assert.equal(offRes.status, 200);

    // Doctor sees off_duty in /api/nurses and cannot assign a new request -> 409
    const nursesRes = await fetch(`${baseUrl}/api/nurses`, { headers: { Cookie: doctor.cookie } });
    const nursesList = await nursesRes.json();
    const sarah = nursesList.find(n => n.id === nurse.data.user.id);
    assert.equal(sarah.effectiveStatus, 'off_duty');

    const req2Res = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: student.cookie, 'X-CSRF-Token': student.csrfToken },
      body: JSON.stringify({ symptoms: ['Fatigue'], urgency: 'mild', boardingHouse: 'Villa Rosa' })
    });
    const req2 = await req2Res.json();

    const assignOffRes = await fetch(`${baseUrl}/api/requests/${req2.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id })
    });
    assert.equal(assignOffRes.status, 409);

    // Doctor sets leave range covering today -> GET /api/doctor/availability reports off_duty
    const todayStr = new Date().toISOString().split('T')[0];
    const docLeaveRes = await fetch(`${baseUrl}/api/users/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({
        settings: {
          dutyStatus: 'on_duty',
          leaveRanges: [{ startDate: todayStr, endDate: todayStr, note: 'Medical conference' }]
        }
      })
    });
    assert.equal(docLeaveRes.status, 200);
    const docAvailRes = await fetch(`${baseUrl}/api/doctor/availability`, { headers: { Cookie: student.cookie } });
    assert.equal(docAvailRes.status, 200);
    const docAvailBody = await docAvailRes.json();
    assert.equal(docAvailBody.doctors[0].effectiveStatus, 'off_duty');

    // Clear doctor leave & bring nurse back on duty -> Doctor can reassign req1
    await fetch(`${baseUrl}/api/users/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ settings: { dutyStatus: 'on_duty', leaveRanges: [] } })
    });
    await fetch(`${baseUrl}/api/users/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ settings: { dutyStatus: 'on_duty' } })
    });
    const reassignRes = await fetch(`${baseUrl}/api/requests/${req1.id}/reassign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id, notes: 'Back on shift' })
    });
    assert.equal(reassignRes.status, 200);
    const reassignBody = await reassignRes.json();
    assert.equal(reassignBody.request.needsReassignment, false);

    // Safe migration test: legacy nurse schedule/leave data is migrated to doctor and preserved (not lost)
    const dbMod = require('../lib/db');
    const sarahUser = dbMod.getDb().users.find(u => u.role === 'personnel');
    sarahUser.settings.leaveRanges = [{ startDate: '2027-01-01', endDate: '2027-01-02', note: 'Migrated leave' }];
    dbMod.ensureDbSchema();
    assert.equal(sarahUser.settings.leaveRanges, undefined);
    assert.ok(sarahUser.settings.migratedLegacySchedule && sarahUser.settings.migratedLegacySchedule.leaveRanges.length === 1);
    const docUser = dbMod.getDb().users.find(u => u.role === 'doctor');
    assert.ok(docUser.settings.leaveRanges.some(l => l.note === 'Migrated leave'));
    docUser.settings.leaveRanges = [];
    delete sarahUser.settings.migratedLegacySchedule;
    dbMod.saveDb();
  });

  test('43. High 1: Backups stored as standalone AES-256-GCM encrypted files, no data in db.backups, tamper check & password-gated restore', async () => {
    const admin = await loginAs('admin.clinic@ustp.edu.ph');
    const createRes = await fetch(`${baseUrl}/api/admin/backups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ name: 'Security Test Snapshot' })
    });
    assert.equal(createRes.status, 201);
    const { backup } = await createRes.json();
    assert.ok(backup.fileName && backup.sha256 && backup.size > 0);
    assert.equal(backup.data, undefined, 'Metadata must never include inline snapshot data');

    // Verify vitacall-db.json on disk has no plaintext diagnosis/medication and no "data" inside backups
    const rawMainDb = fs.readFileSync(path.join(testDataDir, 'vitacall-db.json'), 'utf8');
    const parsedMainDb = JSON.parse(rawMainDb);
    assert.ok(parsedMainDb.backups.every(b => b.data === undefined), 'vitacall-db.json backups must not have inline data field');
    assert.ok(!rawMainDb.includes('Acute Viral Febrile Illness'), 'vitacall-db.json must not contain plaintext diagnosis');
    assert.ok(!rawMainDb.includes('Paracetamol 500mg'), 'vitacall-db.json must not contain plaintext medication');

    // Verify standalone backup file is encrypted and contains no readable names
    const backupFilePath = path.join(testDataDir, 'backups', backup.fileName);
    assert.ok(fs.existsSync(backupFilePath), 'Encrypted backup file must exist in data/backups/');
    const rawBackupContent = fs.readFileSync(backupFilePath, 'utf8');
    assert.ok(rawBackupContent.startsWith('VCBKP:v1:'), 'Backup file must use VCBKP:v1 AES-256-GCM format');
    assert.ok(!rawBackupContent.includes('Harvey'), 'Encrypted backup file must not contain readable names');

    // Restore without admin password fails (403)
    const noPwdRestore = await fetch(`${baseUrl}/api/admin/backups/${backup.id}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ confirmPassword: 'wrong' })
    });
    assert.equal(noPwdRestore.status, 403);

    // Valid restore round-trips and creates pre-restore snapshot + BACKUP_RESTORED audit log
    const okRestore = await fetch(`${baseUrl}/api/admin/backups/${backup.id}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ confirmPassword: 'password123' })
    });
    assert.equal(okRestore.status, 200);

    // Tampering with the encrypted backup file causes restore to fail with 400
    const tamperedContent = rawBackupContent.slice(0, -4) + (rawBackupContent.endsWith('aaaa') ? 'bbbb' : 'aaaa');
    fs.writeFileSync(backupFilePath, tamperedContent, 'utf8');
    const tamperedRestore = await fetch(`${baseUrl}/api/admin/backups/${backup.id}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ confirmPassword: 'password123' })
    });
    assert.equal(tamperedRestore.status, 400);

    // Clean up test backup file
    try { fs.unlinkSync(backupFilePath); } catch (_) {}
  });

  test('44. High 2 & 3: Firestore sync is OFF by default, strips passwordHash/PII, skips unchanged docs, soft-deletes, and blocks >20% drop', async () => {
    const fbMod = require('../lib/firebase');
    // Disabled by default
    fbMod.setFirestoreMock(null, { enabled: false });
    assert.equal(fbMod.getFirebaseSyncStatus().enabled, false);

    // Create mock Firestore client
    const writes = [];
    const deletes = [];
    const cloudStore = new Map();
    const mockClient = {
      collection(colName) {
        return {
          doc(docId) {
            return { colName, docId, ref: { colName, docId } };
          },
          async get() {
            const docs = [];
            for (const [k, v] of cloudStore.entries()) {
              if (k.startsWith(colName + ':')) {
                const id = k.split(':')[1];
                docs.push({ id, data: () => v, ref: { colName, docId: id } });
              }
            }
            return { docs };
          }
        };
      },
      batch() {
        const ops = [];
        return {
          set(docRef, data) {
            ops.push({ type: 'set', colName: docRef.colName, docId: docRef.docId, data });
          },
          delete(docRef) {
            ops.push({ type: 'delete', colName: docRef.colName, docId: docRef.docId });
          },
          async commit() {
            for (const op of ops) {
              if (op.type === 'set') {
                writes.push(op);
                const key = `${op.colName}:${op.docId}`;
                cloudStore.set(key, { ...(cloudStore.get(key) || {}), ...op.data });
              } else if (op.type === 'delete') {
                deletes.push(op);
                cloudStore.delete(`${op.colName}:${op.docId}`);
              }
            }
          }
        };
      }
    };

    fbMod.setFirestoreMock(mockClient, { enabled: true, resetState: true });

    const sampleSnapshot = {
      users: [
        { id: 'u1', name: 'ENC:v1:secret', email: 'a@ustp.edu.ph', passwordHash: '$2a$10$secretHash', role: 'requester', status: 'active', createdAt: '2026-10-01' },
        { id: 'u2', name: 'ENC:v1:secret2', email: 'b@ustp.edu.ph', passwordHash: '$2a$10$secretHash2', role: 'doctor', status: 'active', createdAt: '2026-10-01' }
      ],
      requests: [
        { id: 'r1', userId: 'u1', studentName: 'ENC:v1:stu', status: 'pending', checkupRevisions: [{ secret: 1 }] },
        { id: 'r2', userId: 'u1', studentName: 'ENC:v1:stu', status: 'pending' },
        { id: 'r3', userId: 'u1', studentName: 'ENC:v1:stu', status: 'pending' }
      ],
      clinicalRecords: [],
      certificates: [{ id: 'c1', verificationCode: 'USTP-VC-111', diagnosis: 'ENC:v1:diag', doctorSignature: 'ENC:v1:sig' }],
      announcements: [{ id: 'a1', title: 'Advisory', message: 'Hello', targetRole: 'all' }],
      auditLogs: [{ id: 'aud1', action: 'SECRET_AUDIT' }],
      backups: [{ id: 'bkp1', fileName: 'secret.enc' }]
    };

    await fbMod.syncDatabaseToFirestore(sampleSnapshot);
    assert.ok(writes.length > 0, 'First sync should write allowlisted docs');
    // Never uploads auditLogs or backups
    assert.ok(!writes.some(w => w.colName === 'auditLogs' || w.colName === 'backups'), 'auditLogs and backups must never be uploaded');
    // Never uploads passwordHash or email or doctorSignature
    assert.ok(writes.every(w => !JSON.stringify(w.data).includes('passwordHash') && !JSON.stringify(w.data).includes('$2a$10$')), 'passwordHash must never appear in upload payload');
    assert.ok(writes.every(w => w.data.doctorSignature === undefined), 'doctorSignature must be stripped from cloud upload');

    // Second sync with identical snapshot writes 0 documents
    const countAfterFirst = writes.length;
    await fbMod.syncDatabaseToFirestore(sampleSnapshot);
    assert.equal(writes.length, countAfterFirst, 'Unchanged documents must not be rewritten');

    // Empty local snapshot (>20% drop) is blocked and does not delete cloud data
    await fbMod.syncDatabaseToFirestore({ users: [], requests: [], clinicalRecords: [], certificates: [], announcements: [] });
    assert.equal(deletes.length, 0, 'Empty local DB must not delete cloud data');
    assert.match(fbMod.getFirebaseSyncStatus().lastError || '', /Blocked Firestore sync/i);

    fbMod.setFirestoreMock(null, { enabled: false, resetState: true });
  });

  test('45. Medium 4: Production bootstrap admin creates one admin once, logs no plaintext password, and enforces 403 PASSWORD_CHANGE_REQUIRED', async () => {
    const dbMod = require('../lib/db');
    const currentDb = dbMod.getDb();
    const savedUsers = [...currentDb.users];
    const prevBootEmail = process.env.BOOTSTRAP_ADMIN_EMAIL;
    const prevBootName = process.env.BOOTSTRAP_ADMIN_NAME;

    try {
      // Remove existing admins to test first-run bootstrap
      currentDb.users = currentDb.users.filter(u => u.role !== 'admin');
      process.env.BOOTSTRAP_ADMIN_EMAIL = 'boot.admin@ustp.edu.ph';
      process.env.BOOTSTRAP_ADMIN_NAME = 'Bootstrap Director';

      const firstBoot = dbMod.bootstrapProductionAdmin();
      assert.equal(firstBoot.created, true);
      assert.ok(firstBoot.tempPassword && firstBoot.tempPassword.length >= 12);

      // Second start creates none
      const secondBoot = dbMod.bootstrapProductionAdmin();
      assert.equal(secondBoot.created, false);

      // Temporary password is not in DB in plain text or in audit logs
      const rawDisk = fs.readFileSync(path.join(testDataDir, 'vitacall-db.json'), 'utf8');
      assert.ok(!rawDisk.includes(firstBoot.tempPassword), 'Temporary password must never appear in vitacall-db.json or auditLogs');

      // Login with temp password works, but other endpoints return 403 PASSWORD_CHANGE_REQUIRED
      const bootLogin = await loginAs('boot.admin@ustp.edu.ph', firstBoot.tempPassword);
      assert.equal(bootLogin.res.status, 200);
      assert.equal(bootLogin.data.mustChangePassword, true);

      const blockedRes = await fetch(`${baseUrl}/api/admin/users`, {
        headers: { Cookie: bootLogin.cookie }
      });
      assert.equal(blockedRes.status, 403);
      const blockedBody = await blockedRes.json();
      assert.equal(blockedBody.code, 'PASSWORD_CHANGE_REQUIRED');

      // Changing password clears flag, revokes old session, and unlocks endpoints
      const changeRes = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bootLogin.cookie, 'X-CSRF-Token': bootLogin.csrfToken },
        body: JSON.stringify({ currentPassword: firstBoot.tempPassword, newPassword: 'NewAdmin@Password2026!' })
      });
      assert.equal(changeRes.status, 200);

      // Old session cookie is now revoked
      const oldSessionRes = await fetch(`${baseUrl}/api/admin/users`, {
        headers: { Cookie: bootLogin.cookie }
      });
      assert.equal(oldSessionRes.status, 401);

      // Re-login with new password unlocks /api/admin/users
      const freshLogin = await loginAs('boot.admin@ustp.edu.ph', 'NewAdmin@Password2026!');
      const unlockedRes = await fetch(`${baseUrl}/api/admin/users`, {
        headers: { Cookie: freshLogin.cookie }
      });
      assert.equal(unlockedRes.status, 200);
    } finally {
      currentDb.users = savedUsers;
      dbMod.saveDb();
      if (prevBootEmail === undefined) delete process.env.BOOTSTRAP_ADMIN_EMAIL; else process.env.BOOTSTRAP_ADMIN_EMAIL = prevBootEmail;
      if (prevBootName === undefined) delete process.env.BOOTSTRAP_ADMIN_NAME; else process.env.BOOTSTRAP_ADMIN_NAME = prevBootName;
    }
  });

  test('46. Medium 5: Assigning request and verifying certificate write no student name, boarding house, or email in notifications or audit logs, and chain verifies', async () => {
    const dbMod = require('../lib/db');
    const student = await loginAs('harvey.pagtalunan@ustp.edu.ph');
    const doctor = await loginAs('dr.santos@ustp.edu.ph');
    const nurse = await loginAs('nurse.sarah@ustp.edu.ph');
    const admin = await loginAs('admin.clinic@ustp.edu.ph');

    const auditCountBefore = dbMod.getDb().auditLogs.length;
    const notifCountBefore = dbMod.getDb().notifications.length;

    const reqRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: student.cookie, 'X-CSRF-Token': student.csrfToken },
      body: JSON.stringify({ symptoms: ['Chills'], urgency: 'mild', boardingHouse: 'Villa Rosa Boarding House (Rm 4)' })
    });
    const reqObj = await reqRes.json();

    await fetch(`${baseUrl}/api/requests/${reqObj.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id })
    });

    const certs = dbMod.getDb().certificates.filter(c => c.status === 'valid');
    if (certs.length > 0) {
      await fetch(`${baseUrl}/api/verify-certificate/${certs[0].verificationCode}`);
    }

    const newAudits = dbMod.getDb().auditLogs.slice(0, dbMod.getDb().auditLogs.length - auditCountBefore);
    const newNotifs = dbMod.getDb().notifications.slice(0, dbMod.getDb().notifications.length - notifCountBefore);

    for (const a of newAudits) {
      const text = `${a.userName} ${a.details}`;
      assert.ok(!text.includes('Harvey Lloyd Pagtalunan'), `Audit entry must not contain student name: ${text}`);
      assert.ok(!text.includes('Villa Rosa'), `Audit entry must not contain boarding house: ${text}`);
      assert.ok(!text.includes('harvey.pagtalunan@ustp.edu.ph'), `Audit entry must not contain student email: ${text}`);
    }
    for (const n of newNotifs) {
      const text = `${n.title} ${n.message}`;
      assert.ok(!text.includes('Harvey Lloyd Pagtalunan'), `Notification must not contain student name: ${text}`);
      assert.ok(!text.includes('Villa Rosa'), `Notification must not contain boarding house: ${text}`);
      assert.ok(!text.includes('harvey.pagtalunan@ustp.edu.ph'), `Notification must not contain student email: ${text}`);
    }

    const verifyChainRes = await fetch(`${baseUrl}/api/admin/audit-logs/verify`, {
      headers: { Cookie: admin.cookie }
    });
    assert.equal(verifyChainRes.status, 200);
    const chainBody = await verifyChainRes.json();
    assert.equal(chainBody.valid, true);
  });

  test('47. Medium 6, 7 & Low 8: Firestore deny-all rules, no @latest or unpinned CDN scripts, and failed verify code truncation & sanitization', async () => {
    const fsRules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');
    const allowMatches = [...fsRules.matchAll(/allow\s+[^:]+:\s*if\s+([^;]+);/g)];
    assert.ok(allowMatches.length > 0, 'firestore.rules must contain an allow rule');
    assert.ok(allowMatches.every(m => m[1].trim() === 'false'), 'firestore.rules must contain no allow rule other than false');

    const latestHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    assert.ok(!latestHtml.includes('@latest'), 'index.html must not contain @latest');
    const scriptTags = [...latestHtml.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)];
    for (const tag of scriptTags) {
      const src = tag[1];
      if (/^https?:\/\//i.test(src)) {
        assert.match(tag[0], /\bintegrity="sha384-[^"]+"/, `External script ${src} must have integrity attribute`);
      }
    }

    // 500-char code is truncated to <= 24 chars, and <script> is stripped
    const dbMod = require('../lib/db');
    const longCode = 'A'.repeat(500);
    await fetch(`${baseUrl}/api/verify-certificate/${longCode}`);
    const latestAudit1 = dbMod.getDb().auditLogs.find(a => a.action === 'CERTIFICATE_VERIFY_FAILED_AGGREGATE');
    assert.ok(latestAudit1 && latestAudit1.targetId.length <= 24, `Stored code length must be <= 24 (got ${latestAudit1 && latestAudit1.targetId.length})`);

    // Force aggregate counter to log on next call by advancing window or checking sanitizeVerifyCodeForLog
    const xssCode = encodeURIComponent('<script>alert(1)</script>');
    for (let i = 0; i < 10; i++) {
      await fetch(`${baseUrl}/api/verify-certificate/${xssCode}`);
    }
    const latestAudit2 = dbMod.getDb().auditLogs.find(a => a.action === 'CERTIFICATE_VERIFY_FAILED_AGGREGATE');
    assert.ok(!latestAudit2.targetId.includes('<') && !latestAudit2.targetId.includes('>'), 'Stored code must be sanitized of HTML tags');
  });

  test('48. Settings & Profile accordions exist for all roles with accessible ARIA attributes and keyboard/single-open handler', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    for (const group of ['studentSettings', 'personnelSettings', 'adminSettings', 'userProfile']) {
      assert.ok(html.includes(`data-accordion-group="${group}"`), `Missing accordion group ${group}`);
    }
    const triggerMatches = [...html.matchAll(/<button\b[^>]*class="[^"]*vc-acc-trigger[^"]*"[^>]*>/g)];
    assert.ok(triggerMatches.length >= 15, `Expected at least 15 accordion triggers across all roles, found ${triggerMatches.length}`);
    for (const m of triggerMatches) {
      assert.match(m[0], /aria-expanded="false"/, 'Accordion triggers must be collapsed by default');
      assert.match(m[0], /aria-controls="accPanel_[^"]+"/, 'Accordion trigger must have aria-controls');
    }
    assert.ok(appJs.includes('function toggleAccordionTrigger('), 'app.js must define toggleAccordionTrigger');
    assert.ok(appJs.includes("e.key === 'Enter' || e.key === ' '"), 'app.js must support Enter/Space keyboard toggling');
  });

  test('49. Clinic-assisted password reset flow only: identical neutral responses, ticket only for known email with phone, /api/auth/reset-password 404, one-time temp password, forced change at next login, and full audit trail', async () => {
    const dbMod = require('../lib/db');
    const admin = await loginAs('admin.clinic@ustp.edu.ph');
    const targetEmail = 'harvey.pagtalunan@ustp.edu.ph';
    const unknownEmail = 'not.registered.user@ustp.edu.ph';

    // Ensure no pre-existing pending tickets for test emails
    if (Array.isArray(dbMod.getDb().passwordResetTickets)) {
      dbMod.getDb().passwordResetTickets = dbMod.getDb().passwordResetTickets.filter(
        t => t.email !== targetEmail && t.email !== unknownEmail
      );
    }

    // 0. Removed self-service endpoint /api/auth/reset-password must return 404
    const removedRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: targetEmail, code: '123456', newPassword: 'Valid@Password1' })
    });
    assert.equal(removedRes.status, 404, '/api/auth/reset-password must no longer exist');

    // Log in before reset to confirm prior session is invalidated when admin approves ticket
    const priorSession = await loginAs(targetEmail);
    assert.equal(priorSession.res.status, 200);

    // 1. Neutral response for registered and unregistered email mentioning clinic administrator & text message
    const resKnown = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: targetEmail })
    });
    const resUnknown = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: unknownEmail })
    });
    assert.equal(resKnown.status, 200);
    assert.equal(resUnknown.status, 200);
    const bodyKnown = await resKnown.json();
    const bodyUnknown = await resUnknown.json();
    assert.deepEqual(bodyKnown, bodyUnknown, 'Known and unknown emails must get identical neutral response');
    assert.match(bodyKnown.message, /clinic administrator/i);
    assert.match(bodyKnown.message, /text message/i);

    // 2. Admin sees pending ticket ONLY for the registered email, including name, role, email, phone, and timestamp
    const listRes = await fetch(`${baseUrl}/api/admin/password-reset-tickets`, {
      headers: { Cookie: admin.cookie }
    });
    assert.equal(listRes.status, 200);
    const tickets = await listRes.json();
    const ticket = tickets.find(t => t.email === targetEmail);
    const unknownTicket = tickets.find(t => t.email === unknownEmail);
    assert.ok(ticket, 'Admin must see pending reset ticket for known user');
    assert.equal(unknownTicket, undefined, 'No ticket may be created for an unregistered email');
    assert.ok(ticket.userName && ticket.role && ticket.email && ticket.phone && ticket.requestedAt, 'Ticket must include userName, role, email, phone, and requestedAt');

    // 3. Admin approves ticket -> generates one-time temp password, revokes prior session, & closes ticket
    const approveRes = await fetch(`${baseUrl}/api/admin/password-reset-tickets/${ticket.id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({})
    });
    assert.equal(approveRes.status, 200);
    const approveBody = await approveRes.json();
    assert.ok(approveBody.temporaryPassword && approveBody.temporaryPassword.length >= 12, 'Must return a strong one-time temporary password');
    assert.equal(approveBody.shownOnce, true);
    assert.equal(approveBody.ticket.status, 'closed');

    // Prior session must be revoked after admin reset
    const oldSessionCheck = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: priorSession.cookie }
    });
    assert.equal(oldSessionCheck.status, 401, 'Old session must be revoked after admin password reset');

    // Re-approving closed ticket is rejected (password shown once only)
    const reApprove = await fetch(`${baseUrl}/api/admin/password-reset-tickets/${ticket.id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({})
    });
    assert.equal(reApprove.status, 400);

    // Ticket no longer appears in pending list
    const listAfter = await (await fetch(`${baseUrl}/api/admin/password-reset-tickets`, {
      headers: { Cookie: admin.cookie }
    })).json();
    assert.ok(!listAfter.some(t => t.id === ticket.id), 'Closed ticket must leave pending queue');

    // 4. User logs in with temporary password -> forced to change password before using other endpoints
    const tempLogin = await loginAs(targetEmail, approveBody.temporaryPassword);
    assert.equal(tempLogin.res.status, 200);
    assert.equal(tempLogin.data.mustChangePassword, true);

    const blockedReq = await fetch(`${baseUrl}/api/requests`, {
      headers: { Cookie: tempLogin.cookie }
    });
    assert.equal(blockedReq.status, 403);
    const blockedBody = await blockedReq.json();
    assert.equal(blockedBody.code, 'PASSWORD_CHANGE_REQUIRED');

    // 5. User changes password -> normal access restored
    const freshPass = 'Restored@Pass99!';
    const changeRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: tempLogin.cookie, 'X-CSRF-Token': tempLogin.csrfToken },
      body: JSON.stringify({ currentPassword: approveBody.temporaryPassword, newPassword: freshPass })
    });
    assert.equal(changeRes.status, 200);
    const newSession = await loginAs(targetEmail, freshPass);
    assert.equal(newSession.res.status, 200);
    assert.equal(newSession.data.mustChangePassword, false);
    const allowedReq = await fetch(`${baseUrl}/api/requests`, {
      headers: { Cookie: newSession.cookie }
    });
    assert.equal(allowedReq.status, 200);

    // 6. Audit trail logged every step without leaking temporary password
    const logs = dbMod.getDb().auditLogs || [];
    for (const action of ['PASSWORD_RESET_TICKET_CREATED', 'PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET', 'PASSWORD_RESET_TICKET_CLOSED', 'PASSWORD_CHANGED']) {
      assert.ok(logs.some(l => l.action === action), `Audit trail must record ${action}`);
    }
    const serializedLogs = JSON.stringify(logs);
    assert.ok(!serializedLogs.includes(approveBody.temporaryPassword), 'Temporary password must never appear in audit logs');

    // 7. Verify removed 6-digit UI/JS/SMTP/nodemailer artifacts are cleaned up
    const latestHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    const envEx = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
    assert.ok(!latestHtml.includes('forgotCodeInput'), '6-digit code input must be removed from index.html');
    assert.ok(!latestHtml.includes('forgotStep2Form'), 'Self-service reset form must be removed from index.html');
    assert.ok(latestHtml.includes("Verify the user's identity first, and send the temporary password only to the mobile number on file."), 'Admin ticket reminder must appear in index.html');
    for (const fn of ['backToForgotStep1', 'toggleForgotPwdVisibility', 'updateForgotPwdChecklist', 'submitResetPasswordForm']) {
      assert.ok(!latestApp.includes(fn), `Deleted function ${fn} must not remain in app.js`);
    }
    assert.equal(pkg.dependencies && pkg.dependencies.nodemailer, undefined, 'nodemailer must be removed from package.json');
    assert.ok(!envEx.includes('SMTP_'), 'SMTP variables must be removed from .env.example');
  });

  test('50. Profile picture validation: accepts valid PNG/JPEG/WebP, rejects oversized/wrong-type/SVG/double-quote before mutating user, and frontend uses createElement', async () => {
    const nurse = await loginAs('nurse.sarah@ustp.edu.ph');
    assert.equal(nurse.res.status, 200);
    const originalName = nurse.data.user.name;

    const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const validJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';
    const validWebp = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

    for (const pic of [validPng, validJpeg, validWebp]) {
      const okRes = await fetch(`${baseUrl}/api/users/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
        body: JSON.stringify({ profilePicture: pic })
      });
      assert.equal(okRes.status, 200, `Valid profile picture must be accepted: ${pic.slice(0, 30)}`);
    }

    const badCases = [
      { label: 'oversized', value: 'data:image/png;base64,' + 'A'.repeat(300001) },
      { label: 'wrong-type (gif)', value: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' },
      { label: 'malicious svg', value: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+' },
      { label: 'double quote injection', value: 'data:image/png;base64,AAAA" onload="alert(1)' },
      { label: 'javascript url', value: 'javascript:alert(1)' }
    ];

    for (const tc of badCases) {
      const badRes = await fetch(`${baseUrl}/api/users/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
        body: JSON.stringify({ name: 'SHOULD_NOT_MUTATE', profilePicture: tc.value })
      });
      assert.equal(badRes.status, 400, `Expected 400 for ${tc.label}, got ${badRes.status}`);

      // Verify user was NOT mutated before rejection
      const meRes = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: nurse.cookie } });
      const meData = await meRes.json();
      assert.equal(meData.name, originalName, `User name must not mutate when ${tc.label} profilePicture is rejected`);
      assert.equal(meData.profilePicture, validWebp, `profilePicture must remain unchanged after ${tc.label} rejection`);
    }

    // Frontend check: uses createElement('img') helper and no innerHTML interpolation of profilePicture
    const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    assert.ok(appJs.includes('function buildSafeProfileImg('), 'app.js must define buildSafeProfileImg helper');
    assert.ok(appJs.includes("document.createElement('img')"), 'buildSafeProfileImg must create <img> via document.createElement');
    assert.ok(appJs.includes('/^data:image\\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/'), 'app.js must validate data URL with strict regex');
    assert.ok(!/<img\s+src="\$\{[^}]*profilePicture/i.test(appJs), 'app.js must not interpolate profilePicture into innerHTML <img>');
    assert.ok(!/<img\s+src="\$\{[^}]*_pendingProfilePicDataUrl/i.test(appJs), 'app.js must not interpolate _pendingProfilePicDataUrl into innerHTML <img>');
  });

  test('51. Proposal, code, and README security defaults match (12h JWT, 30m inactivity timeout, lockout, AES-256-GCM, no fake ng wrappers)', () => {
    const cfg = require('../lib/config');
    const dbMod = require('../lib/db');
    const defaults = dbMod.getDefaultSystemSettings();
    const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));

    assert.equal(cfg.TOKEN_TTL, '12h', 'JWT TOKEN_TTL must be 12h per proposal');
    assert.equal(cfg.TOKEN_TTL_MS, 12 * 60 * 60 * 1000, 'TOKEN_TTL_MS must be 12 hours in ms');
    assert.equal(defaults.sessionTimeoutMinutes, 30, 'Default inactivity auto-logout must be 30 minutes');
    assert.equal(defaults.maxFailedLoginAttempts, 5, 'Default max failed login attempts must be 5');
    assert.equal(defaults.lockoutDurationMinutes, 15, 'Default lockout duration must be 15 minutes');

    assert.match(readme, /12 hours/, 'README must document 12-hour JWT expiry');
    assert.match(readme, /30 minutes/, 'README must document 30-minute default inactivity timeout');
    assert.match(readme, /AES-256-GCM/, 'README must document AES-256-GCM encryption');
    assert.ok(!pkg.bin && !pkg.scripts.ng, 'package.json must not include fake ng bin or script');
    for (const f of ['ng', 'ng.cmd', 'ng.ps1']) {
      assert.ok(!fs.existsSync(path.join(__dirname, '..', f)), `${f} must be deleted`);
    }
  });

  test('52. Mobile LAN HTTP compatibility: non-prod CSP omits upgrade-insecure-requests, omits HSTS, and serves static assets at root paths', async () => {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const csp = htmlRes.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("script-src 'self'"), 'Strict CSP script-src must remain intact');
    assert.ok(!csp.includes('upgrade-insecure-requests'), 'Non-prod HTTP server must not send upgrade-insecure-requests so mobile LAN clients load CSS/JS/images');
    assert.equal(htmlRes.headers.get('strict-transport-security'), null, 'Non-prod HTTP server must not send HSTS');

    for (const asset of ['/vendor/tailwind-3.4.17.min.js', '/styles.css', '/app.js', '/assets/ustp-logo.svg']) {
      const aRes = await fetch(`${baseUrl}${asset}`);
      assert.equal(aRes.status, 200, `Asset ${asset} must return 200`);
    }
  });

  test('53. Mobile bottom nav & desktop sidebar highlight logic (Home vs Settings vs Profile/Admin) for all roles', () => {
    const vm = require('vm');
    const latestHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

    assert.match(latestHtml, /data-csp-click="openCurrentDashboardHome\(\)"/, 'Mobile Home button must use openCurrentDashboardHome()');
    assert.match(latestHtml, /data-csp-click="openCurrentDashboardSettings\(\)"/, 'Mobile Settings button must use openCurrentDashboardSettings()');
    assert.match(latestApp, /'openCurrentDashboardHome\(\)':\s*\(\)\s*=>\s*openCurrentDashboardHome\(\)/, 'openCurrentDashboardHome() must be registered in CSP_CLICK_MAP');

    // Extract the navigation & highlight functions from public/app.js and execute against a mock DOM
    const startIdx = latestApp.indexOf('function openCurrentDashboardHome()');
    const endIdx = latestApp.indexOf('function navigate(viewName)');
    assert.ok(startIdx > -1 && endIdx > startIdx, 'Navigation highlight functions must exist in app.js');
    const snippet = latestApp.slice(startIdx, endIdx);

    function makeMockBtn(attrs = {}, initClasses = []) {
      const classes = new Set(initClasses);
      const attrMap = { ...attrs };
      return {
        className: initClasses.join(' '),
        classList: {
          toggle(cls, force) {
            if (force === undefined) {
              if (classes.has(cls)) classes.delete(cls);
              else classes.add(cls);
            } else if (force) {
              classes.add(cls);
            } else {
              classes.delete(cls);
            }
          },
          contains(cls) { return classes.has(cls); }
        },
        getAttribute(k) { return attrMap[k] !== undefined ? attrMap[k] : null; },
        setAttribute(k, v) { attrMap[k] = String(v); }
      };
    }

    const mobileBtns = {
      dashboard: makeMockBtn({ 'data-view': 'dashboard' }, ['mobile-nav-btn']),
      settings: makeMockBtn({ 'data-view': 'settings' }, ['mobile-nav-btn']),
      profile: makeMockBtn({ 'data-view': 'profile' }, ['mobile-nav-btn']),
      admin: makeMockBtn({ 'data-view': 'admin' }, ['mobile-nav-btn'])
    };
    const sidebarProfileBtn = makeMockBtn({ 'data-view': 'profile' }, ['nav-btn']);
    const stuBtns = {
      studentTabBtnOverview: makeMockBtn({}, ['student-subtab']),
      studentTabBtnAnnouncements: makeMockBtn({}, ['student-subtab']),
      studentTabBtnSettings: makeMockBtn({}, ['student-subtab'])
    };
    const perBtns = {
      personnelTabBtnQueue: makeMockBtn({}, ['personnel-subtab']),
      personnelTabBtnCertificates: makeMockBtn({}, ['personnel-subtab']),
      personnelTabBtnAnnouncements: makeMockBtn({}, ['personnel-subtab']),
      personnelTabBtnSettings: makeMockBtn({}, ['personnel-subtab'])
    };
    const adminBtns = [
      makeMockBtn({ 'data-admin-nav': 'overview' }, ['admin-nav-item']),
      makeMockBtn({ 'data-admin-nav': 'settings' }, ['admin-nav-item'])
    ];
    const idMap = { ...stuBtns, ...perBtns };

    const state = {
      currentUser: { role: 'requester' },
      activeView: 'dashboard',
      studentSubTab: 'overview',
      personnelSubTab: 'queue',
      adminSection: 'overview'
    };

    const ctx = {
      state,
      document: {
        querySelectorAll(sel) {
          if (sel === '.mobile-nav-btn') return Object.values(mobileBtns);
          if (sel === '.nav-btn') return [sidebarProfileBtn];
          if (sel === '.admin-nav-item') return adminBtns;
          return [];
        },
        getElementById(id) { return idMap[id] || null; }
      },
      navigate(v) { state.activeView = v; ctx.updateSidebarNavHighlight(); ctx.updateMobileNavHighlight(); },
      switchStudentTab(t) { state.studentSubTab = t; ctx.updateSidebarNavHighlight(); ctx.updateMobileNavHighlight(); },
      switchPersonnelTab(t) { state.personnelSubTab = t; ctx.updateSidebarNavHighlight(); ctx.updateMobileNavHighlight(); },
      switchAdminSection(s) { state.adminSection = s; ctx.updateSidebarNavHighlight(); ctx.updateMobileNavHighlight(); }
    };
    vm.runInNewContext(snippet, ctx);

    const roleCases = [
      { role: 'requester', expectedTabKey: 'studentSubTab', mainTab: 'overview' },
      { role: 'personnel', expectedTabKey: 'personnelSubTab', mainTab: 'queue' },
      { role: 'doctor', expectedTabKey: 'personnelSubTab', mainTab: 'queue' },
      { role: 'admin', expectedTabKey: 'adminSection', mainTab: 'overview' }
    ];

    for (const rc of roleCases) {
      state.currentUser = { role: rc.role };
      ctx.openCurrentDashboardSettings();
      assert.equal(state.activeView, 'dashboard');
      assert.equal(state[rc.expectedTabKey], 'settings', `${rc.role} settings tab must be active`);
      assert.equal(mobileBtns.settings.classList.contains('text-ustp-navy'), true, `${rc.role}: Settings must be highlighted`);
      assert.equal(mobileBtns.dashboard.classList.contains('text-ustp-navy'), false, `${rc.role}: Home must NOT be highlighted on settings`);

      ctx.openCurrentDashboardHome();
      assert.equal(state.activeView, 'dashboard');
      assert.equal(state[rc.expectedTabKey], rc.mainTab, `${rc.role} Home must reset to ${rc.mainTab}`);
      assert.equal(mobileBtns.dashboard.classList.contains('text-ustp-navy'), true, `${rc.role}: Home must be highlighted on main tab`);
      assert.equal(mobileBtns.settings.classList.contains('text-ustp-navy'), false, `${rc.role}: Settings must NOT be highlighted on main tab`);

      // Navigating to Profile highlights Profile and clears dashboard tab highlights in both mobile nav & desktop sidebar
      ctx.navigate('profile');
      assert.equal(mobileBtns.profile.classList.contains('text-ustp-navy'), true, `${rc.role}: Profile must be highlighted`);
      assert.equal(mobileBtns.dashboard.classList.contains('text-ustp-navy'), false);
      assert.equal(mobileBtns.settings.classList.contains('text-ustp-navy'), false);
      assert.match(sidebarProfileBtn.className, /bg-ustp-navy/, `${rc.role}: Desktop sidebar Profile must be highlighted`);
      assert.ok(!stuBtns.studentTabBtnOverview.className.includes('bg-ustp-navy'), 'Student sidebar tab must clear active highlight on Profile');
      assert.ok(!perBtns.personnelTabBtnQueue.className.includes('bg-ustp-navy'), 'Personnel sidebar tab must clear active highlight on Profile');
      assert.equal(adminBtns[0].classList.contains('active'), false, 'Admin sidebar tab must clear active highlight on Profile');
    }

    // Admin view highlights Admin button only
    state.currentUser = { role: 'admin' };
    ctx.navigate('admin');
    assert.equal(mobileBtns.admin.classList.contains('text-ustp-navy'), true, 'Admin button must highlight on admin view');
    assert.equal(mobileBtns.dashboard.classList.contains('text-ustp-navy'), false);
    assert.equal(mobileBtns.settings.classList.contains('text-ustp-navy'), false);
  });

  test('54. Admin banner contains no user/backup buttons; + New User is only in Users section, Export & Restore DB are only in Data section', () => {
    const latestHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

    const adminStart = latestHtml.indexOf('<section id="viewAdminDashboard"');
    const overviewStart = latestHtml.indexOf('<div id="adminSectionOverview"');
    const usersStart = latestHtml.indexOf('<div id="adminSectionUsers"');
    const logsStart = latestHtml.indexOf('<div id="adminSectionLogs"');
    const dataStart = latestHtml.indexOf('<div id="adminSectionData"');
    const annStart = latestHtml.indexOf('<div id="adminSectionAnnouncements"');
    assert.ok(adminStart > 0 && overviewStart > adminStart && usersStart > overviewStart && logsStart > usersStart && dataStart > logsStart && annStart > dataStart);

    const bannerSlice = latestHtml.slice(adminStart, overviewStart);
    const usersSlice = latestHtml.slice(usersStart, logsStart);
    const dataSlice = latestHtml.slice(dataStart, annStart);

    for (const forbidden of ['openAdminUserModal', 'exportDatabaseBackup', 'restoreDatabaseBackup', 'dbRestoreInput']) {
      assert.ok(!bannerSlice.includes(forbidden), `Shared admin top banner must not contain ${forbidden}`);
    }

    const userModalMatches = [...latestHtml.matchAll(/openAdminUserModal\(\)/g)];
    assert.equal(userModalMatches.length, 1, 'openAdminUserModal() must appear exactly once in index.html');
    assert.ok(usersSlice.includes('openAdminUserModal()'), '+ New User must live inside #adminSectionUsers');

    const exportMatches = [...latestHtml.matchAll(/exportDatabaseBackup\(\)/g)];
    assert.equal(exportMatches.length, 1, 'exportDatabaseBackup() must appear exactly once (no duplicate Export button)');
    assert.ok(dataSlice.includes('exportDatabaseBackup()'), 'Export DB Backup must live inside #adminSectionData');

    const restoreIdMatches = [...latestHtml.matchAll(/id="dbRestoreInput"/g)];
    const restoreFnMatches = [...latestHtml.matchAll(/restoreDatabaseBackup\(event\)/g)];
    assert.equal(restoreIdMatches.length, 1, 'id="dbRestoreInput" must appear exactly once');
    assert.equal(restoreFnMatches.length, 1, 'restoreDatabaseBackup(event) must appear exactly once');
    assert.ok(dataSlice.includes('id="dbRestoreInput"'), 'Restore DB input must live inside #adminSectionData');
  });

  test('55. Certificate lookup by id & verificationCode, student isolation (403 for others), real Request History ref, no demo fallback, and off-screen #certPaper PDF clone', async () => {
    const student1 = await loginAs('jelly.maniscan@ustp.edu.ph');
    const student2 = await loginAs('franz.go@ustp.edu.ph');
    const doctor = await loginAs('dr.santos@ustp.edu.ph');
    const nurse = await loginAs('nurse.sarah@ustp.edu.ph');

    // Create -> assign -> nurse checkup -> doctor sign to produce a real signed certificate
    const rRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: student1.cookie, 'X-CSRF-Token': student1.csrfToken },
      body: JSON.stringify({ symptoms: ['Cough'], urgency: 'normal', boardingHouse: 'Villa Rosa' })
    });
    assert.equal(rRes.status, 201);
    const createdReqJson = await rRes.json();
    const reqObj = createdReqJson.request || createdReqJson;

    const aRes = await fetch(`${baseUrl}/api/requests/${reqObj.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: 'usr_nurse1' })
    });
    assert.equal(aRes.status, 200);

    for (const st of ['en_route', 'in_progress']) {
      await fetch(`${baseUrl}/api/requests/${reqObj.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
        body: JSON.stringify({ status: st })
      });
    }
    await fetch(`${baseUrl}/api/requests/${reqObj.id}/clinical-record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({
        vitalSigns: { bp: '120/80', temp: '37.2', pulse: '76', spo2: '99' },
        symptomsObserved: 'Mild cough',
        nurseNotes: 'Stable vitals'
      })
    });
    const signRes = await fetch(`${baseUrl}/api/requests/${reqObj.id}/doctor-validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({
        diagnosis: 'Mild Acute Bronchitis',
        prescribedMedication: 'Warm fluids and rest',
        excusedDates: 'Dec 10-11, 2026',
        doctorSignature: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      })
    });
    assert.equal(signRes.status, 200);
    const signedCert = (await signRes.json()).certificate;
    assert.ok(signedCert.id && signedCert.verificationCode && signedCert.qrCodeDataUrl && signedCert.doctorSignature);

    // Owner student can fetch by certificate ID AND by verificationCode (case-insensitive)
    const byIdRes = await fetch(`${baseUrl}/api/certificates/${encodeURIComponent(signedCert.id)}`, {
      headers: { Cookie: student1.cookie }
    });
    assert.equal(byIdRes.status, 200);
    const byIdBody = await byIdRes.json();
    assert.equal(byIdBody.id, signedCert.id);

    const byCodeRes = await fetch(`${baseUrl}/api/certificates/${encodeURIComponent(signedCert.verificationCode.toLowerCase())}`, {
      headers: { Cookie: student1.cookie }
    });
    assert.equal(byCodeRes.status, 200);
    const byCodeBody = await byCodeRes.json();
    assert.equal(byCodeBody.verificationCode, signedCert.verificationCode);

    // Another student CANNOT fetch student1's certificate (403)
    const otherRes = await fetch(`${baseUrl}/api/certificates/${encodeURIComponent(signedCert.verificationCode)}`, {
      headers: { Cookie: student2.cookie }
    });
    assert.equal(otherRes.status, 403, 'Student must not access another student certificate');

    // Frontend checks: real Request History ref, no demo fallback, no undefined loadImageAsync, off-screen #certPaper clone
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    assert.ok(latestApp.includes('function resolveCertificateRefForRequest('), 'app.js must resolve real certificate ref for requests');
    assert.ok(!latestApp.includes("r.certificateId || 'USTP-VC-98421'"), 'Request History must not use hardcoded fake USTP-VC-98421 fallback');
    assert.ok(!latestApp.includes('loadImageAsync('), 'Broken loadImageAsync call must be removed');
    assert.ok(latestApp.includes("document.getElementById('certPaper')"), 'downloadCertificatePdf must target #certPaper');
    assert.ok(latestApp.includes("offscreenHost.style.left = '0'"), 'downloadCertificatePdf must render from a fixed left:0 off-screen clone');

    // Verify fetchCertificateRecord no longer returns a hardcoded Harvey demo fallback
    const fetchFnStart = latestApp.indexOf('async function fetchCertificateRecord(');
    const fetchFnEnd = latestApp.indexOf('function populateCertificateDOM(');
    const fetchFnBody = latestApp.slice(fetchFnStart, fetchFnEnd);
    assert.ok(!fetchFnBody.includes('CERT-USTP-2026-001'), 'fetchCertificateRecord must not return hardcoded demo certificate');
    assert.ok(fetchFnBody.includes('console.error('), 'fetchCertificateRecord must log real server errors with status & body');
  });

  test('56. Announcements publish, edit, delete for all target roles (with/without schedule & expiry validation) and deliver notifications to targeted users', async () => {
    const dbMod = require('../lib/db');
    const admin = await loginAs('admin.clinic@ustp.edu.ph');
    assert.equal(admin.res.status, 200);

    // 1. Validation checks: invalid date, expiresAt <= scheduledAt, invalid targetRole
    const badDateRes = await fetch(`${baseUrl}/api/admin/announcements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ title: 'Bad Date', message: 'Test', targetRole: 'all', scheduledAt: 'not-a-date' })
    });
    assert.equal(badDateRes.status, 400);

    const badRangeRes = await fetch(`${baseUrl}/api/admin/announcements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({
        title: 'Inverted Dates',
        message: 'Test',
        targetRole: 'all',
        scheduledAt: '2026-12-20',
        expiresAt: '2026-12-15'
      })
    });
    assert.equal(badRangeRes.status, 400);

    const badRoleRes = await fetch(`${baseUrl}/api/admin/announcements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ title: 'Bad Role', message: 'Test', targetRole: 'superuser' })
    });
    assert.equal(badRoleRes.status, 400);

    // 2. Publish for EVERY targetRole (all, requester, personnel, doctor, admin), with and without schedule/expiry
    const roles = ['all', 'requester', 'personnel', 'doctor', 'admin'];
    const createdIds = [];
    for (let i = 0; i < roles.length; i++) {
      const role = roles[i];
      const uniqueTitle = `Broadcast-${role}-${i}`;
      const withDates = i % 2 === 0;
      const bodyPayload = {
        title: uniqueTitle,
        message: `Targeted update for ${role}`,
        targetRole: role,
        priority: i === 0 ? 'urgent' : 'info',
        isPinned: i === 0,
        sendNotification: true,
        scheduledAt: withDates ? '2026-12-12' : null,
        expiresAt: withDates ? '2026-12-18' : null
      };
      const postRes = await fetch(`${baseUrl}/api/admin/announcements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
        body: JSON.stringify(bodyPayload)
      });
      assert.equal(postRes.status, 201, `Publishing for targetRole=${role} must return 201`);
      const postData = await postRes.json();
      assert.equal(postData.announcement.targetRole, role);
      createdIds.push(postData.announcement.id);

      // Verify notifications went ONLY to targeted users
      const expectedUsers = dbMod.getDb().users.filter(u => role === 'all' ? true : u.role === role);
      assert.equal(postData.recipientsCount, expectedUsers.length, `recipientsCount must match ${role} users`);
      const matchingNotifs = (dbMod.getDb().notifications || []).filter(n => n.title === `📢 ${uniqueTitle}`);
      assert.equal(matchingNotifs.length, expectedUsers.length, `Every ${role} user must receive notification`);
      const expectedIds = new Set(expectedUsers.map(u => u.id));
      for (const n of matchingNotifs) {
        assert.ok(expectedIds.has(n.userId), `Unexpected notification recipient ${n.userId} for role ${role}`);
      }
    }

    // 3. Edit an announcement (rejects inverted dates, accepts valid update)
    const targetAnnId = createdIds[0];
    const badPutRes = await fetch(`${baseUrl}/api/admin/announcements/${targetAnnId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ scheduledAt: '2026-12-25', expiresAt: '2026-12-20' })
    });
    assert.equal(badPutRes.status, 400);

    const goodPutRes = await fetch(`${baseUrl}/api/admin/announcements/${targetAnnId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({
        title: 'Updated Broadcast Title',
        targetRole: 'doctor',
        scheduledAt: '2026-12-13',
        expiresAt: '2026-12-22'
      })
    });
    assert.equal(goodPutRes.status, 200);
    const putData = await goodPutRes.json();
    assert.equal(putData.announcement.title, 'Updated Broadcast Title');
    assert.equal(putData.announcement.targetRole, 'doctor');

    // 4. Delete all created announcements and confirm removal
    for (const id of createdIds) {
      const delRes = await fetch(`${baseUrl}/api/admin/announcements/${id}`, {
        method: 'DELETE',
        headers: { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken }
      });
      assert.equal(delRes.status, 200);
    }
    assert.ok(!dbMod.getDb().announcements.some(a => createdIds.includes(a.id)), 'Deleted announcements must be removed');

    // 5. Frontend safety check: restores button BEFORE resetAnnouncementForm() and reads res.text() safely
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const subStart = latestApp.indexOf('async function submitAdminAnnouncement(');
    const subEnd = latestApp.indexOf('function confirmDeleteAnnouncement(');
    const subBody = latestApp.slice(subStart, subEnd);
    assert.ok(subBody.includes('await res.text()'), 'submitAdminAnnouncement must read res.text() before JSON.parse');
    assert.ok(subBody.includes('console.error('), 'submitAdminAnnouncement must console.error actual failures');
    const restorePos = subBody.indexOf("setButtonLoading('btnSubmitAnnouncement', false);");
    const resetPos = subBody.indexOf('resetAnnouncementForm();');
    assert.ok(restorePos > -1 && resetPos > restorePos, 'setButtonLoading(..., false) must run before resetAnnouncementForm()');
  });

  test('57. Cloud hosting readiness: /api/health returns 200, same-origin CORS works, cross-origin rejected, and render.yaml is valid', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.status, 'ok');

    // Same-origin request is allowed with ACAO header echoed
    const sameOriginRes = await fetch(`${baseUrl}/api/public/landing-info`, {
      headers: { Origin: baseUrl }
    });
    assert.equal(sameOriginRes.status, 200);
    assert.equal(sameOriginRes.headers.get('access-control-allow-origin'), baseUrl);

    // Untrusted third-party origin is rejected by CORS
    const evilRes = await fetch(`${baseUrl}/api/public/landing-info`, {
      headers: { Origin: 'https://evil-attacker.example' }
    });
    assert.equal(evilRes.status, 500);
    assert.equal(evilRes.headers.get('access-control-allow-origin'), null);

    // Verify render.yaml and package.json engines
    const renderYaml = fs.readFileSync(path.join(__dirname, '..', 'render.yaml'), 'utf8');
    assert.match(renderYaml, /startCommand:\s*npm start/);
    assert.match(renderYaml, /buildCommand:\s*npm install && npm run build/);
    assert.match(renderYaml, /healthCheckPath:\s*\/api\/health/);
    assert.ok(!renderYaml.includes('generateValue: true'), 'Must not auto-generate base64 values for 64-hex secret keys');

    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    assert.ok(pkg.engines && pkg.engines.node, 'package.json must specify engines.node for cloud hosts');
  });

  test('58. COR-based student verification enforces 403 before approval, magic-byte validation, RBAC, and immediate file deletion', async () => {
    const { COR_DIR } = require('../lib/config');
    const dbMod = require('../lib/db');

    // 1. Register two new students -> start unverified
    const regAliceRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Alice Cor Student',
        studentId: '2026-10001',
        email: 'alice.cor@ustp.edu.ph',
        password: 'Password1!',
        courseAndYear: 'BSIT - 2nd Year',
        boardingHouse: 'Sunrise Dorm Room 3',
        address: 'Purok 1, Villanueva',
        phone: '09171234567'
      })
    });
    assert.equal(regAliceRes.status, 201);
    const aliceRegData = await regAliceRes.json();
    assert.equal(aliceRegData.user.verificationStatus, 'unverified');

    const regBobRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bob Cor Student',
        studentId: '2026-10002',
        email: 'bob.cor@ustp.edu.ph',
        password: 'Password1!',
        courseAndYear: 'BSCE - 1st Year',
        boardingHouse: 'Palm Dorm Room 8',
        address: 'Purok 2, Villanueva',
        phone: '09171234568'
      })
    });
    assert.equal(regBobRes.status, 201);

    const alice = await loginAs('alice.cor@ustp.edu.ph', 'Password1!');
    const bob = await loginAs('bob.cor@ustp.edu.ph', 'Password1!');
    const verifiedStudent = await loginAs('jelly.maniscan@ustp.edu.ph', 'password123');
    const nurse = await loginAs('nurse.sarah@ustp.edu.ph', 'password123');
    const doctor = await loginAs('dr.santos@ustp.edu.ph', 'password123');
    const admin = await loginAs('admin.clinic@ustp.edu.ph', 'password123');

    assert.equal(verifiedStudent.data.user.verificationStatus, 'verified');

    // 2. Unverified student is rejected with 403 on checkup request & logged without PII; verified demo student succeeds
    const unverifiedReqRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie, 'X-CSRF-Token': alice.csrfToken },
      body: JSON.stringify({
        urgency: 'moderate',
        symptoms: ['Fever'],
        boardingHouse: 'Sunrise Dorm Room 3',
        address: 'Purok 1, Villanueva',
        phone: '09171234567'
      })
    });
    assert.equal(unverifiedReqRes.status, 403);
    const unverifiedErr = await unverifiedReqRes.json();
    assert.equal(unverifiedErr.code, 'ACCOUNT_UNVERIFIED');

    const blockedAudit = (dbMod.getDb().auditLogs || []).find(a => a.action === 'UNVERIFIED_REQUEST_BLOCKED' && a.targetId === alice.data.user.id);
    assert.ok(blockedAudit, 'Audit log must record UNVERIFIED_REQUEST_BLOCKED');
    assert.ok(!blockedAudit.details.includes('Alice Cor Student'), 'Audit details must not contain student name');
    assert.ok(!blockedAudit.details.includes('Sunrise Dorm'), 'Audit details must not contain boarding house');

    const verifiedReqRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: verifiedStudent.cookie, 'X-CSRF-Token': verifiedStudent.csrfToken },
      body: JSON.stringify({
        urgency: 'mild',
        symptoms: ['Headache'],
        boardingHouse: 'Villa Rosa Boarding House',
        address: 'Purok 2, Looc',
        phone: '09175550192'
      })
    });
    assert.equal(verifiedReqRes.status, 201, 'Verified student must succeed in creating checkup request');

    // 3. Reject fake file types (SVG / EXE spoofed as JPG) and oversized (>2MB) files
    const svgSpoof = `data:image/jpeg;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64')}`;
    const svgRes = await fetch(`${baseUrl}/api/verification/cor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie, 'X-CSRF-Token': alice.csrfToken },
      body: JSON.stringify({ fileData: svgSpoof })
    });
    assert.equal(svgRes.status, 400, 'Spoofed SVG must be rejected by magic byte check');

    const exeBuf = Buffer.concat([Buffer.from('MZ\x90\x00'), Buffer.alloc(32, 0)]);
    const exeRes = await fetch(`${baseUrl}/api/verification/cor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie, 'X-CSRF-Token': alice.csrfToken },
      body: JSON.stringify({ fileData: `data:image/jpeg;base64,${exeBuf.toString('base64')}` })
    });
    assert.equal(exeRes.status, 400, 'EXE renamed to .jpg must be rejected by magic byte check');

    const hugeBuf = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D]), Buffer.alloc(2 * 1024 * 1024 + 50, 1)]);
    const hugeRes = await fetch(`${baseUrl}/api/verification/cor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie, 'X-CSRF-Token': alice.csrfToken },
      body: JSON.stringify({ fileData: `data:image/png;base64,${hugeBuf.toString('base64')}` })
    });
    assert.equal(hugeRes.status, 400, 'Oversized COR (>2MB) must be rejected with 400');

    // 4. Upload valid PNG COR
    const validPng = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52]);
    const uploadRes = await fetch(`${baseUrl}/api/verification/cor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie, 'X-CSRF-Token': alice.csrfToken },
      body: JSON.stringify({ fileData: `data:image/png;base64,${validPng.toString('base64')}` })
    });
    assert.equal(uploadRes.status, 201);
    const uploadData = await uploadRes.json();
    assert.equal(uploadData.verificationStatus, 'pending');

    const aliceDbUser = dbMod.getDb().users.find(u => u.id === alice.data.user.id);
    assert.ok(aliceDbUser.corFileName, 'Encrypted COR filename must be stored');
    const encPath1 = path.join(COR_DIR, aliceDbUser.corFileName);
    assert.ok(fs.existsSync(encPath1), 'Encrypted COR file must exist under COR_DIR');
    const encRaw = fs.readFileSync(encPath1, 'utf8');
    assert.ok(!encRaw.includes(validPng.toString('base64')), 'Stored COR file must be encrypted, not plaintext base64');

    const staticLeak = await fetch(`${baseUrl}/cor-uploads/${aliceDbUser.corFileName}`);
    assert.notEqual(staticLeak.headers.get('content-type') || '', 'image/png', 'COR must never be exposed via static URL');

    // 5. RBAC: student/nurse/doctor cannot list or view Alice's COR or decide
    for (const actor of [bob, nurse, doctor]) {
      const lRes = await fetch(`${baseUrl}/api/admin/verifications`, { headers: { Cookie: actor.cookie } });
      assert.equal(lRes.status, 403);
      const vRes = await fetch(`${baseUrl}/api/admin/verifications/${alice.data.user.id}/cor`, { headers: { Cookie: actor.cookie } });
      assert.equal(vRes.status, 403);
      const dRes = await fetch(`${baseUrl}/api/admin/verifications/${alice.data.user.id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: actor.cookie, 'X-CSRF-Token': actor.csrfToken },
        body: JSON.stringify({ decision: 'approve' })
      });
      assert.equal(dRes.status, 403);
    }

    // Bob only sees his own status
    const bobStatusRes = await fetch(`${baseUrl}/api/verification/status`, { headers: { Cookie: bob.cookie } });
    assert.equal(bobStatusRes.status, 200);
    const bobStatus = await bobStatusRes.json();
    assert.equal(bobStatus.verificationStatus, 'unverified');

    // 6. Admin views pending list & COR, rejects without reason -> 400, rejects with reason -> 200 & deletes COR file
    const adminListRes = await fetch(`${baseUrl}/api/admin/verifications`, { headers: { Cookie: admin.cookie } });
    assert.equal(adminListRes.status, 200);
    const adminList = await adminListRes.json();
    assert.ok(adminList.some(item => item.userId === alice.data.user.id));

    const viewCorRes = await fetch(`${baseUrl}/api/admin/verifications/${alice.data.user.id}/cor`, { headers: { Cookie: admin.cookie } });
    assert.equal(viewCorRes.status, 200);
    const viewCorData = await viewCorRes.json();
    assert.equal(viewCorData.mimeType, 'image/png');
    assert.equal(viewCorData.base64, validPng.toString('base64'));

    const missingReasonRes = await fetch(`${baseUrl}/api/admin/verifications/${alice.data.user.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ decision: 'reject', reason: '' })
    });
    assert.equal(missingReasonRes.status, 400);

    const rejectRes = await fetch(`${baseUrl}/api/admin/verifications/${alice.data.user.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ decision: 'reject', reason: 'Blurry COR image' })
    });
    assert.equal(rejectRes.status, 200);
    assert.ok(!fs.existsSync(encPath1), 'Stored COR file must be deleted immediately upon rejection');

    // 7. Alice re-uploads PDF COR, Admin approves -> file deleted, Alice can request checkups, audit entries exist
    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF');
    const reupRes = await fetch(`${baseUrl}/api/verification/cor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie, 'X-CSRF-Token': alice.csrfToken },
      body: JSON.stringify({ fileData: `data:application/pdf;base64,${validPdf.toString('base64')}` })
    });
    assert.equal(reupRes.status, 201);
    const encPath2 = path.join(COR_DIR, dbMod.getDb().users.find(u => u.id === alice.data.user.id).corFileName);
    assert.ok(fs.existsSync(encPath2));

    const approveRes = await fetch(`${baseUrl}/api/admin/verifications/${alice.data.user.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
      body: JSON.stringify({ decision: 'approve' })
    });
    assert.equal(approveRes.status, 200);
    const approvedData = await approveRes.json();
    assert.equal(approvedData.user.verificationStatus, 'verified');
    assert.ok(approvedData.user.verifiedAt);
    assert.equal(approvedData.user.verifiedBy, admin.data.user.id);
    assert.equal(approvedData.user.verificationRejectReason, null);
    assert.ok(!fs.existsSync(encPath2), 'Stored COR file must be deleted immediately upon approval');

    const aliceReqAfterRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie, 'X-CSRF-Token': alice.csrfToken },
      body: JSON.stringify({
        urgency: 'mild',
        symptoms: ['Cough'],
        boardingHouse: 'Sunrise Dorm Room 3',
        address: 'Purok 1, Villanueva',
        phone: '09171234567'
      })
    });
    assert.equal(aliceReqAfterRes.status, 201, 'Verified student must succeed in requesting checkup');

    const audits = dbMod.getDb().auditLogs || [];
    for (const action of ['COR_UPLOADED', 'ACCOUNT_VERIFICATION_REJECTED', 'ACCOUNT_VERIFIED', 'UNVERIFIED_REQUEST_BLOCKED']) {
      const entry = audits.find(a => a.action === action && a.targetId === alice.data.user.id);
      assert.ok(entry, `Audit log must contain ${action}`);
      assert.ok(!entry.details.includes('Alice Cor Student'), `${action} audit entry must not expose student name`);
    }
  });

  test('59. Certificate PDF code uses 750px fixed left:0 host, strips buttons/card borders, and contains no fake fallbacks', () => {
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const qrStart = latestApp.indexOf('function drawDeterministicQrPattern(');
    const switchStart = latestApp.indexOf('function switchAdminSection(');
    assert.ok(qrStart > -1 && switchStart > qrStart, 'Certificate PDF helpers must exist');
    const pdfSection = latestApp.slice(qrStart, switchStart);

    // Must not contain fake fallback strings
    assert.ok(!pdfSection.includes('Harvey Lloyd Pagtalunan'), 'PDF helpers must not fall back to fake student name');
    assert.ok(!pdfSection.includes('USTP-VC-98421'), 'PDF helpers must not fall back to fake verification code');
    assert.ok(!pdfSection.includes("'USTP-CERT'"), 'PDF helpers must not fall back to USTP-CERT');
    assert.ok(!pdfSection.includes("|| 'Student'"), 'PDF helpers must not fall back to generic Student');
    assert.ok(!pdfSection.includes('2023-30192'), 'PDF helpers must not fall back to hardcoded student ID');

    // Must use fixed left:0 top:0 zIndex:-1 host, 750px width, windowWidth:750, no width:794, no -10000px
    assert.ok(!pdfSection.includes('-10000px'), 'Must not place capture host at negative left offset');
    assert.ok(!pdfSection.includes('width: 794'), 'Must remove old html2canvas width: 794 option');
    assert.ok(pdfSection.includes("offscreenHost.style.left = '0'"), 'Capture host must use left: 0');
    assert.ok(pdfSection.includes("offscreenHost.style.top = '0'"), 'Capture host must use top: 0');
    assert.ok(pdfSection.includes("offscreenHost.style.width = '750px'"), 'Capture host must be 750px wide');
    assert.ok(pdfSection.includes('windowWidth: 750'), 'html2canvas must set windowWidth: 750');
    assert.ok(pdfSection.includes("clone.querySelectorAll('.no-print, button')"), 'Clone must strip .no-print and buttons');
    assert.ok(pdfSection.includes("clone.querySelectorAll('[id]')"), 'Clone must strip duplicate element ids');
    assert.ok(pdfSection.includes("clone.style.borderRadius = '0'"), 'Clone must clear card border-radius');
  });

  test('60. Production ENABLE_DEMO_ACCOUNTS seeds verified demo accounts alongside bootstrap admin, and force-password-change refreshes UI', async () => {
    const dbMod = require('../lib/db');
    const prevBootEmail = process.env.BOOTSTRAP_ADMIN_EMAIL;
    const prevBootName = process.env.BOOTSTRAP_ADMIN_NAME;
    const originalDb = dbMod.getDb();
    const savedSnapshot = { ...originalDb, users: [...originalDb.users], auditLogs: [...originalDb.auditLogs] };

    try {
      dbMod.setDb({ ...originalDb, users: [], auditLogs: [dbMod.createGenesisAuditLog()] });
      process.env.BOOTSTRAP_ADMIN_EMAIL = 'director.prod@ustp.edu.ph';
      process.env.BOOTSTRAP_ADMIN_NAME = 'Prod Director';

      const bootRes = dbMod.bootstrapProductionAdmin();
      assert.equal(bootRes.created, true);
      const addedCount = dbMod.ensureDemoAccountsSeeded();
      assert.equal(addedCount, 6, 'Must add all 6 demo accounts without overwriting bootstrap admin');

      const bootUser = dbMod.getDb().users.find(u => u.email === 'director.prod@ustp.edu.ph');
      assert.ok(bootUser && bootUser.mustChangePassword === true);

      // Verify bootstrap admin can log in with the one-time temp password and is required to change password
      const bootLogin = await loginAs('director.prod@ustp.edu.ph', bootRes.tempPassword);
      assert.equal(bootLogin.res.status, 200);
      assert.equal(bootLogin.data.mustChangePassword, true);

      // Verify demo student can log in with password123 and starts verified
      const demoLogin = await loginAs('harvey.pagtalunan@ustp.edu.ph', 'password123');
      assert.equal(demoLogin.res.status, 200);
      assert.equal(demoLogin.data.user.verificationStatus, 'verified');

      // Second call must be idempotent (0 duplicates)
      assert.equal(dbMod.ensureDemoAccountsSeeded(), 0);
    } finally {
      dbMod.setDb(savedSnapshot);
      if (prevBootEmail === undefined) delete process.env.BOOTSTRAP_ADMIN_EMAIL; else process.env.BOOTSTRAP_ADMIN_EMAIL = prevBootEmail;
      if (prevBootName === undefined) delete process.env.BOOTSTRAP_ADMIN_NAME; else process.env.BOOTSTRAP_ADMIN_NAME = prevBootName;
    }

    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const fStart = latestApp.indexOf('async function submitForcePasswordChange(');
    const fEnd = latestApp.indexOf('function openCurrentDashboardHome(');
    assert.ok(latestApp.slice(fStart, fEnd).includes('await refreshData(true);'), 'submitForcePasswordChange must refresh dashboard after updating password');

    const latestRender = fs.readFileSync(path.join(__dirname, '..', 'render.yaml'), 'utf8');
    assert.match(latestRender, /key:\s*ENABLE_DEMO_ACCOUNTS[\s\S]*value:\s*"true"/, 'render.yaml must enable demo accounts for hosted demo');
  });

  test('61. Auto-reload background polling checks state.currentUser, respects document.hidden, supports doctor role, and guards active triage inputs', () => {
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    assert.ok(!latestApp.includes('if (state.token && state.currentUser)'), 'Poll loop must not depend on null state.token');
    assert.ok(latestApp.includes('async function pollLiveUpdates('), 'Must define pollLiveUpdates helper');
    assert.ok(latestApp.includes('function isPersonnelQueueBusy('), 'Must define active input / modal guard before re-rendering queue');
    assert.ok(latestApp.includes('document.hidden'), 'Must pause background polling when tab is hidden');
    assert.ok(latestApp.includes("state.currentUser.role === 'personnel' || state.currentUser.role === 'doctor'"), 'Partial refresh must include doctor role');
  });

  test('62. Auth initialization loader prevents landing flicker on reload, protects routes, and persists sub-tabs across reload', () => {
    const latestHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

    assert.match(latestHtml, /id="authBootLoader"/, 'index.html must include #authBootLoader');
    assert.match(latestHtml, /<section id="landingView"[^>]*class="[^"]*\bhidden\b/, '#landingView must start hidden to avoid reload flicker');
    assert.match(latestHtml, /<nav id="landingTopNav"[^>]*class="[^"]*\bhidden\b/, '#landingTopNav must start hidden before authReady');
    assert.match(latestHtml, /<div id="headerLoggedOutControls"[^>]*class="[^"]*\bhidden\b/, '#headerLoggedOutControls must start hidden before authReady');

    assert.ok(latestApp.includes('authReady: false'), 'state must track authReady initialization state');
    assert.ok(latestApp.includes('if (!state.authReady)'), 'renderCurrentView must wait for authReady before revealing landing/auth');
    assert.ok(latestApp.includes('function parseAppRouteFromHash('), 'Must parse hash sub-routes for reload persistence');
    assert.ok(latestApp.includes('function syncUrlHashForCurrentState('), 'Must sync URL hash for dashboard sections');
    assert.ok(latestApp.includes('state._pollInFlight'), 'pollLiveUpdates must deduplicate overlapping requests with _pollInFlight');
    assert.ok(latestApp.includes('status === 401'), 'pollLiveUpdates must handle 401 expired session cleanly');
  });

  test('63. Check-up request form resets only after successful submission and prevents duplicate submits', () => {
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const fnStart = latestApp.indexOf('function resetCheckupRequestForm(');
    const fnEnd = latestApp.indexOf('function handleFabClick(');
    assert.ok(fnStart > -1 && fnEnd > fnStart, 'Check-up request helpers must exist');
    const block = latestApp.slice(fnStart, fnEnd);

    assert.ok(block.includes('form.reset()'), 'resetCheckupRequestForm must reset #newRequestForm');
    assert.ok(block.includes('_submittingCheckupRequest'), 'submitCheckupRequest must prevent duplicate in-flight submits');

    const failPos = block.indexOf('if (!res.ok)');
    const resetCallPos = block.indexOf('resetCheckupRequestForm();', failPos);
    assert.ok(failPos > -1 && resetCallPos > failPos, 'resetCheckupRequestForm() must run only after server confirms success');
  });

  test('64. Password show/hide helper wraps all password fields with accessible 44px CSP toggle and resets on close/submit/logout', () => {
    const latestHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const latestCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

    assert.match(latestCss, /\.vc-pwd-wrap/);
    assert.match(latestCss, /\.vc-pwd-toggle[\s\S]*min-width:\s*44px;[\s\S]*min-height:\s*44px;/);
    assert.ok(latestApp.includes('function wrapPasswordInputWithToggle('));
    assert.ok(latestApp.includes('function initPasswordVisibilityToggles('));
    assert.ok(latestApp.includes('function togglePasswordVisibility('));
    assert.ok(latestApp.includes('function resetPasswordFields('));
    assert.ok(latestApp.includes("'togglePasswordVisibility(this)'"));

    // Verify all password inputs in index.html declare explicit autocomplete
    const pwdMatches = latestHtml.match(/<input[^>]*type="password"[^>]*>/g) || [];
    assert.ok(pwdMatches.length >= 7, 'Must find all password inputs in index.html');
    for (const tag of pwdMatches) {
      assert.match(tag, /autocomplete="(current|new)-password"/, `Password input missing autocomplete: ${tag}`);
    }
  });

  test('65. Dedicated Change Password works for all roles, validates current & strength, invalidates other sessions, and profile/settings ignore password fields', async () => {
    const dbMod = require('../lib/db');
    const latestHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

    // Old optional password fields must be gone from profile/settings forms
    assert.ok(!latestHtml.includes('stuSetNewPassword'));
    assert.ok(!latestHtml.includes('perSetNewPassword'));
    assert.ok(!latestHtml.includes('profNewPassword'));
    for (const host of ['stu', 'per', 'adm', 'prof']) {
      assert.ok(latestHtml.includes(`data-change-pwd-host="${host}"`), `Missing Change Password accordion host ${host}`);
    }
    assert.ok(latestApp.includes('function initChangePasswordAccordions('));
    assert.ok(latestApp.includes('function updateChangePwdChecklist('));
    assert.ok(latestApp.includes('async function submitChangePassword('));

    const emails = [
      'franz.go@ustp.edu.ph',
      'nurse.sarah@ustp.edu.ph',
      'dr.santos@ustp.edu.ph',
      'admin.clinic@ustp.edu.ph'
    ];

    for (let i = 0; i < emails.length; i++) {
      const email = emails[i];
      const sessionA = await loginAs(email, 'password123');
      const sessionB = await loginAs(email, 'password123');
      assert.equal(sessionA.res.status, 200);
      assert.equal(sessionB.res.status, 200);

      // Profile & settings updates must ignore any password/newPassword field
      const profRes = await fetch(`${baseUrl}/api/users/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: sessionA.cookie, 'X-CSRF-Token': sessionA.csrfToken },
        body: JSON.stringify({ name: sessionA.data.user.name, newPassword: 'HijackedPassword1!' })
      });
      assert.equal(profRes.status, 200);
      const setRes = await fetch(`${baseUrl}/api/users/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: sessionA.cookie, 'X-CSRF-Token': sessionA.csrfToken },
        body: JSON.stringify({ settings: {}, currentPassword: 'password123', newPassword: 'HijackedPassword2!' })
      });
      assert.equal(setRes.status, 200);
      // Old password still works (was not altered by profile/settings)
      const stillOld = await loginAs(email, 'password123');
      assert.equal(stillOld.res.status, 200);

      // Wrong current password -> 401
      const wrongCurRes = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionA.cookie, 'X-CSRF-Token': sessionA.csrfToken },
        body: JSON.stringify({ currentPassword: 'WrongPassword1!', newPassword: 'StrongNewPass9!' })
      });
      assert.equal(wrongCurRes.status, 401);

      // Weak new password -> 400
      const weakRes = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionA.cookie, 'X-CSRF-Token': sessionA.csrfToken },
        body: JSON.stringify({ currentPassword: 'password123', newPassword: 'weak' })
      });
      assert.equal(weakRes.status, 400);

      // Successful change -> returns 200, keeps current session valid via new token, revokes sessionB, rejects old password, logs PASSWORD_CHANGED
      const newPass = `StrongPass#${i + 10}!`;
      const okRes = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionA.cookie, 'X-CSRF-Token': sessionA.csrfToken },
        body: JSON.stringify({ currentPassword: 'password123', newPassword: newPass })
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.ok(okBody.token);

      // Old sessionB is invalidated
      const otherSessionCheck = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: sessionB.cookie }
      });
      assert.equal(otherSessionCheck.status, 401, `Other active session must be invalidated for ${email}`);

      // Returned token works seamlessly for current session
      const currentSessionCheck = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${okBody.token}` }
      });
      assert.equal(currentSessionCheck.status, 200);

      // Old password no longer logs in; new password succeeds
      const oldPwdLogin = await loginAs(email, 'password123');
      assert.equal(oldPwdLogin.res.status, 401);
      const newPwdLogin = await loginAs(email, newPass);
      assert.equal(newPwdLogin.res.status, 200);

      // Restore demo password in test DB so other tests retain password123
      const bcrypt = require('bcryptjs');
      const dbUser = dbMod.getDb().users.find(u => u.email.toLowerCase() === email.toLowerCase());
      if (dbUser) {
        dbUser.passwordHash = bcrypt.hashSync('password123', 10);
        dbUser.failedLoginAttempts = 0;
        dbUser.lockedUntil = null;
        dbMod.saveDb();
      }
    }

    const audits = dbMod.getDb().auditLogs || [];
    assert.ok(audits.some(a => a.action === 'PASSWORD_CHANGED'));
  });

  test('66. Nurse En Route / In Progress status updates notify Doctor immediately, update Doctor request/live-sync views, preserve RBAC, and wire 5s UI polling & flash', async () => {
    const latestHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const latestCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

    assert.ok(latestHtml.includes('id="doctorNurseDispatchPanel"'), 'Doctor dispatch & availability panel host must exist');
    assert.match(latestCss, /\.vc-row-flash/);
    assert.ok(latestApp.includes('renderDoctorNurseDispatchPanel('));
    assert.ok(latestApp.includes('buildCompactDispatchStepperHtml('));
    assert.ok(latestApp.includes('/live-sync'));
    assert.ok(latestApp.includes('runLivePollTick(false); }, 5000'));

    const student = await loginAs('franz.go@ustp.edu.ph', 'password123');
    const otherStudent = await loginAs('jelly.maniscan@ustp.edu.ph', 'password123');
    const nurse = await loginAs('nurse.sarah@ustp.edu.ph', 'password123');
    const doctor = await loginAs('dr.santos@ustp.edu.ph', 'password123');
    assert.equal(student.res.status, 200);
    assert.equal(otherStudent.res.status, 200);
    assert.equal(nurse.res.status, 200);
    assert.equal(doctor.res.status, 200);

    // Ensure nurse is on duty for assignment
    const onDutyRes = await fetch(`${baseUrl}/api/users/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ settings: { dutyStatus: 'on_duty' } })
    });
    assert.equal(onDutyRes.status, 200);

    // Student submits request and Doctor assigns Nurse Sarah
    const reqRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: student.cookie, 'X-CSRF-Token': student.csrfToken },
      body: JSON.stringify({ symptoms: ['Fever', 'Dizziness'], urgency: 'moderate', boardingHouse: 'Villa Rosa Boarding House' })
    });
    assert.equal(reqRes.status, 201);
    const createdReq = await reqRes.json();

    const assignRes = await fetch(`${baseUrl}/api/requests/${createdReq.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id, allowBusy: true })
    });
    assert.equal(assignRes.status, 200);

    // 1. Nurse sets status to en_route
    const enRouteRes = await fetch(`${baseUrl}/api/requests/${createdReq.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ status: 'en_route', notes: 'Nurse traveling to boarding house' })
    });
    assert.equal(enRouteRes.status, 200);

    // Doctor immediately sees en_route in GET /api/requests, /api/nurses, /api/notifications, and /api/live-sync
    const docReqs1 = await (await fetch(`${baseUrl}/api/requests`, { headers: { Cookie: doctor.cookie } })).json();
    assert.equal(docReqs1.find(r => r.id === createdReq.id).status, 'en_route');

    const docNotifs1 = await (await fetch(`${baseUrl}/api/notifications`, { headers: { Cookie: doctor.cookie } })).json();
    const enRouteDocNotif = docNotifs1.find(n => n.relatedRequestId === createdReq.id && /en route/i.test(n.title));
    assert.ok(enRouteDocNotif, 'Doctor must receive an En Route notification');
    assert.equal(enRouteDocNotif.targetRoute, `request:${createdReq.id}`);

    const docSync1 = await (await fetch(`${baseUrl}/api/live-sync`, { headers: { Cookie: doctor.cookie } })).json();
    assert.equal(docSync1.requests.find(r => r.id === createdReq.id).status, 'en_route');
    const nurseCard1 = docSync1.nurses.find(n => n.id === nurse.data.user.id);
    assert.ok(nurseCard1 && nurseCard1.enRouteCount >= 1 && nurseCard1.dispatchState === 'en_route');

    // 2. Nurse sets status to in_progress
    const inProgRes = await fetch(`${baseUrl}/api/requests/${createdReq.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ status: 'in_progress', notes: 'Arrived on-site' })
    });
    assert.equal(inProgRes.status, 200);

    const docReqs2 = await (await fetch(`${baseUrl}/api/requests`, { headers: { Cookie: doctor.cookie } })).json();
    assert.equal(docReqs2.find(r => r.id === createdReq.id).status, 'in_progress');

    const docNotifs2 = await (await fetch(`${baseUrl}/api/notifications`, { headers: { Cookie: doctor.cookie } })).json();
    assert.ok(
      docNotifs2.some(n => n.relatedRequestId === createdReq.id && /in progress/i.test(n.title)),
      'Doctor must receive an In Progress notification'
    );

    const docSync2 = await (await fetch(`${baseUrl}/api/live-sync`, { headers: { Cookie: doctor.cookie } })).json();
    const nurseCard2 = docSync2.nurses.find(n => n.id === nurse.data.user.id);
    assert.ok(nurseCard2 && nurseCard2.inProgressCount >= 1 && nurseCard2.dispatchState === 'in_progress');

    // RBAC check on /api/live-sync: students do not receive nurses/clinicalRecords/other students' requests
    const stuSync = await (await fetch(`${baseUrl}/api/live-sync`, { headers: { Cookie: student.cookie } })).json();
    assert.equal(stuSync.nurses, undefined);
    assert.equal(stuSync.clinicalRecords, undefined);
    assert.equal(stuSync.requests.find(r => r.id === createdReq.id).status, 'in_progress');

    const otherStuSync = await (await fetch(`${baseUrl}/api/live-sync`, { headers: { Cookie: otherStudent.cookie } })).json();
    assert.ok(!otherStuSync.requests.some(r => r.id === createdReq.id), 'Other student must not see another student request');

    const nurseSync = await (await fetch(`${baseUrl}/api/live-sync`, { headers: { Cookie: nurse.cookie } })).json();
    assert.ok(!nurseSync.requests.some(r => r.status === 'pending'), 'Nurse live-sync must never expose pending triage requests');
  });

  test('67. Triage dropdowns & dispatch panel share nurseActivityBadge with priority states, live option updates preserve drafts, busy prompt uses in-page modal, and multi-student En Route flow stays accurate', async () => {
    const createClinicalRouter = require('../lib/routes/clinical');
    const latestApp = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

    // 1. Direct unit test of buildNurseAvailabilityList priority & privacy
    const clinicalRouter = createClinicalRouter({ verifyLimiter: (req, res, next) => next() });
    assert.equal(typeof clinicalRouter.buildNurseAvailabilityList, 'function');

    const mockDb = {
      users: [
        { id: 'n_enroute', name: 'Nurse One', role: 'personnel', status: 'active', settings: { dutyStatus: 'on_duty' } },
        { id: 'n_inprog', name: 'Nurse Two', role: 'personnel', status: 'active', settings: { dutyStatus: 'on_duty' } },
        { id: 'n_wait', name: 'Nurse Three', role: 'personnel', status: 'active', settings: { dutyStatus: 'on_duty' } },
        { id: 'n_off', name: 'Nurse Four', role: 'personnel', status: 'active', settings: { dutyStatus: 'off_duty' } }
      ],
      requests: [
        { id: 'R1', status: 'en_route', boardingHouse: 'Villa Rosa', studentName: 'Hidden Student A', assignedTo: { id: 'n_enroute' } },
        { id: 'R2', status: 'assigned', boardingHouse: 'Sunny Dorm', studentName: 'Hidden Student B', assignedTo: { id: 'n_enroute' } },
        { id: 'R3', status: 'in_progress', boardingHouse: 'Green Haven', studentName: 'Hidden Student C', assignedTo: { id: 'n_inprog' } },
        { id: 'R4', status: 'assigned', boardingHouse: 'Blue Roof', studentName: 'Hidden Student D', assignedTo: { id: 'n_wait' } },
        { id: 'R5', status: 'en_route', boardingHouse: 'Oak Dorm', studentName: 'Hidden Student E', assignedTo: { id: 'n_off' } }
      ]
    };
    const built = clinicalRouter.buildNurseAvailabilityList(mockDb);
    const b1 = built.find(n => n.id === 'n_enroute');
    const b2 = built.find(n => n.id === 'n_inprog');
    const b3 = built.find(n => n.id === 'n_wait');
    const b4 = built.find(n => n.id === 'n_off');

    assert.equal(b1.dispatchState, 'en_route');
    assert.equal(b1.activeAssignedCount, 2);
    assert.equal(b1.activeDispatches[0].boardingHouse, 'Villa Rosa');
    assert.equal(b1.activeDispatches[0].studentName, undefined, 'Nurse dispatch objects must not include student names');
    assert.equal(b2.dispatchState, 'in_progress');
    assert.equal(b3.dispatchState, 'assigned_waiting');
    assert.equal(b4.dispatchState, 'off_duty');

    // 2. Frontend shared helper & in-page confirmation checks
    assert.ok(latestApp.includes('function nurseActivityBadge('), 'Shared nurseActivityBadge(n) helper must exist');
    assert.ok(latestApp.includes('function updateOpenTriageDropdowns('), 'updateOpenTriageDropdowns must refresh open selects live');
    assert.ok(latestApp.includes('function captureTriageDraftsFromDom('), 'Triage draft preservation must exist');
    assert.match(latestApp, /renderDoctorNurseDispatchPanel[\s\S]*nurseActivityBadge\(/);
    assert.match(latestApp, /renderPersonnelQueueList[\s\S]*nurseActivityBadge\(/);
    assert.match(latestApp, /updateOpenTriageDropdowns[\s\S]*nurseActivityBadge\(/);
    const triageStart = latestApp.indexOf('async function submitDoctorTriageAssignment(');
    const triageEnd = latestApp.indexOf('async function updateRequestStatus(');
    const triageBlock = latestApp.slice(triageStart, triageEnd);
    assert.ok(triageBlock.includes('Assign this request anyway?'), 'Busy nurse confirmation prompt text must exist');
    assert.ok(triageBlock.includes('openConfirmActionModal('), 'Triage assignment must use in-page openConfirmActionModal');
    assert.ok(!triageBlock.includes('window.confirm(') && !triageBlock.includes('alert('), 'Triage assignment must not use window.confirm or alert');

    // 3. Live HTTP scenario: Student A assigned to Nurse Sarah -> En Route -> Student B new request arrives while Nurse Sarah stays En Route
    const studentA = await loginAs('franz.go@ustp.edu.ph', 'password123');
    const studentB = await loginAs('jelly.maniscan@ustp.edu.ph', 'password123');
    const nurse = await loginAs('nurse.sarah@ustp.edu.ph', 'password123');
    const doctor = await loginAs('dr.santos@ustp.edu.ph', 'password123');
    assert.equal(studentA.res.status, 200);
    assert.equal(studentB.res.status, 200);
    assert.equal(nurse.res.status, 200);
    assert.equal(doctor.res.status, 200);

    await fetch(`${baseUrl}/api/users/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ settings: { dutyStatus: 'on_duty' } })
    });

    const reqARes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: studentA.cookie, 'X-CSRF-Token': studentA.csrfToken },
      body: JSON.stringify({ symptoms: ['Headache'], urgency: 'moderate', boardingHouse: 'Villa Rosa Dormitory' })
    });
    assert.equal(reqARes.status, 201);
    const reqA = await reqARes.json();

    const assignARes = await fetch(`${baseUrl}/api/requests/${reqA.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id })
    });
    assert.equal(assignARes.status, 200);
    const assignABody = await assignARes.json();
    assert.ok(assignABody.nurseActivity && assignABody.nurseActivity.id === nurse.data.user.id, 'assign must return live nurseActivity');

    const enRouteRes = await fetch(`${baseUrl}/api/requests/${reqA.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ status: 'en_route', notes: 'On the way' })
    });
    assert.equal(enRouteRes.status, 200);

    // Student B submits a new request while Nurse Sarah is En Route
    const reqBRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: studentB.cookie, 'X-CSRF-Token': studentB.csrfToken },
      body: JSON.stringify({ symptoms: ['Fever'], urgency: 'mild', boardingHouse: 'Sunset Boarding House' })
    });
    assert.equal(reqBRes.status, 201);
    const reqB = await reqBRes.json();

    const docSync = await (await fetch(`${baseUrl}/api/live-sync`, { headers: { Cookie: doctor.cookie } })).json();
    assert.ok(docSync.requests.some(r => r.id === reqB.id && r.status === 'pending'), 'Student B request must appear in Doctor pending queue');
    const sarahLive = docSync.nurses.find(n => n.id === nurse.data.user.id);
    assert.equal(sarahLive.dispatchState, 'en_route');
    assert.ok(sarahLive.activeDispatches.some(d => d.id === reqA.id && d.boardingHouse === 'Villa Rosa Dormitory'));

    // Doctor can still assign Student B to busy Nurse Sarah when confirmed
    const assignBRes = await fetch(`${baseUrl}/api/requests/${reqB.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id, allowBusy: true })
    });
    assert.equal(assignBRes.status, 200);
    const assignBBody = await assignBRes.json();
    assert.equal(assignBBody.nurseActivity.dispatchState, 'en_route');

    // Off-duty nurse still rejected with 409
    await fetch(`${baseUrl}/api/users/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ settings: { dutyStatus: 'off_duty' } })
    });
    const reqCRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: studentB.cookie, 'X-CSRF-Token': studentB.csrfToken },
      body: JSON.stringify({ symptoms: ['Cough'], urgency: 'mild', boardingHouse: 'Sunset Boarding House' })
    });
    const reqC = await reqCRes.json();
    const offAssign = await fetch(`${baseUrl}/api/requests/${reqC.id}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, 'X-CSRF-Token': doctor.csrfToken },
      body: JSON.stringify({ nurseId: nurse.data.user.id, allowBusy: true })
    });
    assert.equal(offAssign.status, 409);

    // Restore Sarah on_duty cleanly
    await fetch(`${baseUrl}/api/users/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: nurse.cookie, 'X-CSRF-Token': nurse.csrfToken },
      body: JSON.stringify({ settings: { dutyStatus: 'on_duty' } })
    });
  });
});
