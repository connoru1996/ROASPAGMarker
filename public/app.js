import { getWordBankForSubject, getWordBankUsage } from '/shared/wordBanks.js';
import {
  analyseDraftLocally,
  findSnippetRanges,
  getDefaultGuidanceForCode,
  getDraftStats,
  reconcileItemsForDraftChange,
} from '/shared/analyser.js';
import {
  COLOR_THEMES,
  DEFAULT_POLICY,
  getPolicyMap,
  sanitizePolicyCode,
  upsertRosterRecord,
} from '/shared/classroom.js';
import {
  MAX_BATCH_FILES,
  isSupportedDraftFilename,
  isImageDraftFilename,
  getDraftFileExtension,
  parseClientFilenameMeta,
  createBatchQueue,
  getQueueProgress,
  getNextQueueIndex,
  getPrevQueueIndex,
  markQueueItemReviewed,
  resolvePopoverShortcutKey,
} from '/shared/batchQueue.js';
import {
  DEFAULT_KEY_STAGE,
  getKeyStagePreset,
  isValidKeyStage,
} from '/shared/keyStages.js';
import {
  ALL_CLASSES_ID,
  upsertClassGroup,
  deleteClassGroup,
  filterRosterByClassGroup,
  normalizeClassGroupsList,
  normalizeTeacherPrefs,
  parseClassStudentList,
} from '/shared/classGroups.js';
import {
  loadStoredRoster,
  saveStoredRoster,
  loadStoredPolicy,
  saveStoredPolicy,
  loadStoredCommentBank,
  saveStoredCommentBank,
  loadStoredKeyStage,
  saveStoredKeyStage,
  loadStoredClassGroups,
  saveStoredClassGroups,
  loadStoredTeacherPrefs,
  saveStoredTeacherPrefs,
  loadTutorialDismissed,
  saveTutorialDismissed,
  renderClassGroupSelect,
  renderStudentQuickPick,
  renderPolicyEverywhere,
  renderStudioCommentChips,
  renderClassRosterStrip,
  renderClassHub,
} from '/classroomView.js';
import {
  mergeLocalAndCloudWorkspace,
  classifyAuthError,
  hydrateCloudRosterRecord,
} from '/shared/cloudSync.js';
import {
  subscribeToAuthState,
  signInWithGoogle,
  signOutTeacher,
  loadTeacherCloudWorkspace,
  subscribeTeacherCloudWorkspace,
  saveTeacherProfileToCloud,
  saveClassGroupToCloud,
  deleteClassGroupFromCloud,
  saveRosterRecordToCloud,
  updateRosterStatusInCloud,
  deleteRosterRecordFromCloud,
  batchSyncWorkspaceToCloud,
} from '/firebaseClient.bundle.js';

// =========================================================================
// APPLICATION STATE
// =========================================================================
let policyList = loadStoredPolicy();
let commentBank = loadStoredCommentBank();
let classRoster = loadStoredRoster();
let classGroups = loadStoredClassGroups();
let teacherPrefs = loadStoredTeacherPrefs(classGroups);
let tutorialDismissed = loadTutorialDismissed();
let quickSetupKeyStage = teacherPrefs.keyStage || DEFAULT_KEY_STAGE;

let activeClassGroupId = teacherPrefs.activeClassGroupId || '';
let selectedHubClassGroupId = activeClassGroupId || ALL_CLASSES_ID;

let activeStudentId = null;
let markingQueue = [];
let activeQueueIndex = -1;
let activeStudioTab = 'draft'; // 'draft' | 'wordbank' | 'manual'
let activeClassTab = 'roster'; // 'roster' | 'policy' | 'comments'
let rosterSearch = '';
let rosterStatusFilter = 'all';
let commentFilterCode = 'all';
let lastStarterSlide = null;
let lastDeletedTarget = null;
let activeScannedPhoto = null; // { url, fileName, wordCount, illegibleCount, handwritingNotes } (browser memory only)
const sessionPhotosByRosterId = new Map(); // rosterId -> photoMeta (browser memory only, never persisted)
const photoViewerState = { rotation: 0, zoom: 1 };
let autoMarkDraftTimer = null;
let autoMarkedCurrentDraft = false;

const initialGroup = activeClassGroupId
  ? classGroups.find((g) => g.id === activeClassGroupId) || null
  : null;

let appState = {
  classGroupId: activeClassGroupId,
  keyStage: initialGroup ? initialGroup.keyStage : teacherPrefs.keyStage,
  studentName: '',
  studentEmail: '',
  unitCode: initialGroup?.defaultTask || teacherPrefs.lastTaskTitle || '',
  subject: initialGroup ? initialGroup.subject : teacherPrefs.subject,
  rawText: '',
  items: [], // { id, code, snippet, model, action, studentResponse }
  analysisSource: 'rule',
  status: 'Marked',
};

let wordBankFilter = 'all';
let wordBankQuery = '';
let popoverState = {
  open: false,
  snippet: '',
  code: 'SP',
};

let lastGeneratedImageDataUrl = null;
let lastGeneratedImageBlob = null;

// Cloud Auth & Sync State
let currentAuthUser = null;
let cloudSyncReady = false;
let cloudUnsubscribe = null;
let cloudProfileSyncTimer = null;
let accountMenuOpen = false;
let authInFlight = false;

// =========================================================================
// HELPERS & POLICY STYLE LOOKUP
// =========================================================================
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getStyleForCode(code) {
  const map = getPolicyMap(policyList);
  if (map[code]) return map[code];
  return {
    code,
    display: code === 'Double Tick' ? '✓✓' : code,
    name: code,
    shortRule: code,
    isPositive: code === 'Double Tick',
    label: `${code} (${code})`,
    ...COLOR_THEMES.slate,
  };
}

function getDefaultGuidance(code, snippet = '') {
  const keyStage = appState.keyStage || DEFAULT_KEY_STAGE;
  const fallback = getDefaultGuidanceForCode(code, snippet, keyStage);
  if (keyStage === 'ks2') {
    return fallback;
  }
  const entry = policyList.find((p) => p.code === code);
  if (entry && (entry.defaultModel || entry.defaultAction)) {
    return {
      model: entry.defaultModel || fallback.model,
      action: entry.defaultAction || fallback.action,
    };
  }
  return fallback;
}

function applyKeyStagePresetUi() {
  const preset = getKeyStagePreset(appState.keyStage);
  const labels = preset.labels;

  const hintEl = document.getElementById('keystage-age-hint');
  if (hintEl) hintEl.textContent = `${preset.label} · ${preset.ageRange}`;

  document.querySelectorAll('[data-keystage]').forEach((btn) => {
    const isActive = btn.getAttribute('data-keystage') === preset.id;
    btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
    btn.className = isActive
      ? 'py-1.5 px-1 rounded-lg text-xs font-semibold bg-white text-slate-900 shadow-sm whitespace-nowrap'
      : 'py-1.5 px-1 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap';
  });

  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  const setPlaceholder = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.placeholder = text;
  };

  setText('label-student-name', labels.studentNameLabel);
  setPlaceholder('input-student-name', labels.studentNamePlaceholder);
  setText('label-unit-code', labels.taskLabel);
  setPlaceholder('input-unit-code', labels.taskPlaceholder);
  setText('label-student-text', labels.draftLabel);
  setPlaceholder('input-student-text', labels.draftPlaceholder);
  setText('draft-footer-note', labels.draftFooterNote);
  setText('card-actions-title', labels.cardActionsTitle);
  setText('card-actions-subtitle', labels.cardActionsSubtitle);
  setText('email-compliance-note', labels.emailComplianceNote);
  setText('roster-col-task', labels.rosterColumnLabel);
  setText('sv-kicker', labels.studentViewKicker);
  setText('sv-subtitle', labels.studentViewSubtitle);
  setText('sv-progress-label', labels.studentProgressLabel);
}

function persistTeacherPrefs(overrides = {}) {
  teacherPrefs = normalizeTeacherPrefs(
    {
      ...teacherPrefs,
      keyStage: appState.keyStage,
      subject: appState.subject,
      activeClassGroupId,
      lastTaskTitle: appState.unitCode,
      ...overrides,
    },
    classGroups
  );
  saveStoredTeacherPrefs(teacherPrefs, classGroups);
  queueCloudProfileSync();
}

function setKeyStage(newKeyStage, notify = true) {
  if (!isValidKeyStage(newKeyStage)) return;
  appState.keyStage = newKeyStage;
  saveStoredKeyStage(newKeyStage);
  persistTeacherPrefs({ keyStage: newKeyStage });
  invalidateCachedImage();
  renderAll();
  if (notify) {
    const preset = getKeyStagePreset(newKeyStage);
    showToast(`Switched to ${preset.label} (${preset.ageRange})`);
  }
}

function selectActiveClassGroup(groupId, { applyDefaults = true, notify = true } = {}) {
  const group = groupId ? classGroups.find((g) => g.id === groupId) || null : null;
  activeClassGroupId = group ? group.id : '';
  appState.classGroupId = activeClassGroupId;

  if (group) {
    selectedHubClassGroupId = group.id;
    if (applyDefaults) {
      appState.keyStage = group.keyStage;
      appState.subject = group.subject;
      if (group.defaultTask && (!appState.rawText.trim() || !appState.unitCode.trim())) {
        appState.unitCode = group.defaultTask;
      }
    }
  }

  persistTeacherPrefs({
    activeClassGroupId,
    keyStage: appState.keyStage,
    subject: appState.subject,
    lastTaskTitle: appState.unitCode,
  });
  invalidateCachedImage();
  hydrateTeacherInputs();
  renderAll();

  if (notify) {
    if (group) {
      const preset = getKeyStagePreset(group.keyStage);
      showToast(`Switched to ${group.name} (${preset.shortLabel} · ${group.subject})`);
    } else {
      showToast('Switched to No class group (showing all saved learners)');
    }
  }
}

function toggleStudioNewClassForm(forceOpen) {
  const form = document.getElementById('new-class-inline-form');
  const toggleBtn = document.getElementById('btn-toggle-new-class');
  if (!form) return;
  const shouldShow = typeof forceOpen === 'boolean' ? forceOpen : form.classList.contains('hidden');
  form.classList.toggle('hidden', !shouldShow);
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', shouldShow ? 'true' : 'false');
  if (shouldShow) {
    const taskInput = document.getElementById('input-new-class-task');
    if (taskInput && !taskInput.value && appState.unitCode) {
      taskInput.value = appState.unitCode;
    }
    document.getElementById('input-new-class-name')?.focus();
  }
}

function toggleHubNewClassForm(forceOpen) {
  const form = document.getElementById('hub-new-class-form');
  const toggleBtn = document.getElementById('btn-hub-toggle-new-class');
  if (!form) return;
  const shouldShow = typeof forceOpen === 'boolean' ? forceOpen : form.classList.contains('hidden');
  form.classList.toggle('hidden', !shouldShow);
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', shouldShow ? 'true' : 'false');
  if (shouldShow) {
    const ksSelect = document.getElementById('hub-new-class-keystage');
    const subSelect = document.getElementById('hub-new-class-subject');
    if (ksSelect) ksSelect.value = appState.keyStage || DEFAULT_KEY_STAGE;
    if (subSelect) subSelect.value = appState.subject || 'Business & Enterprise';
    document.getElementById('hub-new-class-name')?.focus();
  }
}

function createClassGroupFromInput({ name, keyStage, subject, defaultTask, fromHub = false }) {
  const { groups, savedGroup, error } = upsertClassGroup(classGroups, {
    name,
    keyStage,
    subject,
    defaultTask,
  });
  if (error || !savedGroup) {
    showToast(error || 'Please enter a class name.');
    return false;
  }

  classGroups = groups;
  saveStoredClassGroups(classGroups);
  syncClassGroupToCloudIfSignedIn(savedGroup);
  selectedHubClassGroupId = savedGroup.id;

  if (fromHub) {
    toggleHubNewClassForm(false);
    const nameEl = document.getElementById('hub-new-class-name');
    const taskEl = document.getElementById('hub-new-class-task');
    if (nameEl) nameEl.value = '';
    if (taskEl) taskEl.value = '';
    activeClassGroupId = savedGroup.id;
    appState.classGroupId = savedGroup.id;
    persistTeacherPrefs({ activeClassGroupId: savedGroup.id });
    renderAll();
    showToast(`Created class group "${savedGroup.name}"!`);
  } else {
    toggleStudioNewClassForm(false);
    const nameEl = document.getElementById('input-new-class-name');
    const taskEl = document.getElementById('input-new-class-task');
    if (nameEl) nameEl.value = '';
    if (taskEl) taskEl.value = '';
    selectActiveClassGroup(savedGroup.id, { applyDefaults: true, notify: false });
    showToast(`Created & selected "${savedGroup.name}" — preferences remembered!`);
  }
  return true;
}

function removeClassGroupById(groupId) {
  const existing = classGroups.find((g) => g.id === groupId);
  if (!existing) return;
  const affectedRosterIds = classRoster
    .filter((r) => r.classGroupId === groupId)
    .map((r) => r.id);
  const result = deleteClassGroup(classGroups, classRoster, groupId);
  classGroups = result.groups;
  classRoster = result.roster;

  if (activeClassGroupId === groupId) {
    activeClassGroupId = '';
    appState.classGroupId = '';
  }
  if (selectedHubClassGroupId === groupId) {
    selectedHubClassGroupId = ALL_CLASSES_ID;
  }

  saveStoredClassGroups(classGroups);
  saveStoredRoster(classRoster);
  deleteClassGroupFromCloudIfSignedIn(groupId);
  for (const rid of affectedRosterIds) {
    const updatedRec = classRoster.find((r) => r.id === rid);
    if (updatedRec) syncRosterRecordToCloudIfSignedIn(updatedRec);
  }
  persistTeacherPrefs({ activeClassGroupId });
  renderAll();
  showToast(`Deleted class group "${existing.name}" (saved learners kept in All Classes).`);
}

// =========================================================================
// STAFF QUICK-START TUTORIAL BANNER & 1-MINUTE QUICK SETUP MODAL
// =========================================================================
function renderTutorialBanner() {
  const banner = document.getElementById('staff-tutorial-banner');
  const toggleBtn = document.getElementById('btn-toggle-tutorial');
  if (banner) {
    banner.classList.toggle('hidden', tutorialDismissed);
  }
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', tutorialDismissed ? 'false' : 'true');
    toggleBtn.className = tutorialDismissed
      ? 'px-3 py-2 rounded-lg text-xs sm:text-sm font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600'
      : 'px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600';
  }

  const step1Done = Boolean(classGroups.length > 0 || teacherPrefs.teacherName);
  const step2Done = Boolean(appState.rawText && appState.rawText.trim().length > 0);
  const step3Done = Boolean(step2Done && appState.items.length > 0);

  const states = [
    { id: 'tut-badge-1', num: '1', done: step1Done },
    { id: 'tut-badge-2', num: '2', done: step2Done },
    { id: 'tut-badge-3', num: '3', done: step3Done },
  ];
  states.forEach((s) => {
    const el = document.getElementById(s.id);
    if (!el) return;
    if (s.done) {
      el.textContent = '✓';
      el.className =
        'w-6 h-6 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums';
    } else {
      el.textContent = s.num;
      el.className =
        'w-6 h-6 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums';
    }
  });
}

function setTutorialDismissed(dismissed) {
  tutorialDismissed = Boolean(dismissed);
  saveTutorialDismissed(tutorialDismissed);
  queueCloudProfileSync();
  renderTutorialBanner();
}

function renderQuickSetupKeyStageButtons() {
  document.querySelectorAll('[data-qs-keystage]').forEach((btn) => {
    const isActive = btn.getAttribute('data-qs-keystage') === quickSetupKeyStage;
    btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
    btn.className = isActive
      ? 'py-1.5 px-1 rounded-lg text-xs font-semibold bg-white text-slate-900 shadow-sm'
      : 'py-1.5 px-1 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900';
  });
}

function updateQuickSetupStudentCount() {
  const textarea = document.getElementById('qs-student-list');
  const previewEl = document.getElementById('qs-student-count-preview');
  if (!textarea || !previewEl) return;
  const parsed = parseClassStudentList(textarea.value);
  previewEl.textContent =
    parsed.length > 0 ? `${parsed.length} student${parsed.length === 1 ? '' : 's'} ready` : '';
}

function openQuickSetupModal() {
  closeHighlightPopover();
  const modal = document.getElementById('quick-setup-modal');
  if (!modal) return;

  const activeGroup = activeClassGroupId
    ? classGroups.find((g) => g.id === activeClassGroupId) || null
    : null;

  quickSetupKeyStage = activeGroup ? activeGroup.keyStage : appState.keyStage || DEFAULT_KEY_STAGE;
  renderQuickSetupKeyStageButtons();

  const teacherInput = document.getElementById('qs-teacher-name');
  const subjectSelect = document.getElementById('qs-subject');
  const classNameInput = document.getElementById('qs-class-name');
  const taskInput = document.getElementById('qs-default-task');
  const listInput = document.getElementById('qs-student-list');

  if (teacherInput) teacherInput.value = teacherPrefs.teacherName || '';
  if (subjectSelect) subjectSelect.value = activeGroup ? activeGroup.subject : appState.subject || 'Business & Enterprise';
  if (classNameInput) classNameInput.value = activeGroup ? activeGroup.name : '';
  if (taskInput) taskInput.value = activeGroup ? activeGroup.defaultTask || '' : appState.unitCode || '';
  if (listInput) {
    const students = Array.isArray(activeGroup?.students) ? activeGroup.students : [];
    listInput.value = students
      .map((s) => (s.email ? `${s.name}, ${s.email}` : s.name))
      .join('\n');
  }

  updateQuickSetupStudentCount();
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  (teacherInput && !teacherInput.value ? teacherInput : classNameInput)?.focus();
}

