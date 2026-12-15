// =========================================================================
// VitaCall - USTP Villanueva Health Request & Monitoring System
// Frontend Application Logic, Landing Page, Role Settings & Admin Console
// =========================================================================

const API_BASE = '/api';

function getCookieValue(name) {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : '';
}

// Ensure all same-origin API calls use HttpOnly cookies, attach CSRF token, and never send "Bearer null"
const _nativeFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  if (url.startsWith('/api') || url.startsWith(window.location.origin + '/api')) {
    const nextInit = { ...init, credentials: 'same-origin' };
    const cleaned = (nextInit.headers && typeof nextInit.headers === 'object') ? { ...nextInit.headers } : {};
    if (cleaned['Authorization'] === 'Bearer null' || cleaned['Authorization'] === 'Bearer undefined') {
      delete cleaned['Authorization'];
    }
    const method = (nextInit.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const csrf = getCookieValue('vitacall_csrf');
      if (csrf && !cleaned['X-CSRF-Token']) {
        cleaned['X-CSRF-Token'] = csrf;
      }
    }
    nextInit.headers = cleaned;
    return _nativeFetch(input, nextInit);
  }
  return _nativeFetch(input, init);
};

// Application State
let state = {
  currentUser: null,
  token: null,
  authReady: false,
  isLoading: true,
  _pollInFlight: false,
  _pollTickCount: 0,
  _lastRequestsSig: '',
  _lastNotifSig: '',
  _lastAnnSig: '',
  _lastNursesSig: '',
  _lastClinSig: '',
  _hasReqSnapshot: false,
  _hasNurseSnapshot: false,
  _reqStateMap: {},
  _nurseStateMap: {},
  _flashingRequestIds: {},
  _flashingNurseIds: {},
  _triageDrafts: {},
  activeView: 'landing',
  studentSubTab: 'overview',
  personnelSubTab: 'queue',
  adminSection: 'overview',
  dataCollectionTab: 'requests',
  requests: [],
  certificates: [],
  clinicalRecords: [],
  nurses: [],
  auditLogs: [],
  notifications: [],
  announcements: [],
  adminUsers: [],
  adminResetTickets: [],
  adminVerifications: [],
  activeCorReview: null,
  _corPreviewObjectUrl: null,
  securityData: null,
  backups: [],
  systemSettings: null,
  systemInfo: null,
  reportData: null,
  stats: {},
  queueFilter: 'all',
  searchQuery: '',
  usersPage: 1,
  usersPageSize: 8,
  auditPage: 1,
  auditPageSize: 15,
  lastActivityTime: Date.now(),
  _prevView: null,
  _pendingConfirmFn: null
};

// =========================================================================
// ROUTE PERSISTENCE & HASH SYNCHRONIZATION (Prevents reload redirect flicker)
// =========================================================================

function parseAppRouteFromHash(rawHash = window.location.hash) {
  const cleaned = String(rawHash || '').replace(/^#\/?/, '').trim();
  if (!cleaned) return { view: null, subTab: null, verifyCode: '' };
  if (cleaned.startsWith('verify')) {
    const queryStr = cleaned.split('?')[1] || '';
    const params = new URLSearchParams(queryStr);
    return { view: 'landing', subTab: null, verifyCode: params.get('code') || '' };
  }
  const [seg0, seg1] = cleaned.split('/');
  const head = (seg0 || '').toLowerCase();
  const sub = (seg1 || '').toLowerCase() || null;

  if (head === 'landing') return { view: 'landing', subTab: null, verifyCode: '' };
  if (head === 'auth' || head === 'login') return { view: 'auth', authTab: 'login', subTab: null, verifyCode: '' };
  if (head === 'register') return { view: 'auth', authTab: 'register', subTab: null, verifyCode: '' };
  if (head === 'profile') return { view: 'profile', subTab: null, verifyCode: '' };
  if (head === 'dashboard' || head === 'admin') {
    return { view: 'dashboard', subTab: sub || 'overview', verifyCode: '' };
  }
  return { view: null, subTab: null, verifyCode: '' };
}

function applySubRouteForRole(role, subTab) {
  if (!subTab) return;
  if (role === 'requester') {
    if (['overview', 'announcements', 'settings'].includes(subTab)) {
      state.studentSubTab = subTab;
    }
  } else if (role === 'personnel' || role === 'doctor') {
    if (['queue', 'certificates', 'announcements', 'settings'].includes(subTab)) {
      state.personnelSubTab = subTab;
    }
  } else if (role === 'admin') {
    if (['overview', 'users', 'verifications', 'logs', 'reports', 'security', 'data', 'announcements', 'settings'].includes(subTab)) {
      state.adminSection = subTab;
    }
  }
}

function getCanonicalHashForCurrentState() {
  if (!state.currentUser) {
    return state.activeView === 'auth' ? '#auth' : '#landing';
  }
  if (state.activeView === 'landing') return '#landing';
  if (state.activeView === 'auth') return '#auth';
  if (state.activeView === 'profile') return '#profile';
  const role = state.currentUser.role;
  if (role === 'requester') return `#dashboard/${state.studentSubTab || 'overview'}`;
  if (role === 'personnel' || role === 'doctor') return `#dashboard/${state.personnelSubTab || 'queue'}`;
  if (role === 'admin') return `#dashboard/${state.adminSection || 'overview'}`;
  return '#dashboard';
}

function syncUrlHashForCurrentState() {
  if (!state.authReady) return;
  if (window.location.hash && window.location.hash.startsWith('#verify')) return;
  const nextHash = getCanonicalHashForCurrentState();
  if (state.currentUser && (state.activeView === 'dashboard' || state.activeView === 'profile')) {
    try { sessionStorage.setItem('vitacall_last_route', nextHash); } catch (_) {}
  }
  if (window.location.hash !== nextHash) {
    try { history.replaceState(null, '', nextHash); } catch (_) {}
  }
}

function isProtectedHash(parsed) {
  return Boolean(parsed && (parsed.view === 'dashboard' || parsed.view === 'profile'));
}

// =========================================================================
// INITIALIZATION
// =========================================================================

document.addEventListener('DOMContentLoaded', async () => {
  try {
    const initialParsed = parseAppRouteFromHash(window.location.hash);

    // Fetch session & public settings in parallel so auth resolution never waits behind landing info
    localStorage.removeItem('vitacall_token');
    const [meOutcome] = await Promise.allSettled([
      fetch(`${API_BASE}/auth/me`, { credentials: 'same-origin' }),
      loadPublicLandingInfo()
    ]);

    const meRes = meOutcome.status === 'fulfilled' ? meOutcome.value : null;
    state.authReady = true;
    state.isLoading = false;

    if (meRes && meRes.ok) {
      const freshUser = await meRes.json();
      state.currentUser = freshUser;
      localStorage.setItem('vitacall_user', JSON.stringify(state.currentUser));

      let targetView = 'dashboard';
      let targetSubTab = null;

      if (initialParsed.verifyCode || initialParsed.view === 'landing') {
        targetView = 'landing';
      } else if (initialParsed.view === 'profile') {
        targetView = 'profile';
      } else if (initialParsed.view === 'dashboard') {
        targetView = 'dashboard';
        targetSubTab = initialParsed.subTab;
      } else {
        // Restore last authenticated route on bare URL reload if present
        let savedHash = '';
        try { savedHash = sessionStorage.getItem('vitacall_last_route') || ''; } catch (_) {}
        const savedParsed = parseAppRouteFromHash(savedHash);
        if (savedParsed.view === 'profile') {
          targetView = 'profile';
        } else if (savedParsed.view === 'dashboard') {
          targetView = 'dashboard';
          targetSubTab = savedParsed.subTab;
        }
      }

      if (targetSubTab) {
        applySubRouteForRole(freshUser.role, targetSubTab);
      }

      applyUserDisplayPreferences();
      updateAuthUI(true);
      navigate(targetView);
      await refreshData(true);

      if (freshUser.mustChangePassword) {
        const fModal = document.getElementById('forcePasswordChangeModal');
        if (fModal) fModal.classList.remove('hidden');
      }

      if (initialParsed.verifyCode) {
        const input = document.getElementById('landingVerifyCodeInput');
        if (input) {
          input.value = initialParsed.verifyCode;
          verifyPublicCertificate();
        }
      }
    } else {
      try { sessionStorage.removeItem('vitacall_last_route'); } catch (_) {}
      if (initialParsed.verifyCode) {
        clearSession('landing');
        const input = document.getElementById('landingVerifyCodeInput');
        if (input) {
          input.value = initialParsed.verifyCode;
          verifyPublicCertificate();
        }
      } else if (isProtectedHash(initialParsed)) {
        clearSession('auth');
        showToast('Please sign in to access your dashboard.', 'info');
      } else if (initialParsed.view === 'auth') {
        clearSession('auth');
        if (initialParsed.authTab) switchAuthTab(initialParsed.authTab);
      } else {
        clearSession('landing');
      }
    }

    window.addEventListener('hashchange', () => {
      if (!state.authReady) return;
      const parsed = parseAppRouteFromHash(window.location.hash);
      if (!state.currentUser) {
        if (isProtectedHash(parsed)) {
          navigate('auth');
          showToast('Please sign in to access your dashboard.', 'info');
        } else if (parsed.view === 'auth') {
          navigate('auth');
          if (parsed.authTab) switchAuthTab(parsed.authTab);
        } else if (parsed.view === 'landing') {
          navigate('landing');
        }
        return;
      }
      if (parsed.view === 'profile') {
        navigate('profile');
      } else if (parsed.view === 'landing') {
        navigate('landing');
      } else if (parsed.view === 'dashboard') {
        if (parsed.subTab) applySubRouteForRole(state.currentUser.role, parsed.subTab);
        navigate('dashboard');
      }
    });

    if (window.lucide) window.lucide.createIcons();

    // Keyboard handler: Esc closes modals / dialogs (Task 2 & 6)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const certModal = document.getElementById('certificateModal');
        const clinModal = document.getElementById('clinicalModal');
        const reqModal = document.getElementById('requestModal');
        const logoutDialog = document.getElementById('logoutConfirmDialog');
        const confirmModal = document.getElementById('confirmActionModal');
        const userModal = document.getElementById('adminUserModal');
        const permModal = document.getElementById('userPermissionsModal');
        const detailModal = document.getElementById('userDetailModal');
        const resetModal = document.getElementById('adminResetPasswordModal');
        const recordModal = document.getElementById('adminRecordModal');

        if (certModal && !certModal.classList.contains('hidden')) {
          closeCertificateModal();
        } else if (confirmModal && !confirmModal.classList.contains('hidden')) {
          closeConfirmActionModal();
        } else if (clinModal && !clinModal.classList.contains('hidden')) {
          closeClinicalModal();
        } else if (reqModal && !reqModal.classList.contains('hidden')) {
          closeRequestModal();
        } else if (logoutDialog && !logoutDialog.classList.contains('hidden')) {
          closeLogoutDialog();
        } else if (userModal && !userModal.classList.contains('hidden')) {
          closeAdminUserModal();
        } else if (permModal && !permModal.classList.contains('hidden')) {
          closeUserPermissionsModal();
        } else if (detailModal && !detailModal.classList.contains('hidden')) {
          detailModal.classList.add('hidden');
        } else if (resetModal && !resetModal.classList.contains('hidden')) {
          resetModal.classList.add('hidden');
          resetPasswordFields(resetModal, true);
        } else if (recordModal && !recordModal.classList.contains('hidden')) {
          recordModal.classList.add('hidden');
        }
      }
    });

    // Track user activity for automatic inactive session expiration
    ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'].forEach(evtName => {
      document.addEventListener(evtName, () => {
        state.lastActivityTime = Date.now();
      }, { passive: true });
    });

    // Live background sync (5s lightweight interval while Doctor/Nurse/active dashboard is open; paused when hidden)
    let _lastLivePollAt = 0;
    const runLivePollTick = async (force = false) => {
      if (!state.authReady || !state.currentUser || state.currentUser.mustChangePassword) return;
      checkSessionInactivityTimeout();
      if (!state.currentUser || document.hidden) return;
      const role = state.currentUser.role;
      const isFastRole = role === 'doctor' || role === 'personnel';
      if (!force && !isFastRole && ((state._pollTickCount || 0) % 2 === 1)) {
        state._pollTickCount = (state._pollTickCount || 0) + 1;
        return;
      }
      const nowMs = Date.now();
      if (force && nowMs - _lastLivePollAt < 1500) return;
      _lastLivePollAt = nowMs;
      await pollLiveUpdates();
    };
    setInterval(() => { runLivePollTick(false); }, 5000);
    window.addEventListener('focus', () => { runLivePollTick(true); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) runLivePollTick(true);
    });

  } catch (err) {
    console.error('Initialization error:', err);
  }
  initCspEventDelegation();
  initChangePasswordAccordions();
  initPasswordVisibilityToggles();
  fetch(`${API_BASE}/auth/csrf-token`).catch(() => {});
  fetch(`${API_BASE}/auth/demo-accounts`).then(res => {
    const box = document.getElementById('quickTestAccountsBox');
    if (box) box.classList.toggle('hidden', !res.ok);
  }).catch(() => {});
  // Refresh nurse availability every 30s and on window focus for Doctor
  const refreshNursesForDoctor = async () => {
    if (state.currentUser && state.currentUser.role === 'doctor') {
      try {
        const res = await fetch(`${API_BASE}/nurses`, { credentials: 'same-origin' });
        if (res.ok) {
          state.nurses = await res.json();
          trackChangedNurses(state.nurses);
          state._lastNursesSig = JSON.stringify(state.nurses);
          renderDoctorNurseDispatchPanel();
          updateOpenTriageDropdowns(state.nurses);
          if (state.activeView === 'dashboard' && state.personnelSubTab === 'queue' && !isPersonnelQueueBusy()) {
            renderPersonnelQueueList();
          }
        }
      } catch (_) {}
    }
  };
  setInterval(refreshNursesForDoctor, 30000);
  window.addEventListener('focus', refreshNursesForDoctor);
});

// =========================================================================
// PUBLIC LANDING PAGE & SYSTEM BRANDING
// =========================================================================

async function loadPublicLandingInfo() {
  try {
    const res = await fetch(`${API_BASE}/public/landing-info`);
    if (!res.ok) return;
    const data = await res.json();

    if (data.systemSettings) {
      state.systemSettings = data.systemSettings;
      applySystemSettingsBranding(data.systemSettings);
    }

    if (data.metrics) {
      const sStudents = document.getElementById('landingStatStudents');
      const sDorms = document.getElementById('landingStatDorms');
      const sCheckups = document.getElementById('landingStatCheckups');
      const sCerts = document.getElementById('landingStatCerts');

      if (sStudents) sStudents.textContent = data.metrics.totalStudents || 4;
      if (sDorms) sDorms.textContent = data.metrics.boardingHousesCovered || 5;
      if (sCheckups) sCheckups.textContent = data.metrics.totalRequests || 7;
      if (sCerts) sCerts.textContent = data.metrics.certificatesIssued || 2;
    }

    if (Array.isArray(data.announcements)) {
      if (!state.token) state.announcements = data.announcements;
      renderLandingAnnouncements(data.announcements);
    }
  } catch (err) {
    console.warn('Could not load public landing info:', err);
  }
}

function applySystemSettingsBranding(settings) {
  if (!settings) return;
  const sysName = settings.systemName || 'VitaCall';
  document.title = `${sysName} - USTP ${settings.campusName || 'Villanueva'} Health Request & Monitoring`;

  const brandLogo = document.getElementById('brandLogoImg');
  const brandName = document.getElementById('brandNameDisplay');
  const brandCampus = document.getElementById('brandCampusBadge');
  const brandSubtitle = document.getElementById('brandSubtitleDisplay');
  const bannerSysName = document.getElementById('bannerSystemName');
  const bannerClinic = document.getElementById('bannerClinicHotline');
  const bannerEmergency = document.getElementById('bannerEmergencyHotline');
  const landingHours = document.getElementById('landingHoursDisplay');
  const maintBanner = document.getElementById('maintenanceModeBanner');
  const maintText = document.getElementById('maintenanceModeBannerText');

  if (brandLogo && settings.logoUrl) brandLogo.src = settings.logoUrl;
  if (brandName) {
    if (sysName.toLowerCase() === 'vitacall') {
      brandName.innerHTML = `Vita<span class="text-ustp-goldLight">Call</span>`;
    } else {
      brandName.textContent = sysName;
    }
  }
  if (brandCampus) brandCampus.textContent = (settings.campusName || 'Villanueva').replace(/campus/i, '').trim() || 'Villanueva';
  if (brandSubtitle && settings.systemSubtitle) brandSubtitle.textContent = settings.systemSubtitle;
  if (bannerSysName) bannerSysName.textContent = sysName;
  if (bannerClinic && settings.clinicHotline) bannerClinic.textContent = settings.clinicHotline;
  if (bannerEmergency && settings.emergencyHotline) bannerEmergency.textContent = settings.emergencyHotline;
  if (landingHours && settings.operatingHours) landingHours.textContent = settings.operatingHours;

  if (maintBanner) {
    if (settings.maintenanceMode) {
      maintBanner.classList.remove('hidden');
      if (maintText) maintText.textContent = `🔧 MAINTENANCE MODE ACTIVE: ${settings.maintenanceMessage || 'Non-administrator actions are temporarily restricted.'}`;
    } else {
      maintBanner.classList.add('hidden');
    }
  }
}

function renderLandingAnnouncements(list) {
  const container = document.getElementById('landingAnnouncementsList');
  if (!container) return;

  const items = list && list.length > 0 ? list : (state.announcements || []);
  if (items.length === 0) {
    container.innerHTML = `<div class="col-span-2 text-center py-6 text-slate-400">No active public advisories at this time.</div>`;
    return;
  }

  container.innerHTML = items.slice(0, 4).map(a => {
    const badgeColor = a.priority === 'urgent'
      ? 'bg-rose-100 text-rose-800 border-rose-200'
      : (a.priority === 'warning' ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-blue-50 text-blue-800 border-blue-200');
    return `
      <div class="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${badgeColor}">${escHtml(a.priority || 'info')}</span>
          <span class="text-[10px] text-slate-400">${new Date(a.createdAt).toLocaleDateString()}</span>
        </div>
        <h3 class="font-bold text-slate-900 text-xs sm:text-sm">${escHtml(a.title)}</h3>
        <p class="text-slate-600 text-xs leading-relaxed">${escHtml(a.message)}</p>
        <div class="text-[10px] text-slate-400 pt-1">Issued by: ${escHtml(a.authorName || 'Health Center Admin')}</div>
      </div>
    `;
  }).join('');
}

async function verifyPublicCertificate(e) {
  if (e && e.preventDefault) e.preventDefault();
  const input = document.getElementById('landingVerifyCodeInput');
  const resultBox = document.getElementById('landingVerifyResult');
  if (!input || !resultBox) return;

  const code = input.value.trim().toUpperCase();
  if (!code) return;

  setButtonLoading('btnVerifyPublicCert', true);
  resultBox.classList.add('hidden');

  try {
    const res = await fetch(`${API_BASE}/verify-certificate/${encodeURIComponent(code)}`);
    const data = await res.json();

    resultBox.classList.remove('hidden');
    if (res.ok && data.verified && data.certificate) {
      const c = data.certificate;
      resultBox.className = 'rounded-xl p-3.5 text-xs border bg-emerald-50 border-emerald-300 text-emerald-950 space-y-2';
      resultBox.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="font-extrabold text-emerald-800 flex items-center gap-1">
            ✓ AUTHENTIC USTP MEDICAL CERTIFICATE
          </span>
          <span class="font-mono text-[10px] bg-emerald-200/70 text-emerald-900 px-2 py-0.5 rounded font-bold">${escHtml(c.verificationCode)}</span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px]">
          <div><strong>Student:</strong> ${escHtml(c.studentName)} (${escHtml(c.studentId)})</div>
          <div><strong>Signed By Physician:</strong> ${escHtml(c.approverName || 'Dr. Roberto Santos, MD')}</div>
          <div><strong>Examined By Nurse:</strong> ${escHtml(c.issuerName)}</div>
          <div><strong>Status:</strong> <span class="uppercase font-bold text-emerald-800">${escHtml(c.status || 'valid')}</span></div>
          <div class="sm:col-span-2"><strong>Excused Dates:</strong> ${escHtml(c.excusedDates)}</div>
          <div class="sm:col-span-2 text-[10px] text-emerald-800 italic">🔒 Medical Privacy Protected: Clinical diagnosis and prescribed medications are confidential and omitted from public verification.</div>
        </div>
      `;
    } else {
      resultBox.className = 'rounded-xl p-3.5 text-xs border bg-rose-50 border-rose-200 text-rose-800';
      resultBox.innerHTML = `<strong>Verification Failed:</strong> ${escHtml(data.message || 'No matching official certificate found for code ' + code)}`;
    }
  } catch (err) {
    resultBox.classList.remove('hidden');
    resultBox.className = 'rounded-xl p-3.5 text-xs border bg-rose-50 border-rose-200 text-rose-800';
    resultBox.textContent = 'Could not verify certificate at this time.';
  } finally {
    setButtonLoading('btnVerifyPublicCert', false);
  }
}

function goToAuth(tab = 'login') {
  navigate('auth');
  switchAuthTab(tab);
}

function quickLaunchDemo(email) {
  navigate('auth');
  prefillLogin(email);
}

// =========================================================================
// SESSION MANAGEMENT & AUTO-TIMEOUT
// =========================================================================

function checkSessionInactivityTimeout() {
  if (!state.currentUser) return;
  const timeoutMins = (state.systemSettings && Number(state.systemSettings.sessionTimeoutMinutes)) || 30;
  const maxIdleMs = timeoutMins * 60 * 1000;
  if (Date.now() - state.lastActivityTime > maxIdleMs) {
    fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ reason: 'timeout' })
    }).catch(() => { });
    clearSession('auth');
    showToast(`Session expired after ${timeoutMins} minutes of inactivity. Please sign in again.`, 'warning');
  }
}

function clearSession(targetView = 'landing') {
  state.token = null;
  state.currentUser = null;
  state.studentSubTab = 'overview';
  state.personnelSubTab = 'queue';
  state.adminSection = 'overview';
  state._lastRequestsSig = '';
  state._lastNotifSig = '';
  state._lastAnnSig = '';
  localStorage.removeItem('vitacall_token');
  localStorage.removeItem('vitacall_user');
  try { sessionStorage.removeItem('vitacall_last_route'); } catch (_) {}
  document.body.classList.remove('compact-mode', 'high-contrast-mode');

  // Clear registration and login form inputs and default back to Sign In tab
  const regForm = document.getElementById('registerForm');
  const loginForm = document.getElementById('loginForm');
  if (regForm) regForm.reset();
  if (loginForm) loginForm.reset();
  hideErrorMsg('loginError');
  hideErrorMsg('registerError');
  switchAuthTab('login');

  updateAuthUI(false);
  resetCheckupRequestForm();
  resetPasswordFields(document, true);
  navigate(targetView);
}

function toggleLeftSidebar() {
  const sidebar = document.getElementById('sidebarNav');
  const backdrop = document.getElementById('leftSidebarBackdrop');
  if (!sidebar) return;

  const isMobileHidden = sidebar.classList.contains('hidden');
  if (isMobileHidden) {
    sidebar.classList.remove('hidden');
    sidebar.classList.add('fixed', 'top-16', 'left-0', 'bottom-0', 'z-40', 'flex');
    if (backdrop) backdrop.classList.remove('hidden');
  } else {
    closeLeftSidebar();
  }
}

function closeLeftSidebar() {
  const sidebar = document.getElementById('sidebarNav');
  const backdrop = document.getElementById('leftSidebarBackdrop');
  if (sidebar) {
    sidebar.classList.add('hidden');
    sidebar.classList.remove('fixed', 'top-16', 'left-0', 'bottom-0', 'z-40', 'flex');
  }
  if (backdrop) backdrop.classList.add('hidden');
}

function updateAuthUI(isLoggedIn) {
  const loggedInControls = document.getElementById('headerLoggedInControls');
  const loggedOutControls = document.getElementById('headerLoggedOutControls');
  const bottomNav = document.getElementById('bottomNav');
  const mobileAdminBtn = document.getElementById('mobileAdminBtn');
  const landingReturnWrap = document.getElementById('landingReturnDashboardWrap');

  // Left Sidebar containers
  const sidebarUserCard = document.getElementById('sidebarUserCard');
  const sidebarLoggedOutNav = document.getElementById('sidebarLoggedOutNav');
  const studentLeftNav = document.getElementById('studentLeftNav');
  const personnelLeftNav = document.getElementById('personnelLeftNav');
  const adminSidebar = document.getElementById('adminSidebar');
  const sidebarCommonAccountNav = document.getElementById('sidebarCommonAccountNav');
  const sidebarLogoutBtn = document.getElementById('sidebarLogoutBtn');

  if (isLoggedIn && state.currentUser) {
    loggedInControls.classList.remove('hidden');
    loggedOutControls.classList.add('hidden');
    bottomNav.classList.remove('hidden');
    if (landingReturnWrap) landingReturnWrap.classList.remove('hidden');

    if (sidebarUserCard) sidebarUserCard.classList.remove('hidden');
    if (sidebarLoggedOutNav) sidebarLoggedOutNav.classList.add('hidden');
    if (sidebarCommonAccountNav) sidebarCommonAccountNav.classList.remove('hidden');
    if (sidebarLogoutBtn) sidebarLogoutBtn.classList.remove('hidden');

    const role = state.currentUser.role;
    const isMedicalStaff = role === 'personnel' || role === 'doctor';
    if (studentLeftNav) studentLeftNav.classList.toggle('hidden', role !== 'requester');
    if (personnelLeftNav) personnelLeftNav.classList.toggle('hidden', !isMedicalStaff);
    if (adminSidebar) adminSidebar.classList.toggle('hidden', role !== 'admin');

    const nameEl = document.getElementById('headerUserName');
    const roleEl = document.getElementById('headerUserRole');
    const avatarEl = document.getElementById('headerUserAvatar');
    const sideNameEl = document.getElementById('sidebarUserName');
    const sideEmailEl = document.getElementById('sidebarUserEmail');
    const sideRoleEl = document.getElementById('sidebarUserRoleBadge');
    const sideAvatarEl = document.getElementById('sidebarUserAvatar');

    const roleLabel = role === 'requester'
      ? 'Student'
      : (role === 'doctor' ? 'Campus Doctor' : (role === 'personnel' ? 'Campus Nurse' : 'Clinic Director'));
    if (nameEl) nameEl.textContent = state.currentUser.name;
    if (roleEl) roleEl.textContent = roleLabel;
    if (sideNameEl) sideNameEl.textContent = state.currentUser.name;
    if (sideEmailEl) sideEmailEl.textContent = state.currentUser.email || '';
    if (sideRoleEl) sideRoleEl.textContent = roleLabel;

    // Task 5: Show profile picture in navbar & left sidebar if valid, otherwise show initials
    if (avatarEl) {
      const safeNavImg = buildSafeProfileImg(state.currentUser.profilePicture, 'w-full h-full object-cover rounded-full', 'Avatar');
      if (safeNavImg) {
        avatarEl.textContent = '';
        avatarEl.appendChild(safeNavImg);
        avatarEl.className = 'w-6 h-6 rounded-full overflow-hidden flex-shrink-0 border border-white/30';
      } else {
        avatarEl.textContent = (state.currentUser.name || 'U').charAt(0).toUpperCase();
        avatarEl.className = role === 'requester'
          ? 'w-6 h-6 rounded-full bg-amber-500 text-slate-950 font-bold flex items-center justify-center text-[10px]'
          : (role === 'personnel'
            ? 'w-6 h-6 rounded-full bg-teal-500 text-slate-950 font-bold flex items-center justify-center text-[10px]'
            : 'w-6 h-6 rounded-full bg-indigo-500 text-white font-bold flex items-center justify-center text-[10px]');
      }
    }

    if (sideAvatarEl) {
      const safeSideImg = buildSafeProfileImg(state.currentUser.profilePicture, 'w-full h-full object-cover rounded-xl', 'Avatar');
      if (safeSideImg) {
        sideAvatarEl.textContent = '';
        sideAvatarEl.appendChild(safeSideImg);
        sideAvatarEl.className = 'w-10 h-10 rounded-xl overflow-hidden flex-shrink-0 border border-white/30';
      } else {
        sideAvatarEl.textContent = (state.currentUser.name || 'U').charAt(0).toUpperCase();
        sideAvatarEl.className = 'w-10 h-10 rounded-xl bg-ustp-gold text-slate-950 font-black flex items-center justify-center text-sm flex-shrink-0';
      }
    }

    // Task 3: Admin links ONLY for admin role
    const isAdmin = role === 'admin';
    if (mobileAdminBtn) mobileAdminBtn.classList.toggle('hidden', !isAdmin);

  } else {
    loggedInControls.classList.add('hidden');
    loggedOutControls.classList.remove('hidden');
    bottomNav.classList.add('hidden');
    if (landingReturnWrap) landingReturnWrap.classList.add('hidden');

    if (sidebarUserCard) sidebarUserCard.classList.add('hidden');
    if (sidebarLoggedOutNav) sidebarLoggedOutNav.classList.remove('hidden');
    if (studentLeftNav) studentLeftNav.classList.add('hidden');
    if (personnelLeftNav) personnelLeftNav.classList.add('hidden');
    if (adminSidebar) adminSidebar.classList.add('hidden');
    if (sidebarCommonAccountNav) sidebarCommonAccountNav.classList.add('hidden');
    if (sidebarLogoutBtn) sidebarLogoutBtn.classList.add('hidden');
  }

  if (window.lucide) window.lucide.createIcons();
}

function handleBrandClick() {
  if (state.currentUser) navigate('dashboard');
  else navigate('landing');
}

// =========================================================================
// AUTH TABS
// =========================================================================

function switchAuthTab(tab) {
  const tabLogin = document.getElementById('tabBtnLogin');
  const tabReg = document.getElementById('tabBtnRegister');
  const formLogin = document.getElementById('loginForm');
  const formReg = document.getElementById('registerForm');

  if (tab === 'login') {
    tabLogin.className = 'flex-1 py-2 rounded-lg bg-white text-slate-900 shadow-sm transition';
    tabReg.className = 'flex-1 py-2 rounded-lg text-slate-600 hover:text-slate-900 transition';
    formLogin.classList.remove('hidden');
    formReg.classList.add('hidden');
  } else {
    tabReg.className = 'flex-1 py-2 rounded-lg bg-white text-slate-900 shadow-sm transition';
    tabLogin.className = 'flex-1 py-2 rounded-lg text-slate-600 hover:text-slate-900 transition';
    formReg.classList.remove('hidden');
    formLogin.classList.add('hidden');
  }

  if (window.lucide) window.lucide.createIcons();
}

function prefillLogin(email, password = 'password123') {
  document.getElementById('loginEmail').value = email;
  document.getElementById('loginPassword').value = password;
  switchAuthTab('login');
  const submitBtn = document.getElementById('btnLoginSubmit');
  if (submitBtn) submitBtn.click();
}

// =========================================================================
// REUSABLE PASSWORD SHOW/HIDE TOGGLE HELPER
// =========================================================================

function setPasswordToggleButtonState(btn, visible) {
  if (!btn) return;
  const isVisible = Boolean(visible);
  btn.setAttribute('aria-pressed', isVisible ? 'true' : 'false');
  btn.setAttribute('aria-label', isVisible ? 'Hide password' : 'Show password');
  btn.setAttribute('title', isVisible ? 'Hide password' : 'Show password');
  const eyeOpen = btn.querySelector('[data-eye-icon="open"]');
  const eyeOff = btn.querySelector('[data-eye-icon="off"]');
  if (eyeOpen) eyeOpen.classList.toggle('hidden', isVisible);
  if (eyeOff) eyeOff.classList.toggle('hidden', !isVisible);
}

function wrapPasswordInputWithToggle(inputEl) {
  if (!inputEl || inputEl.dataset.pwdWrapped === '1') return;
  inputEl.dataset.pwdWrapped = '1';
  inputEl.dataset.pwdInput = '1';
  inputEl.classList.add('vc-pwd-input');

  const parent = inputEl.parentElement;
  let wrapper;
  if (parent && parent.classList.contains('relative')) {
    wrapper = parent;
    wrapper.classList.add('vc-pwd-wrap');
  } else {
    wrapper = document.createElement('div');
    wrapper.className = 'vc-pwd-wrap';
    if (parent) {
      parent.insertBefore(wrapper, inputEl);
    }
    wrapper.appendChild(inputEl);
  }

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'vc-pwd-toggle';
  toggleBtn.setAttribute('data-csp-click', 'togglePasswordVisibility(this)');
  toggleBtn.setAttribute('aria-label', 'Show password');
  toggleBtn.setAttribute('aria-pressed', 'false');
  toggleBtn.setAttribute('title', 'Show password');
  toggleBtn.innerHTML =
    '<svg data-eye-icon="open" xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>' +
    '<svg data-eye-icon="off" xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 pointer-events-none hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/></svg>';
  wrapper.appendChild(toggleBtn);
}

function initPasswordVisibilityToggles(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('input[type="password"]').forEach(inp => wrapPasswordInputWithToggle(inp));
}

function togglePasswordVisibility(toggleBtn) {
  if (!toggleBtn) return;
  const wrapper = toggleBtn.closest('.vc-pwd-wrap');
  const input = wrapper ? wrapper.querySelector('[data-pwd-input="1"], input[type="password"], input[type="text"]') : null;
  if (!input) return;
  const reveal = input.type === 'password';
  input.type = reveal ? 'text' : 'password';
  setPasswordToggleButtonState(toggleBtn, reveal);
}

function resetPasswordFields(root = document, clearValues = true) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('input[data-pwd-input="1"], input[type="password"]').forEach(inp => {
    inp.type = 'password';
    if (clearValues) inp.value = '';
    const wrapper = inp.closest('.vc-pwd-wrap');
    const toggleBtn = wrapper ? wrapper.querySelector('.vc-pwd-toggle') : null;
    setPasswordToggleButtonState(toggleBtn, false);
  });
}

function buildChangePasswordAccordionHtml(prefix) {
  const safePrefix = String(prefix || 'acc').replace(/[^a-zA-Z0-9_-]/g, '');
  const panelId = `accPanel_${safePrefix}ChangePassword`;
  const btnId = `accBtn_${safePrefix}ChangePassword`;
  const formId = `${safePrefix}ChangePwdForm`;
  const submitBtnId = `${safePrefix}ChangePwdSubmitBtn`;
  const curId = `${safePrefix}ChangePwdCurrent`;
  const newId = `${safePrefix}ChangePwdNew`;
  const confirmId = `${safePrefix}ChangePwdConfirm`;
  const errId = `${safePrefix}ChangePwdError`;
  return `
    <div class="vc-acc-item bg-slate-50 rounded-2xl border border-slate-200 overflow-hidden mt-3">
      <button type="button" id="${btnId}" class="vc-acc-trigger w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-slate-100/80 transition" aria-expanded="false" aria-controls="${panelId}">
        <span class="font-bold text-slate-900 text-sm flex items-center gap-2 min-w-0">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-rose-600 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          <span class="truncate">Change Password</span>
        </span>
        <svg xmlns="http://www.w3.org/2000/svg" class="vc-acc-chevron w-4 h-4 text-slate-500 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
      </button>
      <div id="${panelId}" role="region" aria-labelledby="${btnId}" class="vc-acc-panel hidden px-4 pb-4 pt-2 border-t border-slate-200/70">
        <form id="${formId}" data-change-pwd-form="1" data-prefix="${safePrefix}" data-csp-submit="submitChangePassword(event)" class="space-y-3 text-xs sm:text-sm" novalidate>
          <div>
            <label for="${curId}" class="block text-xs font-semibold text-slate-600 mb-1">Current Password</label>
            <input type="password" id="${curId}" name="currentPassword" required autocomplete="current-password" placeholder="Enter current password" class="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-ustp-navy">
          </div>
          <div class="grid sm:grid-cols-2 gap-3">
            <div>
              <label for="${newId}" class="block text-xs font-semibold text-slate-600 mb-1">New Password</label>
              <input type="password" id="${newId}" name="newPassword" required minlength="8" autocomplete="new-password" data-csp-input="updateChangePwdChecklist(this)" placeholder="Create strong password" class="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-ustp-navy">
            </div>
            <div>
              <label for="${confirmId}" class="block text-xs font-semibold text-slate-600 mb-1">Confirm New Password</label>
              <input type="password" id="${confirmId}" name="confirmPassword" required minlength="8" autocomplete="new-password" data-csp-input="updateChangePwdChecklist(this)" placeholder="Re-type new password" class="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-ustp-navy">
            </div>
          </div>
          <ul class="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px] bg-white p-2.5 rounded-xl border border-slate-200" data-pwd-checklist="1">
            <li data-rule="len" class="text-slate-400 font-medium">• 8+ characters</li>
            <li data-rule="upper" class="text-slate-400 font-medium">• Uppercase (A-Z)</li>
            <li data-rule="lower" class="text-slate-400 font-medium">• Lowercase (a-z)</li>
            <li data-rule="num" class="text-slate-400 font-medium">• Number (0-9)</li>
            <li data-rule="sym" class="text-slate-400 font-medium">• Symbol (!@#$…)</li>
            <li data-rule="match" class="text-slate-400 font-medium">• Passwords match</li>
          </ul>
          <div id="${errId}" class="hidden text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 font-medium"></div>
          <div class="flex justify-end">
            <button type="submit" id="${submitBtnId}" class="bg-ustp-navy hover:bg-ustp-navyLight text-white px-4 py-2 rounded-xl font-bold text-xs shadow-sm transition">
              Save New Password
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function initChangePasswordAccordions() {
  document.querySelectorAll('[data-change-pwd-host]').forEach(host => {
    if (host.dataset.rendered === '1') return;
    const prefix = host.getAttribute('data-change-pwd-host') || 'acc';
    host.innerHTML = buildChangePasswordAccordionHtml(prefix);
    host.dataset.rendered = '1';
  });
}

function updateChangePwdChecklist(inputEl) {
  const form = inputEl && inputEl.closest ? inputEl.closest('form') : null;
  if (!form) return;
  const newInp = form.querySelector('input[name="newPassword"]');
  const confirmInp = form.querySelector('input[name="confirmPassword"]');
  const newVal = newInp ? newInp.value : '';
  const confirmVal = confirmInp ? confirmInp.value : '';
  const rules = {
    len: newVal.length >= 8,
    upper: /[A-Z]/.test(newVal),
    lower: /[a-z]/.test(newVal),
    num: /[0-9]/.test(newVal),
    sym: /[^A-Za-z0-9]/.test(newVal),
    match: confirmVal.length > 0 && newVal === confirmVal
  };
  const labels = {
    len: '8+ characters',
    upper: 'Uppercase (A-Z)',
    lower: 'Lowercase (a-z)',
    num: 'Number (0-9)',
    sym: 'Symbol (!@#$…)',
    match: 'Passwords match'
  };
  Object.keys(rules).forEach(rule => {
    const li = form.querySelector(`[data-rule="${rule}"]`);
    if (!li) return;
    const ok = rules[rule];
    li.className = ok ? 'text-emerald-700 font-bold' : 'text-slate-400 font-medium';
    li.textContent = (ok ? '✓ ' : '• ') + labels[rule];
  });
}

async function submitChangePassword(e, formEl) {
  if (e && typeof e.preventDefault === 'function') e.preventDefault();
  const form = formEl || (e && e.target && e.target.closest ? e.target.closest('form') : null);
  if (!form || form.dataset.submitting === '1') return;

  const prefix = form.getAttribute('data-prefix') || 'acc';
  const curInp = form.querySelector('input[name="currentPassword"]');
  const newInp = form.querySelector('input[name="newPassword"]');
  const confirmInp = form.querySelector('input[name="confirmPassword"]');
  const errEl = document.getElementById(`${prefix}ChangePwdError`);
  const submitBtnId = `${prefix}ChangePwdSubmitBtn`;

  const setInlineErr = (msg) => {
    if (!errEl) return;
    if (!msg) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    } else {
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    }
  };

  setInlineErr('');
  const currentPassword = curInp ? curInp.value : '';
  const newPassword = newInp ? newInp.value : '';
  const confirmPassword = confirmInp ? confirmInp.value : '';

  if (!currentPassword) {
    setInlineErr('Please enter your current password.');
    return;
  }
  const hasUpper = /[A-Z]/.test(newPassword);
  const hasLower = /[a-z]/.test(newPassword);
  const hasNum = /[0-9]/.test(newPassword);
  const hasSym = /[^A-Za-z0-9]/.test(newPassword);
  if (newPassword.length < 8 || !hasUpper || !hasLower || !hasNum || !hasSym) {
    setInlineErr('New password must be at least 8 characters and include uppercase, lowercase, number, and symbol.');
    return;
  }
  if (newPassword !== confirmPassword) {
    setInlineErr('New password and confirmation do not match.');
    return;
  }
  if (newPassword === currentPassword) {
    setInlineErr('New password must be different from your current password.');
    return;
  }

  form.dataset.submitting = '1';
  setButtonLoading(submitBtnId, true);
  try {
    const res = await fetch(`${API_BASE}/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ currentPassword, newPassword })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setInlineErr(data.error || 'Could not update password.');
      return;
    }
    if (data.user) {
      state.currentUser = data.user;
      localStorage.setItem('vitacall_user', JSON.stringify(data.user));
    }
    resetPasswordFields(form, true);
    updateChangePwdChecklist(newInp);
    showToast('Password updated! Other active sessions have been signed out.', 'success');
  } catch (err) {
    console.error('Change password error:', err);
    setInlineErr('Server communication error while updating password.');
  } finally {
    delete form.dataset.submitting;
    setButtonLoading(submitBtnId, false);
  }
}

// =========================================================================
// TASK 4: LOADING HELPERS
// =========================================================================

function setButtonLoading(btnId, loading) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  btn.disabled = loading;
  if (loading) {
    if (!btn.dataset.originalHtml) btn.dataset.originalHtml = btn.innerHTML;
    btn.innerHTML = `<svg class="animate-spin w-4 h-4 mr-1" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path></svg><span>Processing…</span>`;
  } else if (btn.dataset.originalHtml) {
    btn.innerHTML = btn.dataset.originalHtml;
    delete btn.dataset.originalHtml;
  }
  if (window.lucide) window.lucide.createIcons();
}

function showErrorMsg(containerId, msg) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const textEl = document.getElementById(containerId + 'Text');
  if (textEl) {
    textEl.textContent = msg;
  } else {
    el.textContent = msg;
  }
  el.classList.remove('hidden');
}

function hideErrorMsg(containerId) {
  const el = document.getElementById(containerId);
  if (el) el.classList.add('hidden');
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// =========================================================================
// TASK 6 & 4: LOGIN SUBMIT — loading spinner + success toast + error display
// =========================================================================

async function handleLoginSubmit(e) {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;

  hideErrorMsg('loginError');
  setButtonLoading('btnLoginSubmit', true);

  try {
    await delay(APP_LOADING_DELAY_MS);

    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });

    const data = await res.json();
    if (!res.ok) {
      showErrorMsg('loginError', data.error || 'Invalid email or password. Please check your credentials and try again.');
      return;
    }

    state.token = null;
    state.currentUser = data.user;
    state.lastActivityTime = Date.now();
    resetPasswordFields(document.getElementById('loginForm') || document, true);
    if (data.systemSettings) {
      state.systemSettings = data.systemSettings;
      applySystemSettingsBranding(data.systemSettings);
    }
    localStorage.removeItem('vitacall_token');
    localStorage.setItem('vitacall_user', JSON.stringify(data.user));

    applyUserDisplayPreferences();
    updateAuthUI(true);
    // Task 6: success toast after login
    showToast(`Welcome back, ${state.currentUser.name}!`, 'success');

    navigate('dashboard');

    if (data.mustChangePassword) {
      const fModal = document.getElementById('forcePasswordChangeModal');
      if (fModal) fModal.classList.remove('hidden');
    }

    await refreshData(true);
  } catch (err) {
    console.error('Login error:', err);
    showErrorMsg('loginError', 'Server communication error. Please try again.');
  } finally {
    setButtonLoading('btnLoginSubmit', false);
  }
}

// =========================================================================
// TASK 4: REGISTER SUBMIT — loading + error display
// =========================================================================

async function handleRegisterSubmit(e) {
  e.preventDefault();

  hideErrorMsg('registerError');
  setButtonLoading('btnRegisterSubmit', true);

  const payload = {
    name: document.getElementById('regName').value.trim(),
    studentId: document.getElementById('regStudentId').value.trim(),
    email: document.getElementById('regEmail').value.trim().toLowerCase(),
    password: document.getElementById('regPassword').value,
    courseAndYear: document.getElementById('regCourse').value.trim(),
    phone: document.getElementById('regPhone').value.trim(),
    boardingHouse: document.getElementById('regBoardingHouse').value.trim(),
    address: document.getElementById('regAddress').value.trim(),
    landmark: document.getElementById('regLandmark').value.trim(),
    emergencyContact: {
      name: document.getElementById('regEmName').value.trim(),
      phone: document.getElementById('regEmPhone').value.trim()
    }
  };

  try {
    await delay(APP_LOADING_DELAY_MS);

    const res = await fetch(`${API_BASE}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      showErrorMsg('registerError', data.error || 'Registration failed. Please check your details.');
      return;
    }

    if (data.pendingApproval) {
      const regForm = document.getElementById('registerForm');
      if (regForm) regForm.reset();
      showToast(data.message || 'Account registered and awaiting administrator approval.', 'info');
      switchAuthTab('login');
      return;
    }

    // Clear the registration form and switch auth tab back to Sign In for future logouts
    const regForm = document.getElementById('registerForm');
    if (regForm) regForm.reset();
    resetPasswordFields(regForm || document, true);
    switchAuthTab('login');

    state.token = null;
    state.currentUser = data.user;
    state.lastActivityTime = Date.now();
    resetPasswordFields(document.getElementById('loginForm') || document, true);
    localStorage.removeItem('vitacall_token');
    localStorage.setItem('vitacall_user', JSON.stringify(data.user));

    applyUserDisplayPreferences();
    updateAuthUI(true);
    showToast(`Account created! Welcome, ${state.currentUser.name}`, 'success');
    navigate('dashboard');
    await refreshData(true);
  } catch (err) {
    console.error('Registration error:', err);
    showErrorMsg('registerError', 'Server communication error. Please try again.');
  } finally {
    setButtonLoading('btnRegisterSubmit', false);
  }
}

// =========================================================================
// TASK 6: LOGOUT — confirmation dialog + loading + toast
// =========================================================================

function logout() {
  showLogoutConfirmDialog();
}

function showLogoutConfirmDialog() {
  let dialog = document.getElementById('logoutConfirmDialog');
  if (!dialog) {
    dialog = document.createElement('div');
    dialog.id = 'logoutConfirmDialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'logoutDialogTitle');
    dialog.className = 'fixed inset-0 z-[200] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4';
    dialog.innerHTML = `
      <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-sm w-full p-6 space-y-4" role="document">
        <div class="flex items-center space-x-3">
          <div class="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center flex-shrink-0">
            <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
          </div>
          <div>
            <h3 id="logoutDialogTitle" class="font-bold text-slate-900 text-base">Are you sure?</h3>
            <p class="text-xs text-slate-500 mt-0.5">Are you sure you want to log out of VitaCall? You will need to sign in again to access services.</p>
          </div>
        </div>
        <div class="flex items-center justify-end space-x-2 pt-2 border-t border-slate-100">
          <button id="logoutCancelBtn" data-fn="closeLogoutDialog" class="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold text-xs transition">
            Cancel
          </button>
          <button id="logoutConfirmBtn" data-fn="confirmLogout" class="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition flex items-center gap-1.5">
            <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
            Log Out
          </button>
        </div>
      </div>
    `;
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeLogoutDialog();
        return;
      }
      if (e.key === 'Tab') {
        const cancelBtn = document.getElementById('logoutCancelBtn');
        const confirmBtn = document.getElementById('logoutConfirmBtn');
        if (e.shiftKey) {
          if (document.activeElement === cancelBtn) {
            e.preventDefault();
            confirmBtn.focus();
          }
        } else {
          if (document.activeElement === confirmBtn) {
            e.preventDefault();
            cancelBtn.focus();
          }
        }
      }
    });
    document.body.appendChild(dialog);
  } else {
    setButtonLoading('logoutConfirmBtn', false);
    const cancelBtn = document.getElementById('logoutCancelBtn');
    if (cancelBtn) cancelBtn.disabled = false;
    dialog.classList.remove('hidden');
  }

  setTimeout(() => {
    const cancelBtn = document.getElementById('logoutCancelBtn');
    if (cancelBtn) cancelBtn.focus();
  }, 50);
}

function closeLogoutDialog() {
  setButtonLoading('logoutConfirmBtn', false);
  const cancelBtn = document.getElementById('logoutCancelBtn');
  if (cancelBtn) cancelBtn.disabled = false;
  const dialog = document.getElementById('logoutConfirmDialog');
  if (dialog) dialog.classList.add('hidden');
}

async function confirmLogout() {
  setButtonLoading('logoutConfirmBtn', true);
  const cancelBtn = document.getElementById('logoutCancelBtn');
  if (cancelBtn) cancelBtn.disabled = true;

  try {
    const logoutDelayMs = typeof APP_LOADING_DELAY_MS === 'number' ? APP_LOADING_DELAY_MS : 1000;
    const logoutFetch = state.currentUser
      ? fetch(`${API_BASE}/auth/logout`, {
          method: 'POST',
          credentials: 'same-origin'
        }).catch(() => {})
      : Promise.resolve();

    // Run 1-second loading delay and logout API request concurrently so logout always takes 1 second
    await Promise.all([
      delay(logoutDelayMs),
      Promise.race([logoutFetch, delay(logoutDelayMs)])
    ]);
  } catch (e) {
    // Ignore network errors on logout
  } finally {
    setButtonLoading('logoutConfirmBtn', false);
    if (cancelBtn) cancelBtn.disabled = false;
  }

  closeLogoutDialog();
  clearSession('auth');
  // Task 6: toast after logout
  showToast('You have been logged out', 'info');
}

async function submitForcePasswordChange(e) {
  e.preventDefault();
  const currentPassword = document.getElementById('forcePwdCurrent').value;
  const newPassword = document.getElementById('forcePwdNew').value;
  const errEl = document.getElementById('forcePwdError');
  if (errEl) errEl.classList.add('hidden');

  setButtonLoading('btnForcePwdSubmit', true);
  try {
    const res = await fetch(`${API_BASE}/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ currentPassword, newPassword })
    });
    const data = await res.json();
    if (!res.ok) {
      if (errEl) {
        errEl.textContent = data.error || 'Could not update password.';
        errEl.classList.remove('hidden');
      }
      return;
    }
    if (data.user) {
      state.currentUser = data.user;
      localStorage.setItem('vitacall_user', JSON.stringify(data.user));
    }
    const fModal = document.getElementById('forcePasswordChangeModal');
    if (fModal) {
      fModal.classList.add('hidden');
      resetPasswordFields(fModal, true);
    }
    showToast('Password updated! Your account is now secured.', 'success');
    await refreshData(true);
  } catch (err) {
    if (errEl) {
      errEl.textContent = 'Server error updating password.';
      errEl.classList.remove('hidden');
    }
  } finally {
    setButtonLoading('btnForcePwdSubmit', false);
  }
}

// =========================================================================
// NAVIGATION & DASHBOARD SETTINGS ROUTING
// =========================================================================

function openCurrentDashboardHome() {
  if (!state.currentUser) {
    navigate('auth');
    return;
  }
  navigate('dashboard');
  if (state.currentUser.role === 'requester') {
    switchStudentTab('overview');
  } else if (state.currentUser.role === 'personnel' || state.currentUser.role === 'doctor') {
    switchPersonnelTab('queue');
  } else if (state.currentUser.role === 'admin') {
    switchAdminSection('overview');
  }
}

function openCurrentDashboardSettings() {
  if (!state.currentUser) {
    navigate('auth');
    return;
  }
  navigate('dashboard');
  if (state.currentUser.role === 'requester') {
    switchStudentTab('settings');
  } else if (state.currentUser.role === 'personnel' || state.currentUser.role === 'doctor') {
    switchPersonnelTab('settings');
  } else if (state.currentUser.role === 'admin') {
    switchAdminSection('settings');
  }
}

function isCurrentRoleSettingsTabActive() {
  const role = state.currentUser && state.currentUser.role;
  if (role === 'requester') return state.studentSubTab === 'settings';
  if (role === 'personnel' || role === 'doctor') return state.personnelSubTab === 'settings';
  if (role === 'admin') return state.adminSection === 'settings';
  return false;
}

function updateMobileNavHighlight() {
  const onDashboard = state.activeView === 'dashboard';
  const settingsActive = onDashboard && isCurrentRoleSettingsTabActive();

  document.querySelectorAll('.mobile-nav-btn').forEach(btn => {
    const view = btn.getAttribute('data-view');
    let isActive = false;
    if (view === 'settings') {
      isActive = settingsActive;
    } else if (view === 'dashboard') {
      isActive = onDashboard && !settingsActive;
    } else {
      isActive = view === state.activeView;
    }
    btn.classList.toggle('text-ustp-navy', isActive);
    btn.classList.toggle('font-bold', isActive);
    btn.classList.toggle('text-slate-600', !isActive);
    btn.setAttribute('aria-current', isActive ? 'page' : 'false');
  });
}

function updateSidebarNavHighlight() {
  const onDashboard = state.activeView === 'dashboard' || state.activeView === 'admin';
  const role = state.currentUser && state.currentUser.role;

  document.querySelectorAll('.nav-btn').forEach(btn => {
    const view = btn.getAttribute('data-view');
    const isActive = view === state.activeView;
    btn.className = isActive
      ? 'nav-btn w-full text-left px-3.5 py-2.5 rounded-xl bg-ustp-navy text-white text-xs font-bold transition flex items-center gap-2.5 shadow-sm'
      : 'nav-btn w-full text-left px-3.5 py-2.5 rounded-xl hover:bg-slate-100 text-slate-700 text-xs font-bold transition flex items-center gap-2.5';
  });

  const inactiveStuClass = 'student-subtab w-full text-left px-3.5 py-2.5 rounded-xl text-slate-600 hover:bg-slate-100 text-xs font-bold flex items-center gap-2.5 transition';
  const activeStuClass = 'student-subtab w-full text-left px-3.5 py-2.5 rounded-xl bg-ustp-navy text-white text-xs font-bold flex items-center gap-2.5 transition shadow-sm';
  const stuMap = {
    overview: document.getElementById('studentTabBtnOverview'),
    announcements: document.getElementById('studentTabBtnAnnouncements'),
    settings: document.getElementById('studentTabBtnSettings')
  };
  Object.entries(stuMap).forEach(([tabKey, btn]) => {
    if (!btn) return;
    const isActive = onDashboard && role === 'requester' && (state.studentSubTab || 'overview') === tabKey;
    btn.className = isActive ? activeStuClass : inactiveStuClass;
  });

  const inactivePerClass = 'personnel-subtab w-full text-left px-3.5 py-2.5 rounded-xl text-slate-600 hover:bg-slate-100 text-xs font-bold flex items-center gap-2.5 transition';
  const activePerClass = 'personnel-subtab w-full text-left px-3.5 py-2.5 rounded-xl bg-ustp-navy text-white text-xs font-bold flex items-center gap-2.5 transition shadow-sm';
  const perMap = {
    queue: document.getElementById('personnelTabBtnQueue'),
    certificates: document.getElementById('personnelTabBtnCertificates'),
    announcements: document.getElementById('personnelTabBtnAnnouncements'),
    settings: document.getElementById('personnelTabBtnSettings')
  };
  Object.entries(perMap).forEach(([tabKey, btn]) => {
    if (!btn) return;
    const isActive = onDashboard && (role === 'personnel' || role === 'doctor') && (state.personnelSubTab || 'queue') === tabKey;
    btn.className = isActive ? activePerClass : inactivePerClass;
  });

  document.querySelectorAll('.admin-nav-item').forEach(btn => {
    const target = btn.getAttribute('data-admin-nav');
    const isActive = onDashboard && role === 'admin' && target === (state.adminSection || 'overview');
    btn.classList.toggle('active', isActive);
  });
}

function navigate(viewName) {
  if ((_sigDraftState.profileDirty || _sigDraftState.modalDirty) && viewName !== state.activeView) {
    if (!window.confirm('Discard changes? You have an unsaved digital signature draft.')) {
      return;
    }
    _sigDraftState.profileDirty = false;
    _sigDraftState.profileDraft = '';
    _sigDraftState.modalDirty = false;
    _sigDraftState.modalDraft = '';
    const badge = document.getElementById('profSigDraftBadge');
    if (badge) badge.classList.add('hidden');
  }
  let targetSection = null;
  let targetView = viewName;

  if (viewName === 'certificates') {
    targetView = 'dashboard';
    if (state.currentUser && state.currentUser.role === 'requester') {
      state.studentSubTab = 'overview';
    }
    targetSection = 'studentCertificatesList';
  } else if (viewName === 'queue') {
    targetView = 'dashboard';
    if (state.currentUser && (state.currentUser.role === 'personnel' || state.currentUser.role === 'doctor')) {
      state.personnelSubTab = 'queue';
    }
    targetSection = 'personnelQueueList';
  } else if (viewName === 'verifications') {
    targetView = 'dashboard';
    if (state.currentUser && state.currentUser.role === 'admin') {
      state.adminSection = 'verifications';
      targetSection = 'adminSectionVerifications';
    } else if (state.currentUser && state.currentUser.role === 'requester') {
      state.studentSubTab = 'overview';
      targetSection = 'studentVerificationBanner';
    }
  } else if (viewName && typeof viewName === 'string' && viewName.startsWith('request:')) {
    targetView = 'dashboard';
    const reqId = viewName.slice('request:'.length);
    if (state.currentUser && state.currentUser.role === 'requester') {
      state.studentSubTab = 'overview';
      targetSection = 'activeRequestContainer';
    } else if (state.currentUser && (state.currentUser.role === 'doctor' || state.currentUser.role === 'personnel')) {
      state.personnelSubTab = 'queue';
      state.queueFilter = 'all';
      if (reqId && reqId !== 'active') {
        state._flashingRequestIds = state._flashingRequestIds || {};
        state._flashingRequestIds[reqId] = Date.now() + 2600;
        targetSection = `queueCard_${reqId}`;
      } else {
        targetSection = 'personnelQueueList';
      }
    }
  }

  state._prevView = state.activeView;
  state.activeView = targetView;
  renderCurrentView();

  if (targetSection) {
    setTimeout(() => {
      const el = document.getElementById(targetSection);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('ring-2', 'ring-ustp-gold', 'ring-offset-2');
        setTimeout(() => el.classList.remove('ring-2', 'ring-ustp-gold', 'ring-offset-2'), 2500);
      }
    }, 120);
  } else {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function renderCurrentView() {
  const bootLoader = document.getElementById('authBootLoader');
  const vLanding = document.getElementById('landingView');
  const vAuth = document.getElementById('authView');
  const vStudent = document.getElementById('viewStudentDashboard');
  const vPersonnel = document.getElementById('viewPersonnelDashboard');
  const vAdmin = document.getElementById('viewAdminDashboard');
  const vProfile = document.getElementById('viewProfile');
  const globalAnnBar = document.getElementById('globalAnnouncementsBar');
  const fabIcon = document.getElementById('fabIcon');
  const sidebarNav = document.getElementById('sidebarNav');
  const mobileToggleBtn = document.getElementById('mobileSidebarToggleBtn');
  const landingTopNav = document.getElementById('landingTopNav');
  const headerLoggedOutControls = document.getElementById('headerLoggedOutControls');
  const headerBackToDash = document.getElementById('headerBackToDashboardBtn');

  [vLanding, vAuth, vStudent, vPersonnel, vAdmin, vProfile].forEach(el => el && el.classList.add('hidden'));

  if (!state.authReady) {
    if (bootLoader) bootLoader.classList.remove('hidden');
    if (landingTopNav) landingTopNav.classList.add('hidden');
    if (headerLoggedOutControls) headerLoggedOutControls.classList.add('hidden');
    if (globalAnnBar) globalAnnBar.classList.add('hidden');
    return;
  }

  if (bootLoader) bootLoader.classList.add('hidden');

  if (!state.currentUser && (state.activeView === 'dashboard' || state.activeView === 'profile' || state.activeView === 'admin')) {
    state.activeView = 'auth';
  }

  const isLandingOrAuth = !state.currentUser || state.activeView === 'landing' || state.activeView === 'auth';

  // Show Top Navigation ONLY on Landing / Auth view; Show Left Sidebar ONLY inside logged-in Dashboards / Profile
  if (sidebarNav) {
    if (isLandingOrAuth) {
      sidebarNav.classList.add('hidden');
      sidebarNav.classList.remove('md:flex', 'fixed', 'top-16', 'left-0', 'bottom-0', 'z-40', 'flex');
    } else {
      sidebarNav.classList.remove('hidden');
      sidebarNav.classList.add('hidden', 'md:flex');
    }
  }
  if (mobileToggleBtn) {
    mobileToggleBtn.classList.toggle('hidden', isLandingOrAuth);
    mobileToggleBtn.classList.toggle('md:hidden', !isLandingOrAuth);
  }
  if (landingTopNav) {
    landingTopNav.classList.toggle('hidden', !isLandingOrAuth);
  }
  if (headerLoggedOutControls) {
    headerLoggedOutControls.classList.toggle('hidden', Boolean(state.currentUser));
  }
  if (headerBackToDash) {
    const showBackBtn = Boolean(state.currentUser && state.activeView === 'landing');
    headerBackToDash.classList.toggle('hidden', !showBackBtn);
    headerBackToDash.classList.toggle('flex', showBackBtn);
  }

  updateSidebarNavHighlight();
  updateMobileNavHighlight();
  syncUrlHashForCurrentState();

  if (state.activeView === 'landing') {
    if (globalAnnBar) globalAnnBar.classList.add('hidden');
    if (vLanding) vLanding.classList.remove('hidden');
    renderLandingAnnouncements(state.announcements);
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  if (!state.currentUser || state.activeView === 'auth') {
    if (globalAnnBar) globalAnnBar.classList.add('hidden');
    if (vAuth) vAuth.classList.remove('hidden');
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  renderGlobalAnnouncementsBar();

  if (state.activeView === 'profile') {
    vProfile.classList.remove('hidden');
    renderProfileView();
    if (fabIcon) fabIcon.setAttribute('data-lucide', 'arrow-left');
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  // Task 3: Prevent non-admin from accessing admin view
  if (state.activeView === 'admin' && state.currentUser.role !== 'admin') {
    state.activeView = 'dashboard';
  }

  if (state.currentUser.role === 'requester') {
    vStudent.classList.remove('hidden');
    renderStudentDashboard();
    if (fabIcon) fabIcon.setAttribute('data-lucide', 'plus');
  } else if (state.currentUser.role === 'personnel' || state.currentUser.role === 'doctor') {
    vPersonnel.classList.remove('hidden');
    renderPersonnelDashboard();
    if (fabIcon) fabIcon.setAttribute('data-lucide', 'activity');
  } else if (state.currentUser.role === 'admin') {
    vAdmin.classList.remove('hidden');
    renderAdminDashboard();
    if (fabIcon) fabIcon.setAttribute('data-lucide', 'shield');
  }

  if (window.lucide) window.lucide.createIcons();
}

// =========================================================================
// GLOBAL ANNOUNCEMENTS BAR & ROLE DASHBOARD SETTINGS
// =========================================================================

function renderGlobalAnnouncementsBar() {
  const bar = document.getElementById('globalAnnouncementsBar');
  if (!bar || !state.currentUser) return;

  const sysEnabled = !state.systemSettings || state.systemSettings.enableAnnouncementsBanner !== false;
  const userSet = (state.currentUser && state.currentUser.settings) || {};
  const userEnabled = userSet.showAnnouncements !== false;

  const pinnedOrUrgent = (state.announcements || []).filter(a => {
    const roleMatch = state.currentUser.role === 'admin' || a.targetRole === 'all' || a.targetRole === state.currentUser.role;
    return roleMatch && (a.isPinned || a.priority === 'urgent' || a.priority === 'maintenance');
  });

  if (!sysEnabled || !userEnabled || pinnedOrUrgent.length === 0) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }

  bar.classList.remove('hidden');
  bar.innerHTML = pinnedOrUrgent.slice(0, 2).map(a => {
    const style = a.priority === 'urgent'
      ? 'bg-rose-50 border-rose-300 text-rose-950'
      : (a.priority === 'maintenance' ? 'bg-amber-50 border-amber-300 text-amber-950' : 'bg-blue-50/90 border-blue-200 text-slate-900');
    return `
      <div class="px-4 py-2.5 rounded-xl border ${style} text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-sm">
        <div class="flex items-start sm:items-center gap-2">
          <span class="font-extrabold uppercase text-[10px] px-2 py-0.5 rounded bg-white/80 border border-current/20 flex-shrink-0">📢 ${escHtml(a.priority || 'Announcement')}</span>
          <div>
            <strong class="font-bold">${escHtml(a.title)}:</strong>
            <span class="ml-1">${escHtml(a.message)}</span>
          </div>
        </div>
        <span class="text-[10px] opacity-75 flex-shrink-0">${new Date(a.createdAt).toLocaleDateString()}</span>
      </div>
    `;
  }).join('');
}

function applyUserDisplayPreferences() {
  if (!state.currentUser || !state.currentUser.settings) return;
  const s = state.currentUser.settings;
  document.body.classList.toggle('compact-mode', Boolean(s.compactView || s.compactTables));
  document.body.classList.toggle('high-contrast-mode', Boolean(s.highContrastBadges));
}

async function saveRoleDashboardSettings(e, role) {
  e.preventDefault();
  let settings = {};
  let btnId = role === 'requester' ? 'btnSaveStudentSettings' : 'btnSavePersonnelSettings';

  if (role === 'requester') {
    settings = {
      emailAlerts: document.getElementById('stuSetEmailAlerts').checked,
      smsAlerts: document.getElementById('stuSetSmsAlerts').checked,
      soundAlerts: document.getElementById('stuSetSoundAlerts').checked,
      showAnnouncements: document.getElementById('stuSetShowAnnouncements').checked,
      shareLocationWithResponder: document.getElementById('stuSetShareLocation').checked,
      autoShareEmergencyOnSevere: document.getElementById('stuSetAutoEmergency').checked,
      compactView: document.getElementById('stuSetCompactView').checked,
      highContrastBadges: document.getElementById('stuSetHighContrast').checked
    };
  } else if (role === 'personnel') {
    settings = {
      dutyStatus: document.getElementById('perSetDutyStatus').value,
      responseZone: document.getElementById('perSetResponseZone').value.trim(),
      defaultQueueFilter: document.getElementById('perSetDefaultFilter').value,
      urgentSoundAlert: document.getElementById('perSetUrgentSound').checked,
      defaultExcusedDays: Number(document.getElementById('perSetDefaultExcusedDays').value) || 3,
      defaultFollowUpNote: document.getElementById('perSetFollowUpNote').value.trim(),
      showLicenseOnCert: document.getElementById('perSetShowLicense').checked,
      showAnnouncements: document.getElementById('perSetShowAnnouncements').checked
    };
    if (state.currentUser && state.currentUser.role === 'doctor') {
      settings.weeklySchedule = collectDoctorWeeklyScheduleFromDom();
      settings.leaveRanges = Array.isArray(_doctorLeaveDraft) ? _doctorLeaveDraft : [];
    }
  }

  setButtonLoading(btnId, true);
  try {
    await delay(APP_LOADING_DELAY_MS);
    const payload = { settings };

    const res = await fetch(`${API_BASE}/users/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Failed to save dashboard settings', 'error');
      return;
    }

    if (data.user) {
      if (!data.user.profilePicture && state.currentUser.profilePicture) {
        data.user.profilePicture = state.currentUser.profilePicture;
      }
      state.currentUser = data.user;
      localStorage.setItem('vitacall_user', JSON.stringify(state.currentUser));
    }

    applyUserDisplayPreferences();
    renderGlobalAnnouncementsBar();
    renderCurrentView();
    showToast('Dashboard settings saved and synchronized!', 'success');
  } catch (err) {
    console.error('Save dashboard settings error:', err);
    showToast('Server error while saving settings', 'error');
  } finally {
    setButtonLoading(btnId, false);
  }
}

// =========================================================================
// DATA REFRESH & REAL-TIME SYNC
// =========================================================================

function isPersonnelQueueBusy() {
  const queueEl = document.getElementById('personnelQueueList');
  if (queueEl && document.activeElement && queueEl.contains(document.activeElement)) {
    const tag = document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
  }
  const clinModal = document.getElementById('clinicalModal');
  const docModal = document.getElementById('doctorValidateModal');
  if ((clinModal && !clinModal.classList.contains('hidden')) || (docModal && !docModal.classList.contains('hidden'))) {
    return true;
  }
  return false;
}

function isAdminWorkspaceBusy() {
  for (const mId of ['adminUserModal', 'adminRecordModal', 'adminCorReviewModal', 'adminResetPasswordModal', 'userPermissionsModal', 'confirmActionModal']) {
    const m = document.getElementById(mId);
    if (m && !m.classList.contains('hidden')) return true;
  }
  const adminSec = document.getElementById('viewAdminDashboard');
  if (adminSec && document.activeElement && adminSec.contains(document.activeElement)) {
    const tag = document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
  }
  return false;
}

function trackChangedRequests(nextReqs) {
  const prevMap = state._reqStateMap || {};
  const nextMap = {};
  const now = Date.now();
  const changedIds = [];
  (Array.isArray(nextReqs) ? nextReqs : []).forEach(r => {
    const sig = `${r.status}|${(r.timeline || []).length}|${Boolean(r.needsReassignment)}|${r.assignedTo ? r.assignedTo.id : ''}`;
    nextMap[r.id] = sig;
    if (state._hasReqSnapshot && prevMap[r.id] !== sig) {
      changedIds.push(r.id);
      state._flashingRequestIds = state._flashingRequestIds || {};
      state._flashingRequestIds[r.id] = now + 2600;
    }
  });
  state._reqStateMap = nextMap;
  state._hasReqSnapshot = true;
  return changedIds;
}

function trackChangedNurses(nextNurses) {
  const prevMap = state._nurseStateMap || {};
  const nextMap = {};
  const now = Date.now();
  const changedIds = [];
  (Array.isArray(nextNurses) ? nextNurses : []).forEach(n => {
    const disp = n.dispatchState || n.effectiveStatus || '';
    const sig = `${disp}|${n.activeAssignedCount || 0}|${n.enRouteCount || 0}|${n.inProgressCount || 0}`;
    nextMap[n.id] = sig;
    if (state._hasNurseSnapshot && prevMap[n.id] !== sig) {
      changedIds.push(n.id);
      state._flashingNurseIds = state._flashingNurseIds || {};
      state._flashingNurseIds[n.id] = now + 2600;
    }
  });
  state._nurseStateMap = nextMap;
  state._hasNurseSnapshot = true;
  return changedIds;
}

async function pollLiveUpdates() {
  if (!state.currentUser || state.currentUser.mustChangePassword || state._pollInFlight) return;
  state._pollInFlight = true;
  state._pollTickCount = (state._pollTickCount || 0) + 1;
  const role = state.currentUser.role;
  try {
    const syncRes = await fetch(`${API_BASE}/live-sync`, { credentials: 'same-origin' });
    if (syncRes && syncRes.status === 401) {
      clearSession('auth');
      showToast('Your session has expired. Please sign in again.', 'warning');
      return;
    }
    if (!syncRes || !syncRes.ok) return;
    const data = await syncRes.json();

    let requestsChanged = false;
    let notifsChanged = false;
    let annChanged = false;
    let nursesChanged = false;
    let clinChanged = false;
    let verifChanged = false;

    if (Array.isArray(data.requests)) {
      const nextSig = JSON.stringify(data.requests);
      if (nextSig !== state._lastRequestsSig) {
        trackChangedRequests(data.requests);
        state._lastRequestsSig = nextSig;
        state.requests = data.requests;
        requestsChanged = true;
      }
    }

    if (Array.isArray(data.notifications)) {
      const nextNotifSig = JSON.stringify(data.notifications);
      if (nextNotifSig !== state._lastNotifSig) {
        state._lastNotifSig = nextNotifSig;
        state.notifications = data.notifications;
        notifsChanged = true;
      }
    }

    if (Array.isArray(data.announcements)) {
      const nextAnnSig = JSON.stringify(data.announcements);
      if (nextAnnSig !== state._lastAnnSig) {
        state._lastAnnSig = nextAnnSig;
        state.announcements = data.announcements;
        annChanged = true;
      }
    }

    if (Array.isArray(data.clinicalRecords)) {
      const nextClinSig = JSON.stringify(data.clinicalRecords);
      if (nextClinSig !== state._lastClinSig) {
        state._lastClinSig = nextClinSig;
        state.clinicalRecords = data.clinicalRecords;
        clinChanged = true;
      }
    }

    if (Array.isArray(data.nurses)) {
      const nextNurseSig = JSON.stringify(data.nurses);
      if (nextNurseSig !== state._lastNursesSig) {
        trackChangedNurses(data.nurses);
        state._lastNursesSig = nextNurseSig;
        state.nurses = data.nurses;
        nursesChanged = true;
      }
    }

    if (Array.isArray(data.certificates) && role === 'requester') {
      state.certificates = data.certificates;
    }

    if (data.verification && role === 'requester') {
      const vData = data.verification;
      if (vData.verificationStatus && vData.verificationStatus !== state.currentUser.verificationStatus) {
        state.currentUser.verificationStatus = vData.verificationStatus;
        state.currentUser.verifiedAt = vData.verifiedAt || null;
        state.currentUser.verifiedBy = vData.verifiedBy || null;
        state.currentUser.verificationRejectReason = vData.verificationRejectReason || null;
        localStorage.setItem('vitacall_user', JSON.stringify(state.currentUser));
        verifChanged = true;
      }
    }

    if (notifsChanged || requestsChanged) {
      updateNotificationsUI();
    }

    if (!requestsChanged && !notifsChanged && !annChanged && !nursesChanged && !clinChanged && !verifChanged) return;

    if (annChanged) {
      renderGlobalAnnouncementsBar();
    }

    if ((requestsChanged || notifsChanged) && role === 'admin') {
      const extraRes = await Promise.all([
        fetch(`${API_BASE}/admin/stats`, { credentials: 'same-origin' }),
        fetch(`${API_BASE}/admin/verifications`, { credentials: 'same-origin' }),
        fetch(`${API_BASE}/admin/password-reset-tickets`, { credentials: 'same-origin' })
      ]);
      if (extraRes[0] && extraRes[0].ok) state.stats = await extraRes[0].json();
      if (extraRes[1] && extraRes[1].ok) state.adminVerifications = await extraRes[1].json();
      if (extraRes[2] && extraRes[2].ok) state.adminResetTickets = await extraRes[2].json();
    }

    if (role === 'requester') {
      renderStudentVerificationBanner(state.currentUser);
      renderStudentActiveRequest();
      renderStudentCertificates();
      renderStudentRequestHistory();
      if (annChanged && state.studentSubTab === 'announcements') {
        renderRoleAnnouncementsList('studentAnnouncementsList', 'requester');
      }
    } else if (role === 'personnel' || role === 'doctor') {
      renderPersonnelCounters();
      renderDoctorNurseDispatchPanel();
      if (state.personnelSubTab === 'queue') {
        updateOpenTriageDropdowns(state.nurses);
        if (!isPersonnelQueueBusy()) {
          renderPersonnelQueueList();
        }
      } else if (state.personnelSubTab === 'certificates' && !isPersonnelQueueBusy()) {
        renderPersonnelCertificatesList();
      } else if (annChanged && state.personnelSubTab === 'announcements') {
        renderRoleAnnouncementsList('personnelAnnouncementsList', 'personnel');
      }
    } else if (role === 'admin') {
      updateAdminSidebarBadges();
      if (!isAdminWorkspaceBusy()) {
        if (state.adminSection === 'overview') {
          renderAdminOverviewSection();
          renderAdminResetTickets();
        } else if (state.adminSection === 'users') {
          renderAdminResetTickets();
          renderAdminUsersTable();
        } else if (state.adminSection === 'verifications') {
          renderAdminVerificationsSection();
        }
      }
    }

    if (window.lucide) window.lucide.createIcons();
  } catch (_) {
    // Silent retry on next background poll interval
  } finally {
    state._pollInFlight = false;
  }
}

async function refreshData(renderAll = true) {
  if (!state.currentUser) return;

  try {
    const role = state.currentUser.role;
    const baseFetches = [
      fetch(`${API_BASE}/requests`, { headers: { 'Authorization': `Bearer ${state.token}` } }),
      fetch(`${API_BASE}/notifications`, { headers: { 'Authorization': `Bearer ${state.token}` } }),
      fetch(`${API_BASE}/announcements`, { headers: { 'Authorization': `Bearer ${state.token}` } }),
      fetch(`${API_BASE}/certificates`, { headers: { 'Authorization': `Bearer ${state.token}` } })
    ];
    if (role === 'doctor' || role === 'admin') {
      baseFetches.push(fetch(`${API_BASE}/nurses`, { headers: { 'Authorization': `Bearer ${state.token}` } }));
    }
    const [reqRes, notifRes, annRes, certRes, nursesRes] = await Promise.all(baseFetches);

    if (nursesRes && nursesRes.ok) {
      state.nurses = await nursesRes.json();
      trackChangedNurses(state.nurses);
      state._lastNursesSig = JSON.stringify(state.nurses);
    }
    if (reqRes.ok) {
      state.requests = await reqRes.json();
      trackChangedRequests(state.requests);
      state._lastRequestsSig = JSON.stringify(state.requests);
    }
    if (notifRes.ok) {
      state.notifications = await notifRes.json();
      state._lastNotifSig = JSON.stringify(state.notifications);
    }
    if (annRes.ok) {
      state.announcements = await annRes.json();
      state._lastAnnSig = JSON.stringify(state.announcements);
    }
    if (certRes.ok) state.certificates = await certRes.json();

    if (role === 'admin' || role === 'personnel' || role === 'doctor') {
      const [statsRes, clinRes] = await Promise.all([
        fetch(`${API_BASE}/admin/stats`, { headers: { 'Authorization': `Bearer ${state.token}` } }),
        fetch(`${API_BASE}/clinical-records`, { headers: { 'Authorization': `Bearer ${state.token}` } })
      ]);
      if (statsRes && statsRes.ok) state.stats = await statsRes.json();
      if (clinRes && clinRes.ok) {
        state.clinicalRecords = await clinRes.json();
        state._lastClinSig = JSON.stringify(state.clinicalRecords);
      }
    }
    updateNotificationsUI();

    if (state.currentUser.role === 'admin') {
      const [auditRes, usersRes, secRes, recRes, setRes, ticketsRes, verifRes] = await Promise.all([
        fetch(`${API_BASE}/admin/audit-logs`, { headers: { 'Authorization': `Bearer ${state.token}` } }),
        fetch(`${API_BASE}/admin/users`, { headers: { 'Authorization': `Bearer ${state.token}` } }),
        fetch(`${API_BASE}/admin/security`, { headers: { 'Authorization': `Bearer ${state.token}` } }),
        fetch(`${API_BASE}/admin/records`, { headers: { 'Authorization': `Bearer ${state.token}` } }),
        fetch(`${API_BASE}/admin/settings`, { headers: { 'Authorization': `Bearer ${state.token}` } }),
        fetch(`${API_BASE}/admin/password-reset-tickets`, { headers: { 'Authorization': `Bearer ${state.token}` } }),
        fetch(`${API_BASE}/admin/verifications`, { headers: { 'Authorization': `Bearer ${state.token}` } })
      ]);

      if (auditRes.ok) state.auditLogs = await auditRes.json();
      if (usersRes.ok) state.adminUsers = await usersRes.json();
      if (ticketsRes && ticketsRes.ok) state.adminResetTickets = await ticketsRes.json();
      if (verifRes && verifRes.ok) state.adminVerifications = await verifRes.json();
      if (secRes.ok) state.securityData = await secRes.json();
      if (recRes.ok) {
        const rData = await recRes.json();
        state.clinicalRecords = rData.clinicalRecords || [];
        state.backups = rData.backups || [];
      }
      if (setRes.ok) {
        const sData = await setRes.json();
        state.systemSettings = sData.settings;
        state.systemInfo = sData.systemInfo;
        applySystemSettingsBranding(state.systemSettings);
      }
    }

    if (typeof VitaCallDataSync !== 'undefined') {
      VitaCallDataSync.notifyChange('all', { timestamp: new Date().toISOString() });
    }

    renderGlobalAnnouncementsBar();

    if (renderAll) {
      renderCurrentView();
    } else {
      if (state.currentUser.role === 'requester') {
        renderStudentVerificationBanner(state.currentUser);
        renderStudentActiveRequest();
      } else if (state.currentUser.role === 'personnel' || state.currentUser.role === 'doctor') {
        renderPersonnelCounters();
        if (state.personnelSubTab === 'queue' && !isPersonnelQueueBusy()) renderPersonnelQueueList();
      } else if (state.currentUser.role === 'admin') {
        updateAdminSidebarBadges();
        if (state.adminSection === 'overview') renderAdminOverviewSection();
      }
    }

    if (window.lucide) window.lucide.createIcons();
  } catch (err) {
    console.error('Data refresh error:', err);
  }
}

// =========================================================================
// 1. EDITABLE USER PROFILE VIEW
// =========================================================================

function renderProfileView() {
  const user = state.currentUser;
  if (!user) return;

  const isStudent = user.role === 'requester';

  const avatar = document.getElementById('profileAvatar');
  const nameDisplay = document.getElementById('profileDisplayName');
  const emailDisplay = document.getElementById('profileDisplayEmail');
  const roleBadge = document.getElementById('profileRoleBadge');
  const idBadge = document.getElementById('profileDisplayIdBadge');
  const subtitle = document.getElementById('profileDisplaySubtitle');

  // Task 5: Profile picture display (safe DOM element creation)
  if (avatar) {
    const safeProfImg = buildSafeProfileImg(user.profilePicture, 'w-full h-full object-cover', 'Profile photo', { 'data-onerror': 'hide' });
    if (safeProfImg) {
      avatar.textContent = '';
      avatar.appendChild(safeProfImg);
      avatar.className = 'w-20 h-20 rounded-2xl overflow-hidden shadow-md flex-shrink-0 border-2 border-slate-200';
    } else {
      avatar.textContent = (user.name || 'U').charAt(0).toUpperCase();
      avatar.className = 'w-20 h-20 rounded-2xl bg-gradient-to-tr from-ustp-navy to-ustp-blue text-ustp-goldLight text-2xl font-black flex items-center justify-center shadow-md flex-shrink-0';
    }
  }

  const headerBtnText = document.getElementById('profilePicHeaderBtnText');
  if (headerBtnText) {
    headerBtnText.textContent = user.profilePicture ? 'Change Photo' : 'Add Profile Picture';
  }

  if (nameDisplay) nameDisplay.textContent = user.name;
  if (emailDisplay) emailDisplay.textContent = user.email;

  if (roleBadge) {
    roleBadge.textContent = isStudent
      ? 'Boarding Student'
      : (user.role === 'doctor' ? 'Campus Physician / Doctor' : (user.role === 'personnel' ? 'Campus Health Nurse' : 'Clinic Director'));
    roleBadge.className = isStudent
      ? 'bg-amber-100 text-amber-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase'
      : (user.role === 'doctor'
        ? 'bg-blue-100 text-blue-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase'
        : (user.role === 'personnel'
          ? 'bg-teal-100 text-teal-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase'
          : 'bg-indigo-100 text-indigo-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase'));
  }

  if (idBadge) idBadge.textContent = isStudent ? `ID: ${user.studentId || 'Pending'}` : (user.licenseNumber || 'PRC Verified');
  if (subtitle) {
    subtitle.textContent = isStudent
      ? `${user.boardingHouse || 'Boarding Resident'} • Villanueva`
      : `${user.title || 'USTP Health Services'}`;
  }

  document.getElementById('profName').value = user.name || '';
  document.getElementById('profPhone').value = user.phone || '';

  const studentFields = document.getElementById('profStudentFields');
  const personnelFields = document.getElementById('profPersonnelFields');
  const docSigCard = document.getElementById('doctorSignatureProfileCard');

  if (isStudent) {
    studentFields.classList.remove('hidden');
    personnelFields.classList.add('hidden');
    if (docSigCard) docSigCard.classList.add('hidden');
    document.getElementById('profStudentId').value = user.studentId || '';
    document.getElementById('profCourse').value = user.courseAndYear || '';
    document.getElementById('profBoardingHouse').value = user.boardingHouse || '';
    document.getElementById('profAddress').value = user.address || '';
    document.getElementById('profLandmark').value = user.landmark || '';
    const em = user.emergencyContact || {};
    document.getElementById('profEmName').value = em.name || '';
    document.getElementById('profEmPhone').value = em.phone || '';
  } else {
    studentFields.classList.add('hidden');
    personnelFields.classList.remove('hidden');
    document.getElementById('profTitle').value = user.title || '';
    document.getElementById('profLicense').value = user.licenseNumber || '';
    if (docSigCard) {
      const isDoc = user.role === 'doctor';
      docSigCard.classList.toggle('hidden', !isDoc);
      if (isDoc) {
        const sigPreview = document.getElementById('profSavedSignaturePreview');
        if (sigPreview && user.doctorSignature) sigPreview.src = user.doctorSignature;
        setTimeout(() => initSignaturePadCanvas('profSignatureCanvas'), 60);
      }
    }
  }

  resetPasswordFields(document.getElementById('viewProfile'), true);

  // Task 5: render profile picture upload section
  renderProfilePictureSection();
}

// =========================================================================
// TASK 5: PROFILE PICTURE MANAGEMENT
// =========================================================================

const PROFILE_PIC_DATA_URL_REGEX = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_PROFILE_PIC_LENGTH = 300000;

function isValidProfilePictureDataUrl(dataUrl) {
  return (
    typeof dataUrl === 'string' &&
    dataUrl.length <= MAX_PROFILE_PIC_LENGTH &&
    PROFILE_PIC_DATA_URL_REGEX.test(dataUrl)
  );
}

function buildSafeProfileImg(dataUrl, className = 'w-full h-full object-cover', altText = 'Profile photo', extraAttrs = {}) {
  if (!isValidProfilePictureDataUrl(dataUrl)) return null;
  const img = document.createElement('img');
  img.src = dataUrl;
  img.alt = altText;
  if (className) img.className = className;
  Object.entries(extraAttrs).forEach(([k, v]) => {
    if (v !== undefined && v !== null) img.setAttribute(k, String(v));
  });
  return img;
}

function renderProfilePictureSection() {
  const container = document.getElementById('profilePicSection');
  if (!container) return;

  const user = state.currentUser;
  const hasPhoto = !!(user && isValidProfilePictureDataUrl(user.profilePicture));

  container.innerHTML = `
    <div class="pt-2 border-t border-slate-100">
      <div class="font-bold text-slate-700 mb-2 text-xs sm:text-sm flex items-center gap-1.5">
        <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
        Profile Picture
      </div>
      <div class="flex items-center gap-4 flex-wrap">
        <div id="profilePicPreview" class="w-16 h-16 rounded-xl overflow-hidden border-2 border-slate-200 flex-shrink-0 flex items-center justify-center bg-slate-100 text-slate-400">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
        </div>
        <div class="flex-1 min-w-0">
          <label class="cursor-pointer inline-flex items-center gap-1.5 bg-ustp-navy hover:bg-ustp-navyLight text-white px-3.5 py-2 rounded-xl text-xs font-bold transition shadow-sm border border-slate-700">
            <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-ustp-gold" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            <span id="profilePicBtnLabel">${hasPhoto ? 'Change Profile Picture' : 'Add Profile Picture'}</span>
            <input type="file" id="profilePicInput" accept="image/jpeg,image/png,image/webp" class="hidden" data-csp-change="handleProfilePicSelect(event)">
          </label>
          <p class="text-[10px] text-slate-400 mt-1">JPG, PNG, or WebP · Max 2 MB · Cropped to square (256×256)</p>
          ${hasPhoto ? `<button type="button" data-fn="removeProfilePicture" class="mt-1 text-[10px] text-rose-500 hover:text-rose-700 font-semibold transition">Remove photo</button>` : ''}
        </div>
      </div>
      <div id="profilePicActions" class="hidden mt-3 flex items-center gap-2">
        <button type="button" id="savePicBtn" data-fn="saveProfilePicture" class="bg-ustp-navy hover:bg-ustp-navyLight text-white px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
          Save Photo
        </button>
        <button type="button" data-fn="cancelProfilePicSelect" class="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50 text-xs font-semibold transition">
          Cancel
        </button>
      </div>
      <div id="profilePicError" class="hidden mt-1.5 text-xs text-rose-600 font-medium bg-rose-50 px-2 py-1.5 rounded-lg border border-rose-100"></div>
    </div>
  `;

  if (hasPhoto) {
    const previewEl = document.getElementById('profilePicPreview');
    const safeImg = buildSafeProfileImg(user.profilePicture, 'w-full h-full object-cover', 'Profile');
    if (previewEl && safeImg) {
      previewEl.textContent = '';
      previewEl.appendChild(safeImg);
    }
  }
}

let _pendingProfilePicDataUrl = null;

function _applyProfilePicToDOM(dataUrl) {
  if (!isValidProfilePictureDataUrl(dataUrl)) return;
  const initial = (state.currentUser && state.currentUser.name || 'U').charAt(0).toUpperCase();

  const profileAvatar = document.getElementById('profileAvatar');
  if (profileAvatar) {
    const img = buildSafeProfileImg(dataUrl, 'w-full h-full object-cover', 'Profile photo', { 'data-onerror': 'initial', 'data-initial': initial });
    if (img) {
      profileAvatar.textContent = '';
      profileAvatar.appendChild(img);
      profileAvatar.className = 'w-20 h-20 rounded-2xl overflow-hidden shadow-md flex-shrink-0 border-2 border-ustp-gold';
    }
  }

  const profilePicPreview = document.getElementById('profilePicPreview');
  if (profilePicPreview) {
    const img = buildSafeProfileImg(dataUrl, 'w-full h-full object-cover', 'Profile');
    if (img) {
      profilePicPreview.textContent = '';
      profilePicPreview.appendChild(img);
    }
  }

  const headerAvatar = document.getElementById('headerUserAvatar');
  if (headerAvatar) {
    const img = buildSafeProfileImg(dataUrl, 'w-full h-full object-cover rounded-full', 'Avatar');
    if (img) {
      headerAvatar.textContent = '';
      headerAvatar.appendChild(img);
      headerAvatar.className = 'w-6 h-6 rounded-full overflow-hidden flex-shrink-0 border border-white/30';
    }
  }

  const sideAvatar = document.getElementById('sidebarUserAvatar');
  if (sideAvatar) {
    const img = buildSafeProfileImg(dataUrl, 'w-full h-full object-cover rounded-xl', 'Avatar');
    if (img) {
      sideAvatar.textContent = '';
      sideAvatar.appendChild(img);
      sideAvatar.className = 'w-10 h-10 rounded-xl overflow-hidden flex-shrink-0 border border-white/30';
    }
  }

  const headerBtnText = document.getElementById('profilePicHeaderBtnText');
  if (headerBtnText) headerBtnText.textContent = 'Change Photo';
}

function handleProfilePicSelect(event) {
  const file = event.target.files[0];
  if (!file) return;

  const errorEl = document.getElementById('profilePicError');
  if (errorEl) errorEl.classList.add('hidden');

  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    if (errorEl) { errorEl.textContent = 'Only JPG, PNG, or WebP image files are allowed.'; errorEl.classList.remove('hidden'); }
    return;
  }

  if (file.size > 2 * 1024 * 1024) {
    if (errorEl) { errorEl.textContent = 'Image is too large. Maximum size is 2 MB.'; errorEl.classList.remove('hidden'); }
    return;
  }

  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      // Crop to square and resize to 256x256
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      const size = Math.min(img.width, img.height);
      const sx = (img.width - size) / 2;
      const sy = (img.height - size) / 2;
      ctx.drawImage(img, sx, sy, size, size, 0, 0, 256, 256);
      const encoded = canvas.toDataURL('image/jpeg', 0.85);
      if (!isValidProfilePictureDataUrl(encoded)) {
        if (errorEl) { errorEl.textContent = 'Processed image exceeds allowed size or format.'; errorEl.classList.remove('hidden'); }
        return;
      }
      _pendingProfilePicDataUrl = encoded;

      const preview = document.getElementById('profilePicPreview');
      if (preview) {
        const safePreview = buildSafeProfileImg(_pendingProfilePicDataUrl, 'w-full h-full object-cover', 'Preview');
        if (safePreview) {
          preview.textContent = '';
          preview.appendChild(safePreview);
        }
      }

      const topAvatar = document.getElementById('profileAvatar');
      if (topAvatar) {
        const safeTop = buildSafeProfileImg(_pendingProfilePicDataUrl, 'w-full h-full object-cover', 'Preview');
        if (safeTop) {
          topAvatar.textContent = '';
          topAvatar.appendChild(safeTop);
          topAvatar.className = 'w-20 h-20 rounded-2xl overflow-hidden shadow-md border-2 border-ustp-gold';
        }
      }

      const actions = document.getElementById('profilePicActions');
      if (actions) {
        actions.classList.remove('hidden');
        actions.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function cancelProfilePicSelect() {
  _pendingProfilePicDataUrl = null;
  renderProfileView();
}

async function saveProfilePicture() {
  if (!_pendingProfilePicDataUrl) {
    showToast('Please select a photo first.', 'warning');
    return;
  }

  const photoDataUrl = _pendingProfilePicDataUrl;

  if (state.currentUser) {
    state.currentUser.profilePicture = photoDataUrl;
    localStorage.setItem('vitacall_user', JSON.stringify(state.currentUser));
  }
  _applyProfilePicToDOM(photoDataUrl);

  setButtonLoading('savePicBtn', true);

  try {
    await delay(APP_LOADING_DELAY_MS);

    if (state.token) {
      try {
        const res = await fetch(`${API_BASE}/users/profile`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
          body: JSON.stringify({ profilePicture: photoDataUrl })
        });

        if (res.ok) {
          const data = await res.json();
          if (data && data.user) {
            const merged = data.user;
            if (!merged.profilePicture && photoDataUrl) merged.profilePicture = photoDataUrl;
            state.currentUser = merged;
            localStorage.setItem('vitacall_user', JSON.stringify(merged));
          }
        }
      } catch (netErr) {
        console.warn('Server photo save error, kept local copy:', netErr);
      }
    }

    _pendingProfilePicDataUrl = null;
    updateAuthUI(true);
    renderProfileView();
    showToast('Profile picture saved successfully!', 'success');
  } catch (err) {
    console.error('Profile picture save error:', err);
    _pendingProfilePicDataUrl = null;
    showToast('Profile picture saved locally!', 'success');
  } finally {
    setButtonLoading('savePicBtn', false);
  }
}

async function removeProfilePicture() {
  openConfirmActionModal(
    'Remove Profile Picture',
    'Are you sure you want to remove your profile picture?',
    async () => {
      try {
        const res = await fetch(`${API_BASE}/users/profile`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
          body: JSON.stringify({ profilePicture: '' })
        });
        if (res.ok) {
          const data = await res.json();
          state.currentUser = data.user;
          localStorage.setItem('vitacall_user', JSON.stringify(data.user));
          updateAuthUI(true);
          renderProfileView();
          showToast('Profile picture removed.', 'info');
        }
      } catch (err) {
        console.error('Remove picture error:', err);
      }
    }
  );
}

// =========================================================================
// TASK 4: PROFILE UPDATE — loading + error
// =========================================================================

async function handleProfileUpdate(e) {
  e.preventDefault();

  hideErrorMsg('profileError');
  setButtonLoading('btnSaveProfile', true);

  const isStudent = state.currentUser.role === 'requester';
  const name = document.getElementById('profName').value.trim();
  const phone = document.getElementById('profPhone').value.trim();

  const pendingPhoto = _pendingProfilePicDataUrl;

  const payload = { name, phone };
  if (pendingPhoto) {
    payload.profilePicture = pendingPhoto;
    if (state.currentUser) state.currentUser.profilePicture = pendingPhoto;
    _applyProfilePicToDOM(pendingPhoto);
    localStorage.setItem('vitacall_user', JSON.stringify(state.currentUser));
  }

  if (isStudent) {
    payload.studentId = document.getElementById('profStudentId').value.trim();
    payload.courseAndYear = document.getElementById('profCourse').value.trim();
    payload.boardingHouse = document.getElementById('profBoardingHouse').value.trim();
    payload.address = document.getElementById('profAddress').value.trim();
    payload.landmark = document.getElementById('profLandmark').value.trim();
    payload.emergencyContact = {
      name: document.getElementById('profEmName').value.trim(),
      phone: document.getElementById('profEmPhone').value.trim()
    };
  } else {
    payload.title = document.getElementById('profTitle').value.trim();
    payload.licenseNumber = document.getElementById('profLicense').value.trim();
  }

  try {
    await delay(APP_LOADING_DELAY_MS);

    const res = await fetch(`${API_BASE}/users/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      showErrorMsg('profileError', data.error || 'Failed to update profile.');
      return;
    }

    const merged = data.user;
    if (!merged.profilePicture && pendingPhoto) merged.profilePicture = pendingPhoto;
    state.currentUser = merged;
    localStorage.setItem('vitacall_user', JSON.stringify(merged));
    _pendingProfilePicDataUrl = null;
    updateAuthUI(true);
    renderProfileView();
    showToast('Profile updated successfully!', 'success');
  } catch (err) {
    console.error('Profile update error:', err);
    showErrorMsg('profileError', 'Server communication error. Please try again.');
  } finally {
    setButtonLoading('btnSaveProfile', false);
  }
}

// =========================================================================
// 2. STUDENT / REQUESTER VIEW & SETTINGS
// =========================================================================

function triggerSmoothEntrance(el) {
  if (!el) return;
  el.classList.remove('smooth-view-enter');
  // Force reflow so the entrance animation replays cleanly on tab/section switches
  void el.offsetWidth;
  el.classList.add('smooth-view-enter');
}

function switchStudentTab(tab) {
  state.studentSubTab = tab;
  const tOver = document.getElementById('studentTabOverview');
  const tAnn = document.getElementById('studentTabAnnouncements');
  const tSet = document.getElementById('studentTabSettings');
  const bOver = document.getElementById('studentTabBtnOverview');
  const bAnn = document.getElementById('studentTabBtnAnnouncements');
  const bSet = document.getElementById('studentTabBtnSettings');

  [tOver, tAnn, tSet].forEach(el => el && el.classList.add('hidden'));
  [bOver, bAnn, bSet].forEach(btn => {
    if (btn) btn.className = 'student-subtab w-full text-left px-3.5 py-2.5 rounded-xl text-slate-600 hover:bg-slate-100 text-xs font-bold flex items-center gap-2.5 transition';
  });

  const activeBtnClass = 'student-subtab w-full text-left px-3.5 py-2.5 rounded-xl bg-ustp-navy text-white text-xs font-bold flex items-center gap-2.5 transition shadow-sm';

  if (tab === 'announcements') {
    if (tAnn) { tAnn.classList.remove('hidden'); triggerSmoothEntrance(tAnn); }
    if (bAnn) bAnn.className = activeBtnClass;
    renderRoleAnnouncementsList('studentAnnouncementsList', 'requester');
  } else if (tab === 'settings') {
    if (tSet) { tSet.classList.remove('hidden'); triggerSmoothEntrance(tSet); }
    if (bSet) bSet.className = activeBtnClass;
    populateStudentSettingsForm();
  } else {
    if (tOver) { tOver.classList.remove('hidden'); triggerSmoothEntrance(tOver); }
    if (bOver) bOver.className = activeBtnClass;
  }

  updateSidebarNavHighlight();
  updateMobileNavHighlight();
  syncUrlHashForCurrentState();

  if (window.lucide) window.lucide.createIcons();
}

function populateStudentSettingsForm() {
  const s = (state.currentUser && state.currentUser.settings) || {};
  const setCheck = (id, val, def = true) => {
    const el = document.getElementById(id);
    if (el) el.checked = val !== undefined ? Boolean(val) : def;
  };
  setCheck('stuSetEmailAlerts', s.emailAlerts, true);
  setCheck('stuSetSmsAlerts', s.smsAlerts, true);
  setCheck('stuSetSoundAlerts', s.soundAlerts, true);
  setCheck('stuSetShowAnnouncements', s.showAnnouncements, true);
  setCheck('stuSetShareLocation', s.shareLocationWithResponder, true);
  setCheck('stuSetAutoEmergency', s.autoShareEmergencyOnSevere, true);
  setCheck('stuSetCompactView', s.compactView, false);
  setCheck('stuSetHighContrast', s.highContrastBadges, false);

  const permSummary = document.getElementById('stuPermissionsSummary');
  if (permSummary && state.currentUser && state.currentUser.permissions) {
    const p = state.currentUser.permissions;
    const labels = [];
    if (p.canSubmitRequests) labels.push('Submit Checkup Requests');
    if (p.canViewCertificates) labels.push('View & Print Certificates');
    if (p.canUpdateProfile) labels.push('Update Profile & Dorm Info');
    permSummary.textContent = labels.join(' • ') || 'Standard Student Access';
  }
}

function renderRoleAnnouncementsList(containerId, role) {
  const container = document.getElementById(containerId);
  if (!container) return;

  const list = (state.announcements || []).filter(a => a.targetRole === 'all' || a.targetRole === role);
  if (list.length === 0) {
    container.innerHTML = `<div class="py-8 text-center text-slate-400">No announcements for your portal right now.</div>`;
    return;
  }

  container.innerHTML = list.map(a => `
    <div class="p-4 rounded-xl border ${a.isPinned ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200 bg-slate-50/60'} space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          ${a.isPinned ? `<span class="bg-amber-200 text-amber-900 text-[10px] font-bold px-2 py-0.5 rounded uppercase">📌 Pinned</span>` : ''}
          <span class="bg-slate-200 text-slate-800 text-[10px] font-bold px-2 py-0.5 rounded uppercase">${escHtml(a.priority || 'info')}</span>
        </div>
        <span class="text-[11px] text-slate-400">${new Date(a.createdAt).toLocaleString()}</span>
      </div>
      <h3 class="font-bold text-slate-900 text-sm">${escHtml(a.title)}</h3>
      <p class="text-slate-600 text-xs leading-relaxed">${escHtml(a.message)}</p>
      <div class="text-[10px] text-slate-400 pt-1">Posted by ${escHtml(a.authorName || 'Health Center Admin')}</div>
    </div>
  `).join('');
}

function renderStudentDashboard() {
  const user = state.currentUser;
  if (!user) return;

  const nameEl = document.getElementById('studentWelcomeName');
  const dormEl = document.getElementById('studentBoardingHouseDisplay');
  const idEl = document.getElementById('studentIdDisplay');
  const courseEl = document.getElementById('studentCourseDisplay');
  const phoneEl = document.getElementById('studentPhoneDisplay');

  if (nameEl) nameEl.textContent = user.name;
  if (dormEl) dormEl.textContent = `${user.boardingHouse || 'Boarding House'}, ${user.address || 'Villanueva'}`;
  if (idEl) idEl.textContent = `ID: ${user.studentId || '2023-XXXX'}`;
  if (courseEl) courseEl.textContent = user.courseAndYear || 'BSIT';
  if (phoneEl) phoneEl.textContent = user.phone || 'N/A';

  switchStudentTab(state.studentSubTab || 'overview');
  renderStudentVerificationBanner(user);
  renderStudentActiveRequest();
  renderStudentCertificates();
  renderStudentRequestHistory();
}

function getEffectiveStudentVerificationStatus(user) {
  if (!user) return 'unverified';
  if (user.role !== 'requester') return 'verified';
  return user.verificationStatus || 'unverified';
}

function renderStudentVerificationBanner(user) {
  const banner = document.getElementById('studentVerificationBanner');
  const heroBtn = document.getElementById('studentHeroReqBtn');
  const heroLockNote = document.getElementById('studentHeroReqLockNote');
  if (!user) return;

  const vStatus = getEffectiveStudentVerificationStatus(user);
  const isVerified = vStatus === 'verified';

  if (heroBtn) {
    heroBtn.disabled = !isVerified;
    heroBtn.classList.toggle('opacity-55', !isVerified);
    heroBtn.classList.toggle('cursor-not-allowed', !isVerified);
    heroBtn.title = isVerified
      ? 'Request an off-site medical checkup'
      : (vStatus === 'pending'
          ? 'Your COR is under review by a clinic administrator.'
          : 'Verify your account by uploading your COR before requesting a checkup.');
  }
  if (heroLockNote) {
    heroLockNote.classList.toggle('hidden', isVerified);
    if (vStatus === 'pending') {
      heroLockNote.textContent = 'COR review in progress — checkup requests unlock once approved.';
    } else if (vStatus === 'rejected') {
      heroLockNote.textContent = 'COR rejected — please re-upload a valid COR below to unlock checkups.';
    } else {
      heroLockNote.textContent = 'Account verification required before requesting a checkup.';
    }
  }

  if (!banner) return;

  if (isVerified) {
    banner.innerHTML = '';
    banner.classList.add('hidden');
    return;
  }

  banner.classList.remove('hidden');

  if (vStatus === 'pending') {
    const uploadedStr = user.corUploadedAt ? new Date(user.corUploadedAt).toLocaleString() : 'Recently';
    banner.innerHTML = `
      <div class="bg-blue-50 border-2 border-blue-200 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center flex-shrink-0">
            <i data-lucide="clock" class="w-5 h-5"></i>
          </div>
          <div>
            <h3 class="font-extrabold text-blue-950 text-sm sm:text-base">Your COR is under review</h3>
            <p class="text-xs text-blue-900 mt-0.5">
              We received your Certificate of Registration (${escHtml(uploadedStr)}). A clinic administrator will verify your student details shortly. Checkup requests are temporarily locked until approved.
            </p>
          </div>
        </div>
        <span class="px-3 py-1.5 rounded-full bg-blue-100 border border-blue-300 text-blue-900 font-bold text-[11px] uppercase tracking-wide self-start sm:self-center">Pending Verification</span>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  const isRejected = vStatus === 'rejected';
  banner.innerHTML = `
    <div class="bg-amber-50 border-2 border-amber-300 rounded-2xl p-5 shadow-sm space-y-4">
      <div class="flex items-start gap-3">
        <div class="w-10 h-10 rounded-xl bg-amber-200 text-amber-900 flex items-center justify-center flex-shrink-0">
          <i data-lucide="shield-alert" class="w-5 h-5"></i>
        </div>
        <div class="flex-1 min-w-0">
          <h3 class="font-extrabold text-amber-950 text-sm sm:text-base">Verify your account to request a checkup</h3>
          <p class="text-xs text-amber-900 mt-0.5">
            Upload your current USTP Certificate of Registration (COR) as a JPG, PNG, WebP, or PDF (max 2 MB). Once reviewed and approved, your COR file is deleted for privacy.
          </p>
          ${isRejected && user.verificationRejectReason ? `
            <div class="mt-2.5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
              <strong class="font-bold">Previous submission rejected:</strong> ${escHtml(user.verificationRejectReason)}
            </div>
          ` : ''}
        </div>
      </div>

      <form id="corUploadForm" data-csp-submit="submitCorUpload(event)" class="bg-white rounded-xl p-4 border border-amber-200 space-y-3 text-xs">
        <div class="flex flex-col sm:flex-row sm:items-center gap-3">
          <div class="flex-1">
            <label for="corFileInput" class="block font-bold text-slate-700 mb-1">Select COR File (JPG, PNG, WebP, or PDF — max 2 MB)</label>
            <input type="file" id="corFileInput" accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf" required
              class="w-full text-xs text-slate-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-ustp-navy file:text-white hover:file:bg-ustp-navyLight cursor-pointer">
          </div>
          <button type="submit" id="btnSubmitCor"
            class="px-5 py-2.5 rounded-xl bg-ustp-navy hover:bg-ustp-navyLight text-white font-bold text-xs shadow-sm transition flex items-center justify-center gap-1.5 flex-shrink-0 self-end sm:self-center">
            <i data-lucide="upload" class="w-4 h-4 text-ustp-goldLight"></i>
            <span>${isRejected ? 'Re-submit COR' : 'Submit COR'}</span>
          </button>
        </div>
        <div id="corUploadError" class="hidden bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded-lg font-medium"></div>
      </form>
    </div>
  `;
  if (window.lucide) window.lucide.createIcons();
}

async function submitCorUpload(e) {
  e.preventDefault();
  const fileInput = document.getElementById('corFileInput');
  const errEl = document.getElementById('corUploadError');
  if (errEl) {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  }

  const file = fileInput && fileInput.files && fileInput.files[0];
  if (!file) {
    if (errEl) {
      errEl.textContent = 'Please select your COR document (JPG, PNG, WebP, or PDF).';
      errEl.classList.remove('hidden');
    }
    return;
  }

  const MAX_BYTES = 2 * 1024 * 1024;
  if (file.size > MAX_BYTES) {
    if (errEl) {
      errEl.textContent = 'File exceeds the 2 MB limit. Please upload a smaller COR image or PDF.';
      errEl.classList.remove('hidden');
    }
    return;
  }

  setButtonLoading('btnSubmitCor', true);
  try {
    const fileData = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Could not read the selected file.'));
      reader.readAsDataURL(file);
    });

    const res = await fetch(`${API_BASE}/verification/cor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ fileData, fileName: file.name })
    });
    const data = await res.json();
    if (!res.ok) {
      if (errEl) {
        errEl.textContent = data.error || 'Failed to upload COR.';
        errEl.classList.remove('hidden');
      }
      return;
    }

    if (data.user) {
      state.currentUser = data.user;
      localStorage.setItem('vitacall_user', JSON.stringify(data.user));
    } else if (state.currentUser) {
      state.currentUser.verificationStatus = 'pending';
      state.currentUser.corUploadedAt = data.corUploadedAt || new Date().toISOString();
      localStorage.setItem('vitacall_user', JSON.stringify(state.currentUser));
    }

    showToast(data.message || 'COR uploaded! Pending clinic review.', 'success');
    await refreshData(true);
  } catch (err) {
    console.error('COR upload error:', err);
    if (errEl) {
      errEl.textContent = err.message || 'Server error uploading COR.';
      errEl.classList.remove('hidden');
    }
  } finally {
    setButtonLoading('btnSubmitCor', false);
  }
}

function renderStudentActiveRequest() {
  const container = document.getElementById('activeRequestContainer');
  if (!container) return;

  const myRequests = state.requests.filter(r => r.userId === state.currentUser.id);
  const activeReq = myRequests.find(r =>
    ['pending', 'assigned', 'en_route', 'in_progress', 'awaiting_doctor', 'returned_to_nurse'].includes(r.status)
  );

  if (!activeReq) {
    const isVerified = getEffectiveStudentVerificationStatus(state.currentUser) === 'verified';
    container.innerHTML = `
      <div class="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
        <div class="flex items-center space-x-3.5">
          <div class="w-12 h-12 rounded-xl ${isVerified ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'} flex items-center justify-center flex-shrink-0">
            <i data-lucide="${isVerified ? 'check-circle-2' : 'lock'}" class="w-6 h-6"></i>
          </div>
          <div>
            <h3 class="font-bold text-slate-900 text-sm sm:text-base">${isVerified ? 'No active checkup request in progress' : 'Checkup requests locked until verified'}</h3>
            <p class="text-xs text-slate-500 mt-0.5">${isVerified ? 'Feeling sick in your boarding house? Request an off-site medical checkup from the campus clinic anytime.' : 'Please complete COR account verification above before submitting a checkup request.'}</p>
          </div>
        </div>
        <button data-fn="openRequestModal" ${isVerified ? '' : 'disabled'} class="w-full sm:w-auto ${isVerified ? 'bg-ustp-navy hover:bg-ustp-navyLight text-white' : 'bg-slate-200 text-slate-500 cursor-not-allowed'} px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 flex-shrink-0">
          <i data-lucide="${isVerified ? 'plus' : 'lock'}" class="w-4 h-4"></i>
          <span>New Checkup Request</span>
        </button>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  const steps = [
    { key: 'pending', label: '1. Request Received', sub: 'Doctor Triage Queue' },
    { key: 'assigned', label: '2. Nurse Assigned', sub: 'Assigned by Doctor' },
    { key: 'en_route', label: '3. En Route', sub: 'Traveling to Dorm' },
    { key: 'in_progress', label: '4. On-Site Checkup', sub: 'Vitals & Assessment' },
    { key: 'awaiting_doctor', label: '5. Doctor Validation', sub: 'Diagnosis & Sign-Off' },
    { key: 'completed', label: '6. Completed', sub: 'Certificate Sent' }
  ];

  const mappedStatus = activeReq.status === 'returned_to_nurse' ? 'in_progress' : activeReq.status;
  const currentIdx = steps.findIndex(s => s.key === mappedStatus);

  let stepperHtml = steps.map((s, idx) => {
    const isPast = idx < currentIdx;
    const isCurrent = idx === currentIdx;
    let circleClass = 'bg-slate-200 text-slate-400 border-slate-300';
    let textClass = 'text-slate-400 font-medium';
    if (isPast) { circleClass = 'bg-emerald-600 text-white border-emerald-600'; textClass = 'text-slate-700 font-bold'; }
    else if (isCurrent) { circleClass = 'bg-ustp-gold text-slate-950 border-ustp-gold pulse-step font-black'; textClass = 'text-ustp-navy font-black'; }

    return `
      <div class="flex-1 flex flex-col items-center text-center relative">
        <div class="w-7 h-7 sm:w-8 sm:h-8 rounded-full border-2 flex items-center justify-center text-xs z-10 ${circleClass} shadow-sm transition">
          ${isPast ? '<i data-lucide="check" class="w-4 h-4"></i>' : (idx + 1)}
        </div>
        <div class="mt-1.5 ${textClass} text-[10px] sm:text-xs leading-tight">
          <span>${s.label.split('. ')[1]}</span>
          <span class="hidden sm:block text-[9px] text-slate-400 font-normal">${s.sub}</span>
        </div>
      </div>
    `;
  }).join('');

  const timelineItems = (activeReq.timeline || []).slice().reverse();
  const liveTimelineHtml = timelineItems.length > 0 ? `
    <div class="bg-slate-50/80 rounded-xl p-3.5 border border-slate-200 space-y-2">
      <div class="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
        <i data-lucide="history" class="w-3.5 h-3.5 text-ustp-navy"></i>
        <span>Live Checkup &amp; Validation Timeline</span>
      </div>
      <div class="space-y-1.5 max-h-40 overflow-y-auto pr-1">
        ${timelineItems.map((t, i) => `
          <div class="flex items-start gap-2.5 text-[11px] ${i === 0 ? 'text-slate-900 font-semibold' : 'text-slate-500'}">
            <span class="w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${i === 0 ? 'bg-emerald-500' : 'bg-slate-300'}"></span>
            <div class="flex-1">
              <span class="uppercase font-bold text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 mr-1.5">${escHtml((t.status || '').replace(/_/g, ' '))}</span>
              <span>${escHtml(t.notes || '')}</span>
              <span class="text-[10px] text-slate-400 ml-1">• ${new Date(t.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  ` : '';

  const isTrackerFlashing = Boolean(state._flashingRequestIds && state._flashingRequestIds[activeReq.id] > Date.now());
  container.innerHTML = `
    <div class="bg-white rounded-2xl p-5 sm:p-6 border-2 border-ustp-gold/50 shadow-md space-y-4 ${isTrackerFlashing ? 'vc-row-flash' : ''}">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div class="flex items-center space-x-2.5">
          <span class="w-3 h-3 rounded-full bg-amber-500 animate-pulse"></span>
          <div>
            <span class="text-xs font-mono font-bold text-slate-500 uppercase tracking-wider">${escHtml(activeReq.id)}</span>
            <h3 class="font-bold text-slate-900 text-base">${activeReq.status === 'awaiting_doctor' ? 'Awaiting Doctor Validation & Signature' : 'Active Checkup in Progress'}</h3>
          </div>
        </div>
        <div class="flex items-center space-x-2">
          <span class="text-xs px-2.5 py-1 rounded-full font-bold uppercase ${activeReq.urgency === 'severe' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'}">
            ${escHtml(activeReq.urgency)} Urgency
          </span>
          <span class="text-xs text-slate-400">• ${new Date(activeReq.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
      </div>
      <div class="py-2">
        <div class="flex items-center justify-between relative">
          <div class="absolute top-3.5 sm:top-4 left-6 right-6 h-0.5 bg-slate-200 z-0"></div>
          ${stepperHtml}
        </div>
      </div>
      <div class="bg-slate-50 rounded-xl p-3.5 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div class="flex items-center space-x-3">
          <div class="w-10 h-10 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-base flex-shrink-0">🩺</div>
          <div>
            <div class="text-[10px] text-slate-500 uppercase font-semibold">Assigned Health Responder</div>
            <div class="font-bold text-slate-900 text-sm">${activeReq.assignedTo ? escHtml(activeReq.assignedTo.name) : 'In Doctor\'s Pending Triage Queue — Awaiting Nurse Assignment...'}</div>
            <div class="text-slate-500 text-[11px]">${activeReq.status === 'awaiting_doctor' ? 'On-site checkup completed by nurse • Dr. Roberto Santos, MD validating & signing certificate' : (activeReq.assignedTo ? 'Campus Health & Wellness Response Team' : 'Campus Doctor notified for triage assignment')}</div>
          </div>
        </div>
        ${activeReq.assignedTo ? `
          <div class="flex items-center space-x-2 self-end sm:self-center">
            <a href="tel:${escHtml(activeReq.assignedTo.phone)}" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-lg flex items-center gap-1 transition shadow-sm">
              <i data-lucide="phone" class="w-3.5 h-3.5"></i>
              <span>Call Responder</span>
            </a>
          </div>
        ` : ''}
      </div>
      ${liveTimelineHtml}
      <div class="text-xs text-slate-600 grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-slate-100">
        <div><strong class="text-slate-800">Reported Symptoms:</strong> ${escHtml((activeReq.symptoms || []).join(', '))}</div>
        <div><strong class="text-slate-800">Destination:</strong> ${escHtml(activeReq.boardingHouse)} (${escHtml(activeReq.landmark || 'Villanueva')})</div>
      </div>
    </div>
  `;
  if (window.lucide) window.lucide.createIcons();
}

function renderStudentCertificates() {
  const container = document.getElementById('studentCertificatesList');
  const countBadge = document.getElementById('certCountBadge');
  if (!container) return;

  // Students can never view or download unfinished drafts
  const visibleCerts = (state.certificates || state.stats.certificates || []).filter(
    c => c.studentId === state.currentUser.studentId && c.status !== 'draft' && !c.isDraft
  );

  if (countBadge) countBadge.textContent = `${visibleCerts.length} certificate${visibleCerts.length === 1 ? '' : 's'}`;

  if (visibleCerts.length === 0) {
    container.innerHTML = `
      <div class="text-center py-8 text-slate-400 text-xs space-y-2">
        <i data-lucide="file-text" class="w-10 h-10 mx-auto text-slate-300"></i>
        <p class="text-slate-500 text-sm font-medium">No certificates yet</p>
        <p>Certificates are automatically generated upon checkup completion.</p>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  container.innerHTML = visibleCerts.map(cert => `
    <div class="bg-gradient-to-r from-amber-50/50 to-white p-4 rounded-xl border border-amber-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-sm hover:shadow-md transition">
      <div class="flex items-start space-x-3">
        <div class="w-10 h-10 rounded-lg bg-ustp-navy text-ustp-goldLight flex items-center justify-center font-bold text-lg flex-shrink-0">
          <i data-lucide="award" class="w-5 h-5"></i>
        </div>
        <div>
          <div class="flex items-center space-x-2">
            <span class="font-mono font-bold text-ustp-navy text-sm">${escHtml(cert.verificationCode)}</span>
            <span class="bg-emerald-100 text-emerald-800 text-[10px] px-2 py-0.5 rounded font-bold uppercase">Official Valid</span>
          </div>
          <div class="font-bold text-slate-900 mt-0.5 text-xs sm:text-sm">${escHtml(cert.diagnosis)}</div>
          <div class="text-slate-600 mt-1 flex flex-wrap items-center gap-2 text-[11px]">
            <span>📅 Excused: <strong>${escHtml(cert.excusedDates)}</strong></span>
            <span>•</span>
            <span>Examined by: ${escHtml(cert.issuerName)}</span>
          </div>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2 self-end sm:self-center">
        <button data-fn="downloadCertificatePdf" data-a1="${escHtml(cert.verificationCode)}" class="bg-emerald-700 hover:bg-emerald-800 text-white font-bold px-3.5 py-2 rounded-lg flex items-center gap-1.5 transition shadow-sm" title="Download Official Medical Certificate as PDF">
          <i data-lucide="download" class="w-3.5 h-3.5 text-emerald-200"></i>
          <span>Download PDF</span>
        </button>
        <button data-fn="viewCertificate" data-a1="${escHtml(cert.verificationCode)}" class="bg-ustp-navy hover:bg-ustp-navyLight text-white font-bold px-3.5 py-2 rounded-lg flex items-center gap-1.5 transition">
          <i data-lucide="printer" class="w-3.5 h-3.5 text-ustp-gold"></i>
          <span>View / Print</span>
        </button>
      </div>
    </div>
  `).join('');
  if (window.lucide) window.lucide.createIcons();
}

function resolveCertificateRefForRequest(req) {
  if (!req) return null;
  const certs = Array.isArray(state.certificates) ? state.certificates : [];
  const matched = certs.find(
    c =>
      (req.certificateId && (c.id === req.certificateId || c.verificationCode === req.certificateId)) ||
      (c.requestId && c.requestId === req.id && c.status !== 'draft' && c.isDraft !== true)
  );
  if (matched) return matched.verificationCode || matched.id;
  return req.certificateId || null;
}

function renderStudentRequestHistory() {
  const container = document.getElementById('studentRequestHistory');
  if (!container) return;

  const myRequests = state.requests.filter(r => r.userId === state.currentUser.id);
  if (myRequests.length === 0) {
    container.innerHTML = `<div class="py-6 text-center text-slate-400 text-xs">No request history found.</div>`;
    return;
  }

  container.innerHTML = myRequests.map(r => {
    const certRef = r.status === 'completed' ? resolveCertificateRefForRequest(r) : null;
    const certActionsHtml = r.status === 'completed'
      ? (certRef
        ? `
          <div class="flex items-center gap-2 self-end sm:self-center">
            <button data-fn="downloadCertificatePdf" data-a1="${escHtml(certRef)}" class="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-xs px-2.5 py-1.5 rounded-lg flex items-center gap-1 transition">
              <i data-lucide="download" class="w-3.5 h-3.5 text-emerald-700"></i>
              <span>Download PDF</span>
            </button>
            <button data-fn="viewCertificate" data-a1="${escHtml(certRef)}" class="text-ustp-navy hover:text-blue-700 font-bold text-xs px-2 py-1.5 flex items-center gap-1">
              <i data-lucide="file-check" class="w-4 h-4 text-emerald-600"></i>
              <span>Medical Slip</span>
            </button>
          </div>
        `
        : `<span class="text-[11px] text-slate-400 italic self-end sm:self-center">No certificate issued</span>`)
      : '';

    return `
      <div class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div class="flex items-center space-x-2">
            <span class="font-mono font-bold text-slate-700">${escHtml(r.id)}</span>
            <span class="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full ${r.status === 'completed' ? 'bg-emerald-100 text-emerald-800' :
        r.status === 'pending' ? 'bg-amber-100 text-amber-800' : 'bg-teal-100 text-teal-800'
      }">${escHtml(r.status.replace(/_/g, ' '))}</span>
            <span class="text-slate-400 text-xs">• ${new Date(r.createdAt).toLocaleDateString()}</span>
          </div>
          <div class="text-slate-700 mt-1"><strong>Symptoms:</strong> ${escHtml((r.symptoms || []).join(', '))}</div>
          <div class="text-slate-500 text-[11px]">${escHtml(r.boardingHouse || '')}</div>
        </div>
        ${certActionsHtml}
      </div>
    `;
  }).join('');
  if (window.lucide) window.lucide.createIcons();
}

// =========================================================================
// 3. HEALTH PERSONNEL / TRIAGE MONITOR VIEW & SETTINGS
// =========================================================================

function switchPersonnelTab(tab) {
  state.personnelSubTab = tab;
  const tQueue = document.getElementById('personnelTabQueue');
  const tCerts = document.getElementById('personnelTabCertificates');
  const tAnn = document.getElementById('personnelTabAnnouncements');
  const tSet = document.getElementById('personnelTabSettings');

  const bQueue = document.getElementById('personnelTabBtnQueue');
  const bCerts = document.getElementById('personnelTabBtnCertificates');
  const bAnn = document.getElementById('personnelTabBtnAnnouncements');
  const bSet = document.getElementById('personnelTabBtnSettings');

  [tQueue, tCerts, tAnn, tSet].forEach(el => el && el.classList.add('hidden'));
  [bQueue, bCerts, bAnn, bSet].forEach(btn => {
    if (btn) btn.className = 'personnel-subtab w-full text-left px-3.5 py-2.5 rounded-xl text-slate-600 hover:bg-slate-100 text-xs font-bold flex items-center gap-2.5 transition';
  });

  const activeClass = 'personnel-subtab w-full text-left px-3.5 py-2.5 rounded-xl bg-ustp-navy text-white text-xs font-bold flex items-center gap-2.5 transition shadow-sm';

  if (tab === 'certificates') {
    if (tCerts) { tCerts.classList.remove('hidden'); triggerSmoothEntrance(tCerts); }
    if (bCerts) bCerts.className = activeClass;
    renderPersonnelCertificatesList();
  } else if (tab === 'announcements') {
    if (tAnn) { tAnn.classList.remove('hidden'); triggerSmoothEntrance(tAnn); }
    if (bAnn) bAnn.className = activeClass;
    renderRoleAnnouncementsList('personnelAnnouncementsList', 'personnel');
  } else if (tab === 'settings') {
    if (tSet) { tSet.classList.remove('hidden'); triggerSmoothEntrance(tSet); }
    if (bSet) bSet.className = activeClass;
    populatePersonnelSettingsForm();
  } else {
    if (tQueue) { tQueue.classList.remove('hidden'); triggerSmoothEntrance(tQueue); }
    if (bQueue) bQueue.className = activeClass;
  }

  updateSidebarNavHighlight();
  updateMobileNavHighlight();
  syncUrlHashForCurrentState();

  if (window.lucide) window.lucide.createIcons();
}

function populatePersonnelSettingsForm() {
  const s = (state.currentUser && state.currentUser.settings) || {};
  const dutyEl = document.getElementById('perSetDutyStatus');
  const zoneEl = document.getElementById('perSetResponseZone');
  const filterEl = document.getElementById('perSetDefaultFilter');
  const soundEl = document.getElementById('perSetUrgentSound');
  const daysEl = document.getElementById('perSetDefaultExcusedDays');
  const noteEl = document.getElementById('perSetFollowUpNote');
  const licEl = document.getElementById('perSetShowLicense');
  const annEl = document.getElementById('perSetShowAnnouncements');

  if (dutyEl) dutyEl.value = s.dutyStatus || 'on_duty';
  if (zoneEl) zoneEl.value = s.responseZone || 'All Villanueva Sectors (Purok 1-6)';
  if (filterEl) filterEl.value = s.defaultQueueFilter || 'all';
  if (soundEl) soundEl.checked = s.urgentSoundAlert !== false;
  if (daysEl) daysEl.value = s.defaultExcusedDays || 3;
  if (noteEl && s.defaultFollowUpNote) noteEl.value = s.defaultFollowUpNote;
  if (licEl) licEl.checked = s.showLicenseOnCert !== false;
  if (annEl) annEl.checked = s.showAnnouncements !== false;

  const schedSec = document.getElementById('doctorScheduleSection');
  if (schedSec) {
    const isDoctor = state.currentUser && state.currentUser.role === 'doctor';
    schedSec.classList.toggle('hidden', !isDoctor);
    if (isDoctor) {
      renderDoctorScheduleEditor(s);
    }
  }
}

let _doctorLeaveDraft = [];
const SCHEDULE_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function renderDoctorScheduleEditor(settings) {
  const sched = (settings && settings.weeklySchedule) || {};
  const grid = document.getElementById('doctorWeeklyScheduleGrid');
  if (grid) {
    grid.innerHTML = SCHEDULE_DAY_NAMES.map((dayName, idx) => {
      const rule = sched[idx] || sched[String(idx)] || { enabled: true, start: '00:00', end: '23:59' };
      return `
        <div class="bg-white border border-slate-200 rounded-xl p-2.5 space-y-1.5">
          <label class="flex items-center justify-between font-bold text-slate-800 cursor-pointer">
            <span>${escHtml(dayName)}</span>
            <input type="checkbox" id="doctorSchedDay_${idx}" ${rule.enabled !== false ? 'checked' : ''} class="rounded text-blue-700">
          </label>
          <div class="flex items-center gap-1 text-[10px]">
            <input type="time" id="doctorSchedStart_${idx}" value="${escHtml(rule.start || '00:00')}" class="w-full px-1 py-1 bg-slate-50 border border-slate-200 rounded">
            <span>-</span>
            <input type="time" id="doctorSchedEnd_${idx}" value="${escHtml(rule.end || '23:59')}" class="w-full px-1 py-1 bg-slate-50 border border-slate-200 rounded">
          </div>
        </div>
      `;
    }).join('');
  }
  _doctorLeaveDraft = Array.isArray(settings && settings.leaveRanges) ? settings.leaveRanges.map(l => ({ ...l })) : [];
  renderDoctorLeaveList();
}

function renderDoctorLeaveList() {
  const listEl = document.getElementById('doctorLeaveList');
  if (!listEl) return;
  if (_doctorLeaveDraft.length === 0) {
    listEl.innerHTML = '<div class="text-[11px] text-slate-400 italic">No leave / unavailable dates scheduled.</div>';
    return;
  }
  listEl.innerHTML = _doctorLeaveDraft.map((lv, idx) => `
    <div class="flex items-center justify-between bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs">
      <div>
        <span class="font-bold text-slate-800">${escHtml(lv.startDate)} to ${escHtml(lv.endDate || lv.startDate)}</span>
        ${lv.note ? `<span class="text-slate-500 ml-1">— ${escHtml(lv.note)}</span>` : ''}
      </div>
      <button type="button" data-fn="removeDoctorLeaveRange" data-a1="${idx}" class="text-rose-600 hover:text-rose-800 font-bold text-[11px]">Remove</button>
    </div>
  `).join('');
}

function addDoctorLeaveRange() {
  const start = document.getElementById('doctorLeaveStart')?.value;
  const end = document.getElementById('doctorLeaveEnd')?.value || start;
  const note = (document.getElementById('doctorLeaveNote')?.value || '').trim();
  if (!start) {
    showToast('Select a start date for the leave range.', 'warning');
    return;
  }
  _doctorLeaveDraft.push({ startDate: start, endDate: end < start ? start : end, note });
  document.getElementById('doctorLeaveStart').value = '';
  document.getElementById('doctorLeaveEnd').value = '';
  document.getElementById('doctorLeaveNote').value = '';
  renderDoctorLeaveList();
}

function removeDoctorLeaveRange(idx) {
  _doctorLeaveDraft.splice(Number(idx), 1);
  renderDoctorLeaveList();
}

function collectDoctorWeeklyScheduleFromDom() {
  const out = {};
  for (let i = 0; i < 7; i++) {
    out[i] = {
      enabled: Boolean(document.getElementById(`doctorSchedDay_${i}`)?.checked),
      start: document.getElementById(`doctorSchedStart_${i}`)?.value || '00:00',
      end: document.getElementById(`doctorSchedEnd_${i}`)?.value || '23:59'
    };
  }
  return out;
}

function cancelDoctorScheduleChanges() {
  populatePersonnelSettingsForm();
  showToast('Schedule and settings changes discarded.', 'info');
}

const _docCertState = {
  q: '',
  status: 'all',
  from: '',
  to: '',
  sort: 'newest',
  page: 1,
  limit: 10,
  totalAll: 0
};
let _docCertSearchTimer = null;

function onDocCertSearchInput() {
  _docCertState.q = document.getElementById('docCertSearchInput')?.value || '';
  _docCertState.page = 1;
  clearTimeout(_docCertSearchTimer);
  _docCertSearchTimer = setTimeout(() => {
    renderPersonnelCertificatesList();
  }, 300);
}

function onDocCertFilterChange() {
  _docCertState.from = document.getElementById('docCertFromDate')?.value || '';
  _docCertState.to = document.getElementById('docCertToDate')?.value || '';
  _docCertState.sort = document.getElementById('docCertSort')?.value || 'newest';
  _docCertState.page = 1;
  renderPersonnelCertificatesList();
}

function setDocCertStatusChip(statusVal) {
  _docCertState.status = statusVal || 'all';
  _docCertState.page = 1;
  document.querySelectorAll('.doc-cert-chip').forEach(btn => {
    const active = btn.dataset.a1 === _docCertState.status;
    btn.className = active
      ? 'doc-cert-chip px-3 py-1 rounded-full font-bold bg-ustp-navy text-white'
      : 'doc-cert-chip px-3 py-1 rounded-full font-bold bg-slate-100 text-slate-700 hover:bg-slate-200';
  });
  renderPersonnelCertificatesList();
}

function changeDocCertPage(delta) {
  _docCertState.page = Math.max(1, _docCertState.page + Number(delta));
  renderPersonnelCertificatesList();
}

async function renderPersonnelCertificatesList() {
  const container = document.getElementById('personnelCertificatesList');
  if (!container) return;

  // Restore saved search value when switching tabs
  const searchInp = document.getElementById('docCertSearchInput');
  if (searchInp && searchInp.value !== _docCertState.q) {
    searchInp.value = _docCertState.q;
  }

  const isDoctor = state.currentUser && state.currentUser.role === 'doctor';
  const params = new URLSearchParams({
    q: _docCertState.q,
    status: _docCertState.status,
    from: _docCertState.from,
    to: _docCertState.to,
    sort: _docCertState.sort,
    page: String(_docCertState.page),
    limit: String(_docCertState.limit)
  });

  let certs = state.certificates || [];
  let total = certs.length;
  let totalPages = 1;
  let page = 1;
  try {
    const res = await fetch(`${API_BASE}/certificates?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.items)) {
        certs = data.items;
        total = data.total;
        totalPages = data.totalPages || 1;
        page = data.page || 1;
        _docCertState.page = page;
      }
    }
  } catch (_) {}

  const totalAll = Math.max((state.certificates || []).length, total);
  const countEl = document.getElementById('docCertResultCount');
  if (countEl) {
    countEl.textContent = `${total} of ${totalAll}`;
  }

  const pagEl = document.getElementById('docCertPagination');
  if (pagEl) {
    pagEl.innerHTML = total > 0 ? `
      <span class="text-slate-500">Page ${page} of ${totalPages} (${total} matching)</span>
      <div class="flex items-center gap-1.5">
        <button type="button" data-fn="changeDocCertPage" data-a1="-1" ${page <= 1 ? 'disabled' : ''} class="px-2.5 py-1 rounded border border-slate-300 disabled:opacity-40 font-semibold">Prev</button>
        <button type="button" data-fn="changeDocCertPage" data-a1="1" ${page >= totalPages ? 'disabled' : ''} class="px-2.5 py-1 rounded border border-slate-300 disabled:opacity-40 font-semibold">Next</button>
      </div>
    ` : '';
  }

  if (certs.length === 0) {
    const qNote = _docCertState.q ? ` for "${escHtml(_docCertState.q)}"` : '';
    container.innerHTML = `<div class="py-8 text-center text-slate-400">No certificates match your search${qNote}.</div>`;
    return;
  }

  container.innerHTML = certs.map(c => {
    const isDraft = c.status === 'draft' || c.isDraft === true;
    const isRevoked = c.status === 'revoked';
    const isReturned = c.requestStatus === 'returned_to_nurse';
    const badgeClass = isReturned
      ? 'bg-rose-100 text-rose-800'
      : (isDraft ? 'bg-amber-100 text-amber-800' : (isRevoked ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'));
    const badgeText = isReturned ? 'Returned to Nurse' : (isDraft ? 'Draft • Awaiting Doctor' : (c.status || 'valid'));

    return `
      <div class="p-4 rounded-xl border ${isDraft ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200 bg-slate-50/70'} flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div class="flex items-center gap-2">
            <span class="font-mono font-bold text-ustp-navy text-sm">${escHtml(c.verificationCode)}</span>
            <span class="${badgeClass} text-[10px] font-bold px-2 py-0.5 rounded uppercase">${escHtml(badgeText)}</span>
            <span class="text-slate-400 text-[11px]">• ${new Date(c.issuedAt).toLocaleDateString()}</span>
          </div>
          <div class="font-bold text-slate-900 mt-1">${escHtml(c.studentName)} <span class="text-slate-500 font-normal">(${escHtml(c.studentId)})</span></div>
          <div class="text-slate-600 text-[11px] mt-0.5"><strong>Diagnosis:</strong> ${escHtml(c.diagnosis || 'Pending Doctor Validation')}</div>
          <div class="text-slate-500 text-[11px]"><strong>Excused:</strong> ${escHtml(c.excusedDates)} • <strong>Examined by:</strong> ${escHtml(c.issuerName)}</div>
        </div>
        <div class="flex flex-wrap items-center gap-2 self-start sm:self-center">
          ${isDraft && isDoctor ? `
            <button data-fn="openDoctorValidateModal" data-a1="${escHtml(c.requestId)}" class="bg-blue-700 hover:bg-blue-800 text-white font-bold px-3.5 py-2 rounded-lg text-xs flex items-center gap-1.5 transition shadow-sm">
              <i data-lucide="pen-tool" class="w-3.5 h-3.5 text-amber-300"></i>
              <span>Validate, Sign &amp; Send</span>
            </button>
          ` : ''}
          ${!isDraft ? `
            <button data-fn="downloadCertificatePdf" data-a1="${escHtml(c.verificationCode)}" class="bg-emerald-700 hover:bg-emerald-800 text-white font-bold px-3.5 py-2 rounded-lg text-xs flex items-center gap-1.5 transition shadow-sm">
              <i data-lucide="download" class="w-3.5 h-3.5 text-emerald-200"></i>
              <span>Download PDF</span>
            </button>
            <button data-fn="viewCertificate" data-a1="${escHtml(c.verificationCode)}" class="bg-ustp-navy hover:bg-ustp-navyLight text-white font-bold px-3.5 py-2 rounded-lg text-xs flex items-center gap-1.5">
              <i data-lucide="printer" class="w-3.5 h-3.5 text-ustp-goldLight"></i>
              <span>Preview / Print</span>
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
  if (window.lucide) window.lucide.createIcons();
}

function renderPersonnelDashboard() {
  const user = state.currentUser;
  if (!user) return;

  const isDoctor = user.role === 'doctor';
  const nameEl = document.getElementById('personnelNameDisplay');
  const titleEl = document.getElementById('personnelTitleDisplay');
  const dutyBadge = document.getElementById('personnelDutyBadge');
  const pendingTabBtn = document.getElementById('queueTabPendingBtn');

  if (nameEl) nameEl.textContent = user.name;
  if (titleEl) {
    titleEl.textContent = isDoctor
      ? `${user.title || 'USTP Campus Physician / Medical Officer'} • ${user.licenseNumber || 'PRC MD-0054321'}`
      : `${user.title || 'Campus Health Nurse'} • ${user.licenseNumber || 'PRC RN-Verified'}`;
  }

  // Nurses cannot see the pending triage queue — hide Pending Triage filter tab for Nurses
  if (pendingTabBtn) {
    pendingTabBtn.classList.toggle('hidden', !isDoctor);
  }
  if (!isDoctor && state.queueFilter === 'pending') {
    state.queueFilter = 'all';
  }

  if (dutyBadge) {
    const ds = (user.settings && user.settings.dutyStatus) || 'on_duty';
    const rolePrefix = isDoctor ? '👨‍⚕️ Campus Doctor • ' : '🩺 Campus Nurse • ';
    dutyBadge.textContent = rolePrefix + (ds === 'on_duty' ? '🟢 On Duty'
      : (ds === 'dispatched' ? '🟡 On-Site' : '⚪ Off Duty'));
  }

  switchPersonnelTab(state.personnelSubTab || 'queue');
  renderPersonnelCounters();
  renderDoctorNurseDispatchPanel();
  renderPersonnelQueueList();
}

function getRequestStatusBadgeHtml(status) {
  const s = String(status || 'pending');
  const map = {
    pending: 'bg-amber-100 text-amber-900 border-amber-300',
    assigned: 'bg-sky-100 text-sky-900 border-sky-300',
    en_route: 'bg-amber-500 text-white border-amber-600 shadow-sm',
    in_progress: 'bg-blue-700 text-white border-blue-800 shadow-sm',
    awaiting_doctor: 'bg-indigo-100 text-indigo-900 border-indigo-300',
    returned_to_nurse: 'bg-rose-100 text-rose-900 border-rose-300',
    completed: 'bg-emerald-100 text-emerald-900 border-emerald-300',
    cancelled: 'bg-slate-100 text-slate-600 border-slate-300'
  };
  const labelMap = {
    pending: 'Pending Triage',
    assigned: 'Assigned',
    en_route: 'En Route',
    in_progress: 'In Progress',
    awaiting_doctor: 'Awaiting Doctor Validation',
    returned_to_nurse: 'Returned to Nurse',
    completed: 'Completed',
    cancelled: 'Cancelled'
  };
  const cls = map[s] || 'bg-slate-100 text-slate-800 border-slate-300';
  const dot = (s === 'en_route' || s === 'in_progress')
    ? '<span class="w-1.5 h-1.5 rounded-full bg-white animate-pulse inline-block mr-1"></span>'
    : '';
  return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase border ${cls}">${dot}${escHtml(labelMap[s] || s.replace(/_/g, ' '))}</span>`;
}

function buildCompactDispatchStepperHtml(req) {
  const mapped = req.status === 'returned_to_nurse' ? 'in_progress' : req.status;
  const steps = [
    { key: 'assigned', label: 'Assigned' },
    { key: 'en_route', label: 'En Route' },
    { key: 'in_progress', label: 'In Progress' },
    { key: 'awaiting_doctor', label: 'Submitted' },
    { key: 'completed', label: 'Signed' }
  ];
  const idx = steps.findIndex(st => st.key === mapped);
  if (idx < 0) return '';
  return `
    <div class="bg-slate-50/90 border border-slate-200 rounded-xl px-3 py-2 flex items-center justify-between gap-1 overflow-x-auto text-[10px]">
      ${steps.map((st, i) => {
        const done = i < idx;
        const active = i === idx;
        const badgeCls = active
          ? (st.key === 'en_route'
              ? 'bg-amber-500 text-white font-extrabold'
              : (st.key === 'in_progress' ? 'bg-blue-700 text-white font-extrabold' : 'bg-ustp-navy text-white font-extrabold'))
          : (done ? 'bg-emerald-100 text-emerald-800 font-bold' : 'bg-white text-slate-400 border border-slate-200');
        return `
          <div class="flex items-center gap-1 flex-shrink-0">
            <span class="px-2 py-0.5 rounded-full ${badgeCls}">${done ? '✓ ' : ''}${escHtml(st.label)}</span>
            ${i < steps.length - 1 ? '<span class="text-slate-300">→</span>' : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function nurseActivityBadge(n) {
  const nurse = n || {};
  const eff = nurse.effectiveStatus || nurse.dutyStatus || 'on_duty';
  const dState = nurse.dispatchState || eff;
  const openCount = Number(nurse.activeAssignedCount || 0);
  const dispatches = Array.isArray(nurse.activeDispatches) ? nurse.activeDispatches : [];
  const enRouteDisp = dispatches.find(d => d.status === 'en_route') || dispatches[0] || null;
  const inProgDisp = dispatches.find(d => d.status === 'in_progress') || dispatches[0] || null;
  const dormEnRoute = enRouteDisp && enRouteDisp.boardingHouse ? ` to ${enRouteDisp.boardingHouse}` : '';
  const dormInProg = inProgDisp && inProgDisp.boardingHouse ? ` (${inProgDisp.boardingHouse})` : '';

  if (eff === 'off_duty' || dState === 'off_duty') {
    const untilTxt = nurse.offDutyUntil ? ` until ${nurse.offDutyUntil}` : '';
    const reasonTxt = nurse.availabilityReason ? ` (${nurse.availabilityReason})` : '';
    return {
      key: 'off_duty',
      disabled: true,
      isBusyDispatch: false,
      busyStatusText: 'Off duty',
      shortLabel: `⚪ Off duty${untilTxt}`,
      panelLabel: `⚪ Off duty${untilTxt}${reasonTxt}`,
      optionText: `${nurse.name || 'Nurse'} - Off duty${untilTxt}${reasonTxt} (${openCount} open)`,
      cardCls: 'bg-slate-100 text-slate-600 border-slate-200',
      tooltip: `${nurse.availabilityReason || 'Nurse is off duty'}${untilTxt}`,
      openCount
    };
  }
  if (dState === 'en_route' || Number(nurse.enRouteCount || 0) > 0) {
    const label = `🔴 En Route${dormEnRoute}`;
    return {
      key: 'en_route',
      disabled: false,
      isBusyDispatch: true,
      busyStatusText: `En Route${dormEnRoute}`,
      shortLabel: label,
      panelLabel: label,
      optionText: `${nurse.name || 'Nurse'} - ${label} (${openCount} open)`,
      cardCls: 'bg-rose-50 text-rose-950 border-rose-300',
      tooltip: '',
      openCount
    };
  }
  if (dState === 'in_progress' || Number(nurse.inProgressCount || 0) > 0 || dState === 'dispatched' || eff === 'dispatched') {
    const label = `🟠 On-site / In Progress${dormInProg}`;
    return {
      key: 'in_progress',
      disabled: false,
      isBusyDispatch: true,
      busyStatusText: `On-site / In Progress${dormInProg}`,
      shortLabel: label,
      panelLabel: label,
      optionText: `${nurse.name || 'Nurse'} - ${label} (${openCount} open)`,
      cardCls: 'bg-amber-50 text-amber-950 border-amber-300',
      tooltip: '',
      openCount
    };
  }
  if (dState === 'assigned_waiting' || Number(nurse.waitingCount || 0) > 0 || openCount > 0) {
    const label = '🟡 Assigned (waiting)';
    return {
      key: 'assigned_waiting',
      disabled: false,
      isBusyDispatch: false,
      busyStatusText: 'Has assigned requests waiting',
      shortLabel: label,
      panelLabel: '🟡 Has assigned requests waiting',
      optionText: `${nurse.name || 'Nurse'} - ${label} (${openCount} open)`,
      cardCls: 'bg-yellow-50 text-yellow-900 border-yellow-300',
      tooltip: '',
      openCount
    };
  }
  return {
    key: 'on_duty',
    disabled: false,
    isBusyDispatch: false,
    busyStatusText: 'Available',
    shortLabel: '🟢 Available',
    panelLabel: '🟢 Available',
    optionText: `${nurse.name || 'Nurse'} - 🟢 Available (${openCount} open)`,
    cardCls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    tooltip: '',
    openCount
  };
}

function getAvailableNursesList() {
  return (state.nurses && state.nurses.length > 0)
    ? state.nurses
    : [
        { id: 'usr_nurse1', name: 'Nurse Sarah Alcantara, RN', licenseNumber: 'PRC RN-0982341', dispatchState: 'on_duty', effectiveStatus: 'on_duty', activeAssignedCount: 0 },
        { id: 'usr_nurse2', name: 'Nurse Mark Villanueva, RN', licenseNumber: 'PRC RN-0994120', dispatchState: 'on_duty', effectiveStatus: 'on_duty', activeAssignedCount: 0 }
      ];
}

function captureTriageDraftsFromDom() {
  state._triageDrafts = state._triageDrafts || {};
  document.querySelectorAll('#personnelQueueList select[id^="assignNurseSelect_"]').forEach(sel => {
    const reqId = sel.id.replace('assignNurseSelect_', '');
    state._triageDrafts[reqId] = state._triageDrafts[reqId] || {};
    state._triageDrafts[reqId].nurseId = sel.value;
  });
  document.querySelectorAll('#personnelQueueList input[id^="assignNurseNotes_"]').forEach(inp => {
    const reqId = inp.id.replace('assignNurseNotes_', '');
    state._triageDrafts[reqId] = state._triageDrafts[reqId] || {};
    state._triageDrafts[reqId].notes = inp.value;
  });
}

function restoreTriageDraftsToDom() {
  const drafts = state._triageDrafts || {};
  Object.keys(drafts).forEach(reqId => {
    const d = drafts[reqId];
    if (!d) return;
    const sel = document.getElementById(`assignNurseSelect_${reqId}`);
    if (sel && d.nurseId) {
      const opt = Array.from(sel.options).find(o => o.value === d.nurseId && !o.disabled);
      if (opt) sel.value = d.nurseId;
    }
    const inp = document.getElementById(`assignNurseNotes_${reqId}`);
    if (inp && typeof d.notes === 'string') {
      inp.value = d.notes;
    }
  });
}

function updateOpenTriageDropdowns(nurses) {
  const list = Array.isArray(nurses) && nurses.length > 0 ? nurses : getAvailableNursesList();
  const selects = document.querySelectorAll('#personnelQueueList select[id^="assignNurseSelect_"]');
  selects.forEach(sel => {
    const reqId = sel.id.replace('assignNurseSelect_', '');
    const draft = (state._triageDrafts && state._triageDrafts[reqId]) || {};
    const prevValue = sel.value || draft.nurseId || '';
    const byId = new Map(list.map(n => [String(n.id), n]));
    const existingByVal = new Map(Array.from(sel.options).map(o => [String(o.value), o]));

    if (existingByVal.size === byId.size && list.every(n => existingByVal.has(String(n.id)))) {
      list.forEach(n => {
        const opt = existingByVal.get(String(n.id));
        const badge = nurseActivityBadge(n);
        if (opt.textContent !== badge.optionText) opt.textContent = badge.optionText;
        opt.disabled = badge.disabled;
        if (badge.tooltip) opt.setAttribute('title', badge.tooltip);
        else opt.removeAttribute('title');
      });
    } else {
      sel.innerHTML = list.map(n => {
        const badge = nurseActivityBadge(n);
        const disabledAttr = badge.disabled ? 'disabled' : '';
        const titleAttr = badge.tooltip ? `title="${escHtml(badge.tooltip)}"` : '';
        return `<option value="${escHtml(n.id)}" ${disabledAttr} ${titleAttr}>${escHtml(badge.optionText)}</option>`;
      }).join('');
    }

    if (prevValue && Array.from(sel.options).some(o => o.value === prevValue)) {
      sel.value = prevValue;
    }
  });
}

function renderDoctorNurseDispatchPanel() {
  const panel = document.getElementById('doctorNurseDispatchPanel');
  if (!panel) return;
  const isDoctor = state.currentUser && (state.currentUser.role === 'doctor' || state.currentUser.role === 'admin');
  if (!isDoctor) {
    panel.classList.add('hidden');
    panel.innerHTML = '';
    return;
  }
  const nurses = Array.isArray(state.nurses) ? state.nurses : [];
  if (nurses.length === 0) {
    panel.classList.add('hidden');
    return;
  }
  const now = Date.now();
  const enRouteTotal = nurses.reduce((acc, n) => acc + (n.enRouteCount || 0), 0);
  const inProgTotal = nurses.reduce((acc, n) => acc + (n.inProgressCount || 0), 0);

  panel.classList.remove('hidden');
  panel.innerHTML = `
    <div class="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200 shadow-sm space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-xs font-extrabold text-slate-800">
          <span class="w-2 h-2 rounded-full ${enRouteTotal + inProgTotal > 0 ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}"></span>
          <span>Live Nurse Dispatch &amp; Availability</span>
        </div>
        <div class="flex items-center gap-1.5 text-[11px] font-bold">
          ${enRouteTotal > 0 ? `<span class="bg-rose-100 text-rose-900 border border-rose-300 px-2 py-0.5 rounded-full">🔴 ${enRouteTotal} En Route</span>` : ''}
          ${inProgTotal > 0 ? `<span class="bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full">🟠 ${inProgTotal} On-Site</span>` : ''}
          <span class="text-[10px] text-slate-400 font-normal">Auto-updates every 5s</span>
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        ${nurses.map(n => {
          const badge = nurseActivityBadge(n);
          const isFlash = Boolean(state._flashingNurseIds && state._flashingNurseIds[n.id] > now);
          return `
            <div class="p-2.5 rounded-xl border ${badge.cardCls} ${isFlash ? 'vc-row-flash' : ''} flex items-center justify-between gap-2 text-xs">
              <div class="min-w-0">
                <div class="font-bold text-slate-900 truncate">${escHtml(n.name)}</div>
                <div class="text-[11px] font-semibold truncate">${escHtml(badge.panelLabel)}</div>
              </div>
              <span class="px-2 py-0.5 rounded-lg bg-white/80 border border-slate-200/80 text-[10px] font-mono font-bold text-slate-700 flex-shrink-0">
                ${badge.openCount} open
              </span>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderPersonnelCounters() {
  const pendingEl = document.getElementById('statPendingCount');
  const activeEl = document.getElementById('statActiveCount');
  const completedEl = document.getElementById('statCompletedToday');
  const isDoctor = state.currentUser && state.currentUser.role === 'doctor';

  if (pendingEl) {
    // For Doctor: Pending Triage count; For Nurse: Awaiting Doctor Validation count for their assigned patients
    pendingEl.textContent = isDoctor
      ? state.requests.filter(r => r.status === 'pending').length
      : state.requests.filter(r => r.status === 'awaiting_doctor').length;
  }
  if (activeEl) {
    activeEl.textContent = state.requests.filter(r => ['assigned', 'en_route', 'in_progress', 'returned_to_nurse'].includes(r.status)).length;
  }
  if (completedEl) {
    completedEl.textContent = state.requests.filter(r => r.status === 'completed').length;
  }
  renderDoctorNurseDispatchPanel();
}

function filterQueue(filter) {
  state.queueFilter = filter;
  document.querySelectorAll('.queue-tab').forEach(tab => {
    const isMatch = tab.getAttribute('data-filter') === filter;
    tab.className = isMatch
      ? 'queue-tab px-3 py-1.5 rounded-lg bg-ustp-navy text-white transition'
      : 'queue-tab px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 transition';
  });
  renderPersonnelQueueList();
}

function searchQueue(q) {
  state.searchQuery = q.toLowerCase();
  renderPersonnelQueueList();
}

function renderPersonnelQueueList() {
  captureTriageDraftsFromDom();
  const container = document.getElementById('personnelQueueList');
  if (!container) return;

  const isDoctor = state.currentUser && state.currentUser.role === 'doctor';
  const isNurse = state.currentUser && state.currentUser.role === 'personnel';

  // Nurses only see their own assigned patients (never pending or unassigned)
  let list = [...state.requests];
  if (isNurse) {
    list = list.filter(r => r.assignedTo && r.assignedTo.id === state.currentUser.id && r.status !== 'pending');
  }

  if (state.queueFilter === 'pending') list = list.filter(r => r.status === 'pending');
  else if (state.queueFilter === 'active') list = list.filter(r => ['assigned', 'en_route', 'in_progress', 'returned_to_nurse'].includes(r.status));
  else if (state.queueFilter === 'awaiting_doctor') list = list.filter(r => r.status === 'awaiting_doctor');
  else if (state.queueFilter === 'completed') list = list.filter(r => r.status === 'completed');

  if (state.searchQuery) {
    list = list.filter(r =>
      r.studentName.toLowerCase().includes(state.searchQuery) ||
      r.boardingHouse.toLowerCase().includes(state.searchQuery) ||
      (r.studentId && r.studentId.toLowerCase().includes(state.searchQuery))
    );
  }

  if (list.length === 0) {
    container.innerHTML = `
      <div class="bg-white rounded-2xl p-8 border border-slate-200 text-center text-slate-400 text-xs">
        <i data-lucide="inbox" class="w-10 h-10 mx-auto mb-2 text-slate-300"></i>
        <div class="font-bold text-slate-600 text-sm">${isNurse ? 'No assigned patients match this filter' : 'No requests match this filter'}</div>
        <p class="mt-1">${isNurse ? 'You only see patients assigned to you by the Campus Doctor.' : 'All student checkup requests are up to date.'}</p>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  const reassignBanner = (isDoctor && list.some(r => r.needsReassignment)) ? `
    <div class="bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-950 flex items-center gap-2">
      <i data-lucide="alert-triangle" class="w-4 h-4 text-amber-600 flex-shrink-0"></i>
      <span><strong>Attention Doctor:</strong> One or more assigned requests need reassignment because the assigned nurse went off duty.</span>
    </div>
  ` : '';

  const availableNurses = getAvailableNursesList();

  container.innerHTML = reassignBanner + list.map(req => {
    const isUrgent = req.urgency === 'severe';
    const isModerate = req.urgency === 'moderate';
    let urgencyBadge = `<span class="bg-emerald-100 text-emerald-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase">Mild Urgency</span>`;
    if (isUrgent) urgencyBadge = `<span class="bg-rose-100 text-rose-700 border border-rose-300 text-[10px] px-2.5 py-0.5 rounded-full font-black uppercase flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-rose-600 animate-ping"></span> High Priority / Urgent</span>`;
    else if (isModerate) urgencyBadge = `<span class="bg-amber-100 text-amber-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase">Moderate</span>`;

    const clinRec = (state.clinicalRecords || []).find(cr => cr.requestId === req.id);

    // Doctor Return Note Alert Box (if Doctor returned this checkup to the Nurse)
    const returnAlertHtml = (req.status === 'returned_to_nurse' || req.returnNote) ? `
      <div class="bg-rose-50 border border-rose-300 rounded-xl p-3 text-xs text-rose-900 flex items-start gap-2">
        <i data-lucide="rotate-ccw" class="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5"></i>
        <div>
          <span class="font-extrabold">Returned to Nurse by ${escHtml(req.returnedBy || 'Dr. Roberto Santos, MD')}:</span>
          <p class="mt-0.5 font-medium">"${escHtml(req.returnNote || 'Please review and update on-site checkup findings.')}"</p>
        </div>
      </div>
    ` : '';

    // Nurse Checkup Summary Box (shown when Awaiting Doctor Validation)
    const nurseDraftSummaryHtml = (req.status === 'awaiting_doctor' && clinRec) ? `
      <div class="bg-blue-50/70 border border-blue-200 rounded-xl p-3 text-xs text-slate-800 space-y-1">
        <div class="font-extrabold text-blue-950 flex items-center justify-between">
          <span>📋 Nurse On-Site Checkup Findings (Awaiting Doctor Validation)</span>
          <span class="text-[10px] bg-blue-200/80 text-blue-900 px-2 py-0.5 rounded font-bold">Draft Created</span>
        </div>
        <div><strong>Recorded Vitals:</strong> <span class="font-mono">BP: ${escHtml(clinRec.vitals?.bp)} | Temp: ${escHtml(clinRec.vitals?.temp)} | Pulse: ${escHtml(clinRec.vitals?.pulse)} | SpO2: ${escHtml(clinRec.vitals?.spo2)}</span></div>
        <div><strong>Physical Observations:</strong> ${escHtml(clinRec.symptomsObserved)}</div>
        ${clinRec.nurseNotes ? `<div><strong>Nurse Notes:</strong> <em>${escHtml(clinRec.nurseNotes)}</em></div>` : ''}
      </div>
    ` : '';

    // Role-specific action controls
    let actionControlsHtml = '';

    if (isDoctor) {
      if (req.status === 'pending' || req.needsReassignment) {
        const draft = (state._triageDrafts && state._triageDrafts[req.id]) || {};
        const firstEnabled = availableNurses.find(n => !nurseActivityBadge(n).disabled);
        const preferredId = draft.nurseId || (firstEnabled ? firstEnabled.id : '');
        const nurseOpts = availableNurses.map(n => {
          const badge = nurseActivityBadge(n);
          const disabledAttr = badge.disabled ? 'disabled' : '';
          const titleAttr = badge.tooltip ? `title="${escHtml(badge.tooltip)}"` : '';
          const selectedAttr = (preferredId && String(n.id) === String(preferredId) && !badge.disabled) ? 'selected' : '';
          return `<option value="${escHtml(n.id)}" ${disabledAttr} ${selectedAttr} ${titleAttr}>${escHtml(badge.optionText)}</option>`;
        }).join('');
        const fnName = req.needsReassignment ? 'reassignRequestToNurse' : 'assignRequestToNurse';
        const btnLabel = req.needsReassignment ? 'Reassign Nurse' : 'Assign to Campus Nurse';
        const prevAssignedNurse = req.assignedTo ? availableNurses.find(n => n.id === req.assignedTo.id) : null;
        const reassignStatusHtml = req.needsReassignment && prevAssignedNurse
          ? `<div class="w-full text-[11px] font-semibold text-amber-900">Current assignee: ${escHtml(prevAssignedNurse.name)} • ${escHtml(nurseActivityBadge(prevAssignedNurse).panelLabel)}</div>`
          : '';
        actionControlsHtml = `
          <div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full min-w-0">
            ${reassignStatusHtml}
            <select id="assignNurseSelect_${escHtml(req.id)}" class="w-full sm:w-auto sm:max-w-xs min-w-0 px-2.5 py-2 sm:py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800 truncate">
              ${nurseOpts}
            </select>
            <input type="text" id="assignNurseNotes_${escHtml(req.id)}" placeholder="Triage note for nurse (optional)..." class="w-full sm:w-56 min-w-0 px-2.5 py-2 sm:py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
            <button data-fn="${fnName}" data-a1="${escHtml(req.id)}" class="w-full sm:w-auto bg-blue-700 hover:bg-blue-800 text-white font-bold px-3.5 py-2 sm:py-1.5 rounded-lg text-xs flex items-center justify-center gap-1.5 transition shadow-sm flex-shrink-0">
              <i data-lucide="user-check" class="w-3.5 h-3.5 flex-shrink-0"></i>
              <span>${btnLabel}</span>
            </button>
          </div>
        `;
      } else if (req.status === 'awaiting_doctor') {
        actionControlsHtml = `
          <button data-fn="openDoctorValidateModal" data-a1="${escHtml(req.id)}" class="w-full sm:w-auto bg-gradient-to-r from-blue-700 to-indigo-800 hover:from-blue-800 hover:to-indigo-900 text-white font-extrabold px-4 py-2 rounded-xl text-xs flex items-center justify-center gap-1.5 transition shadow-md max-w-full">
            <i data-lucide="pen-tool" class="w-3.5 h-3.5 text-ustp-goldLight flex-shrink-0"></i>
            <span>Review &amp; Validate Checkup (Diagnose &amp; Sign)</span>
          </button>
        `;
      } else if (['assigned', 'en_route', 'in_progress', 'returned_to_nurse'].includes(req.status)) {
        const stepCls = req.status === 'en_route'
          ? 'bg-amber-50 text-amber-900 border-amber-300'
          : (req.status === 'in_progress'
              ? 'bg-blue-50 text-blue-900 border-blue-300'
              : (req.status === 'returned_to_nurse' ? 'bg-rose-50 text-rose-900 border-rose-300' : 'bg-teal-50 text-teal-800 border-teal-200'));
        const stepVerb = req.status === 'en_route'
          ? 'En Route to Boarding House'
          : (req.status === 'in_progress'
              ? 'On-Site Checkup In Progress'
              : (req.status === 'returned_to_nurse' ? 'Returned to Nurse for Revision' : 'Assigned to Nurse'));
        actionControlsHtml = `
          <span class="${stepCls} border px-3 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1.5">
            <span>🩺 ${escHtml(req.assignedTo ? req.assignedTo.name : 'Campus Nurse')} • ${escHtml(stepVerb)}</span>
          </span>
        `;
      } else if (req.status === 'completed') {
        const certRef = resolveCertificateRefForRequest(req);
        actionControlsHtml = certRef
          ? `
            <div class="flex items-center gap-2 flex-wrap">
              <button data-fn="downloadCertificatePdf" data-a1="${escHtml(certRef)}" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs flex items-center gap-1 transition">
                <i data-lucide="download" class="w-3.5 h-3.5"></i>
                <span>Download PDF</span>
              </button>
              <button data-fn="viewCertificate" data-a1="${escHtml(certRef)}" class="bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold px-3 py-1.5 rounded-lg text-xs flex items-center gap-1 transition">
                <i data-lucide="file-badge" class="w-3.5 h-3.5 text-ustp-navy"></i>
                <span>View Signed Certificate</span>
              </button>
            </div>
          `
          : `<span class="text-xs text-slate-400 italic">No certificate linked</span>`;
      }
    } else if (isNurse) {
      // Nurses MUST follow steps in order: Assigned -> En Route -> In Progress -> Record On-Site Checkup
      if (req.status === 'assigned') {
        actionControlsHtml = `
          <button data-fn="updateRequestStatus" data-a1="${escHtml(req.id)}" data-a2="en_route" data-a3="Nurse traveling to boarding house with mobile kit" class="bg-amber-600 hover:bg-amber-700 text-white font-bold px-3.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition shadow-sm">
            <i data-lucide="navigation" class="w-3.5 h-3.5"></i>
            <span>Step 1: Mark En Route</span>
          </button>
        `;
      } else if (req.status === 'en_route') {
        actionControlsHtml = `
          <button data-fn="updateRequestStatus" data-a1="${escHtml(req.id)}" data-a2="in_progress" data-a3="Arrived at boarding house. On-site checkup in progress." class="bg-blue-700 hover:bg-blue-800 text-white font-bold px-3.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition shadow-sm">
            <i data-lucide="door-open" class="w-3.5 h-3.5"></i>
            <span>Step 2: Arrived — Start Checkup (In Progress)</span>
          </button>
        `;
      } else if (req.status === 'in_progress' || req.status === 'returned_to_nurse') {
        actionControlsHtml = `
          <button data-fn="openClinicalModal" data-a1="${escHtml(req.id)}" class="bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-extrabold px-4 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition shadow-sm">
            <i data-lucide="stethoscope" class="w-3.5 h-3.5"></i>
            <span>${req.status === 'returned_to_nurse' ? 'Fix & Resubmit On-Site Checkup' : 'Step 3: Record On-Site Checkup'}</span>
          </button>
        `;
      } else if (req.status === 'awaiting_doctor') {
        actionControlsHtml = `
          <span class="bg-amber-100 text-amber-900 border border-amber-300 px-3 py-1 rounded-lg text-xs font-bold">
            ⏳ Draft Submitted • Awaiting Doctor Validation
          </span>
        `;
      } else if (req.status === 'completed') {
        const certRef = resolveCertificateRefForRequest(req);
        actionControlsHtml = certRef
          ? `
            <button data-fn="viewCertificate" data-a1="${escHtml(certRef)}" class="bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold px-3 py-1.5 rounded-lg text-xs flex items-center gap-1 transition">
              <i data-lucide="file-badge" class="w-3.5 h-3.5 text-ustp-navy"></i>
              <span>View Issued Certificate</span>
            </button>
          `
          : `<span class="text-xs text-slate-400 italic">No certificate linked</span>`;
      }
    }

    const isCardFlashing = Boolean(state._flashingRequestIds && state._flashingRequestIds[req.id] > Date.now());
    const compactStepperHtml = buildCompactDispatchStepperHtml(req);

    return `
      <div id="queueCard_${escHtml(req.id)}" class="bg-white rounded-2xl p-4 sm:p-5 border-2 ${isUrgent ? 'border-rose-300 shadow-md' : 'border-slate-200/90 shadow-sm'} ${isCardFlashing ? 'vc-row-flash' : ''} hover:shadow-md transition space-y-3.5 overflow-hidden">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div class="flex items-center space-x-2 flex-wrap gap-y-1">
            <span class="font-mono font-bold text-xs text-slate-500">${req.id}</span>
            ${urgencyBadge}
            ${!req.hasCompanion ? `<span class="bg-purple-100 text-purple-800 text-[10px] px-2 py-0.5 rounded font-bold">Alone in Dormitory</span>` : ''}
          </div>
          <div class="text-slate-400 text-xs flex items-center gap-1 flex-shrink-0">
            <i data-lucide="clock" class="w-3.5 h-3.5"></i>
            <span>${new Date(req.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • ${new Date(req.createdAt).toLocaleDateString()}</span>
          </div>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <div class="text-slate-400 text-[10px] uppercase font-bold">Patient / Requester</div>
            <div class="font-extrabold text-slate-900 text-sm mt-0.5">${req.studentName}</div>
            <div class="text-slate-500">${req.studentId || 'ID Pending'} • ${req.courseAndYear || 'USTP Student'}</div>
            <div class="mt-1"><a href="tel:${req.phone}" class="text-teal-700 hover:text-teal-900 font-bold inline-flex items-center gap-1"><i data-lucide="phone" class="w-3 h-3"></i> ${req.phone}</a></div>
          </div>
          <div>
            <div class="text-slate-400 text-[10px] uppercase font-bold">Boarding House Destination</div>
            <div class="font-bold text-slate-900 mt-0.5 flex items-start gap-1">
              <i data-lucide="map-pin" class="w-3.5 h-3.5 text-amber-600 mt-0.5 flex-shrink-0"></i>
              <span>${req.boardingHouse}</span>
            </div>
            <div class="text-slate-600 pl-4">${req.address}</div>
            ${req.landmark ? `<div class="text-amber-800 font-medium pl-4 text-[11px]">📍 ${req.landmark}</div>` : ''}
          </div>
          <div>
            <div class="text-slate-400 text-[10px] uppercase font-bold">Symptoms &amp; Clinical Intake</div>
            <div class="font-semibold text-slate-900 mt-0.5">${(req.symptoms || []).join(', ')}</div>
            ${req.temperature ? `<div class="text-rose-600 font-bold mt-0.5">Self-reported Temp: ${req.temperature} °C</div>` : ''}
            <div class="text-slate-500 text-[11px] mt-1 line-clamp-2 italic">"${req.symptomDetails || 'No additional notes'}"</div>
          </div>
        </div>
        ${returnAlertHtml}
        ${nurseDraftSummaryHtml}
        ${compactStepperHtml}
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-slate-100">
          <div class="text-xs min-w-0 flex items-center flex-wrap gap-1.5">
            <span class="text-slate-400 font-medium">Status:</span>
            ${getRequestStatusBadgeHtml(req.status)}
            ${req.assignedTo ? `<span class="text-slate-500 text-[11px]">(${escHtml(req.assignedTo.name)})</span>` : ''}
          </div>
          <div class="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
            ${actionControlsHtml}
          </div>
        </div>
      </div>
    `;
  }).join('');

  restoreTriageDraftsToDom();
  if (window.lucide) window.lucide.createIcons();
}

async function submitDoctorTriageAssignment(requestId, isReassign = false, allowBusy = false) {
  const selectEl = document.getElementById(`assignNurseSelect_${requestId}`);
  const notesEl = document.getElementById(`assignNurseNotes_${requestId}`);
  const nurses = getAvailableNursesList();
  const nurseId = selectEl && selectEl.value ? selectEl.value : (nurses[0] ? nurses[0].id : 'usr_nurse1');
  const notes = notesEl ? notesEl.value.trim() : '';

  const selectedNurse = nurses.find(n => String(n.id) === String(nurseId));
  if (selectedNurse) {
    const badge = nurseActivityBadge(selectedNurse);
    if (badge.key === 'off_duty') {
      showToast(badge.tooltip || `${selectedNurse.name} is currently off duty and cannot be assigned.`, 'error');
      return;
    }
    if (!allowBusy && badge.isBusyDispatch) {
      openConfirmActionModal(
        isReassign ? 'Confirm Busy Nurse Reassignment' : 'Confirm Busy Nurse Assignment',
        `${selectedNurse.name} is currently ${badge.busyStatusText} for another request. Assign this request anyway?`,
        () => submitDoctorTriageAssignment(requestId, isReassign, true)
      );
      return;
    }
  }

  const endpoint = isReassign
    ? `${API_BASE}/requests/${requestId}/reassign`
    : `${API_BASE}/requests/${requestId}/assign`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ nurseId, notes, allowBusy })
    });
    const data = await res.json();
    if (res.status === 409 && data.requiresConfirmBusy && !allowBusy) {
      openConfirmActionModal(
        isReassign ? 'Confirm Busy Nurse Reassignment' : 'Confirm Busy Nurse Assignment',
        `${data.error || 'Selected nurse is currently busy.'} Assign this request anyway?`,
        () => submitDoctorTriageAssignment(requestId, isReassign, true)
      );
      return;
    }
    if (!res.ok) {
      showToast(data.error || (isReassign ? 'Failed to reassign request' : 'Failed to assign request to nurse'), 'error');
      return;
    }
    if (state._triageDrafts) delete state._triageDrafts[requestId];
    if (Array.isArray(data.nurses)) {
      state.nurses = data.nurses;
      trackChangedNurses(state.nurses);
      state._lastNursesSig = JSON.stringify(state.nurses);
    }
    const targetName = (data.assignedTo && data.assignedTo.name) || (selectedNurse && selectedNurse.name) || 'Campus Nurse';
    showToast(
      isReassign ? (data.message || `Request ${requestId} reassigned to ${targetName}!`) : `Assigned request ${requestId} to ${targetName}!`,
      'success'
    );
    await refreshData(true);
  } catch (err) {
    console.error(isReassign ? 'Reassign nurse error:' : 'Assign to nurse error:', err);
    showToast(isReassign ? 'Failed to reassign request.' : 'Failed to assign request to nurse.', 'error');
  }
}

async function assignRequestToNurse(requestId, allowBusy = false) {
  return submitDoctorTriageAssignment(requestId, false, allowBusy);
}

async function reassignRequestToNurse(requestId, allowBusy = false) {
  return submitDoctorTriageAssignment(requestId, true, allowBusy);
}

async function updateRequestStatus(requestId, status, notes = '', assignToSelf = false) {
  try {
    const res = await fetch(`${API_BASE}/requests/${requestId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ status, notes, assignToSelf })
    });
    if (!res.ok) {
      const err = await res.json();
      showToast(err.error || 'Failed to update status', 'error');
      return;
    }
    showToast(`Request status updated to ${status.replace(/_/g, ' ').toUpperCase()}`, 'success');
    await refreshData(true);
  } catch (e) {
    console.error('Status update failed:', e);
  }
}

// =========================================================================
// 4. NURSE ON-SITE CHECKUP MODAL & DOCTOR VALIDATION / SIGNATURE MODAL
// =========================================================================

function openClinicalModal(requestId) {
  const req = state.requests.find(r => r.id === requestId);
  if (!req) return;

  document.getElementById('clinRequestId').value = req.id;
  document.getElementById('clinStudentName').textContent = req.studentName;
  document.getElementById('clinStudentId').textContent = `(ID: ${req.studentId || '2023-XXXX'})`;
  document.getElementById('clinBoardingHouse').textContent = `${req.boardingHouse}, ${req.address}`;

  const returnAlert = document.getElementById('clinDoctorReturnAlert');
  const returnNoteText = document.getElementById('clinDoctorReturnNoteText');
  if (returnAlert && returnNoteText) {
    if (req.returnNote) {
      returnAlert.classList.remove('hidden');
      returnNoteText.textContent = req.returnNote;
    } else {
      returnAlert.classList.add('hidden');
    }
  }

  const existingCr = (state.clinicalRecords || []).find(cr => cr.requestId === req.id);
  if (existingCr) {
    document.getElementById('vitalBp').value = (existingCr.vitals?.bp || '120/80').replace(/\s*mmHg/i, '');
    document.getElementById('vitalTemp').value = (existingCr.vitals?.temp || '38.4').replace(/\s*°C/i, '');
    document.getElementById('vitalPulse').value = (existingCr.vitals?.pulse || '86').replace(/\s*bpm/i, '');
    document.getElementById('vitalResp').value = (existingCr.vitals?.respRate || '19').replace(/\s*cpm/i, '');
    document.getElementById('vitalSpo2').value = (existingCr.vitals?.spo2 || '98').replace(/\s*%/i, '');
    document.getElementById('clinSymptomsObserved').value = existingCr.symptomsObserved || '';
    const notesInput = document.getElementById('clinNurseNotes');
    if (notesInput) notesInput.value = existingCr.nurseNotes || '';
  } else {
    document.getElementById('clinSymptomsObserved').value = `Patient examined in boarding room. Exhibiting ${(req.symptoms || []).join(', ').toLowerCase()}. Vital signs recorded on-site.`;
    const notesInput = document.getElementById('clinNurseNotes');
    if (notesInput) notesInput.value = 'Patient resting in ventilated room. Advised oral hydration while awaiting Campus Doctor validation and prescription.';
  }

  renderRevisionPanelForModal(req, existingCr, 'clin');

  hideErrorMsg('clinicalError');
  document.getElementById('clinicalModal').classList.remove('hidden');
}

function buildTextDiffHtml(oldText, newText) {
  const a = String(oldText || '').trim();
  const b = String(newText || '').trim();
  if (a === b) {
    return '<span class="text-slate-500 italic">No change</span>';
  }
  return `
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <div class="bg-rose-50/80 border border-rose-200 rounded px-2 py-1 text-rose-900 line-through">${escHtml(a || '—')}</div>
      <div class="bg-emerald-50/90 border border-emerald-200 rounded px-2 py-1 text-emerald-900 font-semibold">${escHtml(b || '—')}</div>
    </div>
  `;
}

function renderRevisionPanelForModal(req, latestCr, prefix) {
  const revisions = Array.isArray(req.checkupRevisions) ? req.checkupRevisions : [];
  const panel = document.getElementById(prefix === 'clin' ? 'clinPreviousRevisionPanel' : 'docValRevisionChangesPanel');
  const sel = document.getElementById(prefix === 'clin' ? 'clinRevisionSelect' : 'docValRevisionSelect');
  if (!panel || !sel) return;

  if (revisions.length === 0) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  sel.innerHTML = revisions
    .map((rev, idx) => `<option value="${idx}" ${idx === revisions.length - 1 ? 'selected' : ''}>Rev ${escHtml(String(rev.revision || idx + 1))} (${new Date(rev.returnedAt || rev.submittedAt).toLocaleString()})</option>`)
    .join('');
  updateRevisionDiffDisplay(req, latestCr, prefix, revisions.length - 1);
}

function updateRevisionDiffDisplay(req, latestCr, prefix, revIdx) {
  const revisions = Array.isArray(req.checkupRevisions) ? req.checkupRevisions : [];
  const rev = revisions[revIdx];
  if (!rev) return;

  if (prefix === 'clin') {
    const titleEl = document.getElementById('clinPrevRevTitle');
    const roEl = document.getElementById('clinPrevRevReadOnly');
    if (titleEl) titleEl.textContent = `Previous submission (Rev ${rev.revision || revIdx + 1})`;
    if (roEl) {
      const v = rev.vitals || {};
      roEl.innerHTML = `
        <div><strong>Vitals:</strong> ${escHtml(`BP: ${v.bp || '—'} | Temp: ${v.temp || '—'} | Pulse: ${v.pulse || '—'} | Resp: ${v.respRate || '—'} | SpO2: ${v.spo2 || '—'}`)}</div>
        <div><strong>Observations:</strong> ${escHtml(rev.symptomsObserved || '—')}</div>
        <div><strong>Nurse Notes:</strong> ${escHtml(rev.nurseNotes || '—')}</div>
        <div class="text-rose-700"><strong>Doctor Return Note:</strong> ${escHtml(rev.returnNote || '—')}</div>
      `;
    }
  } else {
    const noteEl = document.getElementById('docValRevisionReturnNote');
    if (noteEl) noteEl.textContent = `Return Note (Rev ${rev.revision || revIdx + 1}): ${rev.returnNote || '—'}`;
  }

  const latestVitals = (latestCr && latestCr.vitals) || {};
  const oldVitals = rev.vitals || {};
  const fields = [
    ['Blood Pressure', oldVitals.bp, latestVitals.bp],
    ['Temperature', oldVitals.temp, latestVitals.temp],
    ['Pulse Rate', oldVitals.pulse, latestVitals.pulse],
    ['Resp. Rate', oldVitals.respRate, latestVitals.respRate],
    ['SpO2', oldVitals.spo2, latestVitals.spo2],
    ['Physical Observations', rev.symptomsObserved, latestCr ? latestCr.symptomsObserved : ''],
    ['Nurse Notes', rev.nurseNotes, latestCr ? latestCr.nurseNotes : '']
  ];

  const bodyEl = document.getElementById(prefix === 'clin' ? 'clinChangesBody' : 'docValChangesBody');
  if (bodyEl) {
    bodyEl.innerHTML = fields.map(([label, oldVal, newVal]) => `
      <div class="bg-white border border-slate-200 rounded-lg p-2">
        <div class="font-bold text-slate-700 mb-1">${escHtml(label)}</div>
        ${buildTextDiffHtml(oldVal, newVal)}
      </div>
    `).join('');
  }
}

function onClinRevisionSelectChange() {
  const reqId = document.getElementById('clinRequestId')?.value;
  const req = state.requests.find(r => r.id === reqId);
  const cr = (state.clinicalRecords || []).find(c => c.requestId === reqId);
  const idx = Number(document.getElementById('clinRevisionSelect')?.value || 0);
  if (req) updateRevisionDiffDisplay(req, cr, 'clin', idx);
}

function onDocValRevisionSelectChange() {
  const reqId = document.getElementById('docValRequestId')?.value;
  const req = state.requests.find(r => r.id === reqId);
  const cr = (state.clinicalRecords || []).find(c => c.requestId === reqId);
  const idx = Number(document.getElementById('docValRevisionSelect')?.value || 0);
  if (req) updateRevisionDiffDisplay(req, cr, 'docVal', idx);
}

function closeClinicalModal() {
  document.getElementById('clinicalModal').classList.add('hidden');
}

async function submitClinicalRecord(e) {
  e.preventDefault();
  const requestId = document.getElementById('clinRequestId').value;

  hideErrorMsg('clinicalError');
  setButtonLoading('btnIssueCert', true);

  // Nurses ONLY submit vital signs, physical observations, and nurse notes (never diagnosis or prescription)
  const payload = {
    vitals: {
      bp: document.getElementById('vitalBp').value,
      temp: document.getElementById('vitalTemp').value,
      pulse: document.getElementById('vitalPulse').value,
      respRate: document.getElementById('vitalResp').value,
      spo2: document.getElementById('vitalSpo2').value
    },
    symptomsObserved: document.getElementById('clinSymptomsObserved').value,
    nurseNotes: document.getElementById('clinNurseNotes') ? document.getElementById('clinNurseNotes').value : ''
  };

  try {
    await delay(APP_LOADING_DELAY_MS);

    const res = await fetch(`${API_BASE}/requests/${requestId}/clinical-record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      showErrorMsg('clinicalError', data.error || 'Failed to submit on-site checkup');
      return;
    }

    closeClinicalModal();
    showToast('Checkup draft saved! Moved to Awaiting Doctor Validation.', 'success');
    await refreshData(true);
  } catch (err) {
    console.error('Submit clinical record error:', err);
    showErrorMsg('clinicalError', 'Server communication error. Please try again.');
  } finally {
    setButtonLoading('btnIssueCert', false);
  }
}

// =========================================================================
// 4B. DOCTOR VALIDATION, SIGNATURE PAD & RETURN-TO-NURSE WORKFLOW
// =========================================================================

const _sigPadState = {};
const _sigDraftState = {
  profileDraft: '',
  profileDirty: false,
  modalDraft: '',
  modalDirty: false
};

function setSigSaveEnabled(btnId, enabled) {
  const btn = document.getElementById(btnId);
  if (btn) btn.disabled = !enabled;
}

function resizeSignatureCanvas(canvas) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0 && (canvas.width !== Math.round(rect.width) || canvas.height !== Math.round(rect.height))) {
    const tmp = document.createElement('canvas');
    tmp.width = canvas.width;
    tmp.height = canvas.height;
    tmp.getContext('2d').drawImage(canvas, 0, 0);
    canvas.width = Math.round(rect.width);
    canvas.height = Math.round(rect.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#101E38';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }
}

function initSignaturePadCanvas(canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  resizeSignatureCanvas(canvas);
  if (_sigPadState[canvasId]?.initialized) return;

  const ctx = canvas.getContext('2d');
  ctx.strokeStyle = '#101E38';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const pad = { initialized: true, drawing: false, hasStrokes: false };
  _sigPadState[canvasId] = pad;

  const getPos = (evt) => {
    const rect = canvas.getBoundingClientRect();
    const clientX = evt.touches ? evt.touches[0].clientX : evt.clientX;
    const clientY = evt.touches ? evt.touches[0].clientY : evt.clientY;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height
    };
  };

  const start = (evt) => {
    evt.preventDefault();
    pad.drawing = true;
    pad.hasStrokes = true;
    const p = getPos(evt);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };

  const move = (evt) => {
    if (!pad.drawing) return;
    evt.preventDefault();
    const p = getPos(evt);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };

  const end = () => {
    if (!pad.drawing) return;
    pad.drawing = false;
    if (!pad.hasStrokes) return;
    const draftUrl = trimSignatureCanvas(canvas);
    if (canvasId === 'profSignatureCanvas') {
      _sigDraftState.profileDraft = draftUrl;
      _sigDraftState.profileDirty = true;
      const preview = document.getElementById('profSavedSignaturePreview');
      if (preview) preview.src = draftUrl;
      document.getElementById('profSigDraftBadge')?.classList.remove('hidden');
      setSigSaveEnabled('btnSaveProfileSig', true);
    } else if (canvasId === 'docValSigCanvas') {
      _sigDraftState.modalDraft = draftUrl;
      _sigDraftState.modalDirty = true;
      const previewImg = document.getElementById('docValSignaturePreview');
      const statusLabel = document.getElementById('docValSigStatusLabel');
      if (previewImg) previewImg.src = draftUrl;
      if (statusLabel) statusLabel.textContent = 'Draft signature ready (click Save to persist)';
      setSigSaveEnabled('btnSaveModalSig', true);
    }
  };

  canvas.addEventListener('mousedown', start);
  canvas.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);
  canvas.addEventListener('touchstart', start, { passive: false });
  canvas.addEventListener('touchmove', move, { passive: false });
  window.addEventListener('touchend', end);
  window.addEventListener('resize', () => resizeSignatureCanvas(canvas));
}

function trimSignatureCanvas(sourceCanvas) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d');
  const imgData = ctx.getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = imgData[i + 3];
      const isInk = a > 15 && (imgData[i] < 245 || imgData[i + 1] < 245 || imgData[i + 2] < 245);
      if (isInk) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return sourceCanvas.toDataURL('image/png');
  const padPx = 8;
  const sx = Math.max(0, minX - padPx);
  const sy = Math.max(0, minY - padPx);
  const sw = Math.min(w - sx, maxX - minX + 1 + padPx * 2);
  const sh = Math.min(h - sy, maxY - minY + 1 + padPx * 2);
  const trimmed = document.createElement('canvas');
  trimmed.width = sw;
  trimmed.height = sh;
  const tctx = trimmed.getContext('2d');
  tctx.fillStyle = '#FFFFFF';
  tctx.fillRect(0, 0, sw, sh);
  tctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return trimmed.toDataURL('image/png');
}

function clearSignatureCanvas(canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (_sigPadState[canvasId]) _sigPadState[canvasId].hasStrokes = false;
  if (canvasId === 'profSignatureCanvas') {
    _sigDraftState.profileDraft = '';
    setSigSaveEnabled('btnSaveProfileSig', false);
  } else if (canvasId === 'docValSigCanvas') {
    _sigDraftState.modalDraft = '';
    setSigSaveEnabled('btnSaveModalSig', false);
  }
}

function cancelProfileSignatureDraft() {
  clearSignatureCanvas('profSignatureCanvas');
  _sigDraftState.profileDraft = '';
  _sigDraftState.profileDirty = false;
  const savedSig = (state.currentUser && state.currentUser.doctorSignature) || '';
  const preview = document.getElementById('profSavedSignaturePreview');
  if (preview) preview.src = savedSig;
  document.getElementById('profSigDraftBadge')?.classList.add('hidden');
  setSigSaveEnabled('btnSaveProfileSig', false);
  showToast('Signature draft cancelled.', 'info');
}

function cancelModalSignatureDraft() {
  clearSignatureCanvas('docValSigCanvas');
  _sigDraftState.modalDraft = '';
  _sigDraftState.modalDirty = false;
  const savedSig = (state.currentUser && state.currentUser.doctorSignature) || '';
  const hiddenInput = document.getElementById('docValSignatureData');
  const previewImg = document.getElementById('docValSignaturePreview');
  const statusLabel = document.getElementById('docValSigStatusLabel');
  if (hiddenInput) hiddenInput.value = savedSig;
  if (previewImg) previewImg.src = savedSig;
  if (statusLabel) statusLabel.textContent = savedSig ? '✓ Saved Profile Signature Applied' : 'No signature applied';
  setSigSaveEnabled('btnSaveModalSig', false);
  showToast('Signature draft cancelled.', 'info');
}

async function saveDrawnProfileSignature() {
  const dataUrl = _sigDraftState.profileDraft;
  if (!dataUrl || !_sigDraftState.profileDirty) {
    showToast('Draw or upload a signature first.', 'warning');
    return;
  }
  const ok = await saveDoctorSignatureToServer(dataUrl);
  if (ok) {
    _sigDraftState.profileDraft = '';
    _sigDraftState.profileDirty = false;
    document.getElementById('profSigDraftBadge')?.classList.add('hidden');
    setSigSaveEnabled('btnSaveProfileSig', false);
  }
}

function handleSignatureFileUpload(event, target = 'profile') {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  if (!['image/png', 'image/jpeg'].includes(file.type)) {
    showToast('Only PNG or JPG signature images are allowed.', 'error');
    event.target.value = '';
    return;
  }
  if (file.size > 500 * 1024) {
    showToast('Signature image must be 500 KB or smaller.', 'error');
    event.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      const off = document.createElement('canvas');
      off.width = Math.min(600, img.width || 320);
      off.height = Math.min(240, img.height || 100);
      const octx = off.getContext('2d');
      octx.fillStyle = '#FFFFFF';
      octx.fillRect(0, 0, off.width, off.height);
      octx.drawImage(img, 0, 0, off.width, off.height);
      const trimmedUrl = trimSignatureCanvas(off);
      if (target === 'modal') {
        _sigDraftState.modalDraft = trimmedUrl;
        _sigDraftState.modalDirty = true;
        const previewImg = document.getElementById('docValSignaturePreview');
        const statusLabel = document.getElementById('docValSigStatusLabel');
        if (previewImg) previewImg.src = trimmedUrl;
        if (statusLabel) statusLabel.textContent = 'Draft signature ready (click Save to persist)';
        setSigSaveEnabled('btnSaveModalSig', true);
      } else {
        _sigDraftState.profileDraft = trimmedUrl;
        _sigDraftState.profileDirty = true;
        const preview = document.getElementById('profSavedSignaturePreview');
        if (preview) preview.src = trimmedUrl;
        document.getElementById('profSigDraftBadge')?.classList.remove('hidden');
        setSigSaveEnabled('btnSaveProfileSig', true);
      }
      showToast('Signature preview ready. Click Save to confirm.', 'info');
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

async function saveDoctorSignatureToServer(dataUrl) {
  try {
    const res = await fetch(`${API_BASE}/doctor/signature`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ doctorSignature: dataUrl })
    });
    if (res.ok) {
      const data = await res.json();
      state.currentUser = data.user;
      localStorage.setItem('vitacall_user', JSON.stringify(state.currentUser));
      const preview = document.getElementById('profSavedSignaturePreview');
      if (preview) preview.src = dataUrl;
      showToast('Signature saved', 'success');
      return true;
    } else {
      const err = await res.json();
      showToast(err.error || 'Could not save signature', 'error');
      return false;
    }
  } catch (err) {
    console.error('Save signature error:', err);
    showToast('Error saving signature', 'error');
    return false;
  }
}

function applySavedDoctorSignatureOneClick() {
  const savedSig = (state.currentUser && state.currentUser.doctorSignature) || '';
  const hiddenInput = document.getElementById('docValSignatureData');
  const previewImg = document.getElementById('docValSignaturePreview');
  const statusLabel = document.getElementById('docValSigStatusLabel');
  if (savedSig) {
    if (hiddenInput) hiddenInput.value = savedSig;
    if (previewImg) previewImg.src = savedSig;
    if (statusLabel) statusLabel.textContent = '✓ Saved Profile Signature Applied (1-Click)';
    _sigDraftState.modalDraft = '';
    _sigDraftState.modalDirty = false;
    setSigSaveEnabled('btnSaveModalSig', false);
    showToast('Saved digital signature applied with 1 click!', 'success');
  } else {
    showToast('Draw your signature on the pad or upload an image first.', 'info');
  }
}

async function useDrawnModalSignature() {
  const dataUrl = _sigDraftState.modalDraft;
  if (!dataUrl || !_sigDraftState.modalDirty) {
    showToast('Draw or upload a signature first.', 'warning');
    return;
  }
  const ok = await saveDoctorSignatureToServer(dataUrl);
  if (!ok) return;
  const hiddenInput = document.getElementById('docValSignatureData');
  const previewImg = document.getElementById('docValSignaturePreview');
  const statusLabel = document.getElementById('docValSigStatusLabel');
  if (hiddenInput) hiddenInput.value = dataUrl;
  if (previewImg) previewImg.src = dataUrl;
  if (statusLabel) statusLabel.textContent = '✓ Signature Saved & Applied';
  _sigDraftState.modalDraft = '';
  _sigDraftState.modalDirty = false;
  setSigSaveEnabled('btnSaveModalSig', false);
}

function openDoctorValidateModal(requestId) {
  const req = state.requests.find(r => r.id === requestId);
  if (!req) return;

  const cr = (state.clinicalRecords || []).find(c => c.requestId === req.id);
  const draftCert = (state.certificates || []).find(c => c.requestId === req.id);

  document.getElementById('docValRequestId').value = req.id;
  document.getElementById('docValStudentName').textContent = req.studentName;
  document.getElementById('docValStudentId').textContent = `(ID: ${req.studentId || '2023-XXXX'})`;
  document.getElementById('docValBoardingHouse').textContent = `${req.boardingHouse}, ${req.address}`;
  document.getElementById('docValExaminerBadge').textContent = `Examined by ${(cr && cr.examinerName) || (req.assignedTo && req.assignedTo.name) || 'Campus Nurse'}`;

  const vitalsStr = cr && cr.vitals
    ? `BP: ${cr.vitals.bp} | Temp: ${cr.vitals.temp} | Pulse: ${cr.vitals.pulse} | Resp: ${cr.vitals.respRate} | SpO2: ${cr.vitals.spo2}`
    : (draftCert && draftCert.vitalSignsSummary) || 'Vitals recorded on-site';
  document.getElementById('docValVitalsSummary').textContent = vitalsStr;
  document.getElementById('docValNurseObservations').textContent = (cr && cr.symptomsObserved) || (draftCert && draftCert.symptomsObserved) || 'Physical checkup completed.';
  document.getElementById('docValNurseNotes').textContent = (cr && cr.nurseNotes) || (draftCert && draftCert.nurseNotes) || 'No additional nurse notes.';

  const hasFever = (req.symptoms || []).some(s => s.toLowerCase().includes('fever'));
  document.getElementById('docValDiagnosis').value = (cr && cr.diagnosis) || (hasFever
    ? 'Acute Upper Respiratory Tract Infection (URTI) with Febrile Episode'
    : 'Acute Viral Gastroenteritis with Mild Dehydration');
  document.getElementById('docValMedication').value = (cr && cr.prescribedMedication) || (hasFever
    ? '1. Paracetamol 500mg tab: 1 tab PO every 4-6 hours for fever > 37.8°C\n2. Cetirizine 10mg tab: 1 tab PO once daily at bedtime for 3 days'
    : '1. Oral Rehydration Salts (ORS): 1 sachet dissolved in 1L clean water\n2. Racecadotril 100mg cap: 1 cap PO 3x daily for acute diarrhea');
  document.getElementById('docValCareRecs').value = 'Strict bed rest and temporary room isolation in boarding house for 3 days. Maintain high fluid intake.';

  const today = new Date().toISOString().split('T')[0];
  const endDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const validDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  document.getElementById('docValExcusedStart').value = today;
  document.getElementById('docValExcusedEnd').value = endDate;
  document.getElementById('docValExcusedDays').value = 3;
  document.getElementById('docValValidUntil').value = validDate;
  document.getElementById('docValRemarks').value = 'Follow up at USTP Campus Health & Wellness Center if symptoms persist after 48 hours.';
  document.getElementById('docValReturnNote').value = '';

  // Auto-apply saved doctor signature with 1-click ready
  const savedSig = (state.currentUser && state.currentUser.doctorSignature) || '';
  const hiddenSig = document.getElementById('docValSignatureData');
  const previewSig = document.getElementById('docValSignaturePreview');
  if (hiddenSig) hiddenSig.value = savedSig;
  if (previewSig) previewSig.src = savedSig;

  const errEl = document.getElementById('doctorValidateError');
  if (errEl) errEl.classList.add('hidden');

  renderRevisionPanelForModal(req, cr, 'docVal');

  document.getElementById('doctorValidateModal').classList.remove('hidden');
  setTimeout(() => initSignaturePadCanvas('docValSigCanvas'), 60);
  if (window.lucide) window.lucide.createIcons();
}

function closeDoctorValidateModal() {
  if (_sigDraftState.modalDirty && !window.confirm('Discard changes? You have an unsaved signature draft.')) {
    return;
  }
  _sigDraftState.modalDraft = '';
  _sigDraftState.modalDirty = false;
  setSigSaveEnabled('btnSaveModalSig', false);
  const modal = document.getElementById('doctorValidateModal');
  if (modal) modal.classList.add('hidden');
}

async function returnCheckupToNurse() {
  const requestId = document.getElementById('docValRequestId').value;
  const note = document.getElementById('docValReturnNote').value.trim();
  const errEl = document.getElementById('doctorValidateError');

  if (!note) {
    if (errEl) {
      errEl.textContent = 'Please enter a note for the nurse explaining what needs to be fixed before returning.';
      errEl.classList.remove('hidden');
    }
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/requests/${requestId}/return-to-nurse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ note })
    });
    const data = await res.json();
    if (!res.ok) {
      if (errEl) {
        errEl.textContent = data.error || 'Failed to return checkup to nurse.';
        errEl.classList.remove('hidden');
      }
      return;
    }

    closeDoctorValidateModal();
    showToast('Checkup returned to nurse with revision notes.', 'warning');
    await refreshData(true);
  } catch (err) {
    console.error('Return to nurse error:', err);
    showToast('Error returning checkup to nurse.', 'error');
  }
}

async function submitDoctorValidation(e) {
  e.preventDefault();
  const requestId = document.getElementById('docValRequestId').value;
  const errEl = document.getElementById('doctorValidateError');
  if (errEl) errEl.classList.add('hidden');

  setButtonLoading('btnDoctorSignAndSend', true);

  // If doctor drew on the modal canvas and hasn't clicked "Use Drawn Pad", check if canvas has strokes
  const canvas = document.getElementById('docValSigCanvas');
  let doctorSignature = document.getElementById('docValSignatureData').value;
  if (_sigPadState['docValSigCanvas'] && _sigPadState['docValSigCanvas'].hasStrokes && canvas) {
    doctorSignature = canvas.toDataURL('image/png');
  }

  const payload = {
    diagnosis: document.getElementById('docValDiagnosis').value.trim(),
    prescribedMedication: document.getElementById('docValMedication').value.trim(),
    careRecommendations: document.getElementById('docValCareRecs').value.trim(),
    excusedDuration: {
      isExcused: document.getElementById('docValIsExcused').checked,
      startDate: document.getElementById('docValExcusedStart').value,
      endDate: document.getElementById('docValExcusedEnd').value,
      daysCount: Number(document.getElementById('docValExcusedDays').value) || 3
    },
    validUntil: document.getElementById('docValValidUntil').value,
    remarks: document.getElementById('docValRemarks').value.trim(),
    doctorSignature
  };

  try {
    await delay(APP_LOADING_DELAY_MS);

    const res = await fetch(`${API_BASE}/requests/${requestId}/doctor-validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      if (errEl) {
        errEl.textContent = data.error || 'Failed to validate and sign certificate.';
        errEl.classList.remove('hidden');
      }
      return;
    }

    closeDoctorValidateModal();
    showToast('Official Medical Certificate signed, sealed & sent to student!', 'success');
    if (window.confetti) window.confetti({ particleCount: 70, spread: 60, origin: { y: 0.6 } });

    await refreshData(true);
    if (data.certificate) displayCertificateDocument(data.certificate);
  } catch (err) {
    console.error('Doctor validate error:', err);
    if (errEl) {
      errEl.textContent = 'Server communication error. Please try again.';
      errEl.classList.remove('hidden');
    }
  } finally {
    setButtonLoading('btnDoctorSignAndSend', false);
  }
}

async function revokeAdminCertificate(certId) {
  openConfirmActionModal(
    'Revoke Official Medical Certificate',
    `Are you sure you want to revoke certificate ${certId}? Once revoked, public QR verification will flag it as revoked.`,
    async () => {
      try {
        const res = await fetch(`${API_BASE}/admin/certificates/${encodeURIComponent(certId)}/revoke`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
          body: JSON.stringify({ reason: 'Revoked by Clinic Director via Admin Console.' })
        });
        const data = await res.json();
        if (!res.ok) {
          showToast(data.error || 'Failed to revoke certificate', 'error');
          return;
        }
        showToast(data.message || 'Certificate revoked.', 'warning');
        await refreshData(true);
        if (state.adminSection === 'data') renderAdminDataSection();
      } catch (err) {
        showToast('Failed to revoke certificate.', 'error');
      }
    }
  );
}

// =========================================================================
// 5. VIEW, PRINT & DOWNLOAD PDF OF OFFICIAL CERTIFICATE
// =========================================================================

let _activeCertificateRecord = null;

async function fetchCertificateRecord(certIdOrCode) {
  if (!certIdOrCode || !String(certIdOrCode).trim()) {
    throw new Error('No certificate ID or verification code was provided.');
  }
  const ref = String(certIdOrCode).trim();
  const headers = state.token ? { 'Authorization': `Bearer ${state.token}` } : {};
  const res = await fetch(`${API_BASE}/certificates/${encodeURIComponent(ref)}`, { headers });
  const rawBody = await res.text();
  let parsed = null;
  try {
    parsed = rawBody ? JSON.parse(rawBody) : null;
  } catch (_) {}

  if (!res.ok) {
    console.error('Certificate fetch failed:', { status: res.status, ref, body: rawBody });
    const msg = (parsed && parsed.error) || `Unable to load medical certificate (HTTP ${res.status}).`;
    throw new Error(msg);
  }
  if (!parsed || typeof parsed !== 'object') {
    console.error('Certificate fetch returned invalid payload:', { status: res.status, ref, body: rawBody });
    throw new Error('Server returned an invalid certificate response.');
  }
  return parsed;
}

function populateCertificateDOM(cert) {
  _activeCertificateRecord = cert;
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  setText('certDocCode', cert.verificationCode || cert.id || 'N/A');
  const issuedDateStr = cert.issuedAt
    ? new Date(cert.issuedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
    : 'N/A';
  setText('certDocDate', issuedDateStr);
  setText('certDocStudentName', cert.studentName || 'N/A');
  setText('certDocStudentId', cert.studentId || 'N/A');
  setText('certDocCourse', cert.courseAndYear || 'N/A');
  setText('certDocAddress', cert.boardingHouse || 'N/A');
  setText('certDocExamDate', issuedDateStr);
  setText('certDocDiagnosis', cert.diagnosis || 'N/A');
  setText('certDocVitals', cert.vitalSignsSummary || 'Vitals recorded in clinical chart');
  const rxParts = [cert.prescribedMedication, cert.recommendations].filter(Boolean);
  setText('certDocRecommendations', rxParts.length ? rxParts.join(' — ') : 'Bed rest and prescribed hydration.');

  const excusedEl = document.getElementById('certDocExcused');
  if (excusedEl) {
    excusedEl.innerHTML = `Patient is recommended to be excused from academic classes and laboratory sessions from <strong>${escHtml(cert.excusedDates || 'As prescribed by Campus Physician')}</strong>.`;
  }

  setText('certDocNurseSig', cert.issuerName || 'Attending Campus Nurse');
  setText('certDocIssuerName', cert.issuerName || 'Attending Campus Nurse');
  setText('certDocIssuerLicense', cert.issuerLicense || 'PRC License Verified');
  setText('certDocApproverName', cert.approvedBy || cert.signedBy || 'Dr. Roberto Santos, MD');
  setText('certDocApproverLicense', cert.approverLicense || 'PRC MD-0054321');
  setText('certDocHash', cert.integrityHash ? `${cert.integrityHash.substring(0, 16)}...` : 'Verified');

  const docSigImg = document.getElementById('certDocDoctorSigImg');
  const docSigText = document.getElementById('certDocDoctorSigText');
  if (docSigImg && docSigText) {
    if (cert.doctorSignature) {
      docSigImg.src = cert.doctorSignature;
      docSigImg.classList.remove('hidden');
      docSigText.classList.add('hidden');
    } else {
      docSigImg.removeAttribute('src');
      docSigImg.classList.add('hidden');
      docSigText.textContent = cert.approvedBy || cert.signedBy || 'Dr. Roberto Santos, MD';
      docSigText.classList.remove('hidden');
    }
  }

  const qrImg = document.getElementById('certDocQrCode');
  if (qrImg) {
    if (cert.qrCodeDataUrl) {
      qrImg.src = cert.qrCodeDataUrl;
      qrImg.classList.remove('hidden');
    } else {
      qrImg.removeAttribute('src');
      qrImg.classList.add('hidden');
    }
  }
}

async function viewCertificate(certIdOrCode) {
  try {
    state._prevView = state.activeView;
    const cert = await fetchCertificateRecord(certIdOrCode);
    displayCertificateDocument(cert);
  } catch (err) {
    console.error('Error opening certificate:', err);
    showToast(err.message || 'Unable to load medical certificate.', 'error');
  }
}

function displayCertificateDocument(cert) {
  populateCertificateDOM(cert);
  document.getElementById('certificateModal').classList.remove('hidden');

  setTimeout(() => {
    const closeBtn = document.getElementById('certCloseBtn');
    if (closeBtn) closeBtn.focus();
  }, 100);
}

function closeCertificateModal() {
  document.getElementById('certificateModal').classList.add('hidden');
}

function printCertificate() {
  document.body.classList.remove('printing-report');
  window.print();
}

function loadCertImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    if (/^https?:\/\//i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    const timer = setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

function drawDeterministicQrPattern(ctx, x, y, size, seedStr) {
  const cells = 21;
  const cellSize = size / cells;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = '#101E38';

  const drawFinder = (r0, c0) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const isInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        if (isBorder || isInner) {
          ctx.fillRect(x + (c0 + c) * cellSize, y + (r0 + r) * cellSize, Math.ceil(cellSize), Math.ceil(cellSize));
        }
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, cells - 7);
  drawFinder(cells - 7, 0);

  let hash = 2166136261;
  const s = String(seedStr || '');
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      const inFinder = (r < 8 && c < 8) || (r < 8 && c >= cells - 8) || (r >= cells - 8 && c < 8);
      if (inFinder) continue;
      hash ^= (r * 31 + c * 17) & 0xff;
      hash = Math.imul(hash, 16777619);
      if ((Math.abs(hash) % 10) < 5) {
        ctx.fillRect(x + c * cellSize, y + r * cellSize, Math.ceil(cellSize), Math.ceil(cellSize));
      }
    }
  }
}

async function renderCertificateToCanvas(cert) {
  if (!cert || !String(cert.studentName || '').trim() || !String(cert.verificationCode || cert.id || '').trim()) {
    throw new Error('Certificate is missing required student name or verification code.');
  }
  const W = 1240;
  const H = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Load SVG emblems, QR code & doctor signature image if available
  const [ustpLogo, clinicSeal, qrImg, docSigImg] = await Promise.all([
    loadCertImage('/assets/ustp-logo.svg'),
    loadCertImage('/assets/clinic-seal.svg'),
    loadCertImage(cert.qrCodeDataUrl || ''),
    loadCertImage(cert.doctorSignature || '')
  ]);

  // 1. White Page Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // 2. Outer Double Border (USTP Navy + Gold Inner Trim)
  ctx.strokeStyle = '#101E38';
  ctx.lineWidth = 6;
  ctx.strokeRect(48, 48, W - 96, H - 96);

  ctx.strokeStyle = '#EAA100';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(60, 60, W - 120, H - 120);

  // 3. Faint Watermark Seal in Center
  if (clinicSeal) {
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.drawImage(clinicSeal, (W - 560) / 2, (H - 560) / 2 + 40, 560, 560);
    ctx.restore();
  }

  // 4. Official Header Logos & Text
  if (ustpLogo) {
    ctx.drawImage(ustpLogo, 100, 96, 95, 95);
  }
  if (clinicSeal) {
    ctx.drawImage(clinicSeal, W - 195, 96, 95, 95);
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#475569';
  ctx.font = 'bold 17px "Segoe UI", Arial, sans-serif';
  ctx.fillText('REPUBLIC OF THE PHILIPPINES', W / 2, 114);

  ctx.fillStyle = '#101E38';
  ctx.font = '900 22px Georgia, "Times New Roman", serif';
  ctx.fillText('UNIVERSITY OF SCIENCE AND TECHNOLOGY OF SOUTHERN PHILIPPINES', W / 2, 144);

  ctx.fillStyle = '#C28200';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText('VILLANUEVA CAMPUS', W / 2, 172);

  ctx.fillStyle = '#334155';
  ctx.font = '600 18px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Health & Wellness Center  •  Off-Site Medical Response', W / 2, 198);

  // Title Block
  ctx.fillStyle = '#0F172A';
  ctx.font = '900 38px Georgia, "Times New Roman", serif';
  ctx.fillText('MEDICAL CERTIFICATE', W / 2, 260);

  const code = String(cert.verificationCode || cert.id).trim();
  const issuedDate = new Date(cert.issuedAt || Date.now()).toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric'
  });

  ctx.fillStyle = '#475569';
  ctx.font = 'bold 19px "Courier New", Consolas, monospace';
  ctx.fillText(`Verification ID: ${code}   •   Date Issued: ${issuedDate}`, W / 2, 294);

  // Header Divider Line
  ctx.strokeStyle = '#101E38';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(96, 322);
  ctx.lineTo(W - 96, 322);
  ctx.stroke();

  // 5. Body Content
  ctx.textAlign = 'left';
  const leftX = 104;
  const contentW = W - 208;
  let y = 376;

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 20px Georgia, "Times New Roman", serif';
  ctx.fillText('TO WHOM IT MAY CONCERN:', leftX, y);
  y += 44;

  const studentName = String(cert.studentName).trim();
  const studentId = cert.studentId || 'N/A';
  const course = cert.courseAndYear || 'N/A';
  const address = cert.boardingHouse || 'N/A';

  const bodyParagraph = `This is to certify that ${studentName}, bearing Student Identification Number ${studentId}, enrolled in ${course}, residing at ${address}, was physically examined by the USTP Health & Wellness Off-Site Medical Team on ${issuedDate} at the said off-campus residence.`;

  ctx.fillStyle = '#1E293B';
  ctx.font = '22px "Segoe UI", Arial, sans-serif';
  const bodyLines = wrapCanvasText(ctx, bodyParagraph, contentW);
  for (const line of bodyLines) {
    ctx.fillText(line, leftX, y);
    y += 34;
  }

  y += 22;

  // 6. Clinical Examination Findings Box
  const diagnosisLines = wrapCanvasText(ctx, cert.diagnosis || 'N/A', contentW - 260);
  const vitalsLines = wrapCanvasText(ctx, cert.vitalSignsSummary || 'Vitals recorded in clinical chart', contentW - 260);
  const rxLines = wrapCanvasText(ctx, cert.recommendations || 'Bed rest and prescribed hydration.', contentW - 260);

  const boxPadding = 28;
  const lineStep = 30;
  const findingsBoxH = boxPadding * 2
    + (diagnosisLines.length * lineStep)
    + (vitalsLines.length * lineStep)
    + (rxLines.length * lineStep)
    + 36;

  drawRoundedRect(ctx, leftX, y, contentW, findingsBoxH, 18);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.stroke();

  let fy = y + boxPadding + 20;
  const labelX = leftX + 26;
  const valX = leftX + 250;

  // Row 1: Clinical Diagnosis
  ctx.fillStyle = '#334155';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Clinical Diagnosis:', labelX, fy);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 21px "Segoe UI", Arial, sans-serif';
  for (const line of diagnosisLines) {
    ctx.fillText(line, valX, fy);
    fy += lineStep;
  }
  fy += 12;

  // Row 2: Examined Vitals
  ctx.fillStyle = '#334155';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Examined Vitals:', labelX, fy);
  ctx.fillStyle = '#1E293B';
  ctx.font = '20px "Courier New", Consolas, monospace';
  for (const line of vitalsLines) {
    ctx.fillText(line, valX, fy);
    fy += lineStep;
  }
  fy += 12;

  // Row 3: Medical Care & Rx
  ctx.fillStyle = '#334155';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Medical Care & Rx:', labelX, fy);
  ctx.fillStyle = '#1E293B';
  ctx.font = '20px "Segoe UI", Arial, sans-serif';
  for (const line of rxLines) {
    ctx.fillText(line, valX, fy);
    fy += lineStep;
  }

  y += findingsBoxH + 30;

  // 7. Academic Absence Recommendation Box (Amber Callout)
  const excuseText = `Patient is recommended to be excused from academic classes and laboratory sessions from ${cert.excusedDates || 'As prescribed by Campus Physician'}.`;
  ctx.font = '20px "Segoe UI", Arial, sans-serif';
  const excuseLines = wrapCanvasText(ctx, excuseText, contentW - 56);
  const excuseBoxH = 68 + excuseLines.length * 30;

  drawRoundedRect(ctx, leftX, y, contentW, excuseBoxH, 14);
  ctx.fillStyle = '#FFFBEB';
  ctx.fill();
  ctx.strokeStyle = '#FCD34D';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Left amber accent stripe
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(leftX, y + 6, 8, excuseBoxH - 12);

  let ey = y + 34;
  ctx.fillStyle = '#78350F';
  ctx.font = 'bold 21px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Academic Absence Recommendation:', leftX + 26, ey);
  ey += 32;

  ctx.fillStyle = '#92400E';
  ctx.font = '600 20px "Segoe UI", Arial, sans-serif';
  for (const line of excuseLines) {
    ctx.fillText(line, leftX + 26, ey);
    ey += 30;
  }

  y += excuseBoxH + 34;

  // 8. Official Note
  const noteText = 'This certificate is officially issued upon physical off-site examination to justify student medical absence pursuant to USTP Student Affairs & Health Services Guidelines.';
  ctx.fillStyle = '#475569';
  ctx.font = 'italic 19px "Segoe UI", Arial, sans-serif';
  for (const line of wrapCanvasText(ctx, noteText, contentW)) {
    ctx.fillText(line, leftX, y);
    y += 28;
  }

  // 9. Signatures & Verification QR Section (Anchored near bottom)
  const footerTopY = Math.max(y + 30, 1340);

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(leftX, footerTopY);
  ctx.lineTo(W - leftX, footerTopY);
  ctx.stroke();

  const qrBoxX = leftX;
  const qrBoxY = footerTopY + 28;
  const qrBoxSize = 148;

  drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 12);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  if (qrImg) {
    ctx.drawImage(qrImg, qrBoxX + 10, qrBoxY + 10, qrBoxSize - 20, qrBoxSize - 20);
  } else {
    drawDeterministicQrPattern(ctx, qrBoxX + 12, qrBoxY + 12, qrBoxSize - 24, code);
  }

  const stampX = qrBoxX + qrBoxSize + 22;
  let stampY = qrBoxY + 34;
  ctx.fillStyle = '#047857';
  ctx.font = 'bold 19px "Courier New", Consolas, monospace';
  ctx.fillText('VERIFIED AUTHENTIC', stampX, stampY);
  stampY += 28;

  ctx.fillStyle = '#475569';
  ctx.font = '18px "Courier New", Consolas, monospace';
  ctx.fillText('Digital Clinic Seal', stampX, stampY);
  stampY += 26;

  ctx.fillStyle = '#101E38';
  ctx.font = 'bold 19px "Courier New", Consolas, monospace';
  ctx.fillText('USTP Villanueva', stampX, stampY);
  stampY += 26;

  const shortHash = cert.integrityHash ? `${cert.integrityHash.substring(0, 18)}...` : 'Verified';
  ctx.fillStyle = '#64748B';
  ctx.font = '16px "Courier New", Consolas, monospace';
  ctx.fillText(`Hash: ${shortHash}`, stampX, stampY);

  // Signatures on Right
  const issuerName = cert.issuerName || 'Nurse Sarah Alcantara, RN';
  const issuerLicense = cert.issuerLicense || 'PRC RN-0982341';

  const sig1CenterX = W - 430;
  const sig2CenterX = W - 185;
  const sigBaseY = qrBoxY + 70;

  ctx.textAlign = 'center';

  // Examining Nurse Signature
  ctx.fillStyle = '#334155';
  ctx.font = 'italic 22px Georgia, "Times New Roman", serif';
  ctx.fillText(issuerName, sig1CenterX, sigBaseY - 12);

  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(sig1CenterX - 105, sigBaseY);
  ctx.lineTo(sig1CenterX + 105, sigBaseY);
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 19px "Segoe UI", Arial, sans-serif';
  ctx.fillText(issuerName, sig1CenterX, sigBaseY + 26);

  ctx.fillStyle = '#475569';
  ctx.font = '17px "Segoe UI", Arial, sans-serif';
  ctx.fillText(issuerLicense, sig1CenterX, sigBaseY + 48);

  ctx.fillStyle = '#64748B';
  ctx.font = '15px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Attending Campus Nurse', sig1CenterX, sigBaseY + 68);

  // Campus Medical Officer Signature
  const docSigImgObj = docSigImg || (cert.doctorSignature ? await loadCertImage(cert.doctorSignature) : null);
  if (docSigImgObj) {
    const maxSigW = 180;
    const maxSigH = 70;
    const scale = Math.min(maxSigW / (docSigImgObj.width || maxSigW), maxSigH / (docSigImgObj.height || maxSigH), 1);
    const drawW = Math.round((docSigImgObj.width || maxSigW) * scale);
    const drawH = Math.round((docSigImgObj.height || maxSigH) * scale);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(sig2CenterX - drawW / 2 - 4, sigBaseY - drawH - 6, drawW + 8, drawH + 4);
    ctx.drawImage(docSigImgObj, sig2CenterX - drawW / 2, sigBaseY - drawH - 4, drawW, drawH);
  } else {
    ctx.fillStyle = '#334155';
    ctx.font = 'italic 22px Georgia, "Times New Roman", serif';
    ctx.fillText('Dr. R. Santos, MD', sig2CenterX, sigBaseY - 12);
  }

  ctx.beginPath();
  ctx.moveTo(sig2CenterX - 95, sigBaseY);
  ctx.lineTo(sig2CenterX + 95, sigBaseY);
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 19px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Dr. Roberto Santos, MD', sig2CenterX, sigBaseY + 26);

  ctx.fillStyle = '#475569';
  ctx.font = '17px "Segoe UI", Arial, sans-serif';
  ctx.fillText('PRC MD-0054321', sig2CenterX, sigBaseY + 48);

  ctx.fillStyle = '#64748B';
  ctx.font = '15px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Campus Medical Officer', sig2CenterX, sigBaseY + 68);

  // 10. Watermark Footer Bar
  const bottomLineY = H - 120;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftX, bottomLineY);
  ctx.lineTo(W - leftX, bottomLineY);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 15px "Courier New", Consolas, monospace';
  ctx.fillText(
    'USTP-VILLANUEVA HEALTH & WELLNESS • SECURE DIGITAL HEALTH CERTIFICATE SYSTEM • ISSUED VIA VITACALL',
    W / 2,
    bottomLineY + 30
  );

  return canvas;
}

function buildPdfBlobFromJpegCanvas(canvas) {
  const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
  const base64 = dataUrl.split(',')[1];
  const binaryStr = atob(base64);
  const jpegBytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    jpegBytes[i] = binaryStr.charCodeAt(i);
  }

  const pageW = 595.28;
  const pageH = 841.89;
  const imgW = canvas.width;
  const imgH = canvas.height;

  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let byteLength = 0;

  const pushStr = (str) => {
    const bytes = encoder.encode(str);
    chunks.push(bytes);
    byteLength += bytes.length;
  };
  const pushBytes = (bytes) => {
    chunks.push(bytes);
    byteLength += bytes.length;
  };
  const markObj = () => {
    offsets.push(byteLength);
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // 1: Catalog
  markObj();
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  markObj();
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // 3: Page (A4)
  markObj();
  pushStr(`3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`);

  // 4: Image XObject (/DCTDecode JPEG)
  markObj();
  pushStr(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  // 5: Page Content Stream
  const contentStream = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`;
  markObj();
  pushStr(`5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

  const xrefOffset = byteLength;
  const totalObjs = offsets.length;
  let xref = `xref\n0 ${totalObjs}\n0000000000 65535 f \n`;
  for (let i = 1; i < totalObjs; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  pushStr(xref);

  return new Blob(chunks, { type: 'application/pdf' });
}

async function waitForImagesInElement(rootEl) {
  if (!rootEl) return;
  const imgs = [...rootEl.querySelectorAll('img')].filter(img => {
    const src = img.getAttribute('src');
    return src && src.trim() !== '' && !img.classList.contains('hidden');
  });
  await Promise.all(imgs.map(img => new Promise((resolve) => {
    const finish = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(resolve);
      } else {
        resolve();
      }
    };
    if (img.complete && img.naturalWidth > 0) {
      finish();
      return;
    }
    const timer = setTimeout(resolve, 4000);
    img.addEventListener('load', () => { clearTimeout(timer); finish(); }, { once: true });
    img.addEventListener('error', () => { clearTimeout(timer); resolve(); }, { once: true });
  })));
}

async function downloadCertificatePdf(certIdOrCode) {
  let offscreenHost = null;
  try {
    if (!certIdOrCode || !String(certIdOrCode).trim()) {
      showToast('No certificate is linked to this request yet.', 'error');
      return;
    }
    showToast('Generating complete PDF certificate...', 'info');
    const cert = await fetchCertificateRecord(certIdOrCode);
    const rawCode = String((cert && (cert.verificationCode || cert.id)) || '').trim();
    const rawStudentName = String((cert && cert.studentName) || '').trim();
    if (!rawCode || !rawStudentName) {
      showToast('Cannot generate PDF: certificate is missing student name or verification code.', 'error');
      return;
    }

    populateCertificateDOM(cert);

    const code = rawCode.replace(/[^a-zA-Z0-9_-]/g, '-');
    const studentSlug = rawStudentName.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Certificate';
    const fileName = `USTP-Medical-Certificate-${code}-${studentSlug}.pdf`;

    const sourceEl = document.getElementById('certPaper') || document.getElementById('certPrintableArea');

    if (window.html2pdf && sourceEl) {
      offscreenHost = document.createElement('div');
      offscreenHost.setAttribute('aria-hidden', 'true');
      offscreenHost.style.position = 'fixed';
      offscreenHost.style.left = '0';
      offscreenHost.style.top = '0';
      offscreenHost.style.width = '750px';
      offscreenHost.style.background = '#ffffff';
      offscreenHost.style.zIndex = '-1';
      offscreenHost.style.pointerEvents = 'none';

      const clone = sourceEl.cloneNode(true);
      clone.removeAttribute('id');
      clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      clone.querySelectorAll('.no-print, button').forEach(el => el.remove());

      clone.classList.remove('hidden', 'rounded-b-2xl', 'shadow-2xl', 'border-4', 'border-double', 'overflow-hidden');
      clone.style.width = '750px';
      clone.style.maxWidth = '750px';
      clone.style.margin = '0';
      clone.style.border = 'none';
      clone.style.borderRadius = '0';
      clone.style.boxShadow = 'none';
      clone.style.maxHeight = 'none';
      clone.style.overflow = 'visible';

      const scaleWrapper = document.createElement('div');
      scaleWrapper.style.width = '750px';
      scaleWrapper.style.background = '#ffffff';
      scaleWrapper.style.margin = '0';
      scaleWrapper.style.padding = '0';
      scaleWrapper.appendChild(clone);

      offscreenHost.appendChild(scaleWrapper);
      document.body.appendChild(offscreenHost);

      await waitForImagesInElement(clone);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

      // Fit cleanly onto a single A4 portrait page (198mm x 285mm printable area => ~1045px at 750px width)
      const measuredHeight = clone.scrollHeight || clone.getBoundingClientRect().height || 0;
      const maxSinglePagePx = 1045;
      if (measuredHeight > maxSinglePagePx) {
        const fitScale = Math.max(0.5, maxSinglePagePx / measuredHeight);
        const scaledH = Math.floor(measuredHeight * fitScale);
        scaleWrapper.style.width = '750px';
        scaleWrapper.style.height = `${scaledH}px`;
        scaleWrapper.style.overflow = 'hidden';
        clone.style.transformOrigin = 'top center';
        clone.style.transform = `scale(${fitScale})`;
      }

      await window.html2pdf().set({
        margin: 6,
        filename: fileName,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          x: 0,
          y: 0,
          scrollX: 0,
          scrollY: 0,
          windowWidth: 750
        },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
      }).from(scaleWrapper).save();

      showToast(`Downloaded ${fileName}`, 'success');
      return;
    }

    const canvas = await renderCertificateToCanvas(cert);
    const pdfBlob = buildPdfBlobFromJpegCanvas(canvas);

    const url = URL.createObjectURL(pdfBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 400);

    showToast(`Downloaded ${fileName}`, 'success');
  } catch (err) {
    console.error('Error downloading certificate PDF:', err);
    showToast(err.message || 'Failed to download certificate PDF.', 'error');
  } finally {
    if (offscreenHost && offscreenHost.parentNode) {
      offscreenHost.parentNode.removeChild(offscreenHost);
    }
  }
}

async function downloadCurrentCertificatePdf() {
  const code = _activeCertificateRecord && (_activeCertificateRecord.verificationCode || _activeCertificateRecord.id)
    ? String(_activeCertificateRecord.verificationCode || _activeCertificateRecord.id).trim()
    : '';
  if (!code) {
    showToast('No certificate loaded to download.', 'error');
    return;
  }
  await downloadCertificatePdf(code);
}

// =========================================================================
// 6. COMPREHENSIVE ADMIN DASHBOARD & SYSTEM MANAGEMENT (SECTIONS 1 - 8)
// =========================================================================

function switchAdminSection(sectionName) {
  state.adminSection = sectionName;

  document.querySelectorAll('.admin-nav-item').forEach(btn => {
    const target = btn.getAttribute('data-admin-nav');
    btn.classList.toggle('active', target === sectionName);
  });

  const sections = {
    overview: 'adminSectionOverview',
    users: 'adminSectionUsers',
    verifications: 'adminSectionVerifications',
    logs: 'adminSectionLogs',
    reports: 'adminSectionReports',
    security: 'adminSectionSecurity',
    data: 'adminSectionData',
    announcements: 'adminSectionAnnouncements',
    settings: 'adminSectionSettings'
  };

  Object.entries(sections).forEach(([key, domId]) => {
    const el = document.getElementById(domId);
    if (el) {
      const isMatch = key === sectionName;
      el.classList.toggle('hidden', !isMatch);
      if (isMatch) triggerSmoothEntrance(el);
    }
  });

  if (sectionName === 'overview') {
    renderAdminOverviewSection();
    renderAdminResetTickets();
  } else if (sectionName === 'users') {
    renderAdminResetTickets();
    renderAdminUsersTable();
  }
  else if (sectionName === 'verifications') loadAdminVerifications();
  else if (sectionName === 'logs') renderAdminAuditLogsTable();
  else if (sectionName === 'reports') generateAdminReport(false);
  else if (sectionName === 'security') renderAdminSecuritySection();
  else if (sectionName === 'data') renderAdminDataSection();
  else if (sectionName === 'announcements') renderAdminAnnouncementsSection();
  else if (sectionName === 'settings') renderAdminSettingsSection();

  updateSidebarNavHighlight();
  updateMobileNavHighlight();
  syncUrlHashForCurrentState();

  if (window.lucide) window.lucide.createIcons();
}

async function loadAdminVerifications() {
  if (!state.currentUser || state.currentUser.role !== 'admin') return;
  try {
    const res = await fetch(`${API_BASE}/admin/verifications`, {
      headers: { 'Authorization': `Bearer ${state.token}` }
    });
    if (res.ok) {
      state.adminVerifications = await res.json();
      updateAdminSidebarBadges();
    }
  } catch (err) {
    console.error('Failed to load COR verifications:', err);
  }
  renderAdminVerificationsSection();
}

function renderAdminVerificationsSection() {
  const listEl = document.getElementById('adminVerificationsList');
  if (!listEl) return;
  const rows = Array.isArray(state.adminVerifications) ? state.adminVerifications : [];
  if (rows.length === 0) {
    listEl.innerHTML = `<div class="p-6 text-center rounded-xl bg-slate-50 border border-slate-200 text-slate-500">No pending student COR submissions awaiting review.</div>`;
    return;
  }
  listEl.innerHTML = rows.map(v => {
    const uploadedStr = v.corUploadedAt ? new Date(v.corUploadedAt).toLocaleString() : 'N/A';
    return `
      <div class="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="space-y-1 min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-extrabold text-slate-900 text-sm">${escHtml(v.name || 'Student')}</span>
            <span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold uppercase">${escHtml(v.verificationStatus || 'pending')}</span>
            <span class="font-mono text-[11px] text-slate-500">ID: ${escHtml(v.studentId || 'N/A')}</span>
          </div>
          <div class="text-xs text-slate-600">${escHtml(v.courseAndYear || 'N/A')} • ${escHtml(v.boardingHouse || 'N/A')}</div>
          <div class="text-[11px] text-slate-500">Submitted: <span class="font-mono">${escHtml(uploadedStr)}</span> • Format: <span class="font-mono uppercase">${escHtml((v.corFileType || '').replace('application/', '').replace('image/', ''))}</span></div>
        </div>
        <button type="button" data-fn="openAdminCorReviewModal" data-a1="${escHtml(v.userId)}"
          class="px-4 py-2 rounded-xl bg-ustp-navy hover:bg-ustp-navyLight text-white font-bold text-xs shadow-sm transition flex items-center gap-1.5 flex-shrink-0 self-start sm:self-center">
          <i data-lucide="eye" class="w-4 h-4 text-ustp-goldLight"></i>
          <span>Review COR</span>
        </button>
      </div>
    `;
  }).join('');
  if (window.lucide) window.lucide.createIcons();
}

async function openAdminCorReviewModal(userId) {
  const modal = document.getElementById('adminCorReviewModal');
  const infoEl = document.getElementById('adminCorStudentInfo');
  const previewEl = document.getElementById('adminCorPreviewContainer');
  const reasonEl = document.getElementById('adminCorRejectReason');
  const errEl = document.getElementById('adminCorActionError');
  if (!modal || !infoEl || !previewEl) return;

  if (state._corPreviewObjectUrl) {
    URL.revokeObjectURL(state._corPreviewObjectUrl);
    state._corPreviewObjectUrl = null;
  }

  const entry = (state.adminVerifications || []).find(v => v.userId === userId) || { userId };
  state.activeCorReview = entry;
  if (reasonEl) reasonEl.value = '';
  if (errEl) {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  }

  infoEl.innerHTML = `
    <div><span class="text-slate-500">Student Name:</span> <strong class="text-slate-900">${escHtml(entry.name || 'N/A')}</strong></div>
    <div><span class="text-slate-500">Student ID:</span> <strong class="font-mono text-slate-900">${escHtml(entry.studentId || 'N/A')}</strong></div>
    <div><span class="text-slate-500">Course &amp; Year:</span> <strong class="text-slate-900">${escHtml(entry.courseAndYear || 'N/A')}</strong></div>
    <div><span class="text-slate-500">Boarding House:</span> <strong class="text-slate-900">${escHtml(entry.boardingHouse || 'N/A')}</strong></div>
  `;
  previewEl.innerHTML = `<span class="text-xs text-slate-500">Decrypting COR document...</span>`;
  modal.classList.remove('hidden');

  try {
    const res = await fetch(`${API_BASE}/admin/verifications/${encodeURIComponent(userId)}/cor`, {
      headers: { 'Authorization': `Bearer ${state.token}` }
    });
    const data = await res.json();
    if (!res.ok) {
      previewEl.innerHTML = `<div class="text-xs text-rose-700 font-semibold">${escHtml(data.error || 'Could not load COR file.')}</div>`;
      return;
    }

    previewEl.innerHTML = '';
    if (data.mimeType && data.mimeType.startsWith('image/') && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(data.dataUrl || '')) {
      const img = document.createElement('img');
      img.src = data.dataUrl;
      img.alt = 'Student Certificate of Registration';
      img.className = 'max-w-full max-h-[380px] object-contain rounded-lg shadow-sm bg-white';
      previewEl.appendChild(img);
    } else if (data.mimeType === 'application/pdf' && data.base64) {
      const bin = atob(data.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      state._corPreviewObjectUrl = blobUrl;

      const wrap = document.createElement('div');
      wrap.className = 'text-center space-y-3 p-4';
      const label = document.createElement('p');
      label.className = 'text-xs font-bold text-slate-700';
      label.textContent = 'PDF Certificate of Registration Decrypted';
      const btnRow = document.createElement('div');
      btnRow.className = 'flex flex-wrap items-center justify-center gap-2';

      const openLink = document.createElement('a');
      openLink.href = blobUrl;
      openLink.target = '_blank';
      openLink.rel = 'noopener noreferrer';
      openLink.className = 'px-4 py-2 rounded-xl bg-ustp-navy hover:bg-ustp-navyLight text-white font-bold text-xs';
      openLink.textContent = 'Open PDF in New Tab';

      const dlLink = document.createElement('a');
      dlLink.href = blobUrl;
      dlLink.download = `COR-${String(entry.studentId || entry.userId).replace(/[^A-Za-z0-9_-]/g, '-')}.pdf`;
      dlLink.className = 'px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold text-xs';
      dlLink.textContent = 'Download PDF';

      btnRow.appendChild(openLink);
      btnRow.appendChild(dlLink);
      wrap.appendChild(label);
      wrap.appendChild(btnRow);
      previewEl.appendChild(wrap);
    } else {
      previewEl.innerHTML = `<div class="text-xs text-rose-700 font-semibold">Unsupported COR preview format.</div>`;
    }
  } catch (err) {
    console.error('Failed to open COR preview:', err);
    previewEl.innerHTML = `<div class="text-xs text-rose-700 font-semibold">Error loading COR document.</div>`;
  }
}

function closeAdminCorReviewModal() {
  const modal = document.getElementById('adminCorReviewModal');
  if (modal) modal.classList.add('hidden');
  if (state._corPreviewObjectUrl) {
    URL.revokeObjectURL(state._corPreviewObjectUrl);
    state._corPreviewObjectUrl = null;
  }
  state.activeCorReview = null;
}

async function submitCorDecision(decision) {
  const entry = state.activeCorReview;
  if (!entry || !entry.userId) return;
  const reasonEl = document.getElementById('adminCorRejectReason');
  const errEl = document.getElementById('adminCorActionError');
  const reason = reasonEl ? reasonEl.value.trim() : '';

  if (errEl) {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  }
  if (decision === 'reject' && !reason) {
    if (errEl) {
      errEl.textContent = 'Please provide a rejection reason before rejecting.';
      errEl.classList.remove('hidden');
    }
    return;
  }

  setButtonLoading('btnApproveCorSubmission', decision === 'approve');
  setButtonLoading('btnRejectCorSubmission', decision === 'reject');
  try {
    const res = await fetch(`${API_BASE}/admin/verifications/${encodeURIComponent(entry.userId)}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ decision, reason })
    });
    const data = await res.json();
    if (!res.ok) {
      if (errEl) {
        errEl.textContent = data.error || 'Failed to save verification decision.';
        errEl.classList.remove('hidden');
      }
      return;
    }

    closeAdminCorReviewModal();
    showToast(data.message || (decision === 'approve' ? 'Student approved.' : 'Submission rejected.'), 'success');
    await refreshData(true);
  } catch (err) {
    console.error('COR decision error:', err);
    if (errEl) {
      errEl.textContent = 'Server error while saving verification decision.';
      errEl.classList.remove('hidden');
    }
  } finally {
    setButtonLoading('btnApproveCorSubmission', false);
    setButtonLoading('btnRejectCorSubmission', false);
  }
}

function updateAdminSidebarBadges() {
  const uCount = document.getElementById('adminNavUsersCount');
  const vCount = document.getElementById('adminNavVerificationsCount');
  const lCount = document.getElementById('adminNavLogsCount');
  const sBadge = document.getElementById('adminNavSecurityBadge');
  const aCount = document.getElementById('adminNavAnnCount');

  if (uCount) uCount.textContent = (state.adminUsers || []).length || (state.stats && state.stats.totalUsers) || 0;
  if (vCount) vCount.textContent = (state.adminVerifications || []).length || 0;
  if (lCount) lCount.textContent = (state.auditLogs || []).length || 0;
  if (sBadge) {
    const unresolved = state.securityData && state.securityData.summary
      ? state.securityData.summary.unresolvedAlerts
      : ((state.stats && state.stats.loginStats && state.stats.loginStats.suspiciousEvents) || 0);
    sBadge.textContent = unresolved;
  }
  if (aCount) aCount.textContent = (state.announcements || []).length || 0;
}

function renderAdminDashboard() {
  updateAdminSidebarBadges();
  renderAdminOverviewSection();
  renderAdminResetTickets();
  renderAdminAuditLogsTable();
  switchAdminSection(state.adminSection || 'overview');
}

function formatRoleLabelForTicket(role) {
  if (role === 'requester') return 'Student';
  if (role === 'personnel') return 'Campus Nurse';
  if (role === 'doctor') return 'Campus Doctor';
  if (role === 'admin') return 'Administrator';
  return role || 'User';
}

function renderAdminResetTickets() {
  const tickets = Array.isArray(state.adminResetTickets) ? state.adminResetTickets : [];
  const targets = [
    { countId: 'adminOverviewResetTicketsCount', listId: 'adminOverviewResetTicketsList' },
    { countId: 'adminUsersResetTicketsCount', listId: 'adminUsersResetTicketsList' }
  ];

  const html = tickets.length === 0
    ? `<div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-500">No pending clinic password reset tickets.</div>`
    : tickets.map(t => {
        const roleLabel = formatRoleLabelForTicket(t.role);
        const timeStr = t.requestedAt ? new Date(t.requestedAt).toLocaleString() : 'Just now';
        const phoneDisplay = t.phone ? t.phone : 'No mobile number on file';
        return `
          <div class="p-3 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-bold text-slate-900">${escHtml(t.userName || 'Unknown User')}</span>
                <span class="px-2 py-0.5 rounded-full bg-white border border-amber-200 text-amber-800 text-[10px] font-bold uppercase">${escHtml(roleLabel)}</span>
                <span class="text-[11px] text-slate-500 font-mono">${escHtml(timeStr)}</span>
              </div>
              <div class="text-[11px] text-slate-600 mt-0.5 break-all">${escHtml(t.email || '')} • Ticket <span class="font-mono">${escHtml(t.id)}</span></div>
              <div class="text-[11px] text-slate-700 mt-0.5 font-semibold">Mobile on file: <span class="font-mono text-ustp-navy">${escHtml(phoneDisplay)}</span></div>
            </div>
            <button type="button" data-fn="approveClinicResetTicket" data-a1="${escHtml(t.id)}"
              class="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex-shrink-0 shadow-sm transition">
              Generate Temp Password &amp; Close
            </button>
          </div>
        `;
      }).join('');

  targets.forEach(({ countId, listId }) => {
    const countEl = document.getElementById(countId);
    const listEl = document.getElementById(listId);
    if (countEl) countEl.textContent = String(tickets.length);
    if (listEl) listEl.innerHTML = html;
  });
}

async function approveClinicResetTicket(ticketId) {
  if (!ticketId) return;
  try {
    const res = await fetch(`${API_BASE}/admin/password-reset-tickets/${encodeURIComponent(ticketId)}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.error || 'Could not approve password reset ticket.', 'error');
      return;
    }
    const valEl = document.getElementById('adminTempPwdValue');
    const subEl = document.getElementById('adminTempPwdSubtitle');
    if (valEl) valEl.textContent = data.temporaryPassword || '';
    if (subEl && data.ticket) {
      const phoneText = data.ticket.phone ? ` • Mobile: ${data.ticket.phone}` : '';
      subEl.textContent = `Account: ${data.ticket.userName} (${formatRoleLabelForTicket(data.ticket.role)})${phoneText} • Ticket ${data.ticket.id} closed`;
    }
    document.getElementById('adminTempPasswordModal')?.classList.remove('hidden');
    if (window.lucide) window.lucide.createIcons();
    showToast(data.message || 'Temporary password generated and ticket closed.', 'success');
    await refreshData(true);
  } catch (_) {
    showToast('Server error approving password reset ticket.', 'error');
  }
}

function closeAdminTempPasswordModal() {
  const valEl = document.getElementById('adminTempPwdValue');
  if (valEl) valEl.textContent = '';
  document.getElementById('adminTempPasswordModal')?.classList.add('hidden');
}

async function copyAdminTempPassword() {
  const pwd = document.getElementById('adminTempPwdValue')?.textContent || '';
  if (!pwd) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(pwd);
      showToast('Temporary password copied to clipboard.', 'success');
    } else {
      showToast('Please select and copy the temporary password manually.', 'info');
    }
  } catch (_) {
    showToast('Please select and copy the temporary password manually.', 'info');
  }
}

// -------------------------------------------------------------------------
// ADMIN SECTION 1: DASHBOARD OVERVIEW & REAL-TIME ANALYTICS
// -------------------------------------------------------------------------

function renderAdminOverviewSection() {
  const stats = state.stats || {};
  const users = state.adminUsers || [];

  const totalUsers = stats.totalUsers !== undefined ? stats.totalUsers : users.length;
  const totalStudents = stats.totalStudents !== undefined ? stats.totalStudents : users.filter(u => u.role === 'requester').length;
  const totalPersonnel = stats.totalPersonnel !== undefined ? stats.totalPersonnel : users.filter(u => u.role === 'personnel').length;
  const totalAdmins = stats.totalAdmins !== undefined ? stats.totalAdmins : users.filter(u => u.role === 'admin').length;
  const activeAccounts = stats.activeAccounts !== undefined ? stats.activeAccounts : users.filter(u => (u.status || 'active') === 'active').length;
  const inactiveAccounts = stats.inactiveAccounts !== undefined ? stats.inactiveAccounts : users.filter(u => u.status === 'inactive').length;
  const pendingAccounts = stats.pendingAccounts !== undefined ? stats.pendingAccounts : users.filter(u => u.status === 'pending').length;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setTxt('adminStatTotalUsers', totalUsers);
  setTxt('adminStatStudents', totalStudents);
  setTxt('adminStatPersonnel', totalPersonnel);
  setTxt('adminStatAdmins', totalAdmins);
  setTxt('adminStatActiveAccounts', activeAccounts);
  setTxt('adminStatInactiveAccounts', inactiveAccounts);
  setTxt('adminStatPendingApprovals', pendingAccounts);

  const uniqueDorms = Object.keys(stats.boardingHouseCounts || {}).length || 5;
  setTxt('adminTotalReq', stats.totalRequests !== undefined ? stats.totalRequests : state.requests.length);
  setTxt('adminTotalDorms', uniqueDorms);
  setTxt('adminTotalCerts', stats.totalCertificates !== undefined ? stats.totalCertificates : (state.certificates.length || 1));
  setTxt('adminTotalLogs', (state.auditLogs || []).length || 4);

  // Pending Approvals Box
  const pendingBox = document.getElementById('adminPendingApprovalsBox');
  if (pendingBox) {
    const pendingList = users.filter(u => u.status === 'pending');
    if (pendingList.length > 0) {
      pendingBox.classList.remove('hidden');
      pendingBox.innerHTML = `
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-amber-200 text-amber-900 flex items-center justify-center font-bold flex-shrink-0">
            <i data-lucide="user-check" class="w-5 h-5"></i>
          </div>
          <div>
            <div class="font-extrabold text-amber-950 text-xs sm:text-sm">${pendingList.length} Pending Account Registration(s) Awaiting Approval</div>
            <div class="text-xs text-amber-800">${pendingList.map(u => escHtml(u.name)).join(', ')}</div>
          </div>
        </div>
        <div class="flex items-center gap-2">
          ${pendingList.slice(0, 2).map(u => `
            <button data-fn="updateAdminUserStatus" data-a1="${escHtml(u.id)}" data-a2="active" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-xl text-xs transition">
              Approve ${escHtml(u.name.split(' ')[0])}
            </button>
          `).join('')}
          <button data-fn="switchAdminSection" data-a1="users" class="bg-white border border-amber-300 text-amber-900 font-bold px-3 py-1.5 rounded-xl text-xs">View All</button>
        </div>
      `;
    } else {
      pendingBox.classList.add('hidden');
    }
  }

  // Interactive Chart 1: User Role & Account Status Distribution
  const chartUsers = document.getElementById('adminChartUsersDistribution');
  if (chartUsers) {
    const denom = Math.max(1, totalUsers);
    const sPct = Math.round((totalStudents / denom) * 100);
    const pPct = Math.round((totalPersonnel / denom) * 100);
    const aPct = Math.max(5, 100 - sPct - pPct);

    chartUsers.innerHTML = `
      <div class="h-4 w-full rounded-full overflow-hidden flex bg-slate-100 border border-slate-200">
        <div style="width:${sPct}%" class="bg-amber-500 h-full" title="Students: ${totalStudents}"></div>
        <div style="width:${pPct}%" class="bg-teal-600 h-full" title="Personnel: ${totalPersonnel}"></div>
        <div style="width:${aPct}%" class="bg-indigo-600 h-full" title="Admins: ${totalAdmins}"></div>
      </div>
      <div class="grid grid-cols-3 gap-2 pt-1 text-center">
        <div class="p-2 rounded-xl bg-amber-50 border border-amber-200">
          <div class="font-black text-amber-800 text-sm">${totalStudents}</div>
          <div class="text-[10px] text-amber-700 font-semibold">Students (${sPct}%)</div>
        </div>
        <div class="p-2 rounded-xl bg-teal-50 border border-teal-200">
          <div class="font-black text-teal-800 text-sm">${totalPersonnel}</div>
          <div class="text-[10px] text-teal-700 font-semibold">Personnel (${pPct}%)</div>
        </div>
        <div class="p-2 rounded-xl bg-indigo-50 border border-indigo-200">
          <div class="font-black text-indigo-800 text-sm">${totalAdmins}</div>
          <div class="text-[10px] text-indigo-700 font-semibold">Admins</div>
        </div>
      </div>
      <div class="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
        <span class="text-emerald-700 font-bold">● ${activeAccounts} Active</span>
        <span class="text-amber-600 font-bold">● ${pendingAccounts} Pending</span>
        <span class="text-rose-600 font-bold">● ${inactiveAccounts} Inactive</span>
      </div>
    `;
  }

  // Interactive Chart 2: Request Status & Urgency Breakdown
  const chartReqs = document.getElementById('adminChartRequestsBreakdown');
  if (chartReqs) {
    const urg = stats.urgencyBreakdown || {
      severe: state.requests.filter(r => r.urgency === 'severe').length,
      moderate: state.requests.filter(r => r.urgency === 'moderate').length,
      mild: state.requests.filter(r => r.urgency === 'mild').length
    };
    const totalR = Math.max(1, state.requests.length);
    const pendingR = stats.pendingRequests !== undefined ? stats.pendingRequests : state.requests.filter(r => r.status === 'pending').length;
    const activeR = stats.activeRequests !== undefined ? stats.activeRequests : state.requests.filter(r => ['assigned', 'en_route', 'in_progress'].includes(r.status)).length;
    const compR = stats.completedRequests !== undefined ? stats.completedRequests : state.requests.filter(r => r.status === 'completed').length;

    chartReqs.innerHTML = `
      <div class="space-y-2">
        <div>
          <div class="flex justify-between text-[11px] font-semibold mb-1">
            <span class="text-rose-700">Severe Urgency</span>
            <span class="font-mono font-bold">${urg.severe || 0}</span>
          </div>
          <div class="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div class="bg-rose-500 h-full rounded-full" style="width:${Math.round(((urg.severe || 0) / totalR) * 100)}%"></div>
          </div>
        </div>
        <div>
          <div class="flex justify-between text-[11px] font-semibold mb-1">
            <span class="text-amber-700">Moderate Urgency</span>
            <span class="font-mono font-bold">${urg.moderate || 0}</span>
          </div>
          <div class="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div class="bg-amber-500 h-full rounded-full" style="width:${Math.round(((urg.moderate || 0) / totalR) * 100)}%"></div>
          </div>
        </div>
        <div>
          <div class="flex justify-between text-[11px] font-semibold mb-1">
            <span class="text-emerald-700">Mild Urgency</span>
            <span class="font-mono font-bold">${urg.mild || 0}</span>
          </div>
          <div class="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div class="bg-emerald-500 h-full rounded-full" style="width:${Math.round(((urg.mild || 0) / totalR) * 100)}%"></div>
          </div>
        </div>
      </div>
      <div class="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
        <span class="text-amber-700 font-bold">⏳ ${pendingR} Pending</span>
        <span class="text-teal-700 font-bold">🚑 ${activeR} Active</span>
        <span class="text-emerald-700 font-bold">✓ ${compR} Completed</span>
      </div>
    `;
  }

  // Interactive Chart 3: Login Activity Statistics
  const chartLogins = document.getElementById('adminChartLoginActivity');
  if (chartLogins) {
    const ls = stats.loginStats || {
      totalLogins: (state.auditLogs || []).filter(l => l.action === 'USER_LOGIN').length,
      failedLogins: (state.auditLogs || []).filter(l => l.action === 'LOGIN_FAILED').length,
      suspiciousEvents: 1,
      loginsByRole: { requester: 5, personnel: 2, admin: 3 }
    };
    const byRole = ls.loginsByRole || { requester: 0, personnel: 0, admin: 0 };

    chartLogins.innerHTML = `
      <div class="grid grid-cols-2 gap-2">
        <div class="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
          <div class="text-[10px] text-emerald-700 font-semibold">Successful Logins</div>
          <div class="text-lg font-black text-emerald-800">${ls.totalLogins || 0}</div>
        </div>
        <div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
          <div class="text-[10px] text-rose-700 font-semibold">Failed Attempts</div>
          <div class="text-lg font-black text-rose-800">${ls.failedLogins || 0}</div>
        </div>
      </div>
      <div class="space-y-1.5 pt-1 text-[11px]">
        <div class="flex items-center justify-between">
          <span class="text-slate-600">Student Sessions</span>
          <span class="font-mono font-bold text-slate-900">${byRole.requester || 0}</span>
        </div>
        <div class="flex items-center justify-between">
          <span class="text-slate-600">Personnel Sessions</span>
          <span class="font-mono font-bold text-slate-900">${byRole.personnel || 0}</span>
        </div>
        <div class="flex items-center justify-between">
          <span class="text-slate-600">Administrator Sessions</span>
          <span class="font-mono font-bold text-slate-900">${byRole.admin || 0}</span>
        </div>
      </div>
    `;
  }

  // Dormitory Request Density (Preserving #dormDensityList)
  const dormList = document.getElementById('dormDensityList');
  if (dormList) {
    const counts = stats.boardingHouseCounts || {
      'Villa Rosa Boarding House': 3, 'Sunrise Student Dormitory': 2,
      'St. Jude Boarding House': 1, 'Campus View Dorm': 1
    };
    dormList.innerHTML = Object.entries(counts).map(([dorm, count]) => `
      <div class="flex items-center justify-between p-2.5 bg-slate-50 rounded-lg border border-slate-200">
        <span class="font-bold text-slate-800">${escHtml(dorm)}</span>
        <span class="bg-amber-100 text-amber-900 font-extrabold text-[11px] px-2.5 py-0.5 rounded-full">${count} case${count === 1 ? '' : 's'}</span>
      </div>
    `).join('');
  }

  // Symptom Clusters (Preserving #symptomClusterList)
  const sympList = document.getElementById('symptomClusterList');
  if (sympList) {
    const counts = stats.symptomCounts || { 'High Fever': 4, 'Chills & Body Aches': 3, 'Persistent Cough': 2, 'Diarrhea / Vomiting': 1 };
    sympList.innerHTML = Object.entries(counts).map(([symptom, count]) => `
      <div class="flex items-center justify-between p-2.5 bg-slate-50 rounded-lg border border-slate-200">
        <span class="font-bold text-slate-800">${escHtml(symptom)}</span>
        <div class="flex items-center space-x-2">
          <div class="w-24 bg-slate-200 h-2 rounded-full overflow-hidden">
            <div class="bg-rose-500 h-full rounded-full" style="width: ${Math.min(100, count * 25)}%"></div>
          </div>
          <span class="font-mono font-bold text-slate-700">${count}</span>
        </div>
      </div>
    `).join('');
  }

  // Recent System Activities Stream
  const recentEl = document.getElementById('adminOverviewRecentActivity');
  if (recentEl) {
    const recent = (state.auditLogs || []).slice(0, 8);
    if (recent.length === 0) {
      recentEl.innerHTML = `<div class="py-4 text-center text-slate-400">No recent activities logged.</div>`;
    } else {
      recentEl.innerHTML = recent.map(log => `
        <div class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div class="flex items-start space-x-2.5">
            <span class="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono font-bold text-[10px] mt-0.5">${escHtml(log.action)}</span>
            <div>
              <div class="text-slate-900 font-semibold">${escHtml(log.details)}</div>
              <div class="text-[11px] text-slate-500">By <strong>${escHtml(log.userName)}</strong> (${escHtml(log.userRole)}) • Target: <span class="font-mono">${escHtml(log.targetEntity)}/${escHtml(log.targetId)}</span></div>
            </div>
          </div>
          <div class="text-[11px] text-slate-400 font-mono flex-shrink-0">${new Date(log.timestamp).toLocaleString()}</div>
        </div>
      `).join('');
    }
  }
}

// -------------------------------------------------------------------------
// ADMIN SECTION 2: USER MANAGEMENT (CRUD, Activate/Deactivate, Roles, Perms, Password Reset)
// -------------------------------------------------------------------------

function renderAdminUsersTable() {
  const tbody = document.getElementById('adminUsersTableBody');
  const pagEl = document.getElementById('adminUsersPagination');
  if (!tbody) return;

  const searchQ = ((document.getElementById('adminUserSearch') || {}).value || '').toLowerCase().trim();
  const roleF = ((document.getElementById('adminUserRoleFilter') || {}).value) || 'all';
  const statusF = ((document.getElementById('adminUserStatusFilter') || {}).value) || 'all';
  const sortBy = ((document.getElementById('adminUserSortBy') || {}).value) || 'newest';

  let list = [...(state.adminUsers || [])];

  if (searchQ) {
    list = list.filter(u =>
      (u.name || '').toLowerCase().includes(searchQ) ||
      (u.email || '').toLowerCase().includes(searchQ) ||
      (u.studentId || '').toLowerCase().includes(searchQ) ||
      (u.boardingHouse || '').toLowerCase().includes(searchQ) ||
      (u.title || '').toLowerCase().includes(searchQ) ||
      (u.licenseNumber || '').toLowerCase().includes(searchQ)
    );
  }
  if (roleF !== 'all') {
    list = list.filter(u => u.role === roleF);
  }
  if (statusF !== 'all') {
    list = list.filter(u => (u.status || 'active') === statusF);
  }

  list.sort((a, b) => {
    if (sortBy === 'oldest') return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
    if (sortBy === 'name_asc') return (a.name || '').localeCompare(b.name || '');
    if (sortBy === 'name_desc') return (b.name || '').localeCompare(a.name || '');
    if (sortBy === 'role') return (a.role || '').localeCompare(b.role || '');
    if (sortBy === 'status') return (a.status || 'active').localeCompare(b.status || 'active');
    return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  });

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / state.usersPageSize));
  if (state.usersPage > totalPages) state.usersPage = totalPages;
  const startIdx = (state.usersPage - 1) * state.usersPageSize;
  const pageItems = list.slice(startIdx, startIdx + state.usersPageSize);

  if (pageItems.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="p-8 text-center text-slate-400">No user accounts match your search or filter criteria.</td></tr>`;
  } else {
    tbody.innerHTML = pageItems.map(u => {
      const roleLabel = u.role === 'requester' ? 'Student' : (u.role === 'personnel' ? 'Personnel' : 'Admin');
      const roleBadge = u.role === 'requester'
        ? 'bg-amber-100 text-amber-800 border-amber-200'
        : (u.role === 'personnel' ? 'bg-teal-100 text-teal-800 border-teal-200' : 'bg-indigo-100 text-indigo-800 border-indigo-200');

      const st = u.status || 'active';
      const isLocked = u.lockedUntil && new Date(u.lockedUntil) > new Date();
      const statusBadge = isLocked
        ? 'bg-purple-100 text-purple-800 border-purple-200'
        : (st === 'active' ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
          : (st === 'pending' ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-rose-100 text-rose-800 border-rose-200'));

      const affil = u.role === 'requester'
        ? `<div><strong class="text-slate-800">${escHtml(u.studentId || 'N/A')}</strong></div><div class="text-[11px] text-slate-500 truncate max-w-[180px]">${escHtml(u.boardingHouse || 'Villanueva')}</div>`
        : `<div><strong class="text-slate-800">${escHtml(u.title || 'Health Staff')}</strong></div><div class="text-[11px] text-slate-500">${escHtml(u.licenseNumber || 'PRC Verified')}</div>`;

      const permCount = Object.values(u.permissions || {}).filter(Boolean).length;

      return `
        <tr class="hover:bg-slate-50/80 transition">
          <td class="p-3">
            <div class="flex items-center space-x-2.5">
              <div class="w-8 h-8 rounded-xl bg-ustp-navy text-ustp-goldLight font-bold flex items-center justify-center text-xs flex-shrink-0">
                ${escHtml((u.name || 'U').charAt(0).toUpperCase())}
              </div>
              <div class="min-w-0">
                <div class="font-bold text-slate-900 truncate max-w-[160px]">${escHtml(u.name)}</div>
                <div class="text-[11px] text-slate-500 truncate max-w-[160px]">${escHtml(u.email)}</div>
              </div>
            </div>
          </td>
          <td class="p-3">
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${roleBadge}">${roleLabel}</span>
          </td>
          <td class="p-3">
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${statusBadge}">${isLocked ? 'Locked' : st}</span>
          </td>
          <td class="p-3">${affil}</td>
          <td class="p-3">
            <button data-fn="openUserPermissionsModal" data-a1="${escHtml(u.id)}" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 text-[11px] font-semibold transition">
              🛡️ ${permCount} Perms
            </button>
          </td>
          <td class="p-3 text-slate-500 whitespace-nowrap text-[11px]">
            ${u.createdAt ? new Date(u.createdAt).toLocaleDateString() : 'N/A'}
          </td>
          <td class="p-3 text-right whitespace-nowrap">
            <div class="inline-flex items-center gap-1">
              <button data-fn="openUserDetailModal" data-a1="${escHtml(u.id)}" title="View Full User Info" class="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition">
                <i data-lucide="eye" class="w-3.5 h-3.5"></i>
              </button>
              <button data-fn="openAdminUserModal" data-a1="${escHtml(u.id)}" title="Edit User Account" class="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 transition">
                <i data-lucide="edit-2" class="w-3.5 h-3.5"></i>
              </button>
              <button data-fn="openAdminResetPasswordModal" data-a1="${escHtml(u.id)}" title="Reset User Password" class="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 transition">
                <i data-lucide="key-round" class="w-3.5 h-3.5"></i>
              </button>
              ${st === 'active'
          ? `<button data-fn="updateAdminUserStatus" data-a1="${escHtml(u.id)}" data-a2="inactive" title="Deactivate Account" class="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 transition"><i data-lucide="user-x" class="w-3.5 h-3.5"></i></button>`
          : `<button data-fn="updateAdminUserStatus" data-a1="${escHtml(u.id)}" data-a2="active" title="Activate / Approve Account" class="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 transition"><i data-lucide="user-check" class="w-3.5 h-3.5"></i></button>`
        }
              <button data-fn="confirmDeleteUser" data-a1="${escHtml(u.id)}" title="Delete Account" class="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white transition">
                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  if (pagEl) {
    pagEl.innerHTML = `
      <div>Showing <strong>${total === 0 ? 0 : startIdx + 1}</strong> to <strong>${Math.min(total, startIdx + state.usersPageSize)}</strong> of <strong>${total}</strong> accounts</div>
      <div class="flex items-center gap-1.5">
        <button data-fn="changeUsersPage" data-a1="-1" ${state.usersPage <= 1 ? 'disabled' : ''} class="px-3 py-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40 font-semibold">Prev</button>
        <span class="px-2 font-bold text-slate-700">Page ${state.usersPage} / ${totalPages}</span>
        <button data-fn="changeUsersPage" data-a1="1" ${state.usersPage >= totalPages ? 'disabled' : ''} class="px-3 py-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40 font-semibold">Next</button>
      </div>
    `;
  }

  if (window.lucide) window.lucide.createIcons();
}

function changeUsersPage(delta) {
  state.usersPage = Math.max(1, state.usersPage + delta);
  renderAdminUsersTable();
}

function toggleAdminUserRoleFields() {
  const role = document.getElementById('adminUserRole').value;
  const stuFields = document.getElementById('adminUserStudentFields');
  const staffFields = document.getElementById('adminUserStaffFields');
  if (role === 'requester') {
    stuFields.classList.remove('hidden');
    staffFields.classList.add('hidden');
  } else {
    stuFields.classList.add('hidden');
    staffFields.classList.remove('hidden');
  }
}

function openAdminUserModal(userId = null) {
  const modal = document.getElementById('adminUserModal');
  const title = document.getElementById('adminUserModalTitle');
  const editIdInput = document.getElementById('adminUserEditId');
  const pwdWrap = document.getElementById('adminUserPasswordWrap');
  const pwdInput = document.getElementById('adminUserPassword');

  if (userId) {
    const u = (state.adminUsers || []).find(item => item.id === userId);
    if (!u) return;
    title.textContent = `Edit User Account: ${u.name}`;
    editIdInput.value = u.id;
    pwdWrap.classList.add('hidden');
    pwdInput.required = false;

    document.getElementById('adminUserName').value = u.name || '';
    document.getElementById('adminUserEmail').value = u.email || '';
    document.getElementById('adminUserRole').value = u.role || 'requester';
    document.getElementById('adminUserStatus').value = u.status || 'active';
    document.getElementById('adminUserPhone').value = u.phone || '';
    document.getElementById('adminUserStudentId').value = u.studentId || '';
    document.getElementById('adminUserCourse').value = u.courseAndYear || '';
    document.getElementById('adminUserDorm').value = u.boardingHouse || '';
    document.getElementById('adminUserAddress').value = u.address || '';
    document.getElementById('adminUserTitle').value = u.title || '';
    document.getElementById('adminUserLicense').value = u.licenseNumber || '';
  } else {
    title.textContent = 'Create New User Account';
    editIdInput.value = '';
    pwdWrap.classList.remove('hidden');
    pwdInput.required = true;
    document.getElementById('adminUserForm').reset();
    document.getElementById('adminUserRole').value = 'requester';
    document.getElementById('adminUserStatus').value = 'active';
  }

  toggleAdminUserRoleFields();
  modal.classList.remove('hidden');
}

function closeAdminUserModal() {
  const modal = document.getElementById('adminUserModal');
  if (modal) {
    modal.classList.add('hidden');
    resetPasswordFields(modal, true);
  }
}

async function submitAdminUserForm(e) {
  e.preventDefault();
  const editId = document.getElementById('adminUserEditId').value;
  const role = document.getElementById('adminUserRole').value;

  const payload = {
    name: document.getElementById('adminUserName').value.trim(),
    email: document.getElementById('adminUserEmail').value.trim().toLowerCase(),
    role,
    status: document.getElementById('adminUserStatus').value,
    phone: document.getElementById('adminUserPhone').value.trim(),
    studentId: document.getElementById('adminUserStudentId').value.trim(),
    courseAndYear: document.getElementById('adminUserCourse').value.trim(),
    boardingHouse: document.getElementById('adminUserDorm').value.trim(),
    address: document.getElementById('adminUserAddress').value.trim(),
    title: document.getElementById('adminUserTitle').value.trim(),
    licenseNumber: document.getElementById('adminUserLicense').value.trim()
  };

  if (!editId) {
    payload.password = document.getElementById('adminUserPassword').value;
  }

  setButtonLoading('btnSaveAdminUser', true);
  try {
    const url = editId ? `${API_BASE}/admin/users/${editId}` : `${API_BASE}/admin/users`;
    const method = editId ? 'PUT' : 'POST';

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Failed to save user account', 'error');
      return;
    }

    closeAdminUserModal();
    showToast(data.message || 'User account saved!', 'success');
    await refreshData(true);
  } catch (err) {
    console.error('Save user error:', err);
    showToast('Server error saving user account', 'error');
  } finally {
    setButtonLoading('btnSaveAdminUser', false);
  }
}

async function updateAdminUserStatus(userId, newStatus) {
  const user = (state.adminUsers || []).find(u => u.id === userId);
  if (!user) return;

  const executeStatusChange = async () => {
    try {
      const res = await fetch(`${API_BASE}/admin/users/${userId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
        body: JSON.stringify({ status: newStatus })
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Could not update account status', 'error');
        return;
      }
      showToast(`Account for ${user.name} is now ${newStatus.toUpperCase()}`, 'success');
      await refreshData(true);
    } catch (err) {
      showToast('Failed to update account status', 'error');
    }
  };

  if (newStatus === 'inactive') {
    openConfirmActionModal(
      'Deactivate User Account',
      `Are you sure you want to deactivate ${user.name} (${user.email})? They will be prevented from signing in until reactivated.`,
      executeStatusChange
    );
  } else {
    await executeStatusChange();
  }
}

function openUserPermissionsModal(userId) {
  const u = (state.adminUsers || []).find(item => item.id === userId);
  if (!u) return;

  document.getElementById('permUserId').value = u.id;
  document.getElementById('permModalUserSubtitle').textContent = `${u.name} (${u.email})`;
  document.getElementById('permRoleSelect').value = u.role || 'requester';

  const perms = u.permissions || {};
  const permKeys = [
    'canSubmitRequests', 'canViewCertificates', 'canUpdateProfile',
    'canTriageRequests', 'canIssueCertificates', 'canManageUsers',
    'canViewReports', 'canManageSecurity', 'canManageData', 'canManageSettings'
  ];
  permKeys.forEach(k => {
    const cb = document.getElementById(`perm_${k}`);
    if (cb) cb.checked = Boolean(perms[k]);
  });

  document.getElementById('userPermissionsModal').classList.remove('hidden');
}

function applyRoleDefaultCheckboxes(role) {
  const defaults = {
    requester: ['canSubmitRequests', 'canViewCertificates', 'canUpdateProfile'],
    personnel: ['canViewCertificates', 'canUpdateProfile', 'canTriageRequests', 'canIssueCertificates', 'canViewReports'],
    admin: [
      'canSubmitRequests', 'canViewCertificates', 'canUpdateProfile',
      'canTriageRequests', 'canIssueCertificates', 'canManageUsers',
      'canViewReports', 'canManageSecurity', 'canManageData', 'canManageSettings'
    ]
  }[role] || [];

  [
    'canSubmitRequests', 'canViewCertificates', 'canUpdateProfile',
    'canTriageRequests', 'canIssueCertificates', 'canManageUsers',
    'canViewReports', 'canManageSecurity', 'canManageData', 'canManageSettings'
  ].forEach(k => {
    const cb = document.getElementById(`perm_${k}`);
    if (cb) cb.checked = defaults.includes(k);
  });
}

function closeUserPermissionsModal() {
  document.getElementById('userPermissionsModal').classList.add('hidden');
}

async function submitUserPermissions(e) {
  e.preventDefault();
  const userId = document.getElementById('permUserId').value;
  const role = document.getElementById('permRoleSelect').value;

  const permissions = {};
  [
    'canSubmitRequests', 'canViewCertificates', 'canUpdateProfile',
    'canTriageRequests', 'canIssueCertificates', 'canManageUsers',
    'canViewReports', 'canManageSecurity', 'canManageData', 'canManageSettings'
  ].forEach(k => {
    const cb = document.getElementById(`perm_${k}`);
    permissions[k] = cb ? cb.checked : false;
  });

  try {
    const res = await fetch(`${API_BASE}/admin/users/${userId}/permissions`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ role, permissions })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Failed to update permissions', 'error');
      return;
    }
    closeUserPermissionsModal();
    showToast('Role and permissions updated!', 'success');
    await refreshData(true);
  } catch (err) {
    showToast('Server error updating permissions', 'error');
  }
}

function openUserDetailModal(userId) {
  const u = (state.adminUsers || []).find(item => item.id === userId);
  if (!u) return;

  const body = document.getElementById('userDetailModalBody');
  const activePerms = Object.entries(u.permissions || {})
    .filter(([, v]) => v)
    .map(([k]) => k)
    .join(', ');

  body.innerHTML = `
    <div class="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center space-x-3">
      <div class="w-12 h-12 rounded-2xl bg-ustp-navy text-ustp-goldLight font-black text-lg flex items-center justify-center">
        ${escHtml((u.name || 'U').charAt(0).toUpperCase())}
      </div>
      <div>
        <div class="font-extrabold text-slate-900 text-sm">${escHtml(u.name)}</div>
        <div class="text-slate-500">${escHtml(u.email)}</div>
        <div class="flex items-center gap-2 mt-1">
          <span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold text-[10px] uppercase">${escHtml(u.role)}</span>
          <span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px] uppercase">${escHtml(u.status || 'active')}</span>
        </div>
      </div>
    </div>
    <div class="grid grid-cols-2 gap-2.5">
      <div class="p-2.5 rounded-xl border border-slate-200">
        <div class="text-[10px] text-slate-400 uppercase font-bold">Account ID</div>
        <div class="font-mono font-bold text-slate-800 mt-0.5">${escHtml(u.id)}</div>
      </div>
      <div class="p-2.5 rounded-xl border border-slate-200">
        <div class="text-[10px] text-slate-400 uppercase font-bold">Contact Phone</div>
        <div class="font-bold text-slate-800 mt-0.5">${escHtml(u.phone || 'N/A')}</div>
      </div>
      ${u.role === 'requester' ? `
        <div class="p-2.5 rounded-xl border border-slate-200">
          <div class="text-[10px] text-slate-400 uppercase font-bold">Student ID &amp; Course</div>
          <div class="font-bold text-slate-800 mt-0.5">${escHtml(u.studentId || 'N/A')} • ${escHtml(u.courseAndYear || '')}</div>
        </div>
        <div class="p-2.5 rounded-xl border border-slate-200">
          <div class="text-[10px] text-slate-400 uppercase font-bold">Boarding House</div>
          <div class="font-bold text-slate-800 mt-0.5">${escHtml(u.boardingHouse || 'N/A')}</div>
        </div>
      ` : `
        <div class="p-2.5 rounded-xl border border-slate-200">
          <div class="text-[10px] text-slate-400 uppercase font-bold">Designation</div>
          <div class="font-bold text-slate-800 mt-0.5">${escHtml(u.title || 'Staff')}</div>
        </div>
        <div class="p-2.5 rounded-xl border border-slate-200">
          <div class="text-[10px] text-slate-400 uppercase font-bold">PRC License</div>
          <div class="font-bold text-slate-800 mt-0.5">${escHtml(u.licenseNumber || 'Verified')}</div>
        </div>
      `}
      <div class="p-2.5 rounded-xl border border-slate-200">
        <div class="text-[10px] text-slate-400 uppercase font-bold">Last Login</div>
        <div class="font-bold text-slate-800 mt-0.5">${u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}</div>
      </div>
      <div class="p-2.5 rounded-xl border border-slate-200">
        <div class="text-[10px] text-slate-400 uppercase font-bold">Activity Records</div>
        <div class="font-bold text-slate-800 mt-0.5">${(u.metrics && u.metrics.requestsCount) || 0} Requests • ${(u.metrics && u.metrics.certificatesCount) || 0} Certs</div>
      </div>
    </div>
    <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
      <div class="text-[10px] text-slate-400 uppercase font-bold mb-1">Granted Access Permissions</div>
      <div class="font-mono text-[11px] text-slate-700 break-words">${escHtml(activePerms || 'Standard Role Permissions')}</div>
    </div>
  `;

  document.getElementById('userDetailModal').classList.remove('hidden');
}

async function openAdminResetPasswordModal(userId) {
  const u = (state.adminUsers || []).find(item => item.id === userId);
  if (!u) return;

  document.getElementById('resetPwdUserId').value = u.id;
  document.getElementById('resetPwdUserSubtitle').textContent = `Account: ${u.name} (${u.email})`;
  document.getElementById('resetPwdInput').value = '';
  document.getElementById('adminResetPasswordModal').classList.remove('hidden');

  const wrap = document.getElementById('adminPendingResetTickets');
  const listEl = document.getElementById('adminPendingResetTicketsList');
  if (wrap && listEl) {
    try {
      const res = await fetch(`${API_BASE}/admin/password-reset-tickets`);
      if (res.ok) {
        const tickets = await res.json();
        if (Array.isArray(tickets) && tickets.length > 0) {
          wrap.classList.remove('hidden');
          listEl.innerHTML = tickets.map(t => `
            <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="font-bold text-slate-800 truncate">${escHtml(t.userName)} (${escHtml(formatRoleLabelForTicket(t.role))})</div>
                <div class="text-[10px] text-slate-500 truncate">${escHtml(t.email)} • ${escHtml(t.phone || 'No mobile on file')}</div>
              </div>
              <button type="button" data-fn="openAdminResetPasswordModal" data-a1="${escHtml(t.userId)}"
                class="px-2 py-1 rounded bg-amber-100 text-amber-800 font-bold text-[10px] flex-shrink-0">Select</button>
            </div>
          `).join('');
        } else {
          wrap.classList.add('hidden');
          listEl.innerHTML = '';
        }
      }
    } catch (_) {}
  }
}

// =========================================================================
// FORGOT PASSWORD — CLINIC-ASSISTED RESET REQUEST FLOW
// =========================================================================

function openForgotPasswordModal() {
  const prefillEmail = (document.getElementById('loginEmail')?.value || '').trim();
  const emailInput = document.getElementById('forgotEmailInput');
  if (emailInput) emailInput.value = prefillEmail;
  document.getElementById('forgotStep1Form')?.classList.remove('hidden');
  document.getElementById('forgotStep2Confirmation')?.classList.add('hidden');
  document.getElementById('forgotStep1Error')?.classList.add('hidden');
  document.getElementById('forgotPasswordModal')?.classList.remove('hidden');
  if (window.lucide) lucide.createIcons();
}

function closeForgotPasswordModal() {
  document.getElementById('forgotPasswordModal')?.classList.add('hidden');
}

async function submitForgotPasswordEmail(e) {
  e.preventDefault();
  const email = (document.getElementById('forgotEmailInput')?.value || '').trim();
  const errEl = document.getElementById('forgotStep1Error');
  const btn = document.getElementById('btnForgotSendCode');
  if (errEl) errEl.classList.add('hidden');
  if (btn) btn.disabled = true;
  setButtonLoading('btnForgotSendCode', true);
  try {
    const res = await fetch(`${API_BASE}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (errEl) {
        errEl.textContent = data.error || 'Could not process request.';
        errEl.classList.remove('hidden');
      }
      return;
    }
    const notice = document.getElementById('forgotNeutralNotice');
    if (notice && data.message) {
      notice.textContent = data.message;
    }
    document.getElementById('forgotStep1Form')?.classList.add('hidden');
    document.getElementById('forgotStep2Confirmation')?.classList.remove('hidden');
  } catch (_) {
    if (errEl) {
      errEl.textContent = 'Network error. Please try again.';
      errEl.classList.remove('hidden');
    }
  } finally {
    setButtonLoading('btnForgotSendCode', false);
    if (btn) btn.disabled = false;
  }
}

async function submitAdminPasswordReset(e) {
  e.preventDefault();
  const userId = document.getElementById('resetPwdUserId').value;
  const newPassword = document.getElementById('resetPwdInput').value;

  setButtonLoading('btnConfirmResetPwd', true);
  try {
    const res = await fetch(`${API_BASE}/admin/users/${userId}/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ newPassword })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Password reset failed', 'error');
      return;
    }
    const resetModal = document.getElementById('adminResetPasswordModal');
    if (resetModal) {
      resetModal.classList.add('hidden');
      resetPasswordFields(resetModal, true);
    }
    showToast(data.message || 'Password securely reset!', 'success');
    await refreshData(true);
  } catch (err) {
    showToast('Server error resetting password', 'error');
  } finally {
    setButtonLoading('btnConfirmResetPwd', false);
  }
}

function confirmDeleteUser(userId) {
  const u = (state.adminUsers || []).find(item => item.id === userId);
  if (!u) return;

  openConfirmActionModal(
    'Delete User Account Permanently',
    `Are you sure you want to permanently delete the account for "${u.name}" (${u.email})? This administrative action requires password re-entry and will be recorded in the audit trail.`,
    async (confirmPassword) => {
      try {
        const res = await fetch(`${API_BASE}/admin/users/${userId}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmPassword })
        });
        const data = await res.json();
        if (!res.ok) {
          showToast(data.error || 'Could not delete user account', 'error');
          return;
        }
        showToast(`User account "${u.name}" deleted`, 'info');
        await refreshData(true);
      } catch (err) {
        showToast('Failed to delete user account', 'error');
      }
    },
    true
  );
}

function exportUsersCsv() {
  const rows = [
    ['User ID', 'Full Name', 'Email', 'Role', 'Status', 'Student ID / License', 'Boarding House / Title', 'Phone', 'Created At']
  ];
  (state.adminUsers || []).forEach(u => {
    rows.push([
      u.id,
      u.name,
      u.email,
      u.role,
      u.status || 'active',
      u.role === 'requester' ? (u.studentId || '') : (u.licenseNumber || ''),
      u.role === 'requester' ? (u.boardingHouse || '') : (u.title || ''),
      u.phone || '',
      u.createdAt || ''
    ]);
  });
  downloadCsvFile('vitacall-users-export.csv', rows);
  showToast('Registered users exported to CSV', 'success');
}

// -------------------------------------------------------------------------
// ADMIN SECTION 3: ACTIVITY LOGS & AUDIT TRAIL
// -------------------------------------------------------------------------

async function verifyAdminAuditChain() {
  const banner = document.getElementById('auditChainVerifyResult');
  setButtonLoading('btnVerifyAuditChain', true);
  try {
    const res = await fetch(`${API_BASE}/admin/audit-logs/verify`);
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Audit chain verification failed', 'error');
      return;
    }
    if (banner) {
      banner.classList.remove('hidden');
      if (data.valid) {
        banner.className = 'rounded-xl p-3 text-xs border bg-emerald-50 border-emerald-300 text-emerald-950 flex items-center justify-between';
        banner.innerHTML = `<span><strong>✓ HMAC Audit Chain Valid:</strong> All ${escHtml(data.totalChecked)} entries verified from genesis with 0 broken links.</span><span class="font-mono text-[10px]">${new Date(data.verifiedAt).toLocaleTimeString()}</span>`;
      } else {
        banner.className = 'rounded-xl p-3 text-xs border bg-rose-50 border-rose-300 text-rose-950 flex items-center justify-between';
        banner.innerHTML = `<span><strong>⚠ Tampering Detected:</strong> ${escHtml(data.tamperedEntries.length)} invalid entries, ${escHtml(data.brokenLinks)} broken links out of ${escHtml(data.totalChecked)}.</span>`;
      }
    }
    showToast(data.valid ? 'Audit HMAC chain verified intact!' : 'Audit chain integrity warning!', data.valid ? 'success' : 'error');
    await refreshData(false);
  } catch (err) {
    showToast('Error verifying audit chain', 'error');
  } finally {
    setButtonLoading('btnVerifyAuditChain', false);
  }
}

function renderAdminAuditLogsTable() {
  const tbody = document.getElementById('auditTableBody');
  const pagEl = document.getElementById('auditPagination');
  if (!tbody) return;

  const q = ((document.getElementById('auditSearchInput') || {}).value || '').toLowerCase().trim();
  const roleF = ((document.getElementById('auditRoleFilter') || {}).value) || 'all';
  const catF = ((document.getElementById('auditCategoryFilter') || {}).value) || 'all';
  const dateF = ((document.getElementById('auditDateFilter') || {}).value) || '';

  let logs = [...(state.auditLogs || [])];

  if (q) {
    logs = logs.filter(l =>
      (l.userName || '').toLowerCase().includes(q) ||
      (l.action || '').toLowerCase().includes(q) ||
      (l.details || '').toLowerCase().includes(q) ||
      (l.targetId || '').toLowerCase().includes(q) ||
      (l.targetEntity || '').toLowerCase().includes(q)
    );
  }
  if (roleF !== 'all') {
    logs = logs.filter(l => l.userRole === roleF);
  }
  if (catF !== 'all') {
    const catMap = {
      auth: ['USER_LOGIN', 'USER_LOGOUT', 'LOGIN_FAILED', 'SESSION_EXPIRED'],
      account: ['USER_REGISTERED', 'USER_CREATED', 'PROFILE_UPDATED', 'USER_UPDATED', 'USER_DELETED', 'SETTINGS_UPDATED'],
      status: ['USER_ACTIVATED', 'USER_DEACTIVATED', 'USER_APPROVED', 'ACCOUNT_UNLOCKED'],
      records: ['REQUEST_CREATED', 'REQUEST_ASSIGNED', 'STATUS_UPDATED', 'CLINICAL_RECORD_RECORDED', 'CERTIFICATE_ISSUED', 'CERTIFICATE_VIEWED', 'CERTIFICATE_VERIFIED', 'RECORD_CREATED', 'RECORD_UPDATED', 'RECORD_DELETED'],
      admin: ['DATABASE_BACKUP_EXPORTED', 'DATABASE_BACKUP_CREATED', 'DATABASE_RESTORED', 'BACKUP_DELETED', 'SYSTEM_SETTINGS_UPDATED', 'ANNOUNCEMENT_CREATED', 'ANNOUNCEMENT_UPDATED', 'ANNOUNCEMENT_DELETED', 'REPORT_GENERATED'],
      permissions: ['PERMISSIONS_UPDATED', 'ROLE_CHANGED', 'PASSWORD_RESET', 'SECURITY_ALERT_RESOLVED']
    };
    const allowedActions = catMap[catF] || [];
    logs = logs.filter(l => allowedActions.includes(l.action));
  }
  if (dateF) {
    logs = logs.filter(l => (l.timestamp || '').startsWith(dateF));
  }

  const total = logs.length;
  const pageSize = state.auditPageSize || 15;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (state.auditPage > totalPages) state.auditPage = totalPages;
  const startIdx = (state.auditPage - 1) * pageSize;
  const pageLogs = logs.slice(startIdx, startIdx + pageSize);

  if (pageLogs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="p-8 text-center text-slate-400 font-sans">No activity log entries match the selected filters.</td></tr>`;
  } else {
    tbody.innerHTML = pageLogs.map(log => `
      <tr class="hover:bg-slate-50 transition text-[11px]">
        <td class="p-3 text-slate-500 whitespace-nowrap">
          <div>${new Date(log.timestamp).toLocaleDateString()}</div>
          <div class="text-[10px] text-slate-400">${new Date(log.timestamp).toLocaleTimeString()}</div>
        </td>
        <td class="p-3">
          <strong class="text-slate-900 font-sans">${escHtml(log.userName)}</strong>
          <div class="text-[10px] text-slate-400 font-sans uppercase">${escHtml(log.userRole)}</div>
        </td>
        <td class="p-3">
          <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 font-bold text-[10px]">${escHtml(log.action)}</span>
        </td>
        <td class="p-3 text-slate-600">${escHtml(log.targetEntity)} (<span class="text-indigo-700 font-bold">${escHtml(log.targetId)}</span>)</td>
        <td class="p-3 text-slate-700 max-w-xs font-sans leading-snug">${escHtml(log.details)}</td>
        <td class="p-3 text-slate-500">${escHtml(log.ipAddress)}</td>
        <td class="p-3 text-emerald-700 font-bold truncate max-w-[100px]" title="${escHtml(log.integrityHash || '')}">${escHtml((log.integrityHash || '').substring(0, 10))}...</td>
      </tr>
    `).join('');
  }

  if (pagEl) {
    pagEl.innerHTML = `
      <div>Showing <strong>${total === 0 ? 0 : startIdx + 1}</strong> to <strong>${Math.min(total, startIdx + pageSize)}</strong> of <strong>${total}</strong> immutable audit events</div>
      <div class="flex items-center gap-1.5">
        <button data-fn="changeAuditPage" data-a1="-1" ${state.auditPage <= 1 ? 'disabled' : ''} class="px-3 py-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40 font-semibold">Prev</button>
        <span class="px-2 font-bold text-slate-700">Page ${state.auditPage} / ${totalPages}</span>
        <button data-fn="changeAuditPage" data-a1="1" ${state.auditPage >= totalPages ? 'disabled' : ''} class="px-3 py-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40 font-semibold">Next</button>
      </div>
    `;
  }
}

function changeAuditPage(delta) {
  state.auditPage = Math.max(1, state.auditPage + delta);
  renderAdminAuditLogsTable();
}

async function refreshAuditLogs() {
  await refreshData(true);
  showToast('Audit trail refreshed', 'info');
}

function exportAuditLogsCsv() {
  const rows = [
    ['Log ID', 'Timestamp', 'User Name', 'Role', 'Activity Action', 'Target Entity', 'Target Identifier', 'Details', 'IP Address', 'SHA-256 Integrity Hash']
  ];
  (state.auditLogs || []).forEach(l => {
    rows.push([
      l.id, l.timestamp, l.userName, l.userRole, l.action, l.targetEntity, l.targetId, l.details, l.ipAddress, l.integrityHash
    ]);
  });
  downloadCsvFile('vitacall-audit-trail.csv', rows);
  showToast('Audit trail exported to CSV', 'success');
}

// -------------------------------------------------------------------------
// ADMIN SECTION 4: REPORTS & ANALYTICS (Generate, Filter, PDF/Print, Excel CSV)
// -------------------------------------------------------------------------

function handleReportPeriodChange() {
  const period = document.getElementById('reportPeriodSelect').value;
  const startInput = document.getElementById('reportStartDate');
  const endInput = document.getElementById('reportEndDate');
  const now = new Date();

  if (period === 'daily') {
    startInput.value = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    endInput.value = now.toISOString().split('T')[0];
  } else if (period === 'weekly') {
    startInput.value = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    endInput.value = now.toISOString().split('T')[0];
  } else if (period === 'monthly') {
    startInput.value = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    endInput.value = now.toISOString().split('T')[0];
  } else if (period === 'all') {
    startInput.value = '';
    endInput.value = '';
  }

  generateAdminReport(false);
}

async function generateAdminReport(logToAudit = false) {
  const container = document.getElementById('adminReportPreviewContainer');
  if (!container) return;

  const category = (document.getElementById('reportCategorySelect') || {}).value || 'summary';
  const period = (document.getElementById('reportPeriodSelect') || {}).value || 'all';
  const startDate = (document.getElementById('reportStartDate') || {}).value || '';
  const endDate = (document.getElementById('reportEndDate') || {}).value || '';

  try {
    const qs = new URLSearchParams({
      category,
      period,
      startDate,
      endDate,
      log: logToAudit ? 'true' : 'false'
    });
    const res = await fetch(`${API_BASE}/admin/reports?${qs.toString()}`, {
      headers: { 'Authorization': `Bearer ${state.token}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    state.reportData = data;

    if (logToAudit) {
      showToast('Official report generated from Firebase records', 'success');
    }

    const catTitles = {
      summary: 'Executive System & Clinical Surveillance Report',
      students: 'Registered Boarding Students & Checkup Activity Report',
      personnel: 'Health Personnel Triage & Clinical Workload Report',
      activity: 'System Account & Administrative Audit Activity Report',
      logins: 'Authentication & Login History Security Report'
    };

    let tableHtml = '';
    if (category === 'students') {
      const list = data.studentsReport || [];
      tableHtml = `
        <table class="w-full text-left text-xs border border-slate-200">
          <thead class="bg-slate-100 text-slate-700 font-bold">
            <tr>
              <th class="p-2.5 border-b">Student Name</th>
              <th class="p-2.5 border-b">Student ID</th>
              <th class="p-2.5 border-b">Course &amp; Year</th>
              <th class="p-2.5 border-b">Boarding House</th>
              <th class="p-2.5 border-b">Status</th>
              <th class="p-2.5 border-b text-center">Requests</th>
              <th class="p-2.5 border-b text-center">Certificates</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200">
            ${list.map(s => `
              <tr>
                <td class="p-2.5 font-bold">${escHtml(s.name)}</td>
                <td class="p-2.5 font-mono">${escHtml(s.studentId)}</td>
                <td class="p-2.5">${escHtml(s.courseAndYear)}</td>
                <td class="p-2.5">${escHtml(s.boardingHouse)}</td>
                <td class="p-2.5 uppercase font-bold text-[10px]">${escHtml(s.status)}</td>
                <td class="p-2.5 text-center font-bold">${s.totalRequests}</td>
                <td class="p-2.5 text-center font-bold text-emerald-700">${s.certificatesIssued}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    } else if (category === 'personnel') {
      const list = data.personnelReport || [];
      tableHtml = `
        <table class="w-full text-left text-xs border border-slate-200">
          <thead class="bg-slate-100 text-slate-700 font-bold">
            <tr>
              <th class="p-2.5 border-b">Personnel Name</th>
              <th class="p-2.5 border-b">Role &amp; Title</th>
              <th class="p-2.5 border-b">PRC License</th>
              <th class="p-2.5 border-b text-center">Assigned</th>
              <th class="p-2.5 border-b text-center">Completed</th>
              <th class="p-2.5 border-b text-center">Certificates Issued</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200">
            ${list.map(p => `
              <tr>
                <td class="p-2.5 font-bold">${escHtml(p.name)}</td>
                <td class="p-2.5">${escHtml(p.title)} (${escHtml(p.role)})</td>
                <td class="p-2.5 font-mono">${escHtml(p.licenseNumber)}</td>
                <td class="p-2.5 text-center font-bold">${p.assignedRequests}</td>
                <td class="p-2.5 text-center font-bold text-teal-700">${p.completedCheckups}</td>
                <td class="p-2.5 text-center font-bold text-emerald-700">${p.certificatesIssued}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    } else if (category === 'logins') {
      const list = (data.loginHistoryReport || []).slice(0, 40);
      tableHtml = `
        <table class="w-full text-left text-xs border border-slate-200">
          <thead class="bg-slate-100 text-slate-700 font-bold">
            <tr>
              <th class="p-2.5 border-b">Timestamp</th>
              <th class="p-2.5 border-b">User</th>
              <th class="p-2.5 border-b">Role</th>
              <th class="p-2.5 border-b">Auth Event</th>
              <th class="p-2.5 border-b">IP Address</th>
              <th class="p-2.5 border-b">Details</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200">
            ${list.map(l => `
              <tr>
                <td class="p-2.5 font-mono text-[11px]">${new Date(l.timestamp).toLocaleString()}</td>
                <td class="p-2.5 font-bold">${escHtml(l.userName)}</td>
                <td class="p-2.5 uppercase text-[10px]">${escHtml(l.userRole)}</td>
                <td class="p-2.5 font-mono font-bold">${escHtml(l.action)}</td>
                <td class="p-2.5 font-mono">${escHtml(l.ipAddress)}</td>
                <td class="p-2.5">${escHtml(l.details)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    } else if (category === 'activity') {
      const list = (data.accountActivityReport || []).slice(0, 40);
      tableHtml = `
        <table class="w-full text-left text-xs border border-slate-200">
          <thead class="bg-slate-100 text-slate-700 font-bold">
            <tr>
              <th class="p-2.5 border-b">Date &amp; Time</th>
              <th class="p-2.5 border-b">Actor &amp; Role</th>
              <th class="p-2.5 border-b">Action</th>
              <th class="p-2.5 border-b">Target</th>
              <th class="p-2.5 border-b">Description</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200">
            ${list.map(l => `
              <tr>
                <td class="p-2.5 font-mono text-[11px]">${new Date(l.timestamp).toLocaleString()}</td>
                <td class="p-2.5 font-bold">${escHtml(l.userName)} (${escHtml(l.userRole)})</td>
                <td class="p-2.5 font-mono font-bold">${escHtml(l.action)}</td>
                <td class="p-2.5 font-mono">${escHtml(l.targetEntity)}/${escHtml(l.targetId)}</td>
                <td class="p-2.5">${escHtml(l.details)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    } else {
      // Executive summary: list requests in period
      const list = data.clinicalRequestsReport || [];
      tableHtml = `
        <table class="w-full text-left text-xs border border-slate-200">
          <thead class="bg-slate-100 text-slate-700 font-bold">
            <tr>
              <th class="p-2.5 border-b">Request ID</th>
              <th class="p-2.5 border-b">Date</th>
              <th class="p-2.5 border-b">Student Patient</th>
              <th class="p-2.5 border-b">Boarding House</th>
              <th class="p-2.5 border-b">Urgency</th>
              <th class="p-2.5 border-b">Symptoms</th>
              <th class="p-2.5 border-b">Status</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200">
            ${list.map(r => `
              <tr>
                <td class="p-2.5 font-mono font-bold">${escHtml(r.id)}</td>
                <td class="p-2.5">${new Date(r.createdAt).toLocaleDateString()}</td>
                <td class="p-2.5 font-bold">${escHtml(r.studentName)}</td>
                <td class="p-2.5">${escHtml(r.boardingHouse)}</td>
                <td class="p-2.5 uppercase font-bold text-[10px]">${escHtml(r.urgency)}</td>
                <td class="p-2.5">${escHtml((r.symptoms || []).join(', '))}</td>
                <td class="p-2.5 uppercase font-bold text-[10px]">${escHtml(r.status)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    }

    const s = data.summary || {};
    container.innerHTML = `
      <div class="border-b-2 border-ustp-navy pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-center space-x-3">
          <img src="assets/ustp-logo.svg" alt="USTP" class="w-12 h-12 object-contain">
          <div>
            <div class="text-[10px] font-bold uppercase tracking-widest text-slate-500">University of Science and Technology of Southern Philippines — Villanueva Campus</div>
            <h3 class="text-lg font-black text-ustp-navy">${escHtml(catTitles[category] || 'System Report')}</h3>
            <div class="text-xs text-slate-500">Period: <strong class="uppercase">${escHtml(period)}</strong> • Generated: ${new Date(data.generatedAt).toLocaleString()} by ${escHtml(data.generatedBy)}</div>
          </div>
        </div>
        <div class="text-right font-mono text-[11px] text-slate-500">
          <div>Document Ref: <strong>RPT-${Date.now().toString().slice(-6)}</strong></div>
          <div>Source: <strong>Firebase / VitaCall DB</strong></div>
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div class="text-slate-500">Registered Accounts</div>
          <div class="text-xl font-black text-slate-900 mt-0.5">${s.totalUsers || 0} <span class="text-xs font-normal text-slate-500">(${s.totalStudents || 0} Students)</span></div>
        </div>
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div class="text-slate-500">Checkup Requests</div>
          <div class="text-xl font-black text-teal-700 mt-0.5">${s.requestsInPeriod || 0} <span class="text-xs font-normal text-slate-500">(${s.completedCheckupsInPeriod || 0} Done)</span></div>
        </div>
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div class="text-slate-500">Certificates Issued</div>
          <div class="text-xl font-black text-emerald-700 mt-0.5">${s.certificatesInPeriod || 0}</div>
        </div>
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div class="text-slate-500">Logins / Failed</div>
          <div class="text-xl font-black text-indigo-700 mt-0.5">${s.loginsInPeriod || 0} <span class="text-xs font-normal text-rose-600">(${s.failedLoginsInPeriod || 0} failed)</span></div>
        </div>
      </div>

      <div class="overflow-x-auto">
        ${tableHtml}
      </div>

      <div class="pt-4 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
        <span>Certified True System Extract • USTP Villanueva Student Health &amp; Wellness Center</span>
        <span>Authorized Administrator: <strong>${escHtml(state.currentUser ? state.currentUser.name : 'Admin')}</strong></span>
      </div>
    `;
  } catch (err) {
    console.error('Report generation error:', err);
  }
}

function exportAdminReportExcel() {
  if (!state.reportData) {
    showToast('Generating report data first...', 'info');
    generateAdminReport(true);
    return;
  }
  const cat = state.reportData.category || 'summary';
  let rows = [];

  if (cat === 'students') {
    rows.push(['Student ID', 'Full Name', 'Email', 'Course & Year', 'Boarding House', 'Status', 'Total Requests', 'Completed', 'Certificates Issued']);
    (state.reportData.studentsReport || []).forEach(s => {
      rows.push([s.studentId, s.name, s.email, s.courseAndYear, s.boardingHouse, s.status, s.totalRequests, s.completedRequests, s.certificatesIssued]);
    });
  } else if (cat === 'personnel') {
    rows.push(['ID', 'Name', 'Role', 'Title', 'PRC License', 'Email', 'Assigned Requests', 'Completed Checkups', 'Certificates Issued']);
    (state.reportData.personnelReport || []).forEach(p => {
      rows.push([p.id, p.name, p.role, p.title, p.licenseNumber, p.email, p.assignedRequests, p.completedCheckups, p.certificatesIssued]);
    });
  } else if (cat === 'logins') {
    rows.push(['Event ID', 'Timestamp', 'User Name', 'Role', 'Action', 'IP Address', 'Details']);
    (state.reportData.loginHistoryReport || []).forEach(l => {
      rows.push([l.id, l.timestamp, l.userName, l.userRole, l.action, l.ipAddress, l.details]);
    });
  } else if (cat === 'activity') {
    rows.push(['Audit ID', 'Timestamp', 'User Name', 'Role', 'Action', 'Target Entity', 'Target ID', 'Details', 'IP Address']);
    (state.reportData.accountActivityReport || []).forEach(l => {
      rows.push([l.id, l.timestamp, l.userName, l.userRole, l.action, l.targetEntity, l.targetId, l.details, l.ipAddress]);
    });
  } else {
    rows.push(['Request ID', 'Created At', 'Student Name', 'Student ID', 'Boarding House', 'Urgency', 'Symptoms', 'Status', 'Certificate ID']);
    (state.reportData.clinicalRequestsReport || []).forEach(r => {
      rows.push([r.id, r.createdAt, r.studentName, r.studentId, r.boardingHouse, r.urgency, (r.symptoms || []).join('; '), r.status, r.certificateId || '']);
    });
  }

  downloadCsvFile(`vitacall-report-${cat}-${Date.now()}.csv`, rows);
  showToast(`Exported ${cat.toUpperCase()} report to Excel-compatible CSV`, 'success');
}

function printAdminReportPdf() {
  document.body.classList.add('printing-report');
  window.print();
  setTimeout(() => {
    document.body.classList.remove('printing-report');
  }, 500);
}

// -------------------------------------------------------------------------
// ADMIN SECTION 5: SECURITY MANAGEMENT
// -------------------------------------------------------------------------

async function loadAdminSecurityData() {
  try {
    const res = await fetch(`${API_BASE}/admin/security`, {
      headers: { 'Authorization': `Bearer ${state.token}` }
    });
    if (res.ok) {
      state.securityData = await res.json();
      renderAdminSecuritySection();
      showToast('Security monitor refreshed', 'info');
    }
  } catch (e) {
    console.error('Security load error:', e);
  }
}

function renderAdminSecuritySection() {
  const sec = state.securityData || {};
  const sum = sec.summary || {};

  const setTxt = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };

  setTxt('secStatSuccessLogins', sum.successfulLogins || 0);
  setTxt('secStatFailedLogins', sum.failedLogins || 0);
  setTxt('secStatUnresolvedAlerts', sum.unresolvedAlerts || 0);
  setTxt('secStatLockedAccounts', sum.lockedAccountsCount || 0);
  setTxt('secStatSessionTimeout', `${sum.sessionTimeoutMinutes || 30}m`);

  const lockedContainer = document.getElementById('securityLockedUsersList');
  if (lockedContainer) {
    const lockedList = sec.lockedUsers || [];
    if (lockedList.length === 0) {
      lockedContainer.innerHTML = `<div class="p-3 bg-white rounded-xl border border-slate-200 text-emerald-700 font-semibold">✓ Zero locked accounts or failed login warnings currently active.</div>`;
    } else {
      lockedContainer.innerHTML = lockedList.map(u => `
        <div class="p-3 bg-white rounded-xl border border-rose-200 flex items-center justify-between gap-2">
          <div>
            <div class="font-bold text-slate-900">${escHtml(u.name)} <span class="text-slate-500 font-normal">(${escHtml(u.email)})</span></div>
            <div class="text-[11px] text-rose-600 font-semibold">Failed Attempts: ${u.failedLoginAttempts} ${u.lockedUntil ? '• Locked until ' + new Date(u.lockedUntil).toLocaleTimeString() : ''}</div>
          </div>
          <button data-fn="unlockAdminUserAccount" data-a1="${escHtml(u.id)}" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] transition">
            Unlock &amp; Reset
          </button>
        </div>
      `).join('');
    }
  }

  renderAdminSecurityTable();
}

function renderAdminSecurityTable() {
  const tbody = document.getElementById('securityEventsTableBody');
  if (!tbody) return;

  const filterType = ((document.getElementById('securityFilterType') || {}).value) || 'all';
  let events = (state.securityData && state.securityData.securityEvents) || [];
  if (filterType !== 'all') {
    events = events.filter(e => e.type === filterType);
  }

  if (events.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="p-6 text-center text-slate-400">No security events match this filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = events.slice(0, 40).map(e => {
    const sevBadge = e.severity === 'critical' || e.severity === 'high'
      ? 'bg-rose-100 text-rose-800 border-rose-200'
      : (e.severity === 'medium' ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-slate-100 text-slate-700 border-slate-200');

    return `
      <tr class="hover:bg-slate-50 transition">
        <td class="p-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">${new Date(e.timestamp).toLocaleString()}</td>
        <td class="p-3"><span class="font-mono font-bold text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-800">${escHtml(e.type)}</span></td>
        <td class="p-3"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${sevBadge}">${escHtml(e.severity || 'low')}</span></td>
        <td class="p-3">
          <div class="font-bold text-slate-900">${escHtml(e.userName || e.email)}</div>
          <div class="text-[10px] text-slate-500">${escHtml(e.email || '')}</div>
        </td>
        <td class="p-3 text-slate-700 max-w-xs">${escHtml(e.details)}</td>
        <td class="p-3 font-mono text-slate-500">${escHtml(e.ipAddress)}</td>
        <td class="p-3 text-right whitespace-nowrap">
          ${e.resolved
        ? `<span class="text-emerald-700 font-bold text-[11px]">✓ Verified</span>`
        : `<button data-fn="resolveSecurityEvent" data-a1="${escHtml(e.id)}" class="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-[11px] transition">Mark Resolved</button>`
      }
        </td>
      </tr>
    `;
  }).join('');
}

async function resolveSecurityEvent(eventId) {
  try {
    const res = await fetch(`${API_BASE}/admin/security/events/${eventId}/resolve`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${state.token}` }
    });
    if (res.ok) {
      showToast('Security alert marked as resolved', 'success');
      await refreshData(true);
    }
  } catch (err) {
    showToast('Could not resolve security event', 'error');
  }
}

async function unlockAdminUserAccount(userId) {
  try {
    const res = await fetch(`${API_BASE}/admin/security/unlock-user/${userId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ activate: true })
    });
    if (res.ok) {
      showToast('Account unlocked and failed login counter reset', 'success');
      await refreshData(true);
    }
  } catch (err) {
    showToast('Failed to unlock account', 'error');
  }
}

// -------------------------------------------------------------------------
// ADMIN SECTION 6: DATA MANAGEMENT & BACKUP
// -------------------------------------------------------------------------

function renderAdminDataSection() {
  renderAdminBackupsList();
  switchDataRecordTab(state.dataCollectionTab || 'requests');
}

function renderAdminBackupsList() {
  const container = document.getElementById('adminBackupsList');
  if (!container) return;

  const list = state.backups || [];
  if (list.length === 0) {
    container.innerHTML = `<div class="col-span-2 p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-500 text-center">No in-app snapshots created yet. Click <strong>"Create Snapshot Restore Point"</strong> above to save an instant restore point.</div>`;
    return;
  }

  container.innerHTML = list.map(b => `
    <div class="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
      <div>
        <div class="font-bold text-slate-900">${escHtml(b.name)}</div>
        <div class="text-[11px] text-slate-500">${new Date(b.createdAt).toLocaleString()} • By ${escHtml(b.createdBy)}</div>
        <div class="text-[10px] font-mono text-indigo-700 mt-1">
          Users: ${(b.counts && b.counts.users) || 0} | Requests: ${(b.counts && b.counts.requests) || 0} | Certs: ${(b.counts && b.counts.certificates) || 0}
        </div>
      </div>
      <div class="flex items-center gap-1.5 flex-shrink-0">
        <button data-fn="confirmRestoreSnapshot" data-a1="${escHtml(b.id)}" data-a2="${escHtml(b.name)}" class="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-[11px] transition">
          Restore
        </button>
        <button data-fn="confirmDeleteSnapshot" data-a1="${escHtml(b.id)}" class="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 transition">
          <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    </div>
  `).join('');
  if (window.lucide) window.lucide.createIcons();
}

async function createInAppBackupSnapshot() {
  const snapName = `Snapshot ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  try {
    const res = await fetch(`${API_BASE}/admin/backups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify({ name: snapName })
    });
    if (res.ok) {
      showToast('System backup restore point created!', 'success');
      await refreshData(true);
    }
  } catch (err) {
    showToast('Failed to create backup snapshot', 'error');
  }
}

function confirmRestoreSnapshot(snapId, snapName) {
  openConfirmActionModal(
    'Restore System Database from Snapshot',
    `Are you sure you want to restore the entire database to "${snapName}"? Current records will be replaced with the snapshot state. Re-enter your Administrator password to proceed.`,
    async (confirmPassword) => {
      try {
        const res = await fetch(`${API_BASE}/admin/backups/${snapId}/restore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmPassword })
        });
        const data = await res.json();
        if (res.ok) {
          showToast(`Database restored from "${snapName}"`, 'success');
          await refreshData(true);
        } else {
          showToast(data.error || 'Snapshot restore failed', 'error');
        }
      } catch (err) {
        showToast('Error restoring snapshot', 'error');
      }
    },
    true
  );
}

function confirmDeleteSnapshot(snapId) {
  openConfirmActionModal(
    'Delete Backup Snapshot',
    'Are you sure you want to delete this saved restore point?',
    async () => {
      try {
        const res = await fetch(`${API_BASE}/admin/backups/${snapId}`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${state.token}` }
        });
        if (res.ok) {
          showToast('Backup snapshot deleted', 'info');
          await refreshData(true);
        }
      } catch (err) {
        showToast('Error deleting snapshot', 'error');
      }
    }
  );
}

function switchDataRecordTab(collection) {
  state.dataCollectionTab = collection;
  const bReq = document.getElementById('dataTabBtnRequests');
  const bClin = document.getElementById('dataTabBtnClinical');
  const bCert = document.getElementById('dataTabBtnCertificates');
  const addBtn = document.getElementById('btnAddAdminRecord');

  [bReq, bClin, bCert].forEach(b => {
    if (b) b.className = 'data-col-tab px-3.5 py-2 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition';
  });
  const activeBtn = collection === 'clinicalRecords' ? bClin : (collection === 'certificates' ? bCert : bReq);
  if (activeBtn) activeBtn.className = 'data-col-tab px-3.5 py-2 rounded-xl bg-ustp-navy text-white transition';

  if (addBtn) {
    addBtn.classList.toggle('hidden', collection === 'certificates');
  }

  renderAdminDataRecordsTable();
}

function renderAdminDataRecordsTable() {
  const thead = document.getElementById('adminDataRecordsTableHead');
  const tbody = document.getElementById('adminDataRecordsTableBody');
  if (!thead || !tbody) return;

  const col = state.dataCollectionTab || 'requests';
  const q = ((document.getElementById('dataRecordsSearch') || {}).value || '').toLowerCase().trim();

  if (col === 'requests') {
    thead.innerHTML = `
      <tr>
        <th class="p-3">Request ID</th>
        <th class="p-3">Student</th>
        <th class="p-3">Boarding House</th>
        <th class="p-3">Urgency</th>
        <th class="p-3">Status</th>
        <th class="p-3">Created</th>
        <th class="p-3 text-right">Actions</th>
      </tr>
    `;
    let items = [...(state.requests || [])];
    if (q) {
      items = items.filter(r =>
        (r.id || '').toLowerCase().includes(q) ||
        (r.studentName || '').toLowerCase().includes(q) ||
        (r.boardingHouse || '').toLowerCase().includes(q)
      );
    }
    tbody.innerHTML = items.length === 0
      ? `<tr><td colspan="7" class="p-6 text-center text-slate-400">No request records found.</td></tr>`
      : items.map(r => `
        <tr class="hover:bg-slate-50">
          <td class="p-3 font-mono font-bold">${escHtml(r.id)}</td>
          <td class="p-3 font-bold">${escHtml(r.studentName)} <span class="text-slate-400 font-normal">(${escHtml(r.studentId)})</span></td>
          <td class="p-3 text-slate-600">${escHtml(r.boardingHouse)}</td>
          <td class="p-3 uppercase font-bold text-[10px]">${escHtml(r.urgency)}</td>
          <td class="p-3 uppercase font-bold text-[10px] text-teal-700">${escHtml(r.status)}</td>
          <td class="p-3 text-slate-500">${new Date(r.createdAt).toLocaleDateString()}</td>
          <td class="p-3 text-right space-x-1">
            <button data-fn="openAdminRecordModal" data-a1="requests" data-a2="${escHtml(r.id)}" class="px-2.5 py-1 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-[11px]">Edit</button>
            <button data-fn="confirmDeleteSystemRecord" data-a1="requests" data-a2="${escHtml(r.id)}" class="px-2.5 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-[11px]">Delete</button>
          </td>
        </tr>
      `).join('');
  } else if (col === 'clinicalRecords') {
    thead.innerHTML = `
      <tr>
        <th class="p-3">Record ID</th>
        <th class="p-3">Patient</th>
        <th class="p-3">Examiner</th>
        <th class="p-3">Diagnosis</th>
        <th class="p-3">Exam Date</th>
        <th class="p-3 text-right">Actions</th>
      </tr>
    `;
    let items = [...(state.clinicalRecords || [])];
    if (q) {
      items = items.filter(c =>
        (c.id || '').toLowerCase().includes(q) ||
        (c.patientName || '').toLowerCase().includes(q) ||
        (c.diagnosis || '').toLowerCase().includes(q)
      );
    }
    tbody.innerHTML = items.length === 0
      ? `<tr><td colspan="6" class="p-6 text-center text-slate-400">No clinical records found.</td></tr>`
      : items.map(c => `
        <tr class="hover:bg-slate-50">
          <td class="p-3 font-mono font-bold">${escHtml(c.id)}</td>
          <td class="p-3 font-bold">${escHtml(c.patientName)}</td>
          <td class="p-3 text-slate-600">${escHtml(c.examinerName)}</td>
          <td class="p-3 text-slate-800 max-w-xs truncate">${escHtml(c.diagnosis)}</td>
          <td class="p-3 text-slate-500">${new Date(c.dateExamined).toLocaleDateString()}</td>
          <td class="p-3 text-right space-x-1">
            <span class="px-2 py-1 rounded bg-slate-100 text-slate-500 font-semibold text-[10px]">Clinical Record Read-Only</span>
          </td>
        </tr>
      `).join('');
  } else {
    thead.innerHTML = `
      <tr>
        <th class="p-3">Verification Code</th>
        <th class="p-3">Student</th>
        <th class="p-3">Diagnosis</th>
        <th class="p-3">Issued By</th>
        <th class="p-3">Status</th>
        <th class="p-3 text-right">Actions</th>
      </tr>
    `;
    let items = [...(state.certificates || [])];
    if (q) {
      items = items.filter(c =>
        (c.verificationCode || '').toLowerCase().includes(q) ||
        (c.studentName || '').toLowerCase().includes(q) ||
        (c.diagnosis || '').toLowerCase().includes(q)
      );
    }
    tbody.innerHTML = items.length === 0
      ? `<tr><td colspan="6" class="p-6 text-center text-slate-400">No certificates found.</td></tr>`
      : items.map(c => `
        <tr class="hover:bg-slate-50">
          <td class="p-3 font-mono font-bold text-ustp-navy">${escHtml(c.verificationCode)}</td>
          <td class="p-3 font-bold">${escHtml(c.studentName)}</td>
          <td class="p-3 text-slate-700 max-w-xs truncate">${escHtml(c.diagnosis)}</td>
          <td class="p-3 text-slate-600">${escHtml(c.issuerName)}</td>
          <td class="p-3 uppercase font-bold text-[10px] text-emerald-700">${escHtml(c.status || 'valid')}</td>
          <td class="p-3 text-right space-x-1">
            <button data-fn="downloadCertificatePdf" data-a1="${escHtml(c.verificationCode || c.id)}" class="px-2.5 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-[11px]">PDF</button>
            <button data-fn="viewCertificate" data-a1="${escHtml(c.verificationCode || c.id)}" class="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px]">View</button>
            ${c.status !== 'revoked' ? `<button data-fn="revokeAdminCertificate" data-a1="${escHtml(c.id)}" class="px-2.5 py-1 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold text-[11px]">Revoke</button>` : ''}
          </td>
        </tr>
      `).join('');
  }
}

function openAdminRecordModal(collection = null, recordId = null) {
  const col = collection || state.dataCollectionTab || 'requests';
  document.getElementById('adminRecordCollection').value = col;
  document.getElementById('adminRecordId').value = recordId || '';
  const fieldsContainer = document.getElementById('adminRecordDynamicFields');
  const titleEl = document.getElementById('adminRecordModalTitle');

  if (col === 'requests') {
    const item = recordId ? (state.requests || []).find(r => r.id === recordId) : {};
    titleEl.textContent = recordId ? `Edit Request ${recordId}` : 'Add Checkup Request Record';
    fieldsContainer.innerHTML = `
      <div class="grid grid-cols-2 gap-2.5">
        <div>
          <label class="block font-bold text-slate-700 mb-1">Student Name</label>
          <input type="text" id="recReqStudentName" value="${escHtml(item.studentName || '')}" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl" required>
        </div>
        <div>
          <label class="block font-bold text-slate-700 mb-1">Student ID</label>
          <input type="text" id="recReqStudentId" value="${escHtml(item.studentId || '2026-30100')}" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl" required>
        </div>
      </div>
      <div>
        <label class="block font-bold text-slate-700 mb-1">Boarding House &amp; Room</label>
        <input type="text" id="recReqDorm" value="${escHtml(item.boardingHouse || '')}" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl" required>
      </div>
      <div class="grid grid-cols-2 gap-2.5">
        <div>
          <label class="block font-bold text-slate-700 mb-1">Urgency</label>
          <select id="recReqUrgency" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold">
            <option value="mild" ${item.urgency === 'mild' ? 'selected' : ''}>Mild</option>
            <option value="moderate" ${(!item.urgency || item.urgency === 'moderate') ? 'selected' : ''}>Moderate</option>
            <option value="severe" ${item.urgency === 'severe' ? 'selected' : ''}>Severe</option>
          </select>
        </div>
        <div>
          <label class="block font-bold text-slate-700 mb-1">Status</label>
          <select id="recReqStatus" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold">
            <option value="pending" ${item.status === 'pending' ? 'selected' : ''}>Pending</option>
            <option value="assigned" ${item.status === 'assigned' ? 'selected' : ''}>Assigned</option>
            <option value="en_route" ${item.status === 'en_route' ? 'selected' : ''}>En Route</option>
            <option value="in_progress" ${item.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
            <option value="completed" ${item.status === 'completed' ? 'selected' : ''}>Completed</option>
            <option value="cancelled" ${item.status === 'cancelled' ? 'selected' : ''}>Cancelled</option>
          </select>
        </div>
      </div>
      <div>
        <label class="block font-bold text-slate-700 mb-1">Symptoms (comma-separated)</label>
        <input type="text" id="recReqSymptoms" value="${escHtml((item.symptoms || ['High Fever']).join(', '))}" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl" required>
      </div>
    `;
  } else if (col === 'clinicalRecords') {
    const item = recordId ? (state.clinicalRecords || []).find(c => c.id === recordId) : {};
    titleEl.textContent = recordId ? `Edit Clinical Record ${recordId}` : 'Add Clinical Record';
    fieldsContainer.innerHTML = `
      <div>
        <label class="block font-bold text-slate-700 mb-1">Patient Name</label>
        <input type="text" id="recClinPatient" value="${escHtml(item.patientName || '')}" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl" required>
      </div>
      <div>
        <label class="block font-bold text-slate-700 mb-1">Clinical Diagnosis</label>
        <input type="text" id="recClinDiagnosis" value="${escHtml(item.diagnosis || '')}" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl" required>
      </div>
      <div>
        <label class="block font-bold text-slate-700 mb-1">Prescription &amp; Care Notes</label>
        <textarea id="recClinRx" rows="3" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl">${escHtml(item.prescriptionAndCare || '')}</textarea>
      </div>
    `;
  } else if (col === 'certificates') {
    const item = recordId ? (state.certificates || []).find(c => c.id === recordId) : {};
    titleEl.textContent = `Edit Certificate ${item.verificationCode || recordId}`;
    fieldsContainer.innerHTML = `
      <div>
        <label class="block font-bold text-slate-700 mb-1">Diagnosis on Certificate</label>
        <input type="text" id="recCertDiagnosis" value="${escHtml(item.diagnosis || '')}" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl" required>
      </div>
      <div>
        <label class="block font-bold text-slate-700 mb-1">Excused Dates Text</label>
        <input type="text" id="recCertExcused" value="${escHtml(item.excusedDates || '')}" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl" required>
      </div>
      <div>
        <label class="block font-bold text-slate-700 mb-1">Certificate Validity Status</label>
        <select id="recCertStatus" class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold">
          <option value="valid" ${item.status === 'valid' ? 'selected' : ''}>Valid (Official)</option>
          <option value="revoked" ${item.status === 'revoked' ? 'selected' : ''}>Revoked</option>
        </select>
      </div>
    `;
  }

  document.getElementById('adminRecordModal').classList.remove('hidden');
}

async function submitAdminRecordForm(e) {
  e.preventDefault();
  const col = document.getElementById('adminRecordCollection').value;
  const id = document.getElementById('adminRecordId').value;

  let payload = {};
  if (col === 'requests') {
    payload = {
      studentName: document.getElementById('recReqStudentName').value.trim(),
      studentId: document.getElementById('recReqStudentId').value.trim(),
      boardingHouse: document.getElementById('recReqDorm').value.trim(),
      urgency: document.getElementById('recReqUrgency').value,
      status: document.getElementById('recReqStatus').value,
      symptoms: document.getElementById('recReqSymptoms').value.split(',').map(s => s.trim()).filter(Boolean)
    };
  } else if (col === 'clinicalRecords') {
    payload = {
      patientName: document.getElementById('recClinPatient').value.trim(),
      diagnosis: document.getElementById('recClinDiagnosis').value.trim(),
      prescriptionAndCare: document.getElementById('recClinRx').value.trim()
    };
  } else if (col === 'certificates') {
    payload = {
      diagnosis: document.getElementById('recCertDiagnosis').value.trim(),
      excusedDates: document.getElementById('recCertExcused').value.trim(),
      status: document.getElementById('recCertStatus').value
    };
  }

  try {
    const url = id ? `${API_BASE}/admin/records/${col}/${id}` : `${API_BASE}/admin/records/${col}`;
    const method = id ? 'PUT' : 'POST';
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      document.getElementById('adminRecordModal').classList.add('hidden');
      showToast('System record saved!', 'success');
      await refreshData(true);
    } else {
      const err = await res.json();
      showToast(err.error || 'Could not save record', 'error');
    }
  } catch (err) {
    showToast('Server error saving record', 'error');
  }
}

function confirmDeleteSystemRecord(collection, recordId) {
  openConfirmActionModal(
    'Delete System Record',
    `Are you sure you want to permanently delete record "${recordId}" from ${collection}? This action cannot be undone.`,
    async (confirmPassword) => {
      try {
        const res = await fetch(`${API_BASE}/admin/records/${collection}/${recordId}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmPassword })
        });
        if (res.ok) {
          showToast(`Record ${recordId} deleted`, 'info');
          await refreshData(true);
        } else {
          const data = await res.json().catch(() => ({}));
          showToast(data.error || 'Failed to delete record', 'error');
        }
      } catch (err) {
        showToast('Failed to delete record', 'error');
      }
    },
    true
  );
}

function exportCurrentCollectionCsv() {
  const col = state.dataCollectionTab || 'requests';
  let rows = [];
  if (col === 'requests') {
    rows.push(['ID', 'Student Name', 'Student ID', 'Boarding House', 'Urgency', 'Status', 'Created At']);
    (state.requests || []).forEach(r => rows.push([r.id, r.studentName, r.studentId, r.boardingHouse, r.urgency, r.status, r.createdAt]));
  } else if (col === 'clinicalRecords') {
    rows.push(['ID', 'Request ID', 'Patient Name', 'Examiner', 'Diagnosis', 'Date Examined']);
    (state.clinicalRecords || []).forEach(c => rows.push([c.id, c.requestId, c.patientName, c.examinerName, c.diagnosis, c.dateExamined]));
  } else {
    rows.push(['Certificate ID', 'Verification Code', 'Student Name', 'Diagnosis', 'Excused Dates', 'Issuer', 'Status']);
    (state.certificates || []).forEach(c => rows.push([c.id, c.verificationCode, c.studentName, c.diagnosis, c.excusedDates, c.issuerName, c.status]));
  }
  downloadCsvFile(`vitacall-${col}-export.csv`, rows);
  showToast(`Exported ${col} collection to CSV`, 'success');
}

function exportDatabaseBackup() {
  window.open(`${API_BASE}/admin/backup`, '_blank');
}

async function restoreDatabaseBackup(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (evt) => {
    try {
      const backupJson = JSON.parse(evt.target.result);
      openConfirmActionModal(
        'Restore Database from Backup File',
        `Are you sure you want to overwrite current database records with backup file "${file.name}"?`,
        async (confirmPassword) => {
          const res = await fetch(`${API_BASE}/admin/restore`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...backupJson, confirmPassword })
          });
          if (res.ok) {
            showToast('Database successfully restored!', 'success');
            await refreshData(true);
          } else {
            const data = await res.json().catch(() => ({}));
            showToast(data.error || 'Restore failed', 'error');
          }
        },
        true
      );
    } catch (err) {
      showToast('Invalid backup JSON file', 'error');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
}

// -------------------------------------------------------------------------
// ADMIN SECTION 7: NOTIFICATIONS & ANNOUNCEMENTS
// -------------------------------------------------------------------------

function renderAdminAnnouncementsSection() {
  const listEl = document.getElementById('adminAnnouncementsList');
  const histEl = document.getElementById('adminNotificationHistoryList');

  if (listEl) {
    const list = state.announcements || [];
    if (list.length === 0) {
      listEl.innerHTML = `<div class="p-6 text-center text-slate-400">No announcements published yet.</div>`;
    } else {
      listEl.innerHTML = list.map(a => `
        <div class="p-4 rounded-xl border ${a.isPinned ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200 bg-slate-50/70'} space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 flex-wrap">
              ${a.isPinned ? `<span class="bg-amber-200 text-amber-900 text-[10px] font-bold px-2 py-0.5 rounded uppercase">📌 Pinned</span>` : ''}
              <span class="bg-indigo-100 text-indigo-800 text-[10px] font-bold px-2 py-0.5 rounded uppercase">Target: ${escHtml(a.targetRole)}</span>
              <span class="bg-slate-200 text-slate-800 text-[10px] font-bold px-2 py-0.5 rounded uppercase">${escHtml(a.priority)}</span>
            </div>
            <div class="flex items-center gap-1">
              <button data-fn="editAdminAnnouncement" data-a1="${escHtml(a.id)}" class="px-2 py-1 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-[11px]">Edit</button>
              <button data-fn="confirmDeleteAnnouncement" data-a1="${escHtml(a.id)}" class="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-[11px]">Delete</button>
            </div>
          </div>
          <h4 class="font-bold text-slate-900 text-sm">${escHtml(a.title)}</h4>
          <p class="text-slate-600 text-xs leading-relaxed">${escHtml(a.message)}</p>
          <div class="text-[10px] text-slate-400 flex items-center justify-between pt-1">
            <span>By ${escHtml(a.authorName)} • ${new Date(a.createdAt).toLocaleString()}</span>
            ${a.expiresAt ? `<span>Expires: ${escHtml(a.expiresAt)}</span>` : ''}
          </div>
        </div>
      `).join('');
    }
  }

  if (histEl) {
    const notifs = state.notifications || [];
    if (notifs.length === 0) {
      histEl.innerHTML = `<div class="p-4 text-center text-slate-400">No recent notifications in history.</div>`;
    } else {
      histEl.innerHTML = notifs.slice(0, 25).map(n => `
        <div class="py-2.5 flex items-start justify-between gap-2">
          <div>
            <div class="font-bold text-slate-800">${escHtml(n.title)}</div>
            <div class="text-slate-600 text-[11px]">${escHtml(n.message)}</div>
          </div>
          <span class="text-[10px] text-slate-400 whitespace-nowrap">${new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
      `).join('');
    }
  }
}

function editAdminAnnouncement(annId) {
  const a = (state.announcements || []).find(item => item.id === annId);
  if (!a) return;

  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  setVal('annEditId', a.id);
  setVal('annTitleInput', a.title || '');
  setVal('annTargetRole', a.targetRole || 'all');
  setVal('annPriority', a.priority || 'info');
  setVal('annMessageInput', a.message || '');
  setVal('annScheduledAt', a.scheduledAt ? String(a.scheduledAt).slice(0, 10) : '');
  setVal('annExpiresAt', a.expiresAt ? String(a.expiresAt).slice(0, 10) : '');
  const pinEl = document.getElementById('annIsPinned');
  if (pinEl) pinEl.checked = Boolean(a.isPinned);

  const btnTextEl = document.getElementById('btnSubmitAnnouncementText');
  if (btnTextEl) btnTextEl.textContent = 'Update Announcement';
  const cancelBtn = document.getElementById('btnCancelAnnEdit');
  if (cancelBtn) cancelBtn.classList.remove('hidden');
}

function resetAnnouncementForm() {
  const form = document.getElementById('adminAnnouncementForm');
  if (form) form.reset();
  const editIdEl = document.getElementById('annEditId');
  if (editIdEl) editIdEl.value = '';
  const btnTextEl = document.getElementById('btnSubmitAnnouncementText');
  if (btnTextEl) btnTextEl.textContent = 'Publish & Broadcast Announcement';
  const cancelBtn = document.getElementById('btnCancelAnnEdit');
  if (cancelBtn) cancelBtn.classList.add('hidden');
}

async function submitAdminAnnouncement(e) {
  e.preventDefault();
  const editIdEl = document.getElementById('annEditId');
  const editId = editIdEl ? editIdEl.value.trim() : '';

  const payload = {
    title: (document.getElementById('annTitleInput')?.value || '').trim(),
    targetRole: document.getElementById('annTargetRole')?.value || 'all',
    priority: document.getElementById('annPriority')?.value || 'info',
    message: (document.getElementById('annMessageInput')?.value || '').trim(),
    scheduledAt: (document.getElementById('annScheduledAt')?.value || '').trim() || null,
    expiresAt: (document.getElementById('annExpiresAt')?.value || '').trim() || null,
    isPinned: Boolean(document.getElementById('annIsPinned')?.checked),
    sendNotification: Boolean(document.getElementById('annSendNotif')?.checked)
  };

  setButtonLoading('btnSubmitAnnouncement', true);
  try {
    const url = editId ? `${API_BASE}/admin/announcements/${encodeURIComponent(editId)}` : `${API_BASE}/admin/announcements`;
    const method = editId ? 'PUT' : 'POST';
    const headers = { 'Content-Type': 'application/json' };
    if (state.token) headers['Authorization'] = `Bearer ${state.token}`;

    const res = await fetch(url, {
      method,
      headers,
      body: JSON.stringify(payload)
    });

    const rawText = await res.text();
    let data = null;
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch (parseErr) {
      console.error('Non-JSON response from announcement API:', { status: res.status, body: rawText, parseErr });
      data = { error: `Unexpected server response (HTTP ${res.status})` };
    }

    if (!res.ok) {
      console.error('Announcement save failed:', { status: res.status, body: rawText });
      showToast((data && data.error) || `Could not save announcement (HTTP ${res.status})`, 'error');
      return;
    }

    // Restore button innerHTML BEFORE resetting form so #btnSubmitAnnouncementText exists in DOM
    setButtonLoading('btnSubmitAnnouncement', false);
    resetAnnouncementForm();
    showToast((data && data.message) || 'Announcement published!', 'success');
    await refreshData(true);
  } catch (err) {
    console.error('Error publishing announcement:', err);
    showToast((err && err.message) ? `Announcement error: ${err.message}` : 'Unable to publish announcement.', 'error');
  } finally {
    setButtonLoading('btnSubmitAnnouncement', false);
  }
}

function confirmDeleteAnnouncement(annId) {
  openConfirmActionModal(
    'Delete Announcement',
    'Are you sure you want to delete this system announcement?',
    async () => {
      try {
        const headers = state.token ? { 'Authorization': `Bearer ${state.token}` } : {};
        const res = await fetch(`${API_BASE}/admin/announcements/${encodeURIComponent(annId)}`, {
          method: 'DELETE',
          headers
        });
        const rawText = await res.text();
        let data = null;
        try { data = rawText ? JSON.parse(rawText) : {}; } catch (_) {}
        if (res.ok) {
          showToast((data && data.message) || 'Announcement deleted', 'info');
          await refreshData(true);
        } else {
          console.error('Announcement delete failed:', { status: res.status, body: rawText });
          showToast((data && data.error) || `Failed to delete announcement (HTTP ${res.status})`, 'error');
        }
      } catch (err) {
        console.error('Error deleting announcement:', err);
        showToast((err && err.message) ? err.message : 'Failed to delete announcement', 'error');
      }
    }
  );
}

// -------------------------------------------------------------------------
// ADMIN SECTION 8: SYSTEM SETTINGS
// -------------------------------------------------------------------------

function renderAdminSettingsSection() {
  const s = state.systemSettings || {};
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el && v !== undefined) el.value = v;
  };
  const setChk = (id, v) => {
    const el = document.getElementById(id);
    if (el && v !== undefined) el.checked = Boolean(v);
  };

  setVal('sysSettingName', s.systemName || 'VitaCall');
  setVal('sysSettingCampus', s.campusName || 'Villanueva Campus');
  setVal('sysSettingSubtitle', s.systemSubtitle || 'Mobile Health Request & Monitoring');
  setVal('sysSettingLogo', s.logoUrl || 'assets/ustp-logo.svg');
  setVal('sysSettingClinicHotline', s.clinicHotline || '0920-111-8899');
  setVal('sysSettingEmergencyHotline', s.emergencyHotline || '0917-882-8911');
  setVal('sysSettingHours', s.operatingHours || 'Monday - Saturday, 7:00 AM - 7:00 PM');
  setVal('sysSettingCertDays', s.defaultCertValidityDays || 7);

  setChk('sysSettingAllowReg', s.allowRegistration !== false);
  setChk('sysSettingRequireApproval', Boolean(s.requireAccountApproval));
  setChk('sysSettingEnforceEmail', Boolean(s.enforceUstpEmail));

  setVal('sysSettingMaxFailed', s.maxFailedLoginAttempts || 5);
  setVal('sysSettingLockoutMins', s.lockoutDurationMinutes || 15);
  setVal('sysSettingSessionTimeout', s.sessionTimeoutMinutes || 30);

  setChk('sysSettingEnableAnnouncements', s.enableAnnouncementsBanner !== false);
  setChk('sysSettingAutoNotifySevere', s.autoNotifyPersonnelOnSevere !== false);
  setChk('sysSettingMaintenanceMode', Boolean(s.maintenanceMode));
  setVal('sysSettingMaintenanceMsg', s.maintenanceMessage || '');

  const fbSync = (state.systemInfo && state.systemInfo.firebaseSync) || null;
  const fbBadge = document.getElementById('fbSyncBadge');
  const fbLast = document.getElementById('fbSyncLastSuccess');
  const fbDocs = document.getElementById('fbSyncDocsWritten');
  const fbErr = document.getElementById('fbSyncLastError');
  if (fbBadge && fbSync) {
    fbBadge.textContent = fbSync.enabled ? 'ON (Minimal Allowlist)' : 'OFF (Default)';
    fbBadge.className = fbSync.enabled
      ? 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800'
      : 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600';
    if (fbLast) fbLast.textContent = fbSync.lastSuccessAt ? new Date(fbSync.lastSuccessAt).toLocaleString() : 'Never';
    if (fbDocs) fbDocs.textContent = String(fbSync.documentsWritten || 0);
    if (fbErr) {
      if (fbSync.lastError) {
        fbErr.textContent = `Last Error: ${fbSync.lastError}`;
        fbErr.classList.remove('hidden');
      } else {
        fbErr.classList.add('hidden');
      }
    }
  }

  const infoCard = document.getElementById('adminSystemInfoCard');
  if (infoCard) {
    const info = state.systemInfo || {};
    const cols = info.collectionsCount || {};
    infoCard.innerHTML = `
      <div class="p-2.5 bg-white rounded-xl border border-slate-200 flex justify-between">
        <span class="text-slate-500">System Release Version</span>
        <span class="font-mono font-bold text-slate-900">${escHtml(info.version || '2.4.0-USTP-Enterprise')}</span>
      </div>
      <div class="p-2.5 bg-white rounded-xl border border-slate-200 flex justify-between">
        <span class="text-slate-500">Firebase Project ID</span>
        <span class="font-mono font-bold text-indigo-700">${escHtml(info.firebaseProjectId || 'vitacall-ustp-villanueva')}</span>
      </div>
      <div class="p-2.5 bg-white rounded-xl border border-slate-200 flex justify-between">
        <span class="text-slate-500">Database &amp; Security Rules</span>
        <span class="font-bold text-emerald-700">✓ Firestore &amp; RTDB Enforced</span>
      </div>
      <div class="p-2.5 bg-white rounded-xl border border-slate-200 flex justify-between">
        <span class="text-slate-500">Runtime &amp; Storage Footprint</span>
        <span class="font-mono text-slate-800">${escHtml(info.nodeVersion || 'Node.js')} • ${info.databaseSizeKb || 42} KB</span>
      </div>
      <div class="p-2.5 bg-white rounded-xl border border-slate-200">
        <div class="text-slate-500 mb-1">Synchronized Collections Count</div>
        <div class="flex flex-wrap gap-1.5 font-mono text-[10px]">
          <span class="px-2 py-0.5 bg-slate-100 rounded">users: ${cols.users || 0}</span>
          <span class="px-2 py-0.5 bg-slate-100 rounded">requests: ${cols.requests || 0}</span>
          <span class="px-2 py-0.5 bg-slate-100 rounded">clinical: ${cols.clinicalRecords || 0}</span>
          <span class="px-2 py-0.5 bg-slate-100 rounded">certs: ${cols.certificates || 0}</span>
          <span class="px-2 py-0.5 bg-slate-100 rounded">auditLogs: ${cols.auditLogs || 0}</span>
        </div>
      </div>
    `;
  }
}

async function saveAdminSystemSettings(e) {
  e.preventDefault();
  const payload = {
    systemName: document.getElementById('sysSettingName').value.trim(),
    campusName: document.getElementById('sysSettingCampus').value.trim(),
    systemSubtitle: document.getElementById('sysSettingSubtitle').value.trim(),
    logoUrl: document.getElementById('sysSettingLogo').value.trim(),
    clinicHotline: document.getElementById('sysSettingClinicHotline').value.trim(),
    emergencyHotline: document.getElementById('sysSettingEmergencyHotline').value.trim(),
    operatingHours: document.getElementById('sysSettingHours').value.trim(),
    defaultCertValidityDays: Number(document.getElementById('sysSettingCertDays').value) || 7,
    allowRegistration: document.getElementById('sysSettingAllowReg').checked,
    requireAccountApproval: document.getElementById('sysSettingRequireApproval').checked,
    enforceUstpEmail: document.getElementById('sysSettingEnforceEmail').checked,
    maxFailedLoginAttempts: Number(document.getElementById('sysSettingMaxFailed').value) || 5,
    lockoutDurationMinutes: Number(document.getElementById('sysSettingLockoutMins').value) || 15,
    sessionTimeoutMinutes: Number(document.getElementById('sysSettingSessionTimeout').value) || 30,
    enableAnnouncementsBanner: document.getElementById('sysSettingEnableAnnouncements').checked,
    autoNotifyPersonnelOnSevere: document.getElementById('sysSettingAutoNotifySevere').checked,
    maintenanceMode: document.getElementById('sysSettingMaintenanceMode').checked,
    maintenanceMessage: document.getElementById('sysSettingMaintenanceMsg').value.trim()
  };

  setButtonLoading('btnSaveSystemSettings', true);
  try {
    await delay(APP_LOADING_DELAY_MS);
    const res = await fetch(`${API_BASE}/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Could not update system settings', 'error');
      return;
    }

    state.systemSettings = data.settings;
    applySystemSettingsBranding(state.systemSettings);
    showToast('System settings updated and applied globally!', 'success');
    await refreshData(true);
  } catch (err) {
    showToast('Server error updating system settings', 'error');
  } finally {
    setButtonLoading('btnSaveSystemSettings', false);
  }
}

// =========================================================================
// REUSABLE CONFIRMATION DIALOG & CSV DOWNLOAD HELPER
// =========================================================================

function openConfirmActionModal(title, message, onConfirm, requirePassword = false) {
  const modal = document.getElementById('confirmActionModal');
  document.getElementById('confirmActionTitle').textContent = title;
  document.getElementById('confirmActionMessage').textContent = message;
  state._pendingConfirmFn = onConfirm;

  const pwdWrap = document.getElementById('confirmActionPasswordWrap');
  const pwdInput = document.getElementById('confirmActionPasswordInput');
  if (pwdWrap && pwdInput) {
    pwdInput.value = '';
    pwdWrap.classList.toggle('hidden', !requirePassword);
  }

  const btn = document.getElementById('confirmActionExecuteBtn');
  btn.onclick = async () => {
    const enteredPwd = pwdInput ? pwdInput.value : '';
    if (requirePassword && !enteredPwd) {
      showToast('Please re-enter your Administrator password to confirm.', 'warning');
      return;
    }
    const fn = state._pendingConfirmFn;
    closeConfirmActionModal();
    if (typeof fn === 'function') await fn(enteredPwd);
  };

  modal.classList.remove('hidden');
}

function closeConfirmActionModal() {
  const modal = document.getElementById('confirmActionModal');
  if (modal) {
    modal.classList.add('hidden');
    resetPasswordFields(modal, true);
  }
  const pwdInput = document.getElementById('confirmActionPasswordInput');
  if (pwdInput) pwdInput.value = '';
  state._pendingConfirmFn = null;
}

function downloadCsvFile(filename, rows) {
  const csvContent = rows.map(row =>
    row.map(cell => `"${String(cell === null || cell === undefined ? '' : cell).replace(/"/g, '""')}"`).join(',')
  ).join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// =========================================================================
// 7. CHECKUP REQUEST SUBMISSION
// =========================================================================

let _submittingCheckupRequest = false;

function resetCheckupRequestForm() {
  const form = document.getElementById('newRequestForm');
  if (form) form.reset();

  document.querySelectorAll('#newRequestForm input[name="symptom"]').forEach(cb => {
    cb.checked = false;
  });
  const moderateRadio = document.querySelector('#newRequestForm input[name="urgency"][value="moderate"]');
  document.querySelectorAll('#newRequestForm input[name="urgency"]').forEach(r => {
    r.checked = Boolean(moderateRadio && r === moderateRadio);
  });

  const tempEl = document.getElementById('reqTempInput');
  const detailsEl = document.getElementById('reqDetails');
  const prefTimeEl = document.getElementById('reqPreferredTime');
  const canWalkEl = document.getElementById('reqCanWalk');
  const companionEl = document.getElementById('reqHasCompanion');

  if (tempEl) tempEl.value = '';
  if (detailsEl) detailsEl.value = '';
  if (prefTimeEl) prefTimeEl.selectedIndex = 0;
  if (canWalkEl) canWalkEl.checked = false;
  if (companionEl) companionEl.checked = false;
  hideErrorMsg('requestError');
}

function openRequestModal() {
  const user = state.currentUser;
  if (!user) return;
  if (user.role === 'requester' && getEffectiveStudentVerificationStatus(user) !== 'verified') {
    const vStatus = getEffectiveStudentVerificationStatus(user);
    showToast(
      vStatus === 'pending'
        ? 'Your COR is under review. You can request a checkup once approved.'
        : 'Please verify your account by uploading your COR before requesting a checkup.',
      'warning'
    );
    return;
  }

  const shareLoc = !user.settings || user.settings.shareLocationWithResponder !== false;
  document.getElementById('reqBoardingHouse').value = shareLoc ? (user.boardingHouse || '') : '';
  document.getElementById('reqAddress').value = shareLoc ? (user.address || '') : '';
  document.getElementById('reqLandmark').value = shareLoc ? (user.landmark || '') : '';
  document.getElementById('reqPhone').value = user.phone || '';
  hideErrorMsg('requestError');

  document.getElementById('requestModal').classList.remove('hidden');
}

function closeRequestModal() {
  document.getElementById('requestModal').classList.add('hidden');
}

async function submitCheckupRequest(e) {
  e.preventDefault();
  if (_submittingCheckupRequest) return;

  const selectedSymptoms = Array.from(document.querySelectorAll('input[name="symptom"]:checked')).map(cb => cb.value);
  if (selectedSymptoms.length === 0) {
    showErrorMsg('requestError', 'Please select at least one symptom before submitting.');
    return;
  }

  hideErrorMsg('requestError');
  _submittingCheckupRequest = true;
  setButtonLoading('btnSubmitRequest', true);

  const checkedUrgency = document.querySelector('input[name="urgency"]:checked');
  const payload = {
    urgency: checkedUrgency ? checkedUrgency.value : 'moderate',
    symptoms: selectedSymptoms,
    symptomDetails: document.getElementById('reqDetails').value,
    temperature: document.getElementById('reqTempInput').value,
    canWalk: document.getElementById('reqCanWalk').checked,
    hasCompanion: document.getElementById('reqHasCompanion').checked,
    preferredTime: document.getElementById('reqPreferredTime').value,
    boardingHouse: document.getElementById('reqBoardingHouse').value,
    address: document.getElementById('reqAddress').value,
    landmark: document.getElementById('reqLandmark').value,
    phone: document.getElementById('reqPhone').value
  };

  try {
    await delay(APP_LOADING_DELAY_MS);

    const res = await fetch(`${API_BASE}/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${state.token}` },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      showErrorMsg('requestError', data.error || 'Failed to submit checkup request');
      return;
    }

    resetCheckupRequestForm();
    closeRequestModal();
    showToast('Checkup request submitted! Health personnel notified.', 'success');
    await refreshData(true);
  } catch (err) {
    console.error('Request submission error:', err);
    showErrorMsg('requestError', 'Server communication error. Please try again.');
  } finally {
    _submittingCheckupRequest = false;
    setButtonLoading('btnSubmitRequest', false);
  }
}

function handleFabClick() {
  if (state.activeView === 'profile') { navigate('dashboard'); return; }
  if (state.currentUser && state.currentUser.role === 'requester') openRequestModal();
  else if (state.currentUser && state.currentUser.role === 'personnel') { navigate('dashboard'); switchPersonnelTab('queue'); filterQueue('pending'); }
  else { navigate('dashboard'); switchAdminSection('overview'); }
}

// =========================================================================
// TASK 1: IN-APP NOTIFICATIONS — Clickable, marks as read, navigates
// =========================================================================

function toggleNotifications() {
  const panel = document.getElementById('notifPanel');
  panel.classList.toggle('hidden');
}

async function markAllNotificationsRead() {
  if (!state.token) return;
  try {
    await fetch(`${API_BASE}/notifications/mark-all-read`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${state.token}` }
    });
    (state.notifications || []).forEach(n => { n.isRead = true; });
    updateNotificationsUI();
    showToast('All notifications marked as read', 'info');
  } catch (e) { }
}

function formatNotifMessageForViewer(n) {
  if (!n) return '';
  if (n.relatedRequestId && state.currentUser && (state.currentUser.role === 'doctor' || state.currentUser.role === 'admin')) {
    const req = (state.requests || []).find(r => r.id === n.relatedRequestId);
    if (req) {
      const titleLower = (n.title || '').toLowerCase();
      const nurseLabel = req.assignedTo && req.assignedTo.name ? req.assignedTo.name : 'Assigned nurse';
      const dormLabel = req.boardingHouse || 'boarding house';
      if (titleLower.includes('en route')) {
        return `${nurseLabel} is on the way to ${dormLabel} (${req.id}).`;
      }
      if (titleLower.includes('in progress')) {
        return `${nurseLabel} arrived at ${dormLabel} — checkup in progress (${req.id}).`;
      }
    }
  }
  return n.message || '';
}

function updateNotificationsUI() {
  const list = document.getElementById('notifList');
  const badge = document.getElementById('notifBadge');
  const count = document.getElementById('notifCount');

  const unread = state.notifications.filter(n => !n.isRead);
  if (badge) badge.classList.toggle('hidden', unread.length === 0);
  if (count) count.textContent = `${unread.length} new`;

  if (!list) return;

  if (state.notifications.length === 0) {
    list.innerHTML = `<div class="p-4 text-center text-slate-400 text-xs">No notifications yet</div>`;
    return;
  }

  list.innerHTML = state.notifications.map(n => {
    const targetRoute = getNotifTargetRoute(n);
    const isCertNotif = (n.title || '').toLowerCase().includes('certificate') || targetRoute === 'certificates';
    return `
      <div
        role="button"
        tabindex="0"
        data-fn="handleNotifClick"
        data-a1="${escHtml(n.id)}"
        data-a2="${escHtml(targetRoute)}"
        class="p-3 hover:bg-slate-50 transition cursor-pointer ${n.isRead ? 'opacity-60' : 'bg-amber-50/40 border-l-2 border-amber-400'} focus:outline-none focus:ring-2 focus:ring-inset focus:ring-ustp-navy"
        aria-label="${escHtml(n.title)}"
      >
        <div class="font-bold text-slate-900 flex items-center justify-between gap-2">
          <span class="flex items-center gap-1.5 min-w-0">
            ${!n.isRead ? '<span class="w-2 h-2 rounded-full bg-amber-500 flex-shrink-0" aria-label="Unread"></span>' : ''}
            <span class="truncate text-xs">${escHtml(n.title)}</span>
          </span>
          <span class="text-[9px] text-slate-400 font-normal flex-shrink-0">${new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        <p class="text-slate-600 mt-0.5 leading-snug text-xs">${escHtml(formatNotifMessageForViewer(n))}</p>
        ${isCertNotif ? `
          <div class="mt-1.5">
            <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-bold text-[10px] shadow-sm">
              <i data-lucide="file-badge" class="w-3 h-3"></i>
              <span>Open Certificate</span>
            </span>
          </div>
        ` : `<span class="text-[10px] text-ustp-navy font-semibold mt-0.5 flex items-center gap-0.5">Tap to view →</span>`}
      </div>
    `;
  }).join('');
}

function escHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getNotifTargetRoute(n) {
  if (n && n.targetRoute) return n.targetRoute;
  const title = (n.title || '').toLowerCase();
  const msg = (n.message || '').toLowerCase();
  const type = (n.type || '').toLowerCase();

  if (title.includes('certificate') || msg.includes('certificate') || type === 'success') {
    return 'certificates';
  }
  if (title.includes('new request') || msg.includes('urgency')) {
    return 'queue';
  }
  if (title.includes('assigned') || msg.includes('assigned') || title.includes('en route') || msg.includes('en route')) {
    return n.relatedRequestId ? `request:${n.relatedRequestId}` : 'request:active';
  }
  if (title.includes('request') || title.includes('update')) {
    return n.relatedRequestId ? `request:${n.relatedRequestId}` : 'dashboard';
  }
  return 'dashboard';
}

async function handleNotifClick(notifId, targetRoute) {
  const panel = document.getElementById('notifPanel');
  if (panel) panel.classList.add('hidden');

  try {
    await fetch(`${API_BASE}/notifications/${notifId}/read`, {
      method: 'PATCH',
      headers: { 'Authorization': `Bearer ${state.token}` }
    });
    const notif = state.notifications.find(n => n.id === notifId);
    if (notif) notif.isRead = true;
    updateNotificationsUI();
  } catch (e) {
    console.warn('Could not mark notification as read:', e);
  }

  if (targetRoute) navigate(targetRoute);
}

// =========================================================================
// TASK 7: TOAST (improved — typed, animated)
// =========================================================================

function showToast(msg, type = 'success') {
  const existing = document.getElementById('appToast');
  if (existing) existing.remove();

  const colorMap = {
    success: 'bg-emerald-700 border-emerald-600',
    error: 'bg-rose-700 border-rose-600',
    info: 'bg-slate-800 border-slate-700',
    warning: 'bg-amber-600 border-amber-500'
  };
  const iconMap = { success: '✓', error: '✕', info: 'ℹ', warning: '⚠' };

  const toast = document.createElement('div');
  toast.id = 'appToast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  toast.className = `fixed top-20 right-4 ${colorMap[type] || colorMap.info} text-white px-4 py-2.5 rounded-xl shadow-2xl text-xs font-semibold z-[300] flex items-center space-x-2 border max-w-xs sm:max-w-sm`;
  toast.style.transform = 'translateX(130%)';
  toast.style.transition = 'transform 0.3s cubic-bezier(0.34,1.56,0.64,1)';
  toast.innerHTML = `<span class="text-sm flex-shrink-0">${iconMap[type] || '•'}</span><span>${escHtml(msg)}</span>`;
  document.body.appendChild(toast);

  requestAnimationFrame(() => requestAnimationFrame(() => { toast.style.transform = 'translateX(0)'; }));

  setTimeout(() => {
    toast.style.transition = 'transform 0.25s ease-in';
    toast.style.transform = 'translateX(130%)';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// =========================================================================
// STRICT CSP DELEGATED EVENT DISPATCHER (Zero unsafe-inline / Zero eval)
// =========================================================================
let _cspDelegationInitialized = false;
function initCspEventDelegation() {
  if (_cspDelegationInitialized) return;
  _cspDelegationInitialized = true;

  const CSP_CLICK_MAP = {
    'toggleLeftSidebar()': () => toggleLeftSidebar(),
    'handleBrandClick()': () => handleBrandClick(),
    "navigate('landing')": () => navigate('landing'),
    "navigate('landing'); setTimeout(()=>document.getElementById('landingVerifyCodeInput')?.focus(), 100);": () => {
      navigate('landing');
      setTimeout(() => document.getElementById('landingVerifyCodeInput')?.focus(), 100);
    },
    "navigate('dashboard')": () => navigate('dashboard'),
    'toggleNotifications()': () => toggleNotifications(),
    'markAllNotificationsRead()': () => markAllNotificationsRead(),
    "navigate('profile')": () => navigate('profile'),
    'logout()': () => logout(),
    "goToAuth('register')": () => goToAuth('register'),
    "goToAuth('login')": () => goToAuth('login'),
    'closeLeftSidebar()': () => closeLeftSidebar(),
    "navigate('landing'); closeLeftSidebar();": () => { navigate('landing'); closeLeftSidebar(); },
    "goToAuth('login'); closeLeftSidebar();": () => { goToAuth('login'); closeLeftSidebar(); },
    "navigate('dashboard'); switchStudentTab('overview'); closeLeftSidebar();": () => { navigate('dashboard'); switchStudentTab('overview'); closeLeftSidebar(); },
    'openRequestModal(); closeLeftSidebar();': () => { openRequestModal(); closeLeftSidebar(); },
    "switchStudentTab('overview'); navigate('certificates'); closeLeftSidebar();": () => { switchStudentTab('overview'); navigate('certificates'); closeLeftSidebar(); },
    "navigate('dashboard'); switchStudentTab('announcements'); closeLeftSidebar();": () => { navigate('dashboard'); switchStudentTab('announcements'); closeLeftSidebar(); },
    "navigate('dashboard'); switchStudentTab('settings'); closeLeftSidebar();": () => { navigate('dashboard'); switchStudentTab('settings'); closeLeftSidebar(); },
    "navigate('dashboard'); switchPersonnelTab('queue'); closeLeftSidebar();": () => { navigate('dashboard'); switchPersonnelTab('queue'); closeLeftSidebar(); },
    "navigate('dashboard'); switchPersonnelTab('certificates'); closeLeftSidebar();": () => { navigate('dashboard'); switchPersonnelTab('certificates'); closeLeftSidebar(); },
    "navigate('dashboard'); switchPersonnelTab('announcements'); closeLeftSidebar();": () => { navigate('dashboard'); switchPersonnelTab('announcements'); closeLeftSidebar(); },
    "navigate('dashboard'); switchPersonnelTab('settings'); closeLeftSidebar();": () => { navigate('dashboard'); switchPersonnelTab('settings'); closeLeftSidebar(); },
    "navigate('dashboard'); switchAdminSection('overview'); closeLeftSidebar();": () => { navigate('dashboard'); switchAdminSection('overview'); closeLeftSidebar(); },
    "navigate('dashboard'); switchAdminSection('users'); closeLeftSidebar();": () => { navigate('dashboard'); switchAdminSection('users'); closeLeftSidebar(); },
    "navigate('dashboard'); switchAdminSection('verifications'); closeLeftSidebar();": () => { navigate('dashboard'); switchAdminSection('verifications'); closeLeftSidebar(); },
    "navigate('dashboard'); switchAdminSection('logs'); closeLeftSidebar();": () => { navigate('dashboard'); switchAdminSection('logs'); closeLeftSidebar(); },
    "navigate('dashboard'); switchAdminSection('reports'); closeLeftSidebar();": () => { navigate('dashboard'); switchAdminSection('reports'); closeLeftSidebar(); },
    "navigate('dashboard'); switchAdminSection('security'); closeLeftSidebar();": () => { navigate('dashboard'); switchAdminSection('security'); closeLeftSidebar(); },
    "navigate('dashboard'); switchAdminSection('data'); closeLeftSidebar();": () => { navigate('dashboard'); switchAdminSection('data'); closeLeftSidebar(); },
    "navigate('dashboard'); switchAdminSection('announcements'); closeLeftSidebar();": () => { navigate('dashboard'); switchAdminSection('announcements'); closeLeftSidebar(); },
    "navigate('dashboard'); switchAdminSection('settings'); closeLeftSidebar();": () => { navigate('dashboard'); switchAdminSection('settings'); closeLeftSidebar(); },
    "navigate('profile'); closeLeftSidebar();": () => { navigate('profile'); closeLeftSidebar(); },
    "document.getElementById('landingVerifyCodeInput').value='USTP-VC-98421'; verifyPublicCertificate(event);": (e) => {
      const inp = document.getElementById('landingVerifyCodeInput');
      if (inp) inp.value = 'USTP-VC-98421';
      verifyPublicCertificate(e);
    },
    "switchAuthTab('login')": () => switchAuthTab('login'),
    "switchAuthTab('register')": () => switchAuthTab('register'),
    "prefillLogin('harvey.pagtalunan@ustp.edu.ph')": () => prefillLogin('harvey.pagtalunan@ustp.edu.ph'),
    "prefillLogin('nurse.sarah@ustp.edu.ph')": () => prefillLogin('nurse.sarah@ustp.edu.ph'),
    "prefillLogin('dr.santos@ustp.edu.ph')": () => prefillLogin('dr.santos@ustp.edu.ph'),
    "prefillLogin('admin.clinic@ustp.edu.ph')": () => prefillLogin('admin.clinic@ustp.edu.ph'),
    "switchStudentTab('settings')": () => switchStudentTab('settings'),
    'openRequestModal()': () => openRequestModal(),
    "switchStudentTab('overview')": () => switchStudentTab('overview'),
    "switchPersonnelTab('settings')": () => switchPersonnelTab('settings'),
    "filterQueue('all')": () => filterQueue('all'),
    "filterQueue('pending')": () => filterQueue('pending'),
    "filterQueue('active')": () => filterQueue('active'),
    "filterQueue('awaiting_doctor')": () => filterQueue('awaiting_doctor'),
    "filterQueue('completed')": () => filterQueue('completed'),
    "switchPersonnelTab('queue')": () => switchPersonnelTab('queue'),
    'openAdminUserModal()': () => openAdminUserModal(),
    'exportDatabaseBackup()': () => exportDatabaseBackup(),
    "switchAdminSection('users')": () => switchAdminSection('users'),
    "switchAdminSection('security')": () => switchAdminSection('security'),
    "switchAdminSection('logs')": () => switchAdminSection('logs'),
    'exportUsersCsv()': () => exportUsersCsv(),
    'verifyAdminAuditChain()': () => verifyAdminAuditChain(),
    'exportAuditLogsCsv()': () => exportAuditLogsCsv(),
    'refreshAuditLogs()': () => refreshAuditLogs(),
    'exportAdminReportExcel()': () => exportAdminReportExcel(),
    'printAdminReportPdf()': () => printAdminReportPdf(),
    'generateAdminReport(true)': () => generateAdminReport(true),
    'loadAdminSecurityData()': () => loadAdminSecurityData(),
    'createInAppBackupSnapshot()': () => createInAppBackupSnapshot(),
    'exportCurrentCollectionCsv()': () => exportCurrentCollectionCsv(),
    'openAdminRecordModal()': () => openAdminRecordModal(),
    "switchDataRecordTab('requests')": () => switchDataRecordTab('requests'),
    "switchDataRecordTab('clinicalRecords')": () => switchDataRecordTab('clinicalRecords'),
    "switchDataRecordTab('certificates')": () => switchDataRecordTab('certificates'),
    'resetAnnouncementForm()': () => resetAnnouncementForm(),
    "document.getElementById('sysSettingLogo').value='assets/ustp-logo.svg'": () => {
      const el = document.getElementById('sysSettingLogo');
      if (el) el.value = 'assets/ustp-logo.svg';
    },
    "document.getElementById('sysSettingLogo').value='assets/clinic-seal.svg'": () => {
      const el = document.getElementById('sysSettingLogo');
      if (el) el.value = 'assets/clinic-seal.svg';
    },
    "document.getElementById('profilePicInput')?.click()": () => document.getElementById('profilePicInput')?.click(),
    "clearSignatureCanvas('profSignatureCanvas')": () => clearSignatureCanvas('profSignatureCanvas'),
    'saveDrawnProfileSignature()': () => saveDrawnProfileSignature(),
    'openCurrentDashboardHome()': () => openCurrentDashboardHome(),
    'openCurrentDashboardSettings()': () => openCurrentDashboardSettings(),
    'handleFabClick()': () => handleFabClick(),
    "navigate('admin')": () => navigate('admin'),
    'closeRequestModal()': () => closeRequestModal(),
    'closeClinicalModal()': () => closeClinicalModal(),
    'closeDoctorValidateModal()': () => closeDoctorValidateModal(),
    'applySavedDoctorSignatureOneClick()': () => applySavedDoctorSignatureOneClick(),
    "clearSignatureCanvas('docValSigCanvas')": () => clearSignatureCanvas('docValSigCanvas'),
    'useDrawnModalSignature()': () => useDrawnModalSignature(),
    'cancelProfileSignatureDraft()': () => cancelProfileSignatureDraft(),
    'cancelModalSignatureDraft()': () => cancelModalSignatureDraft(),
    'addDoctorLeaveRange()': () => addDoctorLeaveRange(),
    'cancelDoctorScheduleChanges()': () => cancelDoctorScheduleChanges(),
    'returnCheckupToNurse()': () => returnCheckupToNurse(),
    'if(event.target === this) closeCertificateModal()': (e, el) => { if (e.target === el) closeCertificateModal(); },
    'downloadCurrentCertificatePdf()': () => downloadCurrentCertificatePdf(),
    'printCertificate()': () => printCertificate(),
    'closeCertificateModal()': () => closeCertificateModal(),
    'closeAdminUserModal()': () => closeAdminUserModal(),
    'closeUserPermissionsModal()': () => closeUserPermissionsModal(),
    "document.getElementById('userDetailModal').classList.add('hidden')": () => document.getElementById('userDetailModal')?.classList.add('hidden'),
    "document.getElementById('adminResetPasswordModal').classList.add('hidden')": () => {
      const m = document.getElementById('adminResetPasswordModal');
      if (m) {
        m.classList.add('hidden');
        resetPasswordFields(m, true);
      }
    },
    "document.getElementById('adminRecordModal').classList.add('hidden')": () => document.getElementById('adminRecordModal')?.classList.add('hidden'),
    'closeConfirmActionModal()': () => closeConfirmActionModal(),
    "document.getElementById('forcePasswordChangeModal').classList.add('hidden')": () => {
      const m = document.getElementById('forcePasswordChangeModal');
      if (m) {
        m.classList.add('hidden');
        resetPasswordFields(m, true);
      }
    },
    'togglePasswordVisibility(this)': (e, el) => togglePasswordVisibility(el),
    'openForgotPasswordModal()': () => openForgotPasswordModal(),
    'closeForgotPasswordModal()': () => closeForgotPasswordModal(),
    'closeAdminTempPasswordModal()': () => closeAdminTempPasswordModal(),
    'copyAdminTempPassword()': () => copyAdminTempPassword(),
    'loadAdminVerifications()': () => loadAdminVerifications(),
    'closeAdminCorReviewModal()': () => closeAdminCorReviewModal(),
    "submitCorDecision('approve')": () => submitCorDecision('approve'),
    "submitCorDecision('reject')": () => submitCorDecision('reject')
  };

  const CSP_CHANGE_MAP = {
    'restoreDatabaseBackup(event)': (e) => restoreDatabaseBackup(e),
    'renderAdminUsersTable()': () => renderAdminUsersTable(),
    'renderAdminAuditLogsTable()': () => renderAdminAuditLogsTable(),
    'generateAdminReport(false)': () => generateAdminReport(false),
    'handleReportPeriodChange()': () => handleReportPeriodChange(),
    'renderAdminSecurityTable()': () => renderAdminSecurityTable(),
    "handleSignatureFileUpload(event, 'profile')": (e) => handleSignatureFileUpload(e, 'profile'),
    "handleSignatureFileUpload(event, 'modal')": (e) => handleSignatureFileUpload(e, 'modal'),
    'toggleAdminUserRoleFields()': () => toggleAdminUserRoleFields(),
    'applyRoleDefaultCheckboxes(this.value)': (e, el) => applyRoleDefaultCheckboxes(el.value),
    'handleProfilePicSelect(event)': (e) => handleProfilePicSelect(e),
    'onClinRevisionSelectChange()': () => onClinRevisionSelectChange(),
    'onDocValRevisionSelectChange()': () => onDocValRevisionSelectChange(),
    'onDocCertFilterChange()': () => onDocCertFilterChange()
  };

  const CSP_INPUT_MAP = {
    'searchQueue(this.value)': (e, el) => searchQueue(el.value),
    'renderAdminUsersTable()': () => renderAdminUsersTable(),
    'renderAdminAuditLogsTable()': () => renderAdminAuditLogsTable(),
    'renderAdminDataRecordsTable()': () => renderAdminDataRecordsTable(),
    'onDocCertSearchInput()': () => onDocCertSearchInput(),
    'updateChangePwdChecklist(this)': (e, el) => updateChangePwdChecklist(el)
  };

  const CSP_SUBMIT_MAP = {
    'verifyPublicCertificate(event)': (e) => verifyPublicCertificate(e),
    'handleLoginSubmit(event)': (e) => handleLoginSubmit(e),
    'handleRegisterSubmit(event)': (e) => handleRegisterSubmit(e),
    "saveRoleDashboardSettings(event, 'requester')": (e) => saveRoleDashboardSettings(e, 'requester'),
    "saveRoleDashboardSettings(event, 'personnel')": (e) => saveRoleDashboardSettings(e, 'personnel'),
    'submitAdminAnnouncement(event)': (e) => submitAdminAnnouncement(e),
    'saveAdminSystemSettings(event)': (e) => saveAdminSystemSettings(e),
    'handleProfileUpdate(event)': (e) => handleProfileUpdate(e),
    'submitChangePassword(event)': (e, formEl) => submitChangePassword(e, formEl),
    'submitCheckupRequest(event)': (e) => submitCheckupRequest(e),
    'submitClinicalRecord(event)': (e) => submitClinicalRecord(e),
    'submitDoctorValidation(event)': (e) => submitDoctorValidation(e),
    'submitAdminUserForm(event)': (e) => submitAdminUserForm(e),
    'submitUserPermissions(event)': (e) => submitUserPermissions(e),
    'submitAdminPasswordReset(event)': (e) => submitAdminPasswordReset(e),
    'submitAdminRecordForm(event)': (e) => submitAdminRecordForm(e),
    'submitForcePasswordChange(event)': (e) => submitForcePasswordChange(e),
    'submitForgotPasswordEmail(event)': (e) => submitForgotPasswordEmail(e),
    'submitCorUpload(event)': (e) => submitCorUpload(e)
  };

  const DYNAMIC_FN_MAP = {
    closeLogoutDialog: () => closeLogoutDialog(),
    confirmLogout: () => confirmLogout(),
    removeProfilePicture: () => removeProfilePicture(),
    saveProfilePicture: () => saveProfilePicture(),
    cancelProfilePicSelect: () => cancelProfilePicSelect(),
    openRequestModal: () => openRequestModal(),
    downloadCertificatePdf: (a1) => downloadCertificatePdf(a1),
    viewCertificate: (a1) => viewCertificate(a1),
    openDoctorValidateModal: (a1) => openDoctorValidateModal(a1),
    assignRequestToNurse: (a1) => assignRequestToNurse(a1),
    reassignRequestToNurse: (a1) => reassignRequestToNurse(a1),
    setDocCertStatusChip: (a1) => setDocCertStatusChip(a1),
    changeDocCertPage: (a1) => changeDocCertPage(a1),
    removeDoctorLeaveRange: (a1) => removeDoctorLeaveRange(a1),
    updateRequestStatus: (a1, a2, a3) => updateRequestStatus(a1, a2, a3),
    openClinicalModal: (a1) => openClinicalModal(a1),
    updateAdminUserStatus: (a1, a2) => updateAdminUserStatus(a1, a2),
    switchAdminSection: (a1) => switchAdminSection(a1),
    openUserPermissionsModal: (a1) => openUserPermissionsModal(a1),
    openUserDetailModal: (a1) => openUserDetailModal(a1),
    openAdminUserModal: (a1) => openAdminUserModal(a1),
    openAdminResetPasswordModal: (a1) => openAdminResetPasswordModal(a1),
    approveClinicResetTicket: (a1) => approveClinicResetTicket(a1),
    openAdminCorReviewModal: (a1) => openAdminCorReviewModal(a1),
    confirmDeleteUser: (a1) => confirmDeleteUser(a1),
    changeUsersPage: (a1) => changeUsersPage(Number(a1)),
    changeAuditPage: (a1) => changeAuditPage(Number(a1)),
    unlockAdminUserAccount: (a1) => unlockAdminUserAccount(a1),
    resolveSecurityEvent: (a1) => resolveSecurityEvent(a1),
    confirmRestoreSnapshot: (a1, a2) => confirmRestoreSnapshot(a1, a2),
    confirmDeleteSnapshot: (a1) => confirmDeleteSnapshot(a1),
    openAdminRecordModal: (a1, a2) => openAdminRecordModal(a1, a2),
    confirmDeleteSystemRecord: (a1, a2) => confirmDeleteSystemRecord(a1, a2),
    revokeAdminCertificate: (a1) => revokeAdminCertificate(a1),
    editAdminAnnouncement: (a1) => editAdminAnnouncement(a1),
    confirmDeleteAnnouncement: (a1) => confirmDeleteAnnouncement(a1),
    handleNotifClick: (a1, a2) => handleNotifClick(a1, a2)
  };

  document.addEventListener('click', (e) => {
    const accBtn = e.target.closest('.vc-acc-trigger');
    if (accBtn) {
      toggleAccordionTrigger(accBtn);
      return;
    }
    const dynEl = e.target.closest('[data-fn]');
    if (dynEl) {
      const fn = DYNAMIC_FN_MAP[dynEl.dataset.fn];
      if (fn) fn(dynEl.dataset.a1, dynEl.dataset.a2, dynEl.dataset.a3);
      return;
    }
    const cspEl = e.target.closest('[data-csp-click]');
    if (cspEl) {
      const handler = CSP_CLICK_MAP[cspEl.dataset.cspClick];
      if (handler) handler(e, cspEl);
    }
  });

  document.addEventListener('change', (e) => {
    const cspEl = e.target.closest('[data-csp-change]');
    if (cspEl) {
      const handler = CSP_CHANGE_MAP[cspEl.dataset.cspChange];
      if (handler) handler(e, cspEl);
    }
  });

  document.addEventListener('input', (e) => {
    const cspEl = e.target.closest('[data-csp-input]');
    if (cspEl) {
      const handler = CSP_INPUT_MAP[cspEl.dataset.cspInput];
      if (handler) handler(e, cspEl);
    }
  });

  document.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-csp-submit]');
    if (form) {
      const handler = CSP_SUBMIT_MAP[form.dataset.cspSubmit];
      if (handler) handler(e, form);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const accBtn = e.target.closest('.vc-acc-trigger');
      if (accBtn) {
        e.preventDefault();
        toggleAccordionTrigger(accBtn);
        return;
      }
      const notifEl = e.target.closest('[data-fn="handleNotifClick"]');
      if (notifEl) {
        e.preventDefault();
        handleNotifClick(notifEl.dataset.a1, notifEl.dataset.a2);
      }
    }
  });

  // Auto-expand any collapsed accordion panel containing an invalid form control on submit
  document.addEventListener('invalid', (e) => {
    const panel = e.target && e.target.closest && e.target.closest('.vc-acc-panel.hidden');
    if (panel && panel.id) {
      const trigger = document.querySelector(`.vc-acc-trigger[aria-controls="${panel.id}"]`);
      if (trigger) toggleAccordionTrigger(trigger, true);
    }
  }, true);

  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img && img.dataset && img.dataset.onerror === 'hide') {
      img.style.display = 'none';
    } else if (img && img.dataset && img.dataset.onerror === 'initial' && img.parentElement) {
      img.parentElement.textContent = img.dataset.initial || 'U';
    }
  }, true);
}

function toggleAccordionTrigger(triggerBtn, forceOpen = false) {
  if (!triggerBtn) return;
  const group = triggerBtn.closest('[data-accordion-group]');
  const targetId = triggerBtn.getAttribute('aria-controls');
  const targetPanel = targetId ? document.getElementById(targetId) : null;
  if (!targetPanel) return;

  const isCurrentlyOpen = triggerBtn.getAttribute('aria-expanded') === 'true';
  const shouldOpen = forceOpen ? true : !isCurrentlyOpen;

  // Enforce only one section open at a time within the accordion group
  if (group) {
    group.querySelectorAll('.vc-acc-trigger').forEach(btn => {
      const pId = btn.getAttribute('aria-controls');
      const panel = pId ? document.getElementById(pId) : null;
      btn.setAttribute('aria-expanded', 'false');
      if (panel) panel.classList.add('hidden');
    });
  }

  if (shouldOpen) {
    triggerBtn.setAttribute('aria-expanded', 'true');
    targetPanel.classList.remove('hidden');
    if (targetId === 'accPanel_profSignature') {
      setTimeout(() => initSignaturePadCanvas('profSignatureCanvas'), 40);
    }
  }
}