function closeQuickSetupModal() {
  const modal = document.getElementById('quick-setup-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function saveQuickSetupModal() {
  const teacherName = document.getElementById('qs-teacher-name')?.value || '';
  const subject = document.getElementById('qs-subject')?.value || 'Business & Enterprise';
  const className = (document.getElementById('qs-class-name')?.value || '').trim();
  const defaultTask = (document.getElementById('qs-default-task')?.value || '').trim();
  const studentsRaw = document.getElementById('qs-student-list')?.value || '';
  const parsedStudents = parseClassStudentList(studentsRaw);

  appState.keyStage = quickSetupKeyStage;
  appState.subject = subject;
  if (defaultTask) {
    appState.unitCode = defaultTask;
  }

  let toastSuffix = '';
  if (className) {
    const existingMatch = classGroups.find(
      (g) => g.name.toLowerCase() === className.toLowerCase()
    );
    const { groups, savedGroup, error } = upsertClassGroup(classGroups, {
      id: existingMatch ? existingMatch.id : undefined,
      name: className,
      keyStage: quickSetupKeyStage,
      subject,
      defaultTask,
      students: parsedStudents,
    });
    if (error || !savedGroup) {
      showToast(error || 'Could not save class group.');
      return;
    }
    classGroups = groups;
    saveStoredClassGroups(classGroups);
    syncClassGroupToCloudIfSignedIn(savedGroup);
    activeClassGroupId = savedGroup.id;
    selectedHubClassGroupId = savedGroup.id;
    appState.classGroupId = savedGroup.id;
    toastSuffix =
      parsedStudents.length > 0
        ? ` · ${savedGroup.name} (${parsedStudents.length} students)`
        : ` · ${savedGroup.name}`;
  }

  persistTeacherPrefs({
    teacherName,
    keyStage: appState.keyStage,
    subject: appState.subject,
    activeClassGroupId,
    lastTaskTitle: appState.unitCode,
  });

  invalidateCachedImage();
  hydrateTeacherInputs();
  renderAll();
  closeQuickSetupModal();
  switchMode('teacher');
  switchStudioTab('draft');
  showToast(`Setup saved${toastSuffix} — ready to mark!`);
}

function selectQuickPickStudent(idx) {
  const activeGroup = activeClassGroupId
    ? classGroups.find((g) => g.id === activeClassGroupId) || null
    : null;
  const student = activeGroup?.students?.[idx];
  if (!student) return;

  const nameEl = document.getElementById('input-student-name');
  const emailEl = document.getElementById('input-student-email');
  if (nameEl) nameEl.value = student.name;
  if (emailEl && student.email) emailEl.value = student.email;
  syncState();
  document.getElementById('input-student-text')?.focus();
  showToast(`Filled ${student.name}${student.email ? ' & email' : ''}`);
}

function showToast(msg, { allowUndo = false } = {}) {
  const toast = document.getElementById('toast');
  const msgEl = document.getElementById('toast-message');
  const undoBtn = document.getElementById('btn-toast-undo');
  if (!toast || !msgEl) return;
  msgEl.textContent = msg;
  if (undoBtn) {
    undoBtn.classList.toggle('hidden', !allowUndo);
  }
  toast.classList.remove('translate-y-20', 'opacity-0');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    toast.classList.add('translate-y-20', 'opacity-0');
    if (undoBtn) undoBtn.classList.add('hidden');
  }, allowUndo ? 5000 : 3200);
}

function setAnalysisError(message) {
  const banner = document.getElementById('analysis-error-banner');
  const textEl = document.getElementById('analysis-error-text');
  if (!banner || !textEl) return;
  if (!message) {
    banner.classList.add('hidden');
    textEl.textContent = '';
  } else {
    textEl.textContent = message;
    banner.classList.remove('hidden');
    banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

async function parseApiJsonResponse(response, fallbackError) {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    if (!response.ok) {
      throw new Error(`${fallbackError} (HTTP ${response.status}).`);
    }
    throw new Error(`${fallbackError} The live server did not return valid JSON — try refreshing the page.`);
  }
  const data = await response.json().catch(() => null);
  if (!data || typeof data !== 'object') {
    throw new Error(`${fallbackError} (invalid server response).`);
  }
  if (!response.ok) {
    throw new Error(data.error || `${fallbackError} (HTTP ${response.status}).`);
  }
  return data;
}

function setImportedFileBanner(filename, wordCount) {
  const banner = document.getElementById('imported-file-banner');
  const label = document.getElementById('imported-file-label');
  if (!banner || !label) return;
  if (!filename) {
    banner.classList.add('hidden');
    label.textContent = '';
  } else {
    label.textContent = `Read-only import: ${filename} (${wordCount} words) — master file untouched`;
    banner.classList.remove('hidden');
  }
}

function setPhotoScanBusy(busy, label = 'Scan Book Photo') {
  const btn = document.getElementById('btn-scan-handwritten-photo');
  const spinner = document.getElementById('btn-photo-scan-spinner');
  const labelEl = document.getElementById('btn-scan-photo-label');
  if (btn) btn.disabled = Boolean(busy);
  if (spinner) spinner.classList.toggle('hidden', !busy);
  if (labelEl) labelEl.textContent = label;
}

function isUrlReferencedBySessionMap(url) {
  if (!url) return false;
  for (const meta of sessionPhotosByRosterId.values()) {
    if (meta?.url === url) return true;
  }
  return false;
}

function revokeUnreferencedPhotoUrl(url) {
  if (!url || isUrlReferencedBySessionMap(url)) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Ignore revoke errors
  }
}

function renderScannedPhotoBar() {
  const bar = document.getElementById('scanned-photo-preview-bar');
  const thumb = document.getElementById('scanned-photo-thumb');
  const metaEl = document.getElementById('scanned-photo-meta');
  const noteEl = document.getElementById('scanned-photo-note');
  if (!bar) return;

  if (!activeScannedPhoto || !activeScannedPhoto.url) {
    bar.classList.add('hidden');
    if (thumb) thumb.removeAttribute('src');
    return;
  }

  bar.classList.remove('hidden');
  if (thumb) thumb.src = activeScannedPhoto.url;
  if (metaEl) {
    const wordsLabel = activeScannedPhoto.wordCount ? ` · ${activeScannedPhoto.wordCount} words` : '';
    const illegibleLabel =
      activeScannedPhoto.illegibleCount > 0
        ? ` · ${activeScannedPhoto.illegibleCount} [illegible]`
        : '';
    metaEl.textContent = `${activeScannedPhoto.fileName || 'Exercise book photo'}${wordsLabel}${illegibleLabel}`;
  }
  if (noteEl) {
    if (activeScannedPhoto.handwritingNotes) {
      noteEl.textContent = activeScannedPhoto.handwritingNotes;
      noteEl.className = 'text-[11px] text-amber-800 truncate';
    } else if (activeScannedPhoto.illegibleCount > 0) {
      noteEl.textContent = 'Check [illegible] words against the original photo using Inspect Photo.';
      noteEl.className = 'text-[11px] text-amber-800 truncate';
    } else {
      noteEl.textContent = 'Verbatim transcript loaded below — click Inspect Photo to check handwriting.';
      noteEl.className = 'text-[11px] text-slate-600 truncate';
    }
  }
}

function setActiveScannedPhoto(photoMeta) {
  const prevUrl = activeScannedPhoto?.url;
  activeScannedPhoto = photoMeta || null;
  if (prevUrl && prevUrl !== activeScannedPhoto?.url) {
    revokeUnreferencedPhotoUrl(prevUrl);
  }
  renderScannedPhotoBar();
}

function clearActiveScannedPhoto(removeFromActiveRoster = false) {
  const prevUrl = activeScannedPhoto?.url;
  if (removeFromActiveRoster && activeStudentId) {
    sessionPhotosByRosterId.delete(activeStudentId);
  }
  activeScannedPhoto = null;
  if (prevUrl) revokeUnreferencedPhotoUrl(prevUrl);
  closePhotoViewerModal();
  renderScannedPhotoBar();
}

function applyPhotoViewerTransform() {
  const img = document.getElementById('photo-viewer-img');
  const canvas = document.getElementById('photo-viewer-canvas');
  const zoomBtn = document.getElementById('btn-photo-zoom-toggle');
  if (img) {
    const isSideways = photoViewerState.rotation % 180 !== 0;
    img.style.maxHeight = isSideways ? '52vh' : '68vh';
    img.style.transform = `rotate(${photoViewerState.rotation}deg) scale(${photoViewerState.zoom})`;
  }
  if (canvas) {
    canvas.classList.toggle('items-start', photoViewerState.zoom > 1);
    canvas.classList.toggle('items-center', photoViewerState.zoom === 1);
  }
  if (zoomBtn) {
    const nextZoom = photoViewerState.zoom === 1 ? '1.5×' : photoViewerState.zoom === 1.5 ? '2×' : '1×';
    zoomBtn.textContent = `Zoom ${nextZoom}`;
  }
}

function openPhotoViewerModal() {
  if (!activeScannedPhoto?.url) return;
  const modal = document.getElementById('photo-viewer-modal');
  const img = document.getElementById('photo-viewer-img');
  const titleEl = document.getElementById('photo-viewer-title');
  const noteBar = document.getElementById('photo-viewer-note-bar');
  if (!modal || !img) return;

  photoViewerState.rotation = 0;
  photoViewerState.zoom = 1;
  img.src = activeScannedPhoto.url;
  if (titleEl) {
    const who = appState.studentName ? `${appState.studentName} — ` : '';
    titleEl.textContent = `${who}${activeScannedPhoto.fileName || 'Original Exercise Book Photo'}`;
  }
  if (noteBar) {
    const notes = [];
    if (activeScannedPhoto.illegibleCount > 0) {
      notes.push(
        `${activeScannedPhoto.illegibleCount} word${activeScannedPhoto.illegibleCount === 1 ? '' : 's'} marked [illegible] in the transcript.`
      );
    }
    if (activeScannedPhoto.handwritingNotes) {
      notes.push(activeScannedPhoto.handwritingNotes);
    }
    if (notes.length > 0) {
      noteBar.textContent = notes.join(' ');
      noteBar.classList.remove('hidden');
    } else {
      noteBar.textContent = '';
      noteBar.classList.add('hidden');
    }
  }
  applyPhotoViewerTransform();
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closePhotoViewerModal() {
  const modal = document.getElementById('photo-viewer-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function invalidateCachedImage() {
  lastGeneratedImageDataUrl = null;
  lastGeneratedImageBlob = null;
}

// =========================================================================
// STATE HYDRATION & CLASS ROSTER OPERATIONS
// =========================================================================
function hydrateTeacherInputs() {
  renderClassGroupSelect(classGroups, activeClassGroupId);
  document.getElementById('input-student-name').value = appState.studentName || '';
  document.getElementById('input-student-email').value = appState.studentEmail || '';
  document.getElementById('input-unit-code').value = appState.unitCode || '';
  document.getElementById('input-subject').value = appState.subject || 'Business & Enterprise';
  document.getElementById('input-student-text').value = appState.rawText || '';
}

function syncState() {
  const prevSubject = appState.subject;
  const prevUnit = appState.unitCode;
  const prevRawText = appState.rawText;
  appState.studentName = document.getElementById('input-student-name').value.trim();
  appState.studentEmail = document.getElementById('input-student-email').value.trim();
  appState.unitCode = document.getElementById('input-unit-code').value.trim();
  appState.subject = document.getElementById('input-subject').value;
  appState.rawText = document.getElementById('input-student-text').value;

  if (appState.rawText !== prevRawText) {
    const reconciled = reconcileItemsForDraftChange(appState.items, appState.rawText);
    if (reconciled.clearedStale || reconciled.shouldResetAutoMark) {
      appState.items = reconciled.items;
      autoMarkedCurrentDraft = false;
      if (!appState.rawText.trim()) {
        setAnalysisError('');
      }
    }
  }

  if (appState.subject !== prevSubject || appState.unitCode !== prevUnit) {
    persistTeacherPrefs({ subject: appState.subject, lastTaskTitle: appState.unitCode });
  }
  invalidateCachedImage();
  renderAll();
}

function loadLearnerIntoStudio(studentId, notify = true) {
  const record = classRoster.find((r) => r.id === studentId);
  if (!record) return;
  activeStudentId = record.id;
  const loadedKeyStage = isValidKeyStage(record.keyStage) ? record.keyStage : appState.keyStage || DEFAULT_KEY_STAGE;
  const validRecordGroup =
    record.classGroupId && classGroups.some((g) => g.id === record.classGroupId)
      ? record.classGroupId
      : '';
  if (validRecordGroup) {
    activeClassGroupId = validRecordGroup;
  }
  appState = {
    classGroupId: validRecordGroup || activeClassGroupId || '',
    keyStage: loadedKeyStage,
    studentName: record.studentName || '',
    studentEmail: record.studentEmail || '',
    unitCode: record.unitCode || '',
    subject: record.subject || 'Business & Enterprise',
    rawText: record.rawText || '',
    items: (record.items || []).map((i) => ({ ...i })),
    analysisSource: record.analysisSource || 'rule',
    status: record.status || 'Marked',
  };
  clearTimeout(autoMarkDraftTimer);
  autoMarkedCurrentDraft = appState.items.length > 0;
  setAnalysisError('');
  setImportedFileBanner('');
  const savedPhoto = sessionPhotosByRosterId.get(record.id) || null;
  setActiveScannedPhoto(savedPhoto);
  invalidateCachedImage();
  hydrateTeacherInputs();
  renderAll();
  if (notify) {
    const preset = getKeyStagePreset(loadedKeyStage);
    showToast(`Loaded ${record.studentName} (${record.unitCode || preset.labels.defaultTaskTitle}) into Studio`);
  }
}

function saveCurrentToRoster(notify = true) {
  const name = document.getElementById('input-student-name').value.trim();
  if (!name) {
    const preset = getKeyStagePreset(appState.keyStage);
    showToast(`Please enter a ${preset.labels.studentNameLabel} before saving to the Class Roster.`);
    document.getElementById('input-student-name')?.focus();
    return;
  }

  const assignedGroupId = activeClassGroupId || appState.classGroupId || '';
  const { roster, savedRecord } = upsertRosterRecord(classRoster, {
    id: activeStudentId || undefined,
    classGroupId: assignedGroupId,
    keyStage: appState.keyStage,
    studentName: name,
    studentEmail: appState.studentEmail,
    unitCode: appState.unitCode,
    subject: appState.subject,
    rawText: appState.rawText,
    items: appState.items,
    analysisSource: appState.analysisSource,
    status: appState.status || 'Marked',
  });

  classRoster = roster;
  activeStudentId = savedRecord.id;
  appState.classGroupId = savedRecord.classGroupId;
  if (activeScannedPhoto?.url) {
    sessionPhotosByRosterId.set(savedRecord.id, activeScannedPhoto);
  }
  if (activeQueueIndex >= 0 && markingQueue[activeQueueIndex]) {
    markingQueue[activeQueueIndex] = {
      ...markingQueue[activeQueueIndex],
      rosterId: savedRecord.id,
      studentName: savedRecord.studentName,
      unitCode: savedRecord.unitCode,
      targetCount: savedRecord.items.filter((i) => !getStyleForCode(i.code).isPositive).length,
    };
  }
  saveStoredRoster(classRoster);
  syncRosterRecordToCloudIfSignedIn(savedRecord);
  persistTeacherPrefs();
  renderAll();
  if (notify) {
    const groupObj = assignedGroupId ? classGroups.find((g) => g.id === assignedGroupId) : null;
    showToast(
      groupObj
        ? `Saved ${savedRecord.studentName} to ${groupObj.name}!`
        : `Saved ${savedRecord.studentName} to Class Roster!`
    );
  }
}

function getScopedStudioRoster() {
  return activeClassGroupId ? filterRosterByClassGroup(classRoster, activeClassGroupId) : classRoster;
}

function openPrevStudentInRoster() {
  if (markingQueue.length > 0) {
    stepQueuePrev();
    return;
  }
  const scoped = getScopedStudioRoster();
  if (scoped.length === 0) {
    showToast('No learners saved in this class yet.');
    return;
  }
  if (activeStudentId && appState.studentName) {
    saveCurrentToRoster(false);
  }
  const currentIdx = scoped.findIndex((r) => r.id === activeStudentId);
  const prevIdx =
    currentIdx >= 0 ? (currentIdx - 1 + scoped.length) % scoped.length : scoped.length - 1;
  loadLearnerIntoStudio(scoped[prevIdx].id, true);
}

function openNextStudentInRoster() {
  if (markingQueue.length > 0) {
    stepQueueNext();
    return;
  }
  const scoped = getScopedStudioRoster();
  if (scoped.length === 0) {
    showToast('No learners saved in this class yet.');
    return;
  }
  // Auto-save current active learner silently if it's already in the roster
  if (activeStudentId && appState.studentName) {
    saveCurrentToRoster(false);
  }
  const currentIdx = scoped.findIndex((r) => r.id === activeStudentId);
  const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % scoped.length : 0;
  loadLearnerIntoStudio(scoped[nextIdx].id, true);
}

// =========================================================================
// BATCH MARKING QUEUE CONTROLS
// =========================================================================
function syncCurrentQueueItemBeforeLeaving() {
  if (activeQueueIndex >= 0 && markingQueue[activeQueueIndex] && appState.studentName) {
    saveCurrentToRoster(false);
  }
}

function openQueueIndex(idx, notify = true) {
  if (idx < 0 || idx >= markingQueue.length) return;
  const entry = markingQueue[idx];
  if (!entry || entry.status !== 'ready' || !entry.rosterId) {
    showToast(entry?.error || 'This file could not be imported.');
    return;
  }
  if (idx !== activeQueueIndex) {
    syncCurrentQueueItemBeforeLeaving();
  }
  activeQueueIndex = idx;
  loadLearnerIntoStudio(entry.rosterId, notify);
}

function stepQueuePrev() {
  if (markingQueue.length === 0) return;
  const prevIdx = getPrevQueueIndex(markingQueue, activeQueueIndex);
  if (prevIdx >= 0) openQueueIndex(prevIdx, true);
}

function stepQueueNext() {
  if (markingQueue.length === 0) return;
  const nextIdx = getNextQueueIndex(markingQueue, activeQueueIndex, { preferUnreviewed: false });
  if (nextIdx >= 0) openQueueIndex(nextIdx, true);
}

function markDoneAndNext() {
  if (markingQueue.length === 0 || activeQueueIndex < 0) return;
  if (appState.status === 'Draft') {
    appState.status = 'Marked';
  }
  if (appState.studentName) {
    saveCurrentToRoster(false);
  }

  const actionTargets = appState.items.filter((i) => !getStyleForCode(i.code).isPositive).length;
  markingQueue = markQueueItemReviewed(markingQueue, activeQueueIndex, true, actionTargets);
  const progress = getQueueProgress(markingQueue);

  if (progress.allReviewed) {
    renderAll();
    showToast(`All ${progress.readyCount} drafts in your Marking Queue are reviewed!`);
    return;
  }

  const nextIdx = getNextQueueIndex(markingQueue, activeQueueIndex, { preferUnreviewed: true });
  if (nextIdx >= 0 && nextIdx !== activeQueueIndex) {
    activeQueueIndex = nextIdx;
    const nextEntry = markingQueue[nextIdx];
    loadLearnerIntoStudio(nextEntry.rosterId, false);
    showToast(
      `Marked done (${progress.reviewedCount}/${progress.readyCount}) — now marking ${nextEntry.studentName}`
    );
  } else {
    renderAll();
  }
}

function exitMarkingQueue() {
  syncCurrentQueueItemBeforeLeaving();
  markingQueue = [];
  activeQueueIndex = -1;
  renderAll();
  showToast('Closed Marking Queue — all marked drafts stay saved in Class Hub.');
}

function startQueueFromRoster() {
  const scoped = filterRosterByClassGroup(classRoster, selectedHubClassGroupId);
  if (scoped.length === 0) {
    showToast('Save at least one learner to start a Marking Queue.');
    return;
  }
  markingQueue = createBatchQueue(
    scoped.map((r) => ({
      id: `q-${r.id}`,
      rosterId: r.id,
      fileName: '',
      studentName: r.studentName,
      unitCode: r.unitCode,
      wordCount: getDraftStats(r.rawText || '').wordCount,
      targetCount: (r.items || []).filter((i) => !getStyleForCode(i.code).isPositive).length,
      reviewed: r.status === 'Sent' || r.status === 'DIRT Complete',
      status: 'ready',
    }))
  );
  const firstUnreviewed = markingQueue.findIndex((q) => !q.reviewed);
  activeQueueIndex = firstUnreviewed >= 0 ? firstUnreviewed : 0;
  switchMode('teacher');
  loadLearnerIntoStudio(markingQueue[activeQueueIndex].rosterId, false);
  const activeGrp = classGroups.find((g) => g.id === selectedHubClassGroupId);
  const label = activeGrp ? ` for ${activeGrp.name}` : '';
  showToast(
    `Started Marking Queue${label} with ${markingQueue.length} saved learner${markingQueue.length === 1 ? '' : 's'}!`
  );
}

function renderMarkingQueue() {
  const bar = document.getElementById('marking-queue-bar');
  const progressLabel = document.getElementById('queue-progress-label');
  const progressFill = document.getElementById('queue-progress-fill');
  const strip = document.getElementById('queue-student-strip');
  const errSummary = document.getElementById('queue-error-summary');
  const doneNextBtn = document.getElementById('btn-queue-done-next');
  const prevBtn = document.getElementById('btn-queue-prev');
  if (!bar || !strip) return;

  if (markingQueue.length === 0) {
    bar.classList.add('hidden');
    return;
  }

  bar.classList.remove('hidden');
  const progress = getQueueProgress(markingQueue);
  const readyBeforeOrAt = markingQueue
    .slice(0, Math.max(0, activeQueueIndex + 1))
    .filter((q) => q.status === 'ready').length;
  const currentDisplayPos = Math.max(1, readyBeforeOrAt);

  if (progressLabel) {
    progressLabel.textContent = `${currentDisplayPos} of ${progress.readyCount} · ${progress.reviewedCount}/${progress.readyCount} reviewed`;
  }
  if (progressFill) {
    progressFill.style.width = `${progress.percentComplete}%`;
  }
  if (prevBtn) {
    prevBtn.disabled = progress.readyCount <= 1;
  }
  if (doneNextBtn) {
    doneNextBtn.textContent =
      progress.allReviewed
        ? 'All Reviewed ✓'
        : progress.remainingCount === 1 && !markingQueue[activeQueueIndex]?.reviewed
        ? 'Mark Final Draft Done ✓'
        : 'Mark Done & Next →';
  }

  strip.innerHTML = markingQueue
    .map((entry, idx) => {
      const isActive = idx === activeQueueIndex;
      if (entry.status === 'error') {
        return `
          <span title="${escapeHtml(entry.error)}"
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap shrink-0">
            <span aria-hidden="true">!</span>
            <span>${escapeHtml(entry.fileName || entry.studentName)}</span>
          </span>
        `;
      }

      const btnClass = isActive
        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
        : entry.reviewed
        ? 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100'
        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100';

      const statusMark = entry.reviewed
        ? `<span class="${isActive ? 'text-emerald-200' : 'text-emerald-600'} font-bold" aria-label="Reviewed">✓</span>`
        : `<span class="${isActive ? 'text-blue-200' : 'text-slate-400'} text-[11px] tabular-nums">${entry.targetCount}</span>`;

      return `
        <button type="button" data-queue-index="${idx}" ${isActive ? 'aria-current="step"' : ''}
          class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 ${btnClass}">
          <span>${escapeHtml(entry.studentName)}</span>
          ${statusMark}
        </button>
      `;
    })
    .join('');

  if (errSummary) {
    const failed = markingQueue.filter((q) => q.status === 'error');
    if (failed.length > 0) {
      errSummary.classList.remove('hidden');
      errSummary.textContent = `Skipped ${failed.length} file${failed.length === 1 ? '' : 's'}: ${failed
        .map((f) => `${f.fileName} (${f.error})`)
        .join(' · ')}`;
    } else {
      errSummary.classList.add('hidden');
      errSummary.textContent = '';
    }
  }
}

function startNewStudentDraft() {
  activeStudentId = null;
  const activeGroup = activeClassGroupId
    ? classGroups.find((g) => g.id === activeClassGroupId) || null
    : null;
  appState = {
    classGroupId: activeClassGroupId,
    keyStage: activeGroup ? activeGroup.keyStage : appState.keyStage || loadStoredKeyStage(),
    studentName: '',
    studentEmail: '',
    unitCode: appState.unitCode || activeGroup?.defaultTask || teacherPrefs.lastTaskTitle || '',
    subject: activeGroup ? activeGroup.subject : appState.subject || teacherPrefs.subject,
    rawText: '',
    items: [],
    analysisSource: 'rule',
    status: 'Draft',
  };
  invalidateCachedImage();
  setAnalysisError('');
  setImportedFileBanner('');
  clearActiveScannedPhoto(false);
  autoMarkedCurrentDraft = false;
  clearTimeout(autoMarkDraftTimer);
  closeHighlightPopover();
  hydrateTeacherInputs();
  renderAll();
  document.getElementById('input-student-name')?.focus();
  showToast('Started a fresh learner draft — save to add to Class Roster');
}

function clearAll() {
  activeStudentId = null;
  appState = {
    classGroupId: activeClassGroupId,
    keyStage: appState.keyStage || loadStoredKeyStage(),
    studentName: '',
    studentEmail: '',
    unitCode: '',
    subject: document.getElementById('input-subject')?.value || teacherPrefs.subject,
    rawText: '',
    items: [],
    analysisSource: 'rule',
    status: 'Draft',
  };
  invalidateCachedImage();
  setAnalysisError('');
  setImportedFileBanner('');
  clearActiveScannedPhoto(false);
  autoMarkedCurrentDraft = false;
  clearTimeout(autoMarkDraftTimer);
  closeHighlightPopover();
  hydrateTeacherInputs();
  renderAll();
  showToast('Cleared workspace');
}

// =========================================================================
// QUICK RULE SCAN & DEEP AI SCAN
// =========================================================================
function autoAnalyseText(notify = true) {
  const text = document.getElementById('input-student-text').value;
  if (!text.trim()) {
    showToast('Please paste or import student work first!');
    return;
  }
  setAnalysisError('');
  appState.rawText = text;
  appState.items = analyseDraftLocally(text, appState.subject, appState.keyStage);
  appState.analysisSource = 'rule';
  autoMarkedCurrentDraft = true;
  invalidateCachedImage();
  renderAll();
  if (notify) {
    const preset = getKeyStagePreset(appState.keyStage);
    if (appState.items.length === 0) {
      showToast(
        `Quick Scan (${preset.shortLabel}) found no obvious SPaG slips — drag over any phrase to add praise (✓✓) or guidance!`
      );
    } else {
      showToast(`Quick Scan (${preset.shortLabel}) marked ${appState.items.length} SPaG & literacy points!`);
    }
  }
}

function scheduleAutoMarkIfNeeded(immediate = false) {
  clearTimeout(autoMarkDraftTimer);

  const runNow = () => {
    const latestText = document.getElementById('input-student-text')?.value || '';
    const words = latestText.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      autoMarkedCurrentDraft = false;
      return;
    }

    const reconciled = reconcileItemsForDraftChange(appState.items, latestText);
    if (reconciled.clearedStale || reconciled.shouldResetAutoMark) {
      appState.items = reconciled.items;
      autoMarkedCurrentDraft = false;
    }

    if (words.length < 3) return;
    if (!immediate && (appState.items.length > 0 || autoMarkedCurrentDraft)) return;
    if (immediate && appState.items.length > 0) return;

    appState.rawText = latestText;
    const found = analyseDraftLocally(latestText, appState.subject, appState.keyStage);
    autoMarkedCurrentDraft = true;
    if (found.length > 0) {
      appState.items = found;
      appState.analysisSource = 'rule';
      invalidateCachedImage();
      renderAll();
      showToast(`Marked ${found.length} SPaG & literacy point${found.length === 1 ? '' : 's'} automatically!`);
    }
  };

  if (immediate) {
    // Wait a tick for the pasted text to populate the textarea value
    setTimeout(runNow, 0);
  } else {
    const text = document.getElementById('input-student-text')?.value || '';
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      autoMarkedCurrentDraft = false;
      return;
    }
    if (appState.items.length > 0 || autoMarkedCurrentDraft) return;
    if (words.length < 3) return;
    autoMarkDraftTimer = setTimeout(runNow, 850);
  }
}

async function runDeepAiScan() {
  const text = document.getElementById('input-student-text').value;
  if (!text.trim()) {
    showToast('Please paste or import student work first!');
    return;
  }

  const aiBtn = document.getElementById('btn-ai-analyse');
  const aiLabel = document.getElementById('btn-ai-analyse-label');
  const aiSpinner = document.getElementById('btn-ai-spinner');

  setAnalysisError('');
  aiBtn.disabled = true;
  aiSpinner.classList.remove('hidden');
  aiLabel.textContent = 'Analysing...';

  try {
    const response = await fetch('/api/analyse', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        subject: appState.subject,
        unitCode: appState.unitCode,
        keyStage: appState.keyStage,
      }),
    });

    const data = await parseApiJsonResponse(response, 'AI Scan failed.');

    if (!Array.isArray(data.items)) {
      throw new Error('AI Scan returned an unexpected response. Click "Run Quick Scan Instead" below.');
    }

    if (data.items.length === 0) {
      showToast('AI Scan completed — no SPaG or Tier 3 issues detected.');
      return;
    }

    appState.rawText = text;
    appState.items = data.items;
    appState.analysisSource = 'ai';
    autoMarkedCurrentDraft = true;
    invalidateCachedImage();
    renderAll();
    showToast(`AI Scan found ${data.items.length} tailored SPaG & Tier 3 targets!`);
  } catch (err) {
    setAnalysisError(err.message || 'AI Scan failed. Try Quick Scan instead.');
  } finally {
    aiBtn.disabled = false;
    aiSpinner.classList.add('hidden');
    aiLabel.textContent = 'Deep AI Scan';
  }
}

// =========================================================================
// READ-ONLY SINGLE & BATCH FILE IMPORT (.DOCX / .PDF / .TXT)
// =========================================================================
function setBatchProgressUi({ visible, current = 0, total = 0, label = '' }) {
  const wrap = document.getElementById('batch-upload-progress');
  const statusEl = document.getElementById('batch-upload-status-text');
  const countEl = document.getElementById('batch-upload-count');
  const barEl = document.getElementById('batch-upload-bar');
  if (!wrap) return;
  if (!visible) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  if (statusEl) statusEl.textContent = label || 'Importing drafts...';
  if (countEl) countEl.textContent = `${current} / ${total}`;
  if (barEl) {
    const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
    barEl.style.width = `${pct}%`;
  }
}

const DEFAULT_DROPZONE_TEXT = 'Drop .docx, .pdf, .txt, or handwritten book photos';

/**
 * Downscales large phone camera photos (>2000px longest side or >1.5MB) in browser memory
 * so school Wi-Fi uploads stay fast while keeping handwriting razor-sharp.
 */
async function prepareImageForUpload(file) {
  const MAX_DIM = 2000;
  const RESIZE_THRESHOLD_BYTES = 1.5 * 1024 * 1024;

  // Small files upload directly with zero re-encoding overhead
  if (file.size <= RESIZE_THRESHOLD_BYTES) {
    return {
      buffer: await file.arrayBuffer(),
      contentType: file.type || 'image/jpeg',
    };
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl;
      });

      const longest = Math.max(img.naturalWidth || 0, img.naturalHeight || 0);
      if (longest === 0 || (longest <= MAX_DIM && file.size <= 4 * 1024 * 1024)) {
        return {
          buffer: await file.arrayBuffer(),
          contentType: file.type || 'image/jpeg',
        };
      }

      const scale = longest > MAX_DIM ? MAX_DIM / longest : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return {
          buffer: await file.arrayBuffer(),
          contentType: file.type || 'image/jpeg',
        };
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
      if (!blob) {
        return {
          buffer: await file.arrayBuffer(),
          contentType: file.type || 'image/jpeg',
        };
      }
      return {
        buffer: await blob.arrayBuffer(),
        contentType: 'image/jpeg',
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return {
      buffer: await file.arrayBuffer(),
      contentType: file.type || 'image/jpeg',
    };
  }
}

async function extractSingleDraftFile(file) {
  const ext = getDraftFileExtension(file.name);
  if (!ext) {
    throw new Error('Unsupported file type (use .docx, .pdf, .txt, or JPG/PNG/WebP photos).');
  }

  if (ext === '.txt') {
    const extractedText = (await file.text()).replace(/\r\n/g, '\n').trim();
    if (!extractedText) throw new Error('Text file is empty.');
    const meta = parseClientFilenameMeta(file.name);
    return {
      text: extractedText,
      suggestedStudentName: meta.studentName,
      suggestedUnitCode: meta.unitCode,
      wordCount: getDraftStats(extractedText).wordCount,
      isPhoto: false,
    };
  }

  if (isImageDraftFilename(file.name)) {
    const { buffer, contentType } = await prepareImageForUpload(file);
    const currentSubject = document.getElementById('input-subject')?.value || appState.subject || '';
    const response = await fetch('/api/extract-image', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': contentType,
        'X-File-Name': encodeURIComponent(file.name),
        'X-Subject': encodeURIComponent(currentSubject),
        'X-Key-Stage': encodeURIComponent(appState.keyStage || DEFAULT_KEY_STAGE),
      },
      body: buffer,
    });

    const data = await parseApiJsonResponse(
      response,
      'Could not read handwriting from this photo.'
    );
    if (typeof data.text !== 'string' || !data.text.trim()) {
      throw new Error('No readable student handwriting was found in this photo.');
    }

    const previewUrl = URL.createObjectURL(file);
    return {
      text: data.text,
      suggestedStudentName: data.suggestedStudentName || '',
      suggestedUnitCode: data.suggestedUnitCode || '',
      wordCount: data.wordCount || getDraftStats(data.text).wordCount,
      handwritingNotes: data.handwritingNotes || '',
      illegibleCount: Number(data.illegibleCount) || 0,
      isPhoto: true,
      previewUrl,
    };
  }

  const endpoint = ext === '.pdf' ? '/api/extract-pdf' : '/api/extract-docx';
  const contentType =
    ext === '.pdf'
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const buffer = await file.arrayBuffer();
  const response = await fetch(endpoint, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': contentType,
      'X-File-Name': encodeURIComponent(file.name),
    },
    body: buffer,
  });

  const data = await parseApiJsonResponse(response, `Could not read ${ext} file.`);
  if (typeof data.text !== 'string' || !data.text.trim()) {
    throw new Error(`No readable text was found inside this ${ext} file.`);
  }
  return {
    text: data.text,
    suggestedStudentName: data.suggestedStudentName || '',
    suggestedUnitCode: data.suggestedUnitCode || '',
    wordCount: data.wordCount || getDraftStats(data.text).wordCount,
    isPhoto: false,
  };
}

async function handleBatchFileImport(fileList) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (files.length === 0) return;

  const validFiles = files.filter((f) => isSupportedDraftFilename(f.name));
  const unsupportedCount = files.length - validFiles.length;

  if (validFiles.length === 0) {
    showToast('Please select .docx, .pdf, .txt files, or JPG/PNG/WebP exercise book photos.');
    return;
  }

  if (validFiles.length > MAX_BATCH_FILES) {
    showToast(`Please upload up to ${MAX_BATCH_FILES} files per batch.`);
    return;
  }

  setAnalysisError('');
  const dropzoneStatus = document.getElementById('dropzone-status');
  const currentSubject = document.getElementById('input-subject')?.value || appState.subject;
  const fallbackUnit = document.getElementById('input-unit-code')?.value.trim() || '';

  // Single-file import: fast direct load into studio
  if (validFiles.length === 1 && unsupportedCount === 0) {
    const file = validFiles[0];
    const isPhoto = isImageDraftFilename(file.name);
    if (dropzoneStatus) {
      dropzoneStatus.textContent = isPhoto
        ? `Reading handwriting from "${file.name}"...`
        : `Reading "${file.name}" (read-only)...`;
    }
    if (isPhoto) {
      setPhotoScanBusy(true, 'Reading handwriting...');
    }
    try {
      const extracted = await extractSingleDraftFile(file);
      appState.rawText = extracted.text;
      if (!appState.studentName && extracted.suggestedStudentName) {
        appState.studentName = extracted.suggestedStudentName;
      }
      if (!appState.unitCode && extracted.suggestedUnitCode) {
        appState.unitCode = extracted.suggestedUnitCode;
      }

      hydrateTeacherInputs();
      if (extracted.isPhoto) {
        setImportedFileBanner('');
        setActiveScannedPhoto({
          url: extracted.previewUrl,
          fileName: file.name,
          wordCount: extracted.wordCount,
          illegibleCount: extracted.illegibleCount || 0,
          handwritingNotes: extracted.handwritingNotes || '',
        });
      } else {
        clearActiveScannedPhoto(false);
        setImportedFileBanner(file.name, extracted.wordCount);
      }

      appState.items = analyseDraftLocally(extracted.text, appState.subject, appState.keyStage);
      appState.analysisSource = 'rule';
      invalidateCachedImage();
      renderAll();

      if (extracted.isPhoto) {
        const illegibleNote =
          extracted.illegibleCount > 0 ? ` · ${extracted.illegibleCount} [illegible] to check` : '';
        showToast(
          `Scanned handwriting (${extracted.wordCount} words${illegibleNote}) & ran Quick Scan!`
        );
      } else {
        showToast(`Imported "${file.name}" (${extracted.wordCount} words) & ran Quick Scan!`);
      }
    } catch (err) {
      setAnalysisError(err.message || 'Unable to read uploaded file.');
      showToast(err.message || 'Unable to read uploaded file.');
    } finally {
      if (isPhoto) setPhotoScanBusy(false, 'Scan Book Photo');
      if (dropzoneStatus) {
        dropzoneStatus.textContent = DEFAULT_DROPZONE_TEXT;
      }
      const draftInput = document.getElementById('input-draft-file');
      if (draftInput) draftInput.value = '';
      const photoInput = document.getElementById('input-handwritten-photo');
      if (photoInput) photoInput.value = '';
    }
    return;
  }

  // Multi-file Batch Upload & Auto-Scan into Marking Queue (supports mixed docs + exercise book photos!)
  if (activeStudentId && appState.studentName) {
    saveCurrentToRoster(false);
  }

  const hasPhotos = validFiles.some((f) => isImageDraftFilename(f.name));
  if (hasPhotos) setPhotoScanBusy(true, 'Scanning photos...');
  if (dropzoneStatus) {
    dropzoneStatus.textContent = `Batch scanning ${validFiles.length} items...`;
  }
  setBatchProgressUi({
    visible: true,
    current: 0,
    total: validFiles.length,
    label: `Starting batch scan of ${validFiles.length} files...`,
  });

  const queueEntries = [];
  const baseTs = Date.now();
  const activePreset = getKeyStagePreset(appState.keyStage);

  try {
    for (let i = 0; i < validFiles.length; i++) {
      const file = validFiles[i];
      const fileIsPhoto = isImageDraftFilename(file.name);
      setBatchProgressUi({
        visible: true,
        current: i + 1,
        total: validFiles.length,
        label: fileIsPhoto
          ? `Reading handwriting: ${file.name}...`
          : `Scanning ${file.name}...`,
      });

      try {
        const extracted = await extractSingleDraftFile(file);
        const items = analyseDraftLocally(extracted.text, currentSubject, activePreset.id);
        const studentName = extracted.suggestedStudentName || `Learner ${i + 1}`;
        const activeGroup = activeClassGroupId
          ? classGroups.find((g) => g.id === activeClassGroupId) || null
          : null;
        const unitCode =
          extracted.suggestedUnitCode ||
          fallbackUnit ||
          activeGroup?.defaultTask ||
          activePreset.labels.defaultTaskTitle;
        const uniqueId = `student-${baseTs}-${i}`;

        const { roster, savedRecord } = upsertRosterRecord(classRoster, {
          id: uniqueId,
          classGroupId: activeClassGroupId || '',
          keyStage: activePreset.id,
          studentName,
          studentEmail: '',
          unitCode,
          subject: currentSubject,
          rawText: extracted.text,
          items,
          analysisSource: 'rule',
          status: 'Marked',
        });
        classRoster = roster;

        if (extracted.isPhoto && extracted.previewUrl) {
          sessionPhotosByRosterId.set(savedRecord.id, {
            url: extracted.previewUrl,
            fileName: file.name,
            wordCount: extracted.wordCount,
            illegibleCount: extracted.illegibleCount || 0,
            handwritingNotes: extracted.handwritingNotes || '',
          });
        }

        const actionTargets = items.filter((it) => !getStyleForCode(it.code).isPositive).length;
        queueEntries.push({
          id: `q-${savedRecord.id}`,
          rosterId: savedRecord.id,
          fileName: file.name,
          studentName: savedRecord.studentName,
          unitCode: savedRecord.unitCode,
          wordCount: extracted.wordCount,
          targetCount: actionTargets,
          reviewed: false,
          status: 'ready',
        });
      } catch (err) {
        queueEntries.push({
          id: `q-err-${baseTs}-${i}`,
          rosterId: null,
          fileName: file.name,
          studentName: file.name,
          unitCode: '',
          wordCount: 0,
          targetCount: 0,
          reviewed: false,
          status: 'error',
          error: err.message || 'Could not read file',
        });
      }
    }

    saveStoredRoster(classRoster);
    for (const entry of queueEntries) {
      if (entry.status === 'ready' && entry.rosterId) {
        const rec = classRoster.find((r) => r.id === entry.rosterId);
        if (rec) syncRosterRecordToCloudIfSignedIn(rec);
      }
    }
    markingQueue = createBatchQueue(queueEntries);
    const firstReadyIdx = markingQueue.findIndex((q) => q.status === 'ready');
    const progress = getQueueProgress(markingQueue);

    if (firstReadyIdx >= 0) {
      activeQueueIndex = firstReadyIdx;
      loadLearnerIntoStudio(markingQueue[firstReadyIdx].rosterId, false);
      const extraNote =
        progress.errorCount > 0 || unsupportedCount > 0
          ? ` (${progress.errorCount + unsupportedCount} skipped)`
          : '';
      showToast(
        `Batch scanned ${progress.readyCount} draft${progress.readyCount === 1 ? '' : 's'} into your Marking Queue${extraNote}!`
      );
    } else {
      activeQueueIndex = -1;
      renderAll();
      showToast('None of the selected files could be imported.');
    }
  } finally {
    if (hasPhotos) setPhotoScanBusy(false, 'Scan Book Photo');
    setBatchProgressUi({ visible: false });
    if (dropzoneStatus) {
      dropzoneStatus.textContent = DEFAULT_DROPZONE_TEXT;
    }
    const draftInput = document.getElementById('input-draft-file');
    if (draftInput) draftInput.value = '';
    const photoInput = document.getElementById('input-handwritten-photo');
    if (photoInput) photoInput.value = '';
  }
}

// =========================================================================
// MANUAL FEEDBACK ITEM & COMMENT BANK INSERTION
// =========================================================================
function addFeedbackItem({ code, snippet, model, action }) {
  const safeCode = policyList.some((p) => p.code === code) ? code : policyList[0]?.code || 'SP';
  const cleanSnippet = (snippet || '').trim();
  const cleanModel = (model || '').trim();
  const cleanAction = (action || '').trim() || getDefaultGuidance(safeCode, cleanSnippet).action;

  if (!cleanSnippet || !cleanModel) {
    showToast('Please enter both the text snippet and teacher guidance.');
    return false;
  }

  appState.items.push({
    id: 'item-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
    code: safeCode,
    snippet: cleanSnippet,
    model: cleanModel,
    action: cleanAction,
    studentResponse: '',
  });

  invalidateCachedImage();
  renderAll();
  const style = getStyleForCode(safeCode);
  showToast(`Added [${style.display || safeCode}] feedback target!`);
  return true;
}

function addManualItem() {
  const code = document.getElementById('manual-code').value;
  const snippet = document.getElementById('manual-snippet').value;
  const model = document.getElementById('manual-model').value;
  const action = document.getElementById('manual-action').value;

  const added = addFeedbackItem({ code, snippet, model, action });
  if (added) {
    document.getElementById('manual-snippet').value = '';
    document.getElementById('manual-model').value = '';
    document.getElementById('manual-action').value = '';
  }
}

function saveManualToCommentBank() {
  const code = document.getElementById('manual-code').value;
  const model = document.getElementById('manual-model').value.trim();
  const action = document.getElementById('manual-action').value.trim();

  if (!model) {
    showToast('Enter Teacher Guidance before saving to the Comment Bank.');
    return;
  }

  const title = model.length > 34 ? `${model.slice(0, 32)}...` : model;
  commentBank.unshift({
    id: 'cb-' + Date.now(),
    code,
    title,
    model,
    action: action || getDefaultGuidance(code).action,
  });
  saveStoredCommentBank(commentBank);
  queueCloudProfileSync();
  renderAll();
  showToast('Saved prompt to Reusable Comment Bank!');
}

function applyCommentToStudio(commentId) {
  const comment = commentBank.find((c) => c.id === commentId);
  if (!comment) return;
  switchMode('teacher');
  switchStudioTab('manual');
  const codeSelect = document.getElementById('manual-code');
  if (codeSelect && policyList.some((p) => p.code === comment.code)) {
    codeSelect.value = comment.code;
  }
  document.getElementById('manual-model').value = comment.model;
  document.getElementById('manual-action').value = comment.action;
  const snippetInput = document.getElementById('manual-snippet');
  snippetInput?.focus();
  showToast(`Loaded "${comment.title}" — enter a word or phrase from the draft`);
}

function removeItem(id) {
  const idx = appState.items.findIndex((item) => item.id === id);
  if (idx < 0) return;
  const removed = appState.items[idx];
  lastDeletedTarget = { item: removed, index: idx };
  appState.items = appState.items.filter((item) => item.id !== id);
  invalidateCachedImage();
  renderAll();
  showToast(`Removed [${removed.code}] "${removed.snippet}"`, { allowUndo: true });
}

function undoLastDeletedTarget() {
  if (!lastDeletedTarget) return;
  const { item, index } = lastDeletedTarget;
  lastDeletedTarget = null;
  const next = [...appState.items];
  next.splice(Math.min(index, next.length), 0, item);
  appState.items = next;
  invalidateCachedImage();
  renderAll();
  showToast(`Restored "${item.snippet}"`);
}

// =========================================================================
// CLICK-TO-HIGHLIGHT MARKING POPOVER
// =========================================================================
function cleanSelectedSnippet(rawSelection) {
  return String(rawSelection || '')
    .replace(/\s*\[[^\]]{1,14}\]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderPopoverCodeButtons() {
  const container = document.getElementById('popover-code-buttons');
  if (!container) return;

  container.innerHTML = policyList
    .map((p, idx) => {
      const style = getStyleForCode(p.code);
      const display = p.display || p.code;
      const isActive = popoverState.code === p.code;
      const shortcutBadge =
        idx < 6
          ? `<span class="text-[10px] font-mono opacity-60 mr-0.5">${idx + 1}</span>`
          : '';
      return `
        <button type="button" data-popover-code="${escapeHtml(p.code)}"
          aria-pressed="${isActive ? 'true' : 'false'}"
          title="${idx < 6 ? `Press ${idx + 1} for ${escapeHtml(p.name)}` : escapeHtml(p.name)}"
          class="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-xs font-extrabold border ${style.badge} ${
            isActive ? 'ring-2 ring-slate-900 shadow-sm' : 'opacity-80 hover:opacity-100'
          }">
          ${shortcutBadge}<span>${escapeHtml(display)}</span>
        </button>
      `;
    })
    .join('');

  // Quick Tier 3 chips when UP is active
  const tier3Wrap = document.getElementById('popover-tier3-chips-wrap');
  const tier3Chips = document.getElementById('popover-tier3-chips');
  if (tier3Wrap && tier3Chips) {
    if (popoverState.code === 'UP') {
      const terms = getWordBankForSubject(appState.subject).slice(0, 6);
      tier3Chips.innerHTML = terms
        .map(
          (t) => `
          <button type="button" data-popover-term="${escapeHtml(t.term)}"
            class="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 transition-colors">
            + ${escapeHtml(t.term)}
          </button>
        `
        )
        .join('');
      tier3Wrap.classList.remove('hidden');
    } else {
      tier3Wrap.classList.add('hidden');
    }
  }

  // Matching Reusable Comment Bank chips for active code
  const cbWrap = document.getElementById('popover-comment-chips-wrap');
  const cbChips = document.getElementById('popover-comment-chips');
  if (cbWrap && cbChips) {
    const matching = commentBank.filter((c) => c.code === popoverState.code).slice(0, 3);
    if (matching.length > 0) {
      cbChips.innerHTML = matching
        .map(
          (c) => `
          <button type="button" data-popover-comment="${escapeHtml(c.id)}"
            class="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 transition-colors">
            ${escapeHtml(c.title)}
          </button>
        `
        )
        .join('');
      cbWrap.classList.remove('hidden');
    } else {
      cbWrap.classList.add('hidden');
    }
  }
}

function setPopoverCode(code) {
  popoverState.code = policyList.some((p) => p.code === code) ? code : policyList[0]?.code || 'SP';
  const defaults = getDefaultGuidance(popoverState.code, popoverState.snippet);
  const modelInput = document.getElementById('popover-model');
  const actionInput = document.getElementById('popover-action');
  if (modelInput) modelInput.value = defaults.model;
  if (actionInput) actionInput.value = defaults.action;
  renderPopoverCodeButtons();
}

function openHighlightPopover(snippet, rect) {
  const popover = document.getElementById('highlight-popover');
  if (!popover) return;

  popoverState.open = true;
  popoverState.snippet = snippet;
  document.getElementById('popover-snippet-display').textContent = `"${snippet}"`;
  setPopoverCode(policyList[0]?.code || 'SP');

  popover.classList.remove('hidden');

  const popWidth = popover.offsetWidth || 350;
  const popHeight = popover.offsetHeight || 300;
  const margin = 12;

  let left = rect.left + rect.width / 2 - popWidth / 2;
  left = Math.max(margin, Math.min(left, window.innerWidth - popWidth - margin));

  let top = rect.bottom + 10;
  if (top + popHeight > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - popHeight - 10);
  }

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function closeHighlightPopover() {
  const popover = document.getElementById('highlight-popover');
  if (!popover) return;
  popoverState.open = false;
  popover.classList.add('hidden');
}

function handleAnnotatedSelection() {
  const container = document.getElementById('annotated-text-container');
  if (!container || !appState.rawText.trim()) return;

  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return;

  const cleaned = cleanSelectedSnippet(selection.toString());
  if (!cleaned || cleaned.length < 2 || cleaned.length > 140) return;

  const rect = range.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) return;

  openHighlightPopover(cleaned, rect);
}

// =========================================================================
// SUBJECT-SPECIFIC TIER 3 WORD BANK UI
// =========================================================================
function renderWordBank() {
  const listEl = document.getElementById('wordbank-list');
  const subjectLabel = document.getElementById('wordbank-subject-label');
  const masteryEl = document.getElementById('wordbank-mastery-badge');
  if (!listEl) return;

  const usage = getWordBankUsage(appState.rawText, appState.subject);
  const usedCount = usage.filter((u) => u.used).length;
  const upgradeCount = usage.filter((u) => !u.used && u.matchedEveryday).length;

  if (subjectLabel) subjectLabel.textContent = appState.subject;
  if (masteryEl) masteryEl.textContent = `${usedCount} / ${usage.length} used`;

  const tabWbBadge = document.getElementById('tab-wordbank-badge');
  if (tabWbBadge) {
    tabWbBadge.textContent = upgradeCount > 0 ? `(${upgradeCount})` : '';
  }

  document.querySelectorAll('[data-wb-filter]').forEach((btn) => {
    const active = btn.getAttribute('data-wb-filter') === wordBankFilter;
    btn.className = active
      ? 'px-2.5 py-1 rounded-md text-xs font-semibold bg-white text-slate-900 shadow-2xs transition-colors'
      : 'px-2.5 py-1 rounded-md text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors';
  });

  const upgradeFilterBtn = document.getElementById('wb-filter-upgrades');
  if (upgradeFilterBtn) upgradeFilterBtn.textContent = `Upgrades (${upgradeCount})`;

  const q = wordBankQuery.trim().toLowerCase();
  const filtered = usage.filter((entry) => {
    if (wordBankFilter === 'used' && !entry.used) return false;
    if (wordBankFilter === 'upgrades' && (!entry.matchedEveryday || entry.used)) return false;
    if (q) {
      const haystack = `${entry.term} ${entry.definition} ${entry.everydayPhrases.join(' ')}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<p class="text-xs text-slate-400 italic py-4 text-center">No Tier 3 terms match your current filter.</p>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((entry) => {
      const statusBadge = entry.used
        ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">✓ Used in draft</span>`
        : entry.matchedEveryday
        ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">Upgrade: "${escapeHtml(
            entry.matchedEveryday
          )}"</span>`
        : `<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">${escapeHtml(
            entry.bandTip
          )}</span>`;

      const actionBtn =
        entry.matchedEveryday && !entry.used
          ? `<button type="button" data-wb-quick-tag="${escapeHtml(entry.term)}"
              class="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-500 hover:bg-amber-600 text-slate-950 transition-colors">
              + Tag [UP]
            </button>`
          : `<button type="button" data-wb-prefill="${escapeHtml(entry.term)}"
              class="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 border border-slate-200 transition-colors">
              Use as [UP]
            </button>`;

      return `
        <div class="p-3 rounded-xl border ${
          entry.used
            ? 'bg-emerald-50/40 border-emerald-200/80'
            : entry.matchedEveryday
            ? 'bg-amber-50/40 border-amber-200'
            : 'bg-slate-50/60 border-slate-200/80'
        } space-y-1.5">
          <div class="flex items-start justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs font-extrabold text-slate-900">${escapeHtml(entry.term)}</span>
              ${statusBadge}
            </div>
            ${actionBtn}
          </div>
          <p class="text-[11px] leading-snug text-slate-600">${escapeHtml(entry.definition)}</p>
        </div>
      `;
    })
    .join('');
}

function handleWordBankClick(event) {
  const quickBtn = event.target.closest('[data-wb-quick-tag]');
  if (quickBtn) {
    const termName = quickBtn.getAttribute('data-wb-quick-tag');
    const usage = getWordBankUsage(appState.rawText, appState.subject);
    const entry = usage.find((u) => u.term === termName);
    if (entry && entry.matchedEveryday) {
      addFeedbackItem({
        code: 'UP',
        snippet: entry.matchedEveryday,
        model: `${entry.term} (${entry.definition})`,
        action: `Upgrade phrase using Tier 3 term "${entry.term}" in green pen.`,
      });
    }
    return;
  }

  const prefillBtn = event.target.closest('[data-wb-prefill]');
  if (prefillBtn) {
    const termName = prefillBtn.getAttribute('data-wb-prefill');
    const bank = getWordBankForSubject(appState.subject);
    const entry = bank.find((u) => u.term === termName);
    if (!entry) return;

    switchStudioTab('manual');
    document.getElementById('manual-code').value = 'UP';
    document.getElementById('manual-model').value = `${entry.term} — ${entry.definition}`;
    document.getElementById('manual-action').value = `Upgrade phrasing using Tier 3 term "${entry.term}" in green pen.`;
    const snippetInput = document.getElementById('manual-snippet');
    snippetInput.focus();
    showToast(`Prefilled [UP] guidance for "${entry.term}" — enter a phrase from the draft`);
  }
}

// =========================================================================
// MAIN RENDER ENGINE
// =========================================================================
function buildAnnotatedHtml(rawText, items, { forStudentView = false } = {}) {
  const preset = getKeyStagePreset(appState.keyStage);
  if (!rawText || !rawText.trim()) {
    if (forStudentView) {
      return `<p class="text-slate-400 italic text-sm">No writing loaded yet. Switch to Mark Work to add and mark a draft first.</p>`;
    }
    return `
      <div data-html2canvas-ignore="true" class="py-8 px-5 rounded-2xl bg-slate-50/90 border border-dashed border-slate-300 text-center space-y-4">
        <div class="space-y-1">
          <h3 class="text-base font-bold text-slate-900">${escapeHtml(preset.labels.emptyHeading)}</h3>
          <p class="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">${escapeHtml(preset.labels.emptySubheading)}</p>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left max-w-xl mx-auto pt-1">
          <div class="p-3 rounded-xl bg-white border border-slate-200">
            <span class="text-xs font-bold text-blue-700">1. Add files or book photos</span>
            <p class="text-xs text-slate-600 mt-0.5">Paste text, drop Word/PDF/TXT files, or scan handwritten exercise books.</p>
          </div>
          <div class="p-3 rounded-xl bg-white border border-slate-200">
            <span class="text-xs font-bold text-blue-700">2. Scan or highlight</span>
            <p class="text-xs text-slate-600 mt-0.5">Auto-scans every draft, or highlight phrases and press 1–6 to tag.</p>
          </div>
          <div class="p-3 rounded-xl bg-white border border-slate-200">
            <span class="text-xs font-bold text-blue-700">3. Step &amp; send</span>
            <p class="text-xs text-slate-600 mt-0.5">Copy/email the PNG and click Mark Done &amp; Next for the next student.</p>
          </div>
        </div>
        <div class="pt-1 flex flex-wrap items-center justify-center gap-2">
          <button type="button" data-trigger-file-browse="true"
            class="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors">
            Choose Files / Photos
          </button>
          <button type="button" data-trigger-photo-scan="true"
            class="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors">
            Scan Handwritten Book Photo
          </button>
        </div>
      </div>
    `;
  }

  const paragraphs = rawText.split(/\n+/).filter((p) => p.trim().length > 0);
  return paragraphs
    .map((para) => {
      const ranges = findSnippetRanges(para, items);
      if (ranges.length === 0) {
        return `<p>${escapeHtml(para)}</p>`;
      }

      let html = '';
      let cursor = 0;

      for (const range of ranges) {
        if (range.start > cursor) {
          html += escapeHtml(para.slice(cursor, range.start));
        }
        const matched = escapeHtml(para.slice(range.start, range.end));
        const style = getStyleForCode(range.item.code);
        const displayCode = style.display || range.item.code;
        html += `<span class="${style.highlight} inline-block my-0.5" title="${escapeHtml(
          range.item.model
        )}">${matched} <sup class="font-extrabold text-[10px] px-1 py-0.2 rounded ${
          style.badge
        } ml-0.5 select-none">[${escapeHtml(displayCode)}]</sup></span>`;
        cursor = range.end;
      }

      if (cursor < para.length) {
        html += escapeHtml(para.slice(cursor));
      }

      return `<p>${html}</p>`;
    })
    .join('');
}

function updateStepIndicators() {
  const hasDraft = Boolean(appState.rawText && appState.rawText.trim().length > 0);
  const hasItems = appState.items.length > 0;
  const activeStep = !hasDraft ? 1 : !hasItems ? 2 : 3;

  [1, 2, 3].forEach((num) => {
    const el = document.getElementById(`step-indicator-${num}`);
    if (!el) return;
    const badge = el.querySelector('span');
    const isDone = num < activeStep;
    const isCurrent = num === activeStep;

    if (isDone) {
      el.className = 'flex items-center gap-1.5 font-semibold text-emerald-700';
      if (badge) {
        badge.className = 'w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center tabular-nums';
        badge.textContent = '✓';
      }
    } else if (isCurrent) {
      el.className = 'flex items-center gap-1.5 font-semibold text-blue-700';
      if (badge) {
        badge.className = 'w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center tabular-nums';
        badge.textContent = String(num);
      }
    } else {
      el.className = 'flex items-center gap-1.5 font-medium text-slate-500';
      if (badge) {
        badge.className = 'w-5 h-5 rounded-full bg-slate-200 text-slate-600 text-[11px] font-bold flex items-center justify-center tabular-nums';
        badge.textContent = String(num);
      }
    }
  });
}

function renderAll() {
  applyKeyStagePresetUi();
  renderTutorialBanner();
  renderClassGroupSelect(classGroups, activeClassGroupId);
  renderPolicyEverywhere(policyList);
  renderStudioCommentChips(commentBank, policyList);
  renderClassRosterStrip({
    roster: classRoster,
    activeStudentId,
    classGroups,
    activeClassGroupId,
  });
  renderMarkingQueue();
  updateStepIndicators();

  const preset = getKeyStagePreset(appState.keyStage);
  const activeGroup = activeClassGroupId
    ? classGroups.find((g) => g.id === activeClassGroupId) || null
    : null;
  renderStudentQuickPick(activeGroup, appState.studentName);

  const prefsHint = document.getElementById('teacher-prefs-hint');
  if (prefsHint) {
    prefsHint.textContent = teacherPrefs.teacherName
      ? `Saved for ${teacherPrefs.teacherName}`
      : 'Preferences remembered';
  }
  const inheritsNote = document.getElementById('new-class-inherits-note');
  if (inheritsNote) {
    inheritsNote.textContent = `Saves ${preset.shortLabel} · ${appState.subject}`;
  }

  const studentDisplay = appState.studentName || (preset.id === 'ks2' ? 'New Pupil' : 'New Learner');
  const unitDisplay = appState.unitCode || preset.labels.defaultTaskTitle;
  const todayStr = new Date().toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const badgeParts = [
    activeGroup ? activeGroup.name : '',
    preset.shortLabel,
    appState.subject,
    unitDisplay,
  ].filter(Boolean);
  document.getElementById('preview-unit-badge').textContent = badgeParts.join(' · ');
  document.getElementById('preview-date-badge').textContent = `· ${todayStr}`;
  document.getElementById('preview-student-title').textContent = `${studentDisplay} — SPaG & Literacy Feedback`;
  document.getElementById('dispatch-header-text').textContent = !appState.rawText.trim()
    ? preset.labels.emptyHeading
    : appState.studentEmail
    ? `Ready to send to ${studentDisplay} (${appState.studentEmail})`
    : `Ready to export PNG feedback for ${studentDisplay}`;

  const stats = getDraftStats(appState.rawText);
  const statsEl = document.getElementById('draft-word-stats');
  if (statsEl) {
    statsEl.textContent = `${stats.wordCount} word${stats.wordCount === 1 ? '' : 's'} · ${
      stats.paragraphCount
    } paragraph${stats.paragraphCount === 1 ? '' : 's'}`;
  }

  const sourceBadge = document.getElementById('analysis-source-badge');
  if (sourceBadge) {
    if (appState.items.length === 0) {
      sourceBadge.classList.add('hidden');
    } else if (appState.analysisSource === 'ai') {
      sourceBadge.textContent = '· AI Scan';
      sourceBadge.className = 'font-semibold text-indigo-700';
    } else {
      sourceBadge.textContent = '· Quick Scan';
      sourceBadge.className = 'font-semibold text-slate-600';
    }
  }

  const doubleTicks = appState.items.filter((i) => getStyleForCode(i.code).isPositive).length;
  const actionItems = appState.items.length - doubleTicks;
  document.getElementById('stat-total-flags').textContent = `${actionItems} target${
    actionItems === 1 ? '' : 's'
  }`;
  document.getElementById('stat-double-ticks').textContent = `${doubleTicks} model work`;

  const tableSummaryLabel = document.getElementById('targets-table-summary-label');
  if (tableSummaryLabel) {
    tableSummaryLabel.textContent = `Manage feedback targets in table view (${appState.items.length})`;
  }

  const clickHint = document.getElementById('click-highlight-hint');
  if (clickHint) {
    clickHint.classList.toggle('hidden', !appState.rawText.trim());
  }
  const cardQuickScanBtn = document.getElementById('btn-card-quick-scan');
  if (cardQuickScanBtn) {
    cardQuickScanBtn.textContent = appState.items.length > 0 ? 'Re-Scan SPaG' : 'Mark Work Now';
  }

  document.getElementById('annotated-text-container').innerHTML = buildAnnotatedHtml(
    appState.rawText,
    appState.items,
    { forStudentView: false }
  );
  document.getElementById('sv-annotated-text').innerHTML = buildAnnotatedHtml(
    appState.rawText,
    appState.items,
    { forStudentView: true }
  );

  const cardActionsList = document.getElementById('card-image-actions-list');
  if (appState.items.length === 0) {
    cardActionsList.innerHTML = `<p class="text-slate-400 italic">No feedback targets added yet.</p>`;
  } else {
    cardActionsList.innerHTML = appState.items
      .map((item) => {
        const style = getStyleForCode(item.code);
        const displayCode = style.display || item.code;
        return `
          <div class="group flex flex-wrap items-baseline gap-1.5 py-1.5 px-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
            <span class="inline-flex items-center px-1.5 py-0.2 rounded text-[11px] font-extrabold border ${style.badge}">${escapeHtml(
          displayCode
        )}</span>
            <span class="font-bold text-slate-900">"${escapeHtml(item.snippet)}"</span>
            <span class="text-slate-400">&rarr;</span>
            <span class="text-slate-700">${escapeHtml(item.model)}</span>
            <span class="font-semibold text-emerald-800 ml-auto">[Action: ${escapeHtml(item.action)}]</span>
            <button type="button" data-remove-id="${escapeHtml(item.id)}" data-html2canvas-ignore="true"
              aria-label="Remove target ${escapeHtml(item.snippet)}" title="Remove target"
              class="no-print ml-1 text-slate-400 hover:text-rose-600 px-1 rounded transition-colors">
              ✕
            </button>
          </div>
        `;
      })
      .join('');
  }

  const tbody = document.getElementById('feedback-table-body');
  if (appState.items.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="py-6 text-center text-slate-400 text-xs">No SPaG or literacy targets added yet.</td></tr>`;
  } else {
    tbody.innerHTML = appState.items
      .map((item) => {
        const style = getStyleForCode(item.code);
        const displayCode = style.display || item.code;
        return `
          <tr class="hover:bg-slate-50/80 transition-colors">
            <td class="py-3 px-3 align-top whitespace-nowrap">
              <span class="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-extrabold border ${style.badge}">
                ${escapeHtml(displayCode)}
              </span>
            </td>
            <td class="py-3 px-3 align-top font-medium text-slate-800 max-w-[160px] break-words">
              "${escapeHtml(item.snippet)}"
            </td>
            <td class="py-3 px-3 align-top text-slate-700">
              ${escapeHtml(item.model)}
            </td>
            <td class="py-3 px-3 align-top font-medium text-emerald-800">
              ${escapeHtml(item.action)}
            </td>
            <td class="py-3 px-2 align-top text-right no-print">
              <button type="button" data-remove-id="${escapeHtml(item.id)}"
                aria-label="Remove target ${escapeHtml(item.snippet)}"
                title="Remove item"
                class="text-slate-400 hover:text-rose-600 p-1 rounded-lg transition-colors">
                ✕
              </button>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  renderWordBank();
  renderStudentView();
  lastStarterSlide = renderClassHub({
    roster: classRoster,
    classGroups,
    selectedClassGroupId: selectedHubClassGroupId,
    policyList,
    commentBank,
    activeStudentId,
    rosterSearch,
    rosterStatusFilter,
    commentFilterCode,
  });
}

function renderStudentView() {
  const preset = getKeyStagePreset(appState.keyStage);
  const studentDisplay = appState.studentName || (preset.id === 'ks2' ? 'Pupil' : 'Student');
  const unitDisplay = appState.unitCode || preset.labels.defaultTaskTitle;
  document.getElementById('sv-header').textContent = `${studentDisplay} — ${unitDisplay} Feedback`;

  const container = document.getElementById('sv-checklist-container');
  const doubleTickItems = appState.items.filter((i) => getStyleForCode(i.code).isPositive);
  const actionableItems = appState.items.filter((i) => !getStyleForCode(i.code).isPositive);

  const completedCount = actionableItems.filter(
    (i) => i.studentResponse && i.studentResponse.trim().length > 0
  ).length;
  const totalCount = actionableItems.length;
  const pct = totalCount === 0 ? 100 : Math.round((completedCount / totalCount) * 100);
  document.getElementById('sv-progress-text').textContent = `${completedCount} / ${totalCount}`;
  document.getElementById('sv-progress-bar').style.width = `${pct}%`;

  if (appState.items.length === 0) {
    container.innerHTML = `<div class="bg-white rounded-2xl border border-slate-200 p-6 text-center text-sm text-slate-500">No feedback items loaded yet. Switch to Mark Work to mark a draft first.</div>`;
    return;
  }

  let html = '';

  doubleTickItems.forEach((item) => {
    const style = getStyleForCode(item.code);
    html += `
      <div class="bg-emerald-50/80 rounded-2xl border border-emerald-200 p-4 flex items-start gap-3.5">
        <div class="w-9 h-9 rounded-xl bg-emerald-600 text-white font-extrabold flex items-center justify-center shrink-0 text-sm shadow-sm">
          ${escapeHtml(style.display || '✓✓')}
        </div>
        <div>
          <span class="text-xs font-extrabold uppercase tracking-wider text-emerald-800">${preset.id === 'ks2' ? 'Star Writing' : 'Model Standard Achieved'}</span>
          <p class="text-sm font-semibold text-slate-900 mt-0.5">"${escapeHtml(item.snippet)}"</p>
          <p class="text-xs sm:text-sm text-emerald-900 mt-1">${escapeHtml(item.model)}</p>
        </div>
      </div>
    `;
  });

  actionableItems.forEach((item, idx) => {
    const style = getStyleForCode(item.code);
    const isDone = item.studentResponse && item.studentResponse.trim().length > 0;
    const textareaId = `sv-response-${escapeHtml(item.id)}`;
    html += `
      <div class="bg-white rounded-2xl border ${
        isDone ? 'border-emerald-400 ring-1 ring-emerald-200' : 'border-slate-200'
      } p-5 shadow-sm transition-all">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div class="flex items-center gap-2">
            <span class="px-2.5 py-0.5 rounded-md text-xs font-extrabold border ${style.badge}">
              ${escapeHtml(style.label)}
            </span>
            <span class="text-xs font-bold text-slate-400">Target #${idx + 1}</span>
          </div>
          <span class="text-xs font-bold ${isDone ? 'text-emerald-700' : 'text-amber-700'}">
            ${isDone ? '✓ Green-Pen Response Recorded' : '● Action Required'}
          </span>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm mb-3">
          <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <span class="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-0.5">Original Extract</span>
            <span class="font-medium text-slate-800">"${escapeHtml(item.snippet)}"</span>
          </div>
          <div class="p-3 rounded-xl bg-blue-50/50 border border-blue-100">
            <span class="block text-[11px] font-bold uppercase tracking-wider text-blue-600 mb-0.5">Teacher Guidance</span>
            <span class="font-medium text-slate-800">${escapeHtml(item.model)}</span>
          </div>
        </div>

        <div>
          <label for="${textareaId}" class="block text-xs font-bold text-emerald-800 mb-1.5">
            Green-Pen Action: ${escapeHtml(item.action)}
          </label>
          <textarea id="${textareaId}" rows="2"
            data-student-response-id="${escapeHtml(item.id)}"
            placeholder="${escapeHtml(preset.labels.studentTextareaPlaceholder)}"
            class="w-full p-3 text-sm font-medium text-emerald-900 bg-emerald-50/40 rounded-xl border-2 border-emerald-500/70 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white placeholder-emerald-700/40">${escapeHtml(
              item.studentResponse || ''
            )}</textarea>
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
}

function updateStudentResponse(id, val) {
  const target = appState.items.find((i) => i.id === id);
  if (!target) return;
  target.studentResponse = val;
  const actionableItems = appState.items.filter((i) => !getStyleForCode(i.code).isPositive);
  const completedCount = actionableItems.filter(
    (i) => i.studentResponse && i.studentResponse.trim().length > 0
  ).length;
  const totalCount = actionableItems.length;
  const pct = totalCount === 0 ? 100 : Math.round((completedCount / totalCount) * 100);
  document.getElementById('sv-progress-text').textContent = `${completedCount} / ${totalCount}`;
  document.getElementById('sv-progress-bar').style.width = `${pct}%`;
}

// =========================================================================
// PNG EXPORT & EMAIL DISPATCH
// =========================================================================
async function generateFeedbackPng() {
  const cardEl = document.getElementById('feedbackCardForImage');

  if (typeof window.html2canvas === 'function' && cardEl) {
    try {
      const canvas = await window.html2canvas(cardEl, {
        scale: 2,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
      });
      const dataUrl = canvas.toDataURL('image/png');
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (dataUrl && blob) {
        lastGeneratedImageDataUrl = dataUrl;
        lastGeneratedImageBlob = blob;
        return { dataUrl, blob };
      }
    } catch (err) {
      console.warn('html2canvas fallback triggered:', err);
    }
  }

  return renderFallbackCanvasPng();
}

function renderFallbackCanvasPng() {
  const scale = 2;
  const width = 860;
  const padding = 36;
  const contentWidth = width - padding * 2;
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');

  const studentDisplay = appState.studentName || 'Student';
  const unitDisplay = appState.unitCode || 'Coursework Draft';
  const paragraphs = (appState.rawText || '').split(/\n+/).filter((p) => p.trim().length > 0);
  const sortedItems = [...appState.items].sort((a, b) => b.snippet.length - a.snippet.length);

  function tokenizeParagraph(paraText) {
    let segments = [{ text: paraText, item: null }];
    sortedItems.forEach((item) => {
      if (!item.snippet) return;
      const nextSegments = [];
      segments.forEach((seg) => {
        if (seg.item) {
          nextSegments.push(seg);
          return;
        }
        const idx = seg.text.toLowerCase().indexOf(item.snippet.toLowerCase());
        if (idx !== -1) {
          if (idx > 0) nextSegments.push({ text: seg.text.slice(0, idx), item: null });
          nextSegments.push({ text: seg.text.slice(idx, idx + item.snippet.length), item });
          if (idx + item.snippet.length < seg.text.length) {
            nextSegments.push({ text: seg.text.slice(idx + item.snippet.length), item: null });
          }
        } else {
          nextSegments.push(seg);
        }
      });
      segments = nextSegments;
    });

    const words = [];
    segments.forEach((seg) => {
      const parts = seg.text.split(/(\s+)/);
      parts.forEach((part, pIdx) => {
        if (!part) return;
        const isLastWord = seg.item && pIdx === parts.length - 1;
        words.push({
          text: part,
          item: seg.item,
          badge: isLastWord ? getStyleForCode(seg.item.code).display : null,
        });
      });
    });
    return words;
  }

  mCtx.font = '15px Inter, sans-serif';
  const lineHeight = 28;
  const laidOutParagraphs = paragraphs.map((para) => {
    const tokens = tokenizeParagraph(para);
    const lines = [];
    let currentLine = [];
    let currentX = 0;

    tokens.forEach((tok) => {
      mCtx.font = tok.item ? '600 15px Inter, sans-serif' : '400 15px Inter, sans-serif';
      const textW = mCtx.measureText(tok.text).width;
      const badgeW = tok.badge ? mCtx.measureText(`[${tok.badge}]`).width + 10 : 0;
      const totalW = textW + badgeW;

      if (currentX + totalW > contentWidth && currentLine.length > 0 && tok.text.trim() !== '') {
        lines.push(currentLine);
        currentLine = [];
        currentX = 0;
      }
      currentLine.push({ ...tok, width: textW, badgeWidth: badgeW });
      currentX += totalW;
    });
    if (currentLine.length > 0) lines.push(currentLine);
    return lines;
  });

  const headerHeight = 96;
  const bodyHeight = laidOutParagraphs.reduce((acc, lines) => acc + lines.length * lineHeight + 16, 20);
  const actionsHeight = Math.max(60, appState.items.length * 32 + 54);
  const footerHeight = 48;
  const totalHeight = headerHeight + bodyHeight + actionsHeight + footerHeight + padding;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = totalHeight * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, totalHeight);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, width - 2, totalHeight - 2);

  ctx.fillStyle = '#2563eb';
  ctx.font = '700 11px Inter, sans-serif';
  ctx.fillText(`${appState.subject.toUpperCase()}  •  ${unitDisplay.toUpperCase()}`, padding, padding + 14);
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 20px Inter, sans-serif';
  ctx.fillText(`${studentDisplay} — SPaG & Literacy Feedback`, padding, padding + 40);

  let cursorY = headerHeight + 28;
  laidOutParagraphs.forEach((lines) => {
    lines.forEach((line) => {
      let cursorX = padding;
      line.forEach((tok) => {
        if (tok.item && tok.text.trim() !== '') {
          const style = getStyleForCode(tok.item.code);
          ctx.fillStyle = style.canvasBg;
          ctx.fillRect(cursorX - 2, cursorY - 16, tok.width + 4, 22);
          ctx.fillStyle = style.canvasBorder;
          ctx.fillRect(cursorX - 2, cursorY + 4, tok.width + 4, 2);
          ctx.fillStyle = style.canvasText;
          ctx.font = '600 15px Inter, sans-serif';
        } else {
          ctx.fillStyle = '#1e293b';
          ctx.font = '400 15px Inter, sans-serif';
        }
        ctx.fillText(tok.text, cursorX, cursorY);
        cursorX += tok.width;

        if (tok.badge) {
          const style = getStyleForCode(tok.item.code);
          ctx.fillStyle = style.canvasBg;
          ctx.fillRect(cursorX + 2, cursorY - 14, tok.badgeWidth - 4, 17);
          ctx.strokeStyle = style.canvasBorder;
          ctx.lineWidth = 1;
          ctx.strokeRect(cursorX + 2, cursorY - 14, tok.badgeWidth - 4, 17);
          ctx.fillStyle = style.canvasText;
          ctx.font = '800 10px Inter, sans-serif';
          ctx.fillText(`[${tok.badge}]`, cursorX + 5, cursorY - 2);
          cursorX += tok.badgeWidth;
        }
      });
      cursorY += lineHeight;
    });
    cursorY += 14;
  });

  const dataUrl = canvas.toDataURL('image/png');
  const byteString = atob(dataUrl.split(',')[1]);
  const ab = new ArrayBuffer(byteString.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
  const blob = new Blob([ab], { type: 'image/png' });

  lastGeneratedImageDataUrl = dataUrl;
  lastGeneratedImageBlob = blob;
  return { dataUrl, blob };
}

async function copyFeedbackImageToClipboard() {
  try {
    if (!lastGeneratedImageBlob) await generateFeedbackPng();
    if (navigator.clipboard && window.ClipboardItem && lastGeneratedImageBlob) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': lastGeneratedImageBlob })]);
      showToast('Highlighted feedback image copied! Press Ctrl+V inside your email.');
      return;
    }
  } catch (err) {
    console.warn('ClipboardItem image write blocked:', err);
  }
  showToast('Right-click the image preview below and click "Copy image" (or Download PNG).');
}

async function quickCopyImageDirectly() {
  showToast('Generating highlighted PNG image...');
  await generateFeedbackPng();
  await copyFeedbackImageToClipboard();
}

async function downloadFeedbackImage() {
  if (!lastGeneratedImageDataUrl) await generateFeedbackPng();
  const safeStudent = (appState.studentName || 'Student').replace(/[^a-z0-9]/gi, '_');
  const safeUnit = (appState.unitCode || 'Coursework').replace(/[^a-z0-9]/gi, '_');
  const link = document.createElement('a');
  link.download = `${safeStudent}_${safeUnit}_SPaG_Feedback.png`;
  link.href = lastGeneratedImageDataUrl;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast('Downloaded highlighted SPaG feedback PNG image!');
}

// =========================================================================
// MODE & CLASS HUB TAB NAVIGATION
// =========================================================================
function switchStudioTab(tab) {
  activeStudioTab = tab;
  ['draft', 'wordbank', 'manual'].forEach((t) => {
    const panel = document.getElementById(`studio-panel-${t}`);
    const btn = document.querySelector(`[data-studio-tab="${t}"]`);
    if (panel) panel.classList.toggle('hidden', t !== tab);
    if (btn) {
      btn.setAttribute('aria-selected', t === tab ? 'true' : 'false');
      const base =
        'px-3 py-2 rounded-lg text-xs whitespace-nowrap' +
        (t === 'wordbank' ? ' flex items-center justify-center gap-1' : '');
      btn.className =
        t === tab
          ? `${base} font-semibold bg-white text-slate-900 shadow-sm`
          : `${base} font-medium text-slate-600 hover:text-slate-900`;
    }
  });
}

function switchMode(mode) {
  closeHighlightPopover();
  const views = {
    teacher: document.getElementById('teacher-view'),
    class: document.getElementById('class-view'),
    student: document.getElementById('student-view'),
  };
  const buttons = {
    teacher: document.getElementById('btn-teacher-mode'),
    class: document.getElementById('btn-class-mode'),
    student: document.getElementById('btn-student-mode'),
  };

  Object.entries(views).forEach(([key, el]) => {
    if (!el) return;
    el.classList.toggle('hidden', key !== mode);
  });

  Object.entries(buttons).forEach(([key, btn]) => {
    if (!btn) return;
    const isSelected = key === mode;
    const flexExtra = key === 'class' ? ' flex items-center gap-1.5' : '';
    btn.className = `px-3.5 py-2 rounded-lg text-sm whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600${flexExtra} ${
      isSelected
        ? 'font-semibold bg-blue-50 text-blue-700'
        : 'font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100'
    }`;
  });

  if (mode === 'student') renderStudentView();
  if (mode === 'class') {
    lastStarterSlide = renderClassHub({
      roster: classRoster,
      classGroups,
      selectedClassGroupId: selectedHubClassGroupId,
      policyList,
      commentBank,
      activeStudentId,
      rosterSearch,
      rosterStatusFilter,
      commentFilterCode,
    });
  }
}

function switchClassTab(tab) {
  activeClassTab = tab;
  ['roster', 'policy', 'comments'].forEach((t) => {
    const panel = document.getElementById(`class-panel-${t}`);
    const btn = document.querySelector(`[data-class-tab="${t}"]`);
    if (panel) panel.classList.toggle('hidden', t !== tab);
    if (btn) {
      btn.setAttribute('aria-selected', t === tab ? 'true' : 'false');
      btn.className =
        t === tab
          ? 'px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-white text-slate-900 shadow-sm whitespace-nowrap'
          : 'px-4 py-2 rounded-lg text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap';
    }
  });
}

// =========================================================================
// EMAIL MODAL, STARTER SLIDE MODAL & JSON BACKUP
// =========================================================================
function generateShareUrl() {
  const payload = JSON.stringify(appState);
  const base64 = btoa(unescape(encodeURIComponent(payload)));
  const baseUrl = window.location.href.split('#')[0];
  return `${baseUrl}#feedback=${base64}`;
}

function buildEmailPayload() {
  const preset = getKeyStagePreset(appState.keyStage);
  const email = appState.studentEmail || '';
  const studentName = appState.studentName || (preset.id === 'ks2' ? 'Pupil' : 'Student');
  const unit = appState.unitCode || preset.labels.defaultTaskTitle;
  const shareUrl = generateShareUrl();
  const subject = `${unit} — SPaG & Literacy Feedback (${studentName})`;
  const closingLine =
    preset.id === 'btec'
      ? 'To keep your master coursework document clean for the exam board, please review each highlighted tag and complete your green-pen actions before updating your Word document.'
      : 'Please review each highlighted tag and complete your green-pen actions to strengthen your writing.';
  const signOffLines = teacherPrefs.teacherName ? ['', 'Best wishes,', teacherPrefs.teacherName] : [];
  const body = [
    `Hi ${studentName},`,
    '',
    `Please see the highlighted SPaG & Literacy feedback image pasted/attached below for your ${unit} (${preset.shortLabel} · ${appState.subject}).`,
    '',
    closingLine,
    '',
    'Interactive Green-Pen Checklist Link:',
    shareUrl,
    ...signOffLines,
  ].join('\n');
  return { email, subject, body };
}

async function openEmailModal() {
  closeHighlightPopover();
  const { email, subject, body } = buildEmailPayload();
  document.getElementById('modal-email-to').textContent =
    email || '(No student email entered — add one on the left or paste in Outlook)';
  document.getElementById('modal-email-subject').textContent = subject;
  document.getElementById('modal-email-body').textContent = body;

  document.getElementById('link-outlook-web').href = `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(
    email
  )}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  document.getElementById('link-gmail-web').href = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
    email
  )}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const shortMailtoBody = `Hi ${
    appState.studentName || 'Student'
  },\n\nPlease review your highlighted SPaG & Literacy feedback image attached/pasted in this email and complete your green-pen actions before updating your Word document.`;
  document.getElementById('link-mailto-native').href = `mailto:${encodeURIComponent(
    email
  )}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(shortMailtoBody)}`;

  const modal = document.getElementById('email-modal');
  const loadingEl = document.getElementById('modal-image-loading');
  const wrapperEl = document.getElementById('modal-image-wrapper');
  const imgEl = document.getElementById('modal-generated-img');

  loadingEl.classList.remove('hidden');
  wrapperEl.classList.add('hidden');
  modal.classList.remove('hidden');
  modal.classList.add('flex');

  const { dataUrl } = await generateFeedbackPng();
  imgEl.src = dataUrl;
  loadingEl.classList.add('hidden');
  wrapperEl.classList.remove('hidden');
}

function closeEmailModal() {
  const modal = document.getElementById('email-modal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function openSlideProjectModal() {
  if (!lastStarterSlide) return;
  const modal = document.getElementById('slide-project-modal');
  document.getElementById('proj-slide-title').textContent = lastStarterSlide.title;
  document.getElementById('proj-slide-subtitle').textContent = lastStarterSlide.subtitle;
  document.getElementById('proj-slide-tasks').innerHTML = lastStarterSlide.tasks
    .map((t) => {
      const style = getStyleForCode(t.code);
      return `
        <div class="p-5 rounded-2xl bg-white/10 border border-white/15 space-y-2">
          <div class="flex items-center gap-3">
            <span class="w-8 h-8 rounded-full bg-emerald-400 text-slate-950 font-extrabold text-base flex items-center justify-center shrink-0">${t.number}</span>
            <span class="px-2.5 py-0.5 rounded-md text-sm font-extrabold border ${style.badge}">${escapeHtml(
        t.display
      )}</span>
            <span class="text-lg sm:text-xl font-extrabold text-white">${escapeHtml(t.heading)}</span>
          </div>
          <p class="text-base sm:text-lg text-slate-100 leading-relaxed pl-11">${escapeHtml(t.prompt)}</p>
        </div>
      `;
    })
    .join('');

  const spotEl = document.getElementById('proj-slide-spotlight');
  if (lastStarterSlide.spotlight) {
    spotEl.classList.remove('hidden');
    spotEl.innerHTML = `
      <div class="text-xs font-extrabold uppercase tracking-wider text-emerald-300 mb-1">✓✓ Anonymous Model Work Spotlight</div>
      <p class="text-base font-bold text-white">"${escapeHtml(lastStarterSlide.spotlight.snippet)}"</p>
      <p class="text-sm text-emerald-100 mt-1">${escapeHtml(lastStarterSlide.spotlight.model)}</p>
    `;
  } else {
    spotEl.classList.add('hidden');
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeSlideProjectModal() {
  const modal = document.getElementById('slide-project-modal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function exportClassBackupJson() {
  const payload = {
    exportedAt: new Date().toISOString(),
    classGroups,
    teacherPrefs,
    classRoster,
    policyList,
    commentBank,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `SPaG_Class_Backup_${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('Exported class groups, roster, policy & preferences backup!');
}

async function importClassBackupJson(file) {
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (Array.isArray(parsed.classGroups)) {
      classGroups = normalizeClassGroupsList(parsed.classGroups);
      saveStoredClassGroups(classGroups);
    }
    if (Array.isArray(parsed.classRoster)) {
      classRoster = parsed.classRoster;
      saveStoredRoster(classRoster);
    }
    if (parsed.teacherPrefs && typeof parsed.teacherPrefs === 'object') {
      teacherPrefs = normalizeTeacherPrefs(parsed.teacherPrefs, classGroups);
      activeClassGroupId = teacherPrefs.activeClassGroupId || '';
      selectedHubClassGroupId = activeClassGroupId || ALL_CLASSES_ID;
      saveStoredTeacherPrefs(teacherPrefs, classGroups);
    }
    if (Array.isArray(parsed.policyList) && parsed.policyList.length > 0) {
      policyList = parsed.policyList;
      saveStoredPolicy(policyList);
    }
    if (Array.isArray(parsed.commentBank)) {
      commentBank = parsed.commentBank;
      saveStoredCommentBank(commentBank);
    }
    hydrateTeacherInputs();
    renderAll();
    syncFullWorkspaceNow(false);
    showToast('Restored class groups, roster, policy & comment bank from backup!');
  } catch {
    showToast('Invalid backup JSON file.');
  }
}

// =========================================================================
// MICROSOFT / CLOUD SIGN-IN & REAL-TIME FIRESTORE SYNC
// =========================================================================
function getProviderDisplayName(user) {
  const providers = (user?.providerData || []).map((p) => p.providerId);
  if (providers.includes('microsoft.com')) return 'Microsoft';
  if (providers.includes('google.com')) return 'Google';
  return 'Cloud';
}

function getTeacherInitials(name, email) {
  const src = (name || email || 'T').trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

function setSyncStatusLabel(text) {
  const label = document.getElementById('auth-menu-sync-label');
  if (label) label.textContent = text;
}

function renderAuthUi() {
  const signInBtn = document.getElementById('btn-header-save-progress');
  const tutorialSignInBtn = document.getElementById('btn-tutorial-save-progress');
  const signedInWrap = document.getElementById('auth-signed-in-wrap');

  if (!currentAuthUser) {
    signInBtn?.classList.remove('hidden');
    tutorialSignInBtn?.classList.remove('hidden');
    signedInWrap?.classList.add('hidden');
    return;
  }

  signInBtn?.classList.add('hidden');
  tutorialSignInBtn?.classList.add('hidden');
  signedInWrap?.classList.remove('hidden');

  const displayName =
    teacherPrefs.teacherName || currentAuthUser.displayName || currentAuthUser.email || 'Teacher';
  const email = currentAuthUser.email || '';
  const providerLabel = getProviderDisplayName(currentAuthUser);

  const initialsEl = document.getElementById('auth-avatar-initials');
  const headerNameEl = document.getElementById('auth-header-name');
  const menuNameEl = document.getElementById('auth-menu-name');
  const menuEmailEl = document.getElementById('auth-menu-email');
  const menuProviderEl = document.getElementById('auth-menu-provider');

  if (initialsEl) initialsEl.textContent = getTeacherInitials(displayName, email);
  if (headerNameEl) headerNameEl.textContent = displayName;
  if (menuNameEl) menuNameEl.textContent = displayName;
  if (menuEmailEl) menuEmailEl.textContent = email;
  if (menuProviderEl) menuProviderEl.textContent = providerLabel;
}

function showAuthModalError(errorInfo) {
  const box = document.getElementById('auth-error-box');
  const titleEl = document.getElementById('auth-error-title');
  const msgEl = document.getElementById('auth-error-message');
  if (!box) return;

  if (!errorInfo) {
    box.classList.add('hidden');
    return;
  }

  if (titleEl) titleEl.textContent = errorInfo.title || 'Sign-in issue';
  if (msgEl) msgEl.textContent = errorInfo.message || '';
  box.classList.remove('hidden');
}

function openAuthModal(errorInfo = null) {
  const modal = document.getElementById('auth-modal');
  if (!modal) return;
  showAuthModalError(errorInfo);
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeAuthModal() {
  const modal = document.getElementById('auth-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function toggleAccountMenu(force) {
  const popover = document.getElementById('account-popover');
  const btn = document.getElementById('btn-account-menu');
  if (!popover) return;
  accountMenuOpen = typeof force === 'boolean' ? force : !accountMenuOpen;
  popover.classList.toggle('hidden', !accountMenuOpen);
  btn?.setAttribute('aria-expanded', accountMenuOpen ? 'true' : 'false');
}

async function triggerGoogleSignIn() {
  if (authInFlight) return;
  authInFlight = true;
  showAuthModalError(null);
  try {
    const user = await signInWithGoogle();
    closeAuthModal();
    const who = user?.displayName || user?.email || 'your account';
    showToast(`Signed in as ${who} — syncing your progress...`);
  } catch (err) {
    const info = classifyAuthError(err);
    if (info.code === 'auth/popup-closed-by-user' || info.code === 'auth/cancelled-popup-request') {
      showToast(info.message);
    } else {
      openAuthModal(info);
    }
  } finally {
    authInFlight = false;
  }
}

function buildCurrentProfileCloudState() {
  return {
    teacherName: teacherPrefs.teacherName || currentAuthUser?.displayName || '',
    defaultKeyStage: teacherPrefs.keyStage || appState.keyStage,
    defaultSubject: teacherPrefs.subject || appState.subject,
    activeClassGroupId: activeClassGroupId || '',
    lastTaskTitle: teacherPrefs.lastTaskTitle || appState.unitCode || '',
    tutorialDismissed: Boolean(tutorialDismissed),
    markingPolicy: policyList,
    commentBank,
  };
}

function queueCloudProfileSync() {
  if (!currentAuthUser || !cloudSyncReady) return;
  clearTimeout(cloudProfileSyncTimer);
  setSyncStatusLabel('Saving to cloud...');
  cloudProfileSyncTimer = setTimeout(async () => {
    if (!currentAuthUser || !cloudSyncReady) return;
    try {
      await saveTeacherProfileToCloud(
        currentAuthUser.uid,
        currentAuthUser.email || '',
        buildCurrentProfileCloudState()
      );
      setSyncStatusLabel('All progress saved to cloud');
    } catch (err) {
      console.error('Profile cloud sync failed:', err);
      setSyncStatusLabel('Saved locally (cloud sync retry pending)');
    }
  }, 450);
}

async function syncClassGroupToCloudIfSignedIn(group) {
  if (!currentAuthUser || !cloudSyncReady || !group) return;
  setSyncStatusLabel('Saving class to cloud...');
  try {
    await saveClassGroupToCloud(currentAuthUser.uid, group);
    setSyncStatusLabel('All progress saved to cloud');
  } catch (err) {
    console.error('Class group cloud sync failed:', err);
  }
}

async function deleteClassGroupFromCloudIfSignedIn(groupId) {
  if (!currentAuthUser || !cloudSyncReady || !groupId) return;
  try {
    await deleteClassGroupFromCloud(currentAuthUser.uid, groupId);
  } catch (err) {
    console.error('Class group cloud delete failed:', err);
  }
}

async function syncRosterRecordToCloudIfSignedIn(record) {
  if (!currentAuthUser || !cloudSyncReady || !record) return;
  setSyncStatusLabel('Saving student feedback...');
  try {
    await saveRosterRecordToCloud(currentAuthUser.uid, record);
    setSyncStatusLabel('All progress saved to cloud');
  } catch (err) {
    console.error('Roster record cloud sync failed:', err);
  }
}

async function updateRosterStatusInCloudIfSignedIn(recordId, status) {
  if (!currentAuthUser || !cloudSyncReady || !recordId) return;
  try {
    await updateRosterStatusInCloud(currentAuthUser.uid, recordId, status);
  } catch (err) {
    console.error('Roster status cloud update failed:', err);
  }
}

async function deleteRosterRecordFromCloudIfSignedIn(recordId) {
  if (!currentAuthUser || !cloudSyncReady || !recordId) return;
  try {
    await deleteRosterRecordFromCloud(currentAuthUser.uid, recordId);
  } catch (err) {
    console.error('Roster record cloud delete failed:', err);
  }
}

async function syncFullWorkspaceNow(notify = true) {
  if (!currentAuthUser) return;
  setSyncStatusLabel('Syncing workspace...');
  try {
    await saveTeacherProfileToCloud(
      currentAuthUser.uid,
      currentAuthUser.email || '',
      buildCurrentProfileCloudState()
    );
    await Promise.all([
      ...classGroups.map((g) => saveClassGroupToCloud(currentAuthUser.uid, g)),
      ...classRoster.map((r) => saveRosterRecordToCloud(currentAuthUser.uid, r)),
    ]);
    setSyncStatusLabel('All progress saved to cloud');
    if (notify) showToast('All classes, registers, and marked work synced to your account!');
  } catch (err) {
    console.error('Manual full sync failed:', err);
    if (notify) showToast('Could not complete cloud sync right now. Local progress is safe.');
  }
}

async function handleAuthStateChanged(user) {
  if (cloudUnsubscribe) {
    cloudUnsubscribe();
    cloudUnsubscribe = null;
  }
  clearTimeout(cloudProfileSyncTimer);

  if (!user) {
    currentAuthUser = null;
    cloudSyncReady = false;
    toggleAccountMenu(false);
    renderAuthUi();
    return;
  }

  currentAuthUser = user;
  cloudSyncReady = false;
  renderAuthUi();
  setSyncStatusLabel('Syncing your saved classes...');

  try {
    const cloud = await loadTeacherCloudWorkspace(user.uid);
    const {
      merged,
      needsUpload,
      isNewCloudProfile,
      groupsToUpload,
      rosterToUpload,
    } = mergeLocalAndCloudWorkspace({
      local: {
        teacherPrefs,
        classGroups,
        roster: classRoster,
        markingPolicy: policyList,
        commentBank,
        tutorialDismissed,
      },
      cloud,
      authUser: user,
    });

    classGroups = merged.classGroups;
    classRoster = merged.roster;
    teacherPrefs = merged.teacherPrefs;
    if (merged.markingPolicy.length > 0) policyList = merged.markingPolicy;
    commentBank = merged.commentBank;
    tutorialDismissed = merged.tutorialDismissed;

    activeClassGroupId = teacherPrefs.activeClassGroupId || '';
    selectedHubClassGroupId = activeClassGroupId || ALL_CLASSES_ID;

    saveStoredClassGroups(classGroups);
    saveStoredRoster(classRoster);
    saveStoredTeacherPrefs(teacherPrefs, classGroups);
    saveStoredPolicy(policyList);
    saveStoredCommentBank(commentBank);
    saveTutorialDismissed(tutorialDismissed);

    if (!appState.rawText.trim() && !activeStudentId) {
      const grp = activeClassGroupId
        ? classGroups.find((g) => g.id === activeClassGroupId) || null
        : null;
      appState.classGroupId = activeClassGroupId;
      appState.keyStage = grp ? grp.keyStage : teacherPrefs.keyStage;
      appState.subject = grp ? grp.subject : teacherPrefs.subject;
      appState.unitCode = grp?.defaultTask || teacherPrefs.lastTaskTitle || '';
    }

    if (needsUpload) {
      await batchSyncWorkspaceToCloud(user.uid, user.email || '', merged, {
        isNewCloudProfile,
        groupsToUpload,
        rosterToUpload,
      });
    }

    cloudSyncReady = true;
    renderAuthUi();
    hydrateTeacherInputs();
    renderAll();
    setSyncStatusLabel('All progress saved to cloud');

    cloudUnsubscribe = subscribeTeacherCloudWorkspace(user.uid, {
      onProfile: (profileData) => {
        if (!profileData) return;
        const nextPrefs = normalizeTeacherPrefs(
          {
            teacherName: profileData.teacherName || teacherPrefs.teacherName,
            keyStage: profileData.defaultKeyStage || teacherPrefs.keyStage,
            subject: profileData.defaultSubject || teacherPrefs.subject,
            activeClassGroupId: profileData.activeClassGroupId ?? activeClassGroupId,
            lastTaskTitle: profileData.lastTaskTitle ?? teacherPrefs.lastTaskTitle,
          },
          classGroups
        );
        teacherPrefs = nextPrefs;
        if (Array.isArray(profileData.markingPolicy) && profileData.markingPolicy.length > 0) {
          policyList = profileData.markingPolicy;
          saveStoredPolicy(policyList);
        }
        if (Array.isArray(profileData.commentBank)) {
          commentBank = profileData.commentBank;
          saveStoredCommentBank(commentBank);
        }
        if (typeof profileData.tutorialDismissed === 'boolean') {
          tutorialDismissed = profileData.tutorialDismissed;
          saveTutorialDismissed(tutorialDismissed);
        }
        saveStoredTeacherPrefs(teacherPrefs, classGroups);
        renderAuthUi();
        renderAll();
      },
      onClassGroups: (remoteGroups) => {
        classGroups = normalizeClassGroupsList(remoteGroups);
        saveStoredClassGroups(classGroups);
        if (activeClassGroupId && !classGroups.some((g) => g.id === activeClassGroupId)) {
          activeClassGroupId = '';
        }
        renderClassGroupSelect(classGroups, activeClassGroupId);
        renderAll();
      },
      onRoster: (remoteRoster) => {
        classRoster = remoteRoster.map(hydrateCloudRosterRecord);
        saveStoredRoster(classRoster);
        renderAll();
      },
      onError: () => {
        setSyncStatusLabel('Offline — saving locally');
      },
    });
  } catch (err) {
    console.error('Initial cloud sync error:', err);
    cloudSyncReady = true;
    setSyncStatusLabel('Cloud sync paused — local backup active');
    showToast('Signed in, but could not load cloud data right now. Local browser data is safe.');
  }
}

function copyTextToClipboard(text, successMsg) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(
      () => showToast(successMsg),
      () => fallbackCopy(text, successMsg)
    );
    return;
  }
  fallbackCopy(text, successMsg);
}

function fallbackCopy(text, successMsg) {
  const tempInput = document.createElement('textarea');
  tempInput.value = text;
  document.body.appendChild(tempInput);
  tempInput.select();
  try {
    document.execCommand('copy');
    showToast(successMsg);
  } catch {
    showToast('Unable to copy automatically — please copy manually.');
  }
  document.body.removeChild(tempInput);
}

function copyField(elementId, toastMsg) {
  copyTextToClipboard(document.getElementById(elementId)?.textContent || '', toastMsg);
}

function copyStudentImprovements() {
  const actionableItems = appState.items.filter((i) => !getStyleForCode(i.code).isPositive);
  const lines = [
    `${appState.studentName || 'Student'} — ${appState.unitCode || 'Coursework'} Green-Pen DIRT Evidence`,
    '====================================================================',
  ];
  actionableItems.forEach((item, idx) => {
    lines.push(`${idx + 1}. [${item.code}] Original: "${item.snippet}"`);
    lines.push(`   Green-Pen Improvement: ${item.studentResponse.trim() || '(Not yet completed)'}`);
    lines.push('');
  });
  copyTextToClipboard(
    lines.join('\n'),
    'Copied your green-pen improvements! Paste into your Word doc or OneNote.'
  );
}

// =========================================================================
// EVENT WIRING
// =========================================================================
function wireEvents() {
  // Brand home shortcut & top navigation
  document.getElementById('brand-home-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchMode('teacher');
  });
  document.getElementById('btn-teacher-mode')?.addEventListener('click', () => switchMode('teacher'));
  document.getElementById('btn-class-mode')?.addEventListener('click', () => switchMode('class'));
  document.getElementById('btn-student-mode')?.addEventListener('click', () => switchMode('student'));
  document.getElementById('btn-toggle-tutorial')?.addEventListener('click', () => {
    switchMode('teacher');
    setTutorialDismissed(!tutorialDismissed);
  });
  document.getElementById('btn-dismiss-tutorial')?.addEventListener('click', () => {
    setTutorialDismissed(true);
    showToast('Guide hidden — click "? Guide" in the top bar anytime to reopen.');
  });
  document.getElementById('btn-header-save-progress')?.addEventListener('click', () =>
    openAuthModal()
  );
  document.getElementById('btn-tutorial-save-progress')?.addEventListener('click', () =>
    openAuthModal()
  );
  document.getElementById('btn-modal-google-signin')?.addEventListener('click', () =>
    triggerGoogleSignIn()
  );
  document.getElementById('btn-modal-export-backup')?.addEventListener('click', () => {
    exportClassBackupJson();
    closeAuthModal();
  });
  document.getElementById('input-modal-import-backup')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) {
      await importClassBackupJson(file);
      closeAuthModal();
    }
    e.target.value = '';
  });
  document.getElementById('btn-close-auth-modal')?.addEventListener('click', closeAuthModal);
  document.getElementById('auth-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'auth-modal') closeAuthModal();
  });
  document.getElementById('btn-account-menu')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleAccountMenu();
  });
  document.getElementById('btn-cloud-sync-now')?.addEventListener('click', () => {
    toggleAccountMenu(false);
    syncFullWorkspaceNow(true);
  });
  document.getElementById('btn-menu-export-backup')?.addEventListener('click', () => {
    toggleAccountMenu(false);
    exportClassBackupJson();
  });
  document.getElementById('btn-sign-out')?.addEventListener('click', async () => {
    toggleAccountMenu(false);
    try {
      await signOutTeacher();
      showToast('Signed out — local browser copy kept safe.');
    } catch {
      showToast('Could not sign out right now.');
    }
  });
  document.getElementById('btn-open-quick-setup')?.addEventListener('click', openQuickSetupModal);
  document.getElementById('btn-edit-class-register')?.addEventListener('click', openQuickSetupModal);
  document.getElementById('btn-close-quick-setup')?.addEventListener('click', closeQuickSetupModal);
  document.getElementById('btn-cancel-quick-setup')?.addEventListener('click', closeQuickSetupModal);
  document.getElementById('btn-save-quick-setup')?.addEventListener('click', saveQuickSetupModal);
  document.getElementById('quick-setup-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'quick-setup-modal') closeQuickSetupModal();
  });
  document.querySelectorAll('[data-qs-keystage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ks = btn.getAttribute('data-qs-keystage');
      if (isValidKeyStage(ks)) {
        quickSetupKeyStage = ks;
        renderQuickSetupKeyStageButtons();
      }
    });
  });
  document.getElementById('qs-student-list')?.addEventListener('input', updateQuickSetupStudentCount);
  document.querySelectorAll('[data-tutorial-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const step = btn.getAttribute('data-tutorial-step');
      if (step === '1') {
        openQuickSetupModal();
      } else if (step === '2') {
        switchStudioTab('draft');
        document.getElementById('input-student-text')?.focus();
      } else if (step === '3') {
        document.getElementById('feedbackCardForImage')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  });
  document.getElementById('student-quick-pick-chips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-quick-student-idx]');
    if (!chip) return;
    const idx = Number(chip.getAttribute('data-quick-student-idx'));
    if (Number.isInteger(idx)) selectQuickPickStudent(idx);
  });
  document.getElementById('btn-print-iv')?.addEventListener('click', () => window.print());
  document.getElementById('btn-toast-undo')?.addEventListener('click', undoLastDeletedTarget);

  // Studio left-panel tool tabs
  document.querySelectorAll('[data-studio-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchStudioTab(btn.getAttribute('data-studio-tab')));
  });

  // Collapsible Policy Key drawer
  document.getElementById('btn-toggle-policy-key')?.addEventListener('click', (e) => {
    const drawer = document.getElementById('policy-key-drawer');
    if (!drawer) return;
    const isHidden = drawer.classList.toggle('hidden');
    e.currentTarget.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
  });

  // Quick shortcut from Policy Ribbon to Policy Editor
  document.getElementById('btn-open-policy-editor')?.addEventListener('click', () => {
    switchMode('class');
    switchClassTab('policy');
  });

  // Teacher Studio Class Marking Strip & Batch Queue Controls
  document.getElementById('btn-save-to-roster')?.addEventListener('click', () => saveCurrentToRoster(true));
  document.getElementById('btn-prev-student')?.addEventListener('click', openPrevStudentInRoster);
  document.getElementById('btn-next-student')?.addEventListener('click', openNextStudentInRoster);
  document.getElementById('btn-new-student')?.addEventListener('click', () => {
    switchStudioTab('draft');
    startNewStudentDraft();
  });

  document.getElementById('btn-queue-prev')?.addEventListener('click', stepQueuePrev);
  document.getElementById('btn-queue-done-next')?.addEventListener('click', markDoneAndNext);
  document.getElementById('btn-queue-exit')?.addEventListener('click', exitMarkingQueue);
  document.getElementById('queue-student-strip')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-queue-index]');
    if (!btn) return;
    const idx = Number(btn.getAttribute('data-queue-index'));
    if (Number.isInteger(idx)) openQueueIndex(idx, true);
  });
  document.getElementById('btn-start-roster-queue')?.addEventListener('click', startQueueFromRoster);

  // Class Group selector & inline creator in Mark Work
  document.getElementById('input-class-group')?.addEventListener('change', (e) => {
    selectActiveClassGroup(e.target.value, { applyDefaults: true, notify: true });
  });
  document.getElementById('btn-toggle-new-class')?.addEventListener('click', () => {
    toggleStudioNewClassForm();
  });
  document.getElementById('btn-cancel-new-class')?.addEventListener('click', () => {
    toggleStudioNewClassForm(false);
  });
  document.getElementById('btn-create-class-group')?.addEventListener('click', () => {
    createClassGroupFromInput({
      name: document.getElementById('input-new-class-name')?.value || '',
      keyStage: appState.keyStage,
      subject: appState.subject,
      defaultTask: document.getElementById('input-new-class-task')?.value || '',
      fromHub: false,
    });
  });
  document.getElementById('input-new-class-name')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btn-create-class-group')?.click();
    }
  });

  // Age / Key Stage preset buttons
  document.querySelectorAll('[data-keystage]').forEach((btn) => {
    btn.addEventListener('click', () => setKeyStage(btn.getAttribute('data-keystage'), true));
  });

  // Student info & draft inputs
  ['input-student-name', 'input-student-email', 'input-unit-code'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', syncState);
  });
  const studentTextEl = document.getElementById('input-student-text');
  studentTextEl?.addEventListener('input', () => {
    syncState();
    scheduleAutoMarkIfNeeded(false);
  });
  studentTextEl?.addEventListener('paste', () => {
    scheduleAutoMarkIfNeeded(true);
  });
  document.getElementById('input-subject')?.addEventListener('change', syncState);

  // Clear & Analysis
  document.getElementById('btn-clear-all')?.addEventListener('click', clearAll);
  document.getElementById('btn-ai-analyse')?.addEventListener('click', runDeepAiScan);
  document.getElementById('btn-local-analyse')?.addEventListener('click', () => autoAnalyseText(true));
  document.getElementById('btn-card-quick-scan')?.addEventListener('click', () => autoAnalyseText(true));
  document.getElementById('btn-fallback-local-scan')?.addEventListener('click', () => autoAnalyseText(true));
  document.getElementById('btn-dismiss-import')?.addEventListener('click', () => setImportedFileBanner(''));

  // Read-only single & batch .docx / .pdf / .txt / exercise book photo import
  const fileInput = document.getElementById('input-draft-file');
  const dropzone = document.getElementById('draft-dropzone');
  const photoInput = document.getElementById('input-handwritten-photo');
  const btnScanPhoto = document.getElementById('btn-scan-handwritten-photo');

  fileInput?.addEventListener('change', (e) => {
    if (e.target.files?.length) handleBatchFileImport(e.target.files);
  });
  btnScanPhoto?.addEventListener('click', () => {
    photoInput?.click();
  });
  photoInput?.addEventListener('change', (e) => {
    if (e.target.files?.length) handleBatchFileImport(e.target.files);
  });

  // In-memory scanned exercise book photo preview & viewer modal controls
  document.getElementById('btn-photo-thumb-open')?.addEventListener('click', openPhotoViewerModal);
  document.getElementById('btn-inspect-scanned-photo')?.addEventListener('click', openPhotoViewerModal);
  document.getElementById('btn-remove-scanned-photo')?.addEventListener('click', () => {
    clearActiveScannedPhoto(true);
  });
  document.getElementById('btn-close-photo-modal')?.addEventListener('click', closePhotoViewerModal);
  document.getElementById('photo-viewer-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closePhotoViewerModal();
  });
  document.getElementById('btn-photo-rotate-left')?.addEventListener('click', () => {
    photoViewerState.rotation = (photoViewerState.rotation - 90 + 360) % 360;
    applyPhotoViewerTransform();
  });
  document.getElementById('btn-photo-rotate-right')?.addEventListener('click', () => {
    photoViewerState.rotation = (photoViewerState.rotation + 90) % 360;
    applyPhotoViewerTransform();
  });
  document.getElementById('btn-photo-zoom-toggle')?.addEventListener('click', () => {
    photoViewerState.zoom = photoViewerState.zoom === 1 ? 1.5 : photoViewerState.zoom === 1.5 ? 2 : 1;
    applyPhotoViewerTransform();
  });

  if (dropzone) {
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('border-blue-500', 'bg-blue-50/70');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('border-blue-500', 'bg-blue-50/70');
    });
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('border-blue-500', 'bg-blue-50/70');
      if (e.dataTransfer?.files?.length) handleBatchFileImport(e.dataTransfer.files);
    });
  }

  // Word Bank
  document.getElementById('wordbank-search')?.addEventListener('input', (e) => {
    wordBankQuery = e.target.value;
    renderWordBank();
  });
  document.querySelectorAll('[data-wb-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      wordBankFilter = btn.getAttribute('data-wb-filter') || 'all';
      renderWordBank();
    });
  });
  document.getElementById('wordbank-list')?.addEventListener('click', handleWordBankClick);

  // Manual policy feedback & inline Comment Bank chips
  document.getElementById('btn-add-manual')?.addEventListener('click', addManualItem);
  document.getElementById('btn-save-comment-from-manual')?.addEventListener('click', saveManualToCommentBank);
  document.getElementById('studio-comment-chips')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-insert-comment-id]');
    if (btn) applyCommentToStudio(btn.getAttribute('data-insert-comment-id'));
  });

  // Remove target delegation (both inline on card & inside table)
  const handleRemoveClick = (e) => {
    const removeBtn = e.target.closest('[data-remove-id]');
    if (removeBtn) removeItem(removeBtn.getAttribute('data-remove-id'));
  };
  document.getElementById('feedback-table-body')?.addEventListener('click', handleRemoveClick);
  document.getElementById('card-image-actions-list')?.addEventListener('click', handleRemoveClick);

  // Empty-state quick browse & handwritten photo scan triggers inside document canvas
  document.getElementById('annotated-text-container')?.addEventListener('click', (e) => {
    const browseTrigger = e.target.closest('[data-trigger-file-browse]');
    if (browseTrigger) {
      switchStudioTab('draft');
      document.getElementById('input-draft-file')?.click();
      return;
    }
    const photoTrigger = e.target.closest('[data-trigger-photo-scan]');
    if (photoTrigger) {
      switchStudioTab('draft');
      document.getElementById('input-handwritten-photo')?.click();
    }
  });

  // Student DIRT View
  document.getElementById('sv-checklist-container')?.addEventListener('input', (e) => {
    const textarea = e.target.closest('[data-student-response-id]');
    if (textarea) updateStudentResponse(textarea.getAttribute('data-student-response-id'), textarea.value);
  });
  document.getElementById('btn-copy-student-improvements')?.addEventListener('click', copyStudentImprovements);

  // Click-to-Highlight Popover
  const annotatedContainer = document.getElementById('annotated-text-container');
  annotatedContainer?.addEventListener('mouseup', () => setTimeout(handleAnnotatedSelection, 10));
  annotatedContainer?.addEventListener('keyup', () => setTimeout(handleAnnotatedSelection, 10));

  document.getElementById('popover-code-buttons')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-popover-code]');
    if (btn) setPopoverCode(btn.getAttribute('data-popover-code'));
  });
  document.getElementById('popover-tier3-chips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-popover-term]');
    if (!chip) return;
    const entry = getWordBankForSubject(appState.subject).find(
      (t) => t.term === chip.getAttribute('data-popover-term')
    );
    if (!entry) return;
    document.getElementById('popover-model').value = `${entry.term} (${entry.definition})`;
    document.getElementById('popover-action').value = `Upgrade phrase using Tier 3 term "${entry.term}" in green pen.`;
  });
  document.getElementById('popover-comment-chips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-popover-comment]');
    if (!chip) return;
    const comment = commentBank.find((c) => c.id === chip.getAttribute('data-popover-comment'));
    if (!comment) return;
    document.getElementById('popover-model').value = comment.model;
    document.getElementById('popover-action').value = comment.action;
  });
  document.getElementById('popover-add-btn')?.addEventListener('click', () => {
    const added = addFeedbackItem({
      code: popoverState.code,
      snippet: popoverState.snippet,
      model: document.getElementById('popover-model').value,
      action: document.getElementById('popover-action').value,
    });
    if (added) {
      window.getSelection()?.removeAllRanges();
      closeHighlightPopover();
    }
  });
  document.getElementById('popover-close-btn')?.addEventListener('click', closeHighlightPopover);

  // Class Hub Tabs & Class Group Switcher
  document.querySelectorAll('[data-class-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchClassTab(btn.getAttribute('data-class-tab')));
  });
  document.getElementById('class-hub-group-pills')?.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-hub-class-group]');
    if (!pill) return;
    selectedHubClassGroupId = pill.getAttribute('data-hub-class-group') || ALL_CLASSES_ID;
    renderAll();
  });
  document.getElementById('btn-hub-toggle-new-class')?.addEventListener('click', () => {
    toggleHubNewClassForm();
  });
  document.getElementById('btn-hub-cancel-class')?.addEventListener('click', () => {
    toggleHubNewClassForm(false);
  });
  document.getElementById('btn-hub-create-class')?.addEventListener('click', () => {
    createClassGroupFromInput({
      name: document.getElementById('hub-new-class-name')?.value || '',
      keyStage: document.getElementById('hub-new-class-keystage')?.value || DEFAULT_KEY_STAGE,
      subject: document.getElementById('hub-new-class-subject')?.value || 'Business & Enterprise',
      defaultTask: document.getElementById('hub-new-class-task')?.value || '',
      fromHub: true,
    });
  });
  document.getElementById('hub-new-class-name')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btn-hub-create-class')?.click();
    }
  });
  document.getElementById('btn-use-active-class-group')?.addEventListener('click', (e) => {
    const gid = e.currentTarget.getAttribute('data-use-class-group-id');
    if (!gid) return;
    selectActiveClassGroup(gid, { applyDefaults: true, notify: true });
    switchMode('teacher');
  });
  document.getElementById('btn-delete-active-class-group')?.addEventListener('click', (e) => {
    const gid = e.currentTarget.getAttribute('data-delete-class-group-id');
    if (gid) removeClassGroupById(gid);
  });

  // Class Hub Roster Search / Filter / Actions
  document.getElementById('roster-search')?.addEventListener('input', (e) => {
    rosterSearch = e.target.value;
    renderAll();
  });
  document.getElementById('roster-status-filter')?.addEventListener('change', (e) => {
    rosterStatusFilter = e.target.value;
    renderAll();
  });
  document.getElementById('class-roster-tbody')?.addEventListener('click', (e) => {
    const goMarkBtn = e.target.closest('[data-go-mark-work]');
    if (goMarkBtn) {
      switchMode('teacher');
      switchStudioTab('draft');
      document.getElementById('input-student-name')?.focus();
      return;
    }
    const openBtn = e.target.closest('[data-roster-open-id]');
    if (openBtn) {
      loadLearnerIntoStudio(openBtn.getAttribute('data-roster-open-id'), true);
      switchMode('teacher');
      return;
    }
    const delBtn = e.target.closest('[data-roster-delete-id]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-roster-delete-id');
      classRoster = classRoster.filter((r) => r.id !== id);
      if (markingQueue.length > 0) {
        markingQueue = markingQueue.filter((q) => q.rosterId !== id);
        if (markingQueue.length === 0) {
          activeQueueIndex = -1;
        } else if (activeQueueIndex >= markingQueue.length) {
          activeQueueIndex = markingQueue.length - 1;
        }
      }
      if (activeStudentId === id) activeStudentId = null;
      saveStoredRoster(classRoster);
      deleteRosterRecordFromCloudIfSignedIn(id);
      renderAll();
      showToast('Removed learner from Class Roster');
    }
  });
  document.getElementById('class-roster-tbody')?.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-roster-status-id]');
    if (!sel) return;
    const id = sel.getAttribute('data-roster-status-id');
    const target = classRoster.find((r) => r.id === id);
    if (target) {
      target.status = sel.value;
      if (activeStudentId === id) appState.status = sel.value;
      saveStoredRoster(classRoster);
      updateRosterStatusInCloudIfSignedIn(id, sel.value);
      renderAll();
      showToast(`Updated ${target.studentName} status to ${sel.value}`);
    }
  });

  // Starter Slide Copy & Project
  document.getElementById('btn-copy-starter-slide')?.addEventListener('click', () => {
    if (lastStarterSlide) {
      copyTextToClipboard(lastStarterSlide.plainText, 'Copied 5-Minute Starter Slide text to clipboard!');
    }
  });
  document.getElementById('btn-project-starter-slide')?.addEventListener('click', openSlideProjectModal);
  document.getElementById('btn-close-slide-modal')?.addEventListener('click', closeSlideProjectModal);
  document.getElementById('slide-project-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'slide-project-modal') closeSlideProjectModal();
  });

  // Backup Export / Import
  document.getElementById('btn-export-class-backup')?.addEventListener('click', exportClassBackupJson);
  document.getElementById('input-import-class-backup')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) importClassBackupJson(file);
    e.target.value = '';
  });

  // School Marking Policy Editor
  document.getElementById('policy-editor-list')?.addEventListener('input', (e) => {
    const field = e.target.getAttribute('data-policy-field');
    const code = e.target.getAttribute('data-policy-code');
    if (!field || !code) return;
    const target = policyList.find((p) => p.code === code);
    if (!target) return;
    target[field] = e.target.value;
    if (field === 'defaultAction') target.studentHint = e.target.value;
    saveStoredPolicy(policyList);
    queueCloudProfileSync();
    renderPolicyEverywhere(policyList);
  });
  document.getElementById('policy-editor-list')?.addEventListener('change', (e) => {
    const field = e.target.getAttribute('data-policy-field');
    const code = e.target.getAttribute('data-policy-code');
    if (field !== 'color' || !code) return;
    const target = policyList.find((p) => p.code === code);
    if (!target) return;
    target.color = e.target.value;
    saveStoredPolicy(policyList);
    queueCloudProfileSync();
    renderAll();
  });
  document.getElementById('policy-editor-list')?.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-delete-policy-code]');
    if (!delBtn) return;
    const code = delBtn.getAttribute('data-delete-policy-code');
    policyList = policyList.filter((p) => p.code !== code);
    saveStoredPolicy(policyList);
    queueCloudProfileSync();
    renderAll();
    showToast(`Removed custom policy code [${code}]`);
  });
  document.getElementById('btn-add-policy-code')?.addEventListener('click', () => {
    const rawCode = sanitizePolicyCode(document.getElementById('policy-new-code').value);
    const name = document.getElementById('policy-new-name').value.trim();
    const color = document.getElementById('policy-new-color').value;
    const defaultAction = document.getElementById('policy-new-action').value.trim();

    if (!rawCode || !name) {
      showToast('Enter both a short Policy Code (e.g. M1) and a Label.');
      return;
    }
    if (policyList.some((p) => p.code.toLowerCase() === rawCode.toLowerCase())) {
      showToast(`Policy code "${rawCode}" already exists.`);
      return;
    }

    policyList.push({
      code: rawCode,
      display: rawCode,
      name,
      shortRule: name,
      studentHint: defaultAction || `Address [${rawCode}] target in green pen.`,
      color,
      defaultModel: `${name} guidance`,
      defaultAction: defaultAction || `Complete [${rawCode}] action in green pen.`,
      isPositive: false,
      builtIn: false,
    });
    saveStoredPolicy(policyList);
    queueCloudProfileSync();
    document.getElementById('policy-new-code').value = '';
    document.getElementById('policy-new-name').value = '';
    document.getElementById('policy-new-action').value = '';
    renderAll();
    showToast(`Added custom marking code [${rawCode}] to School Policy!`);
  });
  document.getElementById('btn-reset-policy')?.addEventListener('click', () => {
    policyList = DEFAULT_POLICY.map((p) => ({ ...p }));
    saveStoredPolicy(policyList);
    queueCloudProfileSync();
    renderAll();
    showToast('Reset School Marking Policy to defaults');
  });

  // Comment Bank Manager
  document.getElementById('cb-filter-code')?.addEventListener('change', (e) => {
    commentFilterCode = e.target.value;
    renderAll();
  });
  document.getElementById('btn-add-comment-bank')?.addEventListener('click', () => {
    const code = document.getElementById('cb-new-code').value;
    const title = document.getElementById('cb-new-title').value.trim();
    const model = document.getElementById('cb-new-model').value.trim();
    const action = document.getElementById('cb-new-action').value.trim();

    if (!title || !model) {
      showToast('Enter a short Title and Teacher Guidance for the saved comment.');
      return;
    }

    commentBank.unshift({
      id: 'cb-' + Date.now(),
      code,
      title,
      model,
      action: action || getDefaultGuidance(code).action,
    });
    saveStoredCommentBank(commentBank);
    queueCloudProfileSync();
    document.getElementById('cb-new-title').value = '';
    document.getElementById('cb-new-model').value = '';
    document.getElementById('cb-new-action').value = '';
    renderAll();
    showToast(`Saved "${title}" to Reusable Comment Bank!`);
  });
  document.getElementById('comment-bank-list')?.addEventListener('click', (e) => {
    const useBtn = e.target.closest('[data-use-comment-id]');
    if (useBtn) {
      applyCommentToStudio(useBtn.getAttribute('data-use-comment-id'));
      return;
    }
    const delBtn = e.target.closest('[data-delete-comment-id]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-delete-comment-id');
      commentBank = commentBank.filter((c) => c.id !== id);
      saveStoredCommentBank(commentBank);
      queueCloudProfileSync();
      renderAll();
      showToast('Deleted comment from bank');
    }
  });

  // Global dismiss handlers
  document.addEventListener('mousedown', (e) => {
    if (accountMenuOpen) {
      const wrap = document.getElementById('auth-signed-in-wrap');
      if (wrap && !wrap.contains(e.target)) {
        toggleAccountMenu(false);
      }
    }
    if (!popoverState.open) return;
    const popover = document.getElementById('highlight-popover');
    const container = document.getElementById('annotated-text-container');
    if (popover && !popover.contains(e.target) && container && !container.contains(e.target)) {
      closeHighlightPopover();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (popoverState.open) closeHighlightPopover();
      closeEmailModal();
      closeSlideProjectModal();
      closeQuickSetupModal();
      closeAuthModal();
      closePhotoViewerModal();
      toggleAccountMenu(false);
      return;
    }

    const activeTag = document.activeElement?.tagName;
    const isTypingInField =
      activeTag === 'INPUT' ||
      activeTag === 'TEXTAREA' ||
      activeTag === 'SELECT' ||
      Boolean(document.activeElement?.isContentEditable);

    // Popover speed-marking shortcuts: 1–6 (up to 9) pick policy code, Enter adds tag
    if (popoverState.open) {
      if (!isTypingInField && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const matchedCode = resolvePopoverShortcutKey(e.key, policyList);
        if (matchedCode) {
          e.preventDefault();
          setPopoverCode(matchedCode);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          document.getElementById('popover-add-btn')?.click();
          return;
        }
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        document.getElementById('popover-add-btn')?.click();
        return;
      }
    }

    // Student queue stepping shortcuts: Alt+ArrowLeft / Alt+ArrowRight
    const teacherVisible = !document.getElementById('teacher-view')?.classList.contains('hidden');
    if (teacherVisible && e.altKey && !e.ctrlKey && !e.metaKey && !isTypingInField) {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        openNextStudentInRoster();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        openPrevStudentInRoster();
      }
    }
  });

  // Email modal & PNG actions
  document.getElementById('btn-open-email-modal')?.addEventListener('click', openEmailModal);
  document.getElementById('btn-quick-copy-png')?.addEventListener('click', quickCopyImageDirectly);
  document.getElementById('btn-close-email-modal')?.addEventListener('click', closeEmailModal);
  document.getElementById('btn-done-email-modal')?.addEventListener('click', closeEmailModal);
  document.getElementById('email-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'email-modal') closeEmailModal();
  });
  document.getElementById('btn-copy-modal-image')?.addEventListener('click', copyFeedbackImageToClipboard);
  document.getElementById('btn-download-modal-image')?.addEventListener('click', downloadFeedbackImage);
  document.getElementById('btn-copy-email-to')?.addEventListener('click', () =>
    copyField('modal-email-to', 'Student email copied!')
  );
  document.getElementById('btn-copy-email-subject')?.addEventListener('click', () =>
    copyField('modal-email-subject', 'Subject copied!')
  );
  document.getElementById('btn-copy-email-body')?.addEventListener('click', (e) => {
    e.stopPropagation();
    copyField('modal-email-body', 'Email cover note copied!');
  });
}

window.addEventListener('DOMContentLoaded', () => {
  wireEvents();
  renderAuthUi();
  subscribeToAuthState(handleAuthStateChanged);

  if (window.location.hash && window.location.hash.startsWith('#feedback=')) {
    try {
      const encoded = window.location.hash.replace('#feedback=', '');
      const decodedJson = decodeURIComponent(escape(atob(encoded)));
      const parsed = JSON.parse(decodedJson);
      if (parsed && parsed.rawText) {
        appState = { ...appState, ...parsed };
        hydrateTeacherInputs();
        renderAll();
        switchMode('student');
        showToast('Loaded your personal SPaG & Literacy Feedback Sheet!');
        return;
      }
    } catch (e) {
      console.error('Failed to parse URL feedback payload:', e);
    }
  }

  const initialScopedRoster = activeClassGroupId
    ? filterRosterByClassGroup(classRoster, activeClassGroupId)
    : classRoster;
  if (initialScopedRoster.length > 0) {
    loadLearnerIntoStudio(initialScopedRoster[0].id, false);
  } else {
    hydrateTeacherInputs();
    renderAll();
  }
});
