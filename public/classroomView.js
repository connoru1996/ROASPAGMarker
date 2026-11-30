import {
  COLOR_THEMES,
  DEFAULT_POLICY,
  DEFAULT_COMMENT_BANK,
  getPolicyMap,
  aggregateClassSpag,
  generateStarterSlide,
} from './shared/classroom.js';
import { DEFAULT_KEY_STAGE, getKeyStagePreset, isValidKeyStage } from './shared/keyStages.js';
import {
  ALL_CLASSES_ID,
  normalizeClassGroupsList,
  normalizeTeacherPrefs,
  filterRosterByClassGroup,
  getClassGroupCounts,
} from './shared/classGroups.js';

const STORAGE_KEYS = {
  roster: 'spag_hub_class_roster_v1',
  policy: 'spag_hub_marking_policy_v1',
  comments: 'spag_hub_comment_bank_v1',
  keyStage: 'spag_hub_key_stage_v1',
  classGroups: 'spag_hub_class_groups_v1',
  teacherPrefs: 'spag_hub_teacher_prefs_v1',
  tutorialDismissed: 'spag_hub_tutorial_dismissed_v1',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const LEGACY_SEED_IDS = new Set(['student-jordan', 'student-priya', 'student-liam']);

export function loadStoredRoster() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.roster);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter((s) => s && !LEGACY_SEED_IDS.has(s.id));
        if (cleaned.length !== parsed.length) {
          saveStoredRoster(cleaned);
        }
        return cleaned;
      }
    }
  } catch {
    // Fallback to empty roster
  }
  return [];
}

export function saveStoredRoster(roster) {
  try {
    localStorage.setItem(STORAGE_KEYS.roster, JSON.stringify(roster));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadStoredPolicy() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.policy);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // Fallback to defaults
  }
  return DEFAULT_POLICY.map((p) => ({ ...p }));
}

export function saveStoredPolicy(policy) {
  try {
    localStorage.setItem(STORAGE_KEYS.policy, JSON.stringify(policy));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadStoredCommentBank() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.comments);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Fallback to defaults
  }
  return DEFAULT_COMMENT_BANK.map((c) => ({ ...c }));
}

export function saveStoredCommentBank(comments) {
  try {
    localStorage.setItem(STORAGE_KEYS.comments, JSON.stringify(comments));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadStoredKeyStage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.keyStage);
    if (isValidKeyStage(raw)) return raw;
  } catch {
    // Fallback to default
  }
  return DEFAULT_KEY_STAGE;
}

export function saveStoredKeyStage(keyStage) {
  try {
    if (isValidKeyStage(keyStage)) {
      localStorage.setItem(STORAGE_KEYS.keyStage, keyStage);
    }
  } catch {
    // Ignore storage quota issues
  }
}

export function loadStoredClassGroups() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.classGroups);
    if (raw) {
      const parsed = JSON.parse(raw);
      return normalizeClassGroupsList(parsed);
    }
  } catch {
    // Fallback to empty
  }
  return [];
}

export function saveStoredClassGroups(groups) {
  try {
    localStorage.setItem(STORAGE_KEYS.classGroups, JSON.stringify(normalizeClassGroupsList(groups)));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadStoredTeacherPrefs(groups = []) {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.teacherPrefs);
    if (raw) {
      const parsed = JSON.parse(raw);
      return normalizeTeacherPrefs(parsed, groups);
    }
  } catch {
    // Fallback below
  }
  return normalizeTeacherPrefs({ keyStage: loadStoredKeyStage() }, groups);
}

export function saveStoredTeacherPrefs(prefs, groups = []) {
  try {
    const normalized = normalizeTeacherPrefs(prefs, groups);
    localStorage.setItem(STORAGE_KEYS.teacherPrefs, JSON.stringify(normalized));
    saveStoredKeyStage(normalized.keyStage);
  } catch {
    // Ignore storage quota issues
  }
}

export function loadTutorialDismissed() {
  try {
    return localStorage.getItem(STORAGE_KEYS.tutorialDismissed) === '1';
  } catch {
    return false;
  }
}

export function saveTutorialDismissed(dismissed) {
  try {
    localStorage.setItem(STORAGE_KEYS.tutorialDismissed, dismissed ? '1' : '0');
  } catch {
    // Ignore storage quota issues
  }
}

export function renderClassGroupSelect(classGroups = [], selectedGroupId = '') {
  const select = document.getElementById('input-class-group');
  if (!select) return;

  const options = [
    `<option value="">No class group (All saved)</option>`,
    ...classGroups.map((g) => {
      const preset = getKeyStagePreset(g.keyStage);
      const countNote = Array.isArray(g.students) && g.students.length > 0 ? ` · ${g.students.length}` : '';
      return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${escapeHtml(
        preset.shortLabel
      )}${countNote})</option>`;
    }),
  ];
  select.innerHTML = options.join('');
  select.value = classGroups.some((g) => g.id === selectedGroupId) ? selectedGroupId : '';
}

export function renderStudentQuickPick(activeGroup, currentStudentName = '') {
  const wrap = document.getElementById('student-quick-pick-wrap');
  const chipsEl = document.getElementById('student-quick-pick-chips');
  if (!wrap || !chipsEl) return;

  const students = Array.isArray(activeGroup?.students) ? activeGroup.students : [];
  if (students.length === 0) {
    wrap.classList.add('hidden');
    chipsEl.innerHTML = '';
    return;
  }

  wrap.classList.remove('hidden');
  const activeLower = (currentStudentName || '').trim().toLowerCase();
  chipsEl.innerHTML = students
    .map((st, idx) => {
      const isSelected = activeLower && st.name.toLowerCase() === activeLower;
      const cls = isSelected
        ? 'bg-blue-600 text-white border-blue-600'
        : 'bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-800 border-slate-200 hover:border-blue-300';
      return `
        <button type="button" data-quick-student-idx="${idx}"
          title="${st.email ? `${escapeHtml(st.name)} (${escapeHtml(st.email)})` : escapeHtml(st.name)}"
          class="px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${cls}">
          ${escapeHtml(st.name)}
        </button>
      `;
    })
    .join('');
}

/**
 * Syncs dynamic marking policy across Teacher Studio ribbon, PNG card key,
 * Student DIRT key, and Manual Policy Code dropdown.
 */
export function renderPolicyEverywhere(policyList, currentManualCode = '') {
  const policyMap = getPolicyMap(policyList);

  const ribbon = document.getElementById('policy-ribbon-badges');
  if (ribbon) {
    ribbon.innerHTML = policyList
      .map((p) => {
        const theme = policyMap[p.code];
        return `<span class="px-2 py-0.5 rounded-md font-bold border ${theme.ribbon}">${escapeHtml(
          p.display || p.code
        )} = ${escapeHtml(p.shortRule || p.name)}</span>`;
      })
      .join('');
  }

  const cardKey = document.getElementById('card-policy-key-strip');
  if (cardKey) {
    cardKey.innerHTML =
      `<span class="uppercase tracking-wider text-slate-400 mr-1">Policy Key:</span>` +
      policyList
        .map((p) => {
          const theme = policyMap[p.code];
          return `<span class="px-1.5 py-0.5 rounded border ${theme.card}">${escapeHtml(
            p.display || p.code
          )} = ${escapeHtml(p.shortRule || p.name)}</span>`;
        })
        .join('');
  }

  const studentKey = document.getElementById('sv-policy-key-grid');
  if (studentKey) {
    studentKey.innerHTML = policyList
      .map((p) => {
        const theme = policyMap[p.code];
        return `
          <div class="p-2.5 rounded-xl border ${theme.card}">
            <span class="font-extrabold block">${escapeHtml(p.display || p.code)} — ${escapeHtml(p.name)}</span>
            <span class="opacity-90">${escapeHtml(p.studentHint || p.defaultAction)}</span>
          </div>
        `;
      })
      .join('');
  }

  const manualSelect = document.getElementById('manual-code');
  if (manualSelect) {
    const prevValue = currentManualCode || manualSelect.value;
    manualSelect.innerHTML = policyList
      .map(
        (p) =>
          `<option value="${escapeHtml(p.code)}">${escapeHtml(p.display || p.code)} (${escapeHtml(
            p.name
          )})</option>`
      )
      .join('');
    if (policyList.some((p) => p.code === prevValue)) {
      manualSelect.value = prevValue;
    }
  }

  const commentCodeSelect = document.getElementById('cb-new-code');
  if (commentCodeSelect) {
    const prev = commentCodeSelect.value;
    commentCodeSelect.innerHTML = policyList
      .map(
        (p) =>
          `<option value="${escapeHtml(p.code)}">${escapeHtml(p.display || p.code)} (${escapeHtml(
            p.name
          )})</option>`
      )
      .join('');
    if (policyList.some((p) => p.code === prev)) {
      commentCodeSelect.value = prev;
    }
  }
}

export function renderStudioCommentChips(commentBank, policyList) {
  const container = document.getElementById('studio-comment-chips');
  if (!container) return;
  const policyMap = getPolicyMap(policyList);

  if (commentBank.length === 0) {
    container.innerHTML = `<span class="text-[11px] text-slate-400 italic">No saved comments yet — save one below or in Class Hub.</span>`;
    return;
  }

  container.innerHTML = commentBank
    .slice(0, 8)
    .map((c) => {
      const style = policyMap[c.code] || COLOR_THEMES.slate;
      const display = style.display || c.code;
      return `
        <button type="button" data-insert-comment-id="${escapeHtml(c.id)}"
          class="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-50 hover:bg-blue-50 text-slate-800 hover:text-blue-800 border border-slate-200 hover:border-blue-300 transition-colors">
          <span class="px-1 rounded text-[10px] font-extrabold border ${style.badge}">${escapeHtml(display)}</span>
          <span>${escapeHtml(c.title)}</span>
        </button>
      `;
    })
    .join('');
}

export function renderClassRosterStrip({ roster, activeStudentId, classGroups = [], activeClassGroupId = '' }) {
  const countBadge = document.getElementById('nav-class-count');
  if (countBadge) countBadge.textContent = `(${roster.length})`;

  const scopedRoster = activeClassGroupId
    ? filterRosterByClassGroup(roster, activeClassGroupId)
    : roster;
  const activeGroup = activeClassGroupId
    ? classGroups.find((g) => g.id === activeClassGroupId) || null
    : null;

  const labelEl = document.getElementById('strip-active-learner');
  const posEl = document.getElementById('strip-roster-position');
  const prevBtn = document.getElementById('btn-prev-student');
  const nextBtn = document.getElementById('btn-next-student');

  const activeIndex = scopedRoster.findIndex((r) => r.id === activeStudentId);
  if (labelEl) {
    if (activeIndex >= 0) {
      const active = scopedRoster[activeIndex];
      labelEl.textContent = `${active.studentName} (${active.status || 'Marked'})`;
    } else if (activeGroup) {
      labelEl.textContent = `${activeGroup.name} · New draft`;
    } else {
      labelEl.textContent = 'New draft';
    }
  }

  if (posEl) {
    const scopeSuffix = activeGroup ? ` in ${activeGroup.name}` : ' saved';
    posEl.textContent =
      scopedRoster.length === 0
        ? `0${scopeSuffix}`
        : activeIndex >= 0
        ? `${activeIndex + 1} of ${scopedRoster.length}${activeGroup ? ` (${activeGroup.name})` : ''}`
        : `${scopedRoster.length}${scopeSuffix}`;
  }

  if (prevBtn) {
    prevBtn.disabled = scopedRoster.length === 0;
  }
  if (nextBtn) {
    nextBtn.disabled = scopedRoster.length === 0;
  }
}

export function renderClassHub({
  roster,
  classGroups = [],
  selectedClassGroupId = ALL_CLASSES_ID,
  policyList,
  commentBank,
  activeStudentId,
  rosterSearch = '',
  rosterStatusFilter = 'all',
  commentFilterCode = 'all',
}) {
  const policyMap = getPolicyMap(policyList);
  const groupMap = new Map(classGroups.map((g) => [g.id, g]));
  const effectiveGroupId =
    selectedClassGroupId &&
    selectedClassGroupId !== ALL_CLASSES_ID &&
    selectedClassGroupId !== 'unassigned' &&
    !groupMap.has(selectedClassGroupId)
      ? ALL_CLASSES_ID
      : selectedClassGroupId || ALL_CLASSES_ID;

  const selectedGroup = groupMap.get(effectiveGroupId) || null;
  const scopedRoster = filterRosterByClassGroup(roster, effectiveGroupId);
  const groupCounts = getClassGroupCounts(roster, classGroups);

  // Render Class Group Switcher Bar in Class Hub
  const groupPillsEl = document.getElementById('class-hub-group-pills');
  if (groupPillsEl) {
    const pills = [
      {
        id: ALL_CLASSES_ID,
        label: 'All Classes',
        count: groupCounts.all,
        sub: '',
      },
      ...classGroups.map((g) => ({
        id: g.id,
        label: g.name,
        count: groupCounts.byGroupId[g.id] || 0,
        sub: getKeyStagePreset(g.keyStage).shortLabel,
      })),
    ];
    if (classGroups.length > 0 && groupCounts.unassigned > 0) {
      pills.push({
        id: 'unassigned',
        label: 'Unassigned',
        count: groupCounts.unassigned,
        sub: '',
      });
    }

    groupPillsEl.innerHTML = pills
      .map((pill) => {
        const isActive = pill.id === effectiveGroupId;
        const btnClass = isActive
          ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
          : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200';
        const countClass = isActive ? 'text-slate-300' : 'text-slate-400';
        return `
          <button type="button" data-hub-class-group="${escapeHtml(pill.id)}"
            aria-pressed="${isActive ? 'true' : 'false'}"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${btnClass}">
            <span>${escapeHtml(pill.label)}</span>
            ${
              pill.sub
                ? `<span class="text-[10px] font-bold opacity-75">${escapeHtml(pill.sub)}</span>`
                : ''
            }
            <span class="tabular-nums font-bold ${countClass}">(${pill.count})</span>
          </button>
        `;
      })
      .join('');
  }

  const groupMetaBar = document.getElementById('class-hub-active-group-meta');
  const groupMetaText = document.getElementById('class-hub-active-group-text');
  const deleteGroupBtn = document.getElementById('btn-delete-active-class-group');
  const useGroupInStudioBtn = document.getElementById('btn-use-active-class-group');
  if (groupMetaBar && groupMetaText) {
    if (selectedGroup) {
      const preset = getKeyStagePreset(selectedGroup.keyStage);
      groupMetaBar.classList.remove('hidden');
      groupMetaText.textContent = `${selectedGroup.name} · ${preset.label} · ${selectedGroup.subject}${
        selectedGroup.defaultTask ? ` · Default task: ${selectedGroup.defaultTask}` : ''
      }`;
      if (deleteGroupBtn) {
        deleteGroupBtn.setAttribute('data-delete-class-group-id', selectedGroup.id);
        deleteGroupBtn.setAttribute('aria-label', `Delete class group ${selectedGroup.name}`);
      }
      if (useGroupInStudioBtn) {
        useGroupInStudioBtn.setAttribute('data-use-class-group-id', selectedGroup.id);
      }
    } else {
      groupMetaBar.classList.add('hidden');
    }
  }

  const summary = aggregateClassSpag(scopedRoster, policyList);
  const subjects = [...new Set(scopedRoster.map((r) => r.subject).filter(Boolean))];
  const subjectLabel = selectedGroup
    ? `${selectedGroup.name} (${selectedGroup.subject})`
    : subjects.length === 1
    ? subjects[0]
    : 'Whole-Class Literacy';
  const starterSlide = generateStarterSlide(summary, subjectLabel);

  // KPI cards
  document.getElementById('kpi-total-students').textContent = String(summary.totalStudents);
  const kpiScopeEl = document.getElementById('kpi-roster-scope-label');
  if (kpiScopeEl) {
    kpiScopeEl.textContent = selectedGroup
      ? `In ${selectedGroup.name}`
      : effectiveGroupId === 'unassigned'
      ? 'Not assigned to a class'
      : 'Across all classes';
  }
  document.getElementById('kpi-total-targets').textContent = String(summary.totalActionTargets);
  document.getElementById('kpi-avg-targets').textContent = `${summary.avgTargetsPerStudent} / learner`;
  document.getElementById('kpi-dirt-complete').textContent = `${summary.dirtCompleteCount} / ${summary.totalStudents}`;
  document.getElementById('kpi-top-code').textContent = summary.topErrorCode
    ? `${summary.topErrorCode.display} (${summary.topErrorCode.count})`
    : 'None yet';
  document.getElementById('kpi-top-code-sub').textContent = summary.topErrorCode
    ? summary.topErrorCode.name
    : 'Save marked drafts to analyse';

  // Error code frequency chart
  const chartEl = document.getElementById('class-spag-bars');
  if (chartEl) {
    if (summary.codeBreakdown.length === 0) {
      chartEl.innerHTML = `<p class="text-xs text-slate-400 italic py-4">No class SPaG targets recorded yet.</p>`;
    } else {
      const maxCount = Math.max(...summary.codeBreakdown.map((c) => c.count), 1);
      chartEl.innerHTML = summary.codeBreakdown
        .map((entry) => {
          const theme = COLOR_THEMES[entry.color] || COLOR_THEMES.slate;
          const widthPct = Math.max(8, Math.round((entry.count / maxCount) * 100));
          return `
            <div class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <div class="flex items-center gap-2">
                  <span class="inline-flex items-center justify-center min-w-[34px] px-1.5 py-0.5 rounded font-extrabold text-[11px] border ${theme.badge}">${escapeHtml(
            entry.display
          )}</span>
                  <span class="font-semibold text-slate-800">${escapeHtml(entry.name)}</span>
                </div>
                <span class="font-bold text-slate-700">${entry.count}${
            !entry.isPositive ? ` <span class="text-slate-400 font-medium">(${entry.pctOfActions}%)</span>` : ' model'
          }</span>
              </div>
              <div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                <div class="h-2 rounded-full ${theme.bar}" style="width: ${widthPct}%"></div>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  // Recurring snippets
  const snippetsEl = document.getElementById('class-recurring-snippets');
  if (snippetsEl) {
    if (summary.recurringSnippets.length === 0) {
      snippetsEl.innerHTML = `<p class="text-xs text-slate-400 italic">No recurring targets yet.</p>`;
    } else {
      snippetsEl.innerHTML = summary.recurringSnippets
        .map((s) => {
          const style = policyMap[s.code] || COLOR_THEMES.slate;
          const display = style.display || s.code;
          return `
            <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <div class="flex items-center gap-2 min-w-0">
                <span class="px-1.5 py-0.5 rounded text-[10px] font-extrabold border shrink-0 ${style.badge}">${escapeHtml(
            display
          )}</span>
                <span class="font-bold text-slate-900 truncate">"${escapeHtml(s.snippet)}"</span>
                <span class="text-slate-500 hidden sm:inline truncate">&rarr; ${escapeHtml(s.model)}</span>
              </div>
              <span class="shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 text-slate-800">${s.count}x</span>
            </div>
          `;
        })
        .join('');
    }
  }

  // 5-Minute Lesson Starter Slide
  const slideTitleEl = document.getElementById('starter-slide-title');
  const slideSubEl = document.getElementById('starter-slide-subtitle');
  const slideTasksEl = document.getElementById('starter-slide-tasks');
  const slideSpotlightEl = document.getElementById('starter-slide-spotlight');

  if (slideTitleEl) slideTitleEl.textContent = starterSlide.title;
  if (slideSubEl) slideSubEl.textContent = starterSlide.subtitle;
  if (slideTasksEl) {
    slideTasksEl.innerHTML = starterSlide.tasks
      .map((t) => {
        const style = policyMap[t.code] || COLOR_THEMES.amber;
        return `
          <div class="p-3 rounded-xl bg-white/10 border border-white/15 space-y-1">
            <div class="flex items-center gap-2">
              <span class="w-5 h-5 rounded-full bg-emerald-400 text-slate-950 font-extrabold text-xs flex items-center justify-center shrink-0">${t.number}</span>
              <span class="px-1.5 py-0.5 rounded text-[10px] font-extrabold border ${style.badge}">${escapeHtml(
          t.display
        )}</span>
              <span class="text-xs sm:text-sm font-bold text-white">${escapeHtml(t.heading)}</span>
            </div>
            <p class="text-xs text-slate-200 leading-relaxed pl-7">${escapeHtml(t.prompt)}</p>
          </div>
        `;
      })
      .join('');
  }
  if (slideSpotlightEl) {
    if (starterSlide.spotlight) {
      slideSpotlightEl.classList.remove('hidden');
      slideSpotlightEl.innerHTML = `
        <div class="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300 mb-1">✓✓ Anonymous Model Work Spotlight</div>
        <p class="text-xs font-semibold text-white">"${escapeHtml(starterSlide.spotlight.snippet)}"</p>
        <p class="text-[11px] text-emerald-100/90 mt-0.5">${escapeHtml(starterSlide.spotlight.model)}</p>
      `;
    } else {
      slideSpotlightEl.classList.add('hidden');
    }
  }

  // Class Roster Table
  const startQueueBtn = document.getElementById('btn-start-roster-queue');
  if (startQueueBtn) {
    startQueueBtn.classList.toggle('hidden', scopedRoster.length === 0);
    startQueueBtn.textContent = selectedGroup
      ? `Mark ${selectedGroup.name} Queue →`
      : 'Start Marking Queue →';
  }

  const rosterBody = document.getElementById('class-roster-tbody');
  if (rosterBody) {
    const q = rosterSearch.trim().toLowerCase();
    const filteredRoster = scopedRoster.filter((student) => {
      if (rosterStatusFilter !== 'all' && (student.status || 'Marked') !== rosterStatusFilter) {
        return false;
      }
      if (q) {
        const groupName = groupMap.get(student.classGroupId)?.name || '';
        const hay = `${student.studentName} ${student.unitCode} ${student.subject} ${student.studentEmail} ${groupName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (scopedRoster.length === 0) {
      const emptyMsg = selectedGroup
        ? `No learners saved in ${escapeHtml(selectedGroup.name)} yet`
        : 'No learners saved yet';
      const emptyHint = selectedGroup
        ? `Select ${escapeHtml(selectedGroup.name)} in Mark Work, mark a draft, and click "Save to Class".`
        : 'Paste or drop a student draft in Mark Work, then click "Save to Class" to build your class overview.';
      rosterBody.innerHTML = `<tr><td colspan="5" class="py-10 text-center">
        <p class="text-sm font-medium text-slate-600">${emptyMsg}</p>
        <p class="text-xs text-slate-500 mt-1">${emptyHint}</p>
        <button type="button" data-go-mark-work="true"
          class="mt-3.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors">
          Mark a Student Draft &rarr;
        </button>
      </td></tr>`;
    } else if (filteredRoster.length === 0) {
      rosterBody.innerHTML = `<tr><td colspan="5" class="py-6 text-center text-xs text-slate-400">No saved learners match this filter.</td></tr>`;
    } else {
      rosterBody.innerHTML = filteredRoster
        .map((student) => {
          const items = Array.isArray(student.items) ? student.items : [];
          const positiveCount = items.filter((i) => policyMap[i.code]?.isPositive || i.code === 'Double Tick').length;
          const actionCount = items.length - positiveCount;
          const isCurrent = student.id === activeStudentId;
          const studentGroup = student.classGroupId ? groupMap.get(student.classGroupId) : null;

          const statusOptions = ['Draft', 'Marked', 'Sent', 'DIRT Complete']
            .map(
              (st) =>
                `<option value="${st}" ${(student.status || 'Marked') === st ? 'selected' : ''}>${st}</option>`
            )
            .join('');

          return `
            <tr class="${isCurrent ? 'bg-blue-50/50' : 'hover:bg-slate-50'} transition-colors">
              <td class="py-3 px-3 align-middle">
                <div class="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                  <span>${escapeHtml(student.studentName)}</span>
                  ${
                    studentGroup
                      ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">${escapeHtml(
                          studentGroup.name
                        )}</span>`
                      : ''
                  }
                  ${
                    isCurrent
                      ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-600 text-white">Active</span>'
                      : ''
                  }
                </div>
                <div class="text-[11px] text-slate-500">${escapeHtml(student.studentEmail || 'No email')}</div>
              </td>
              <td class="py-3 px-3 align-middle">
                <div class="font-semibold text-slate-800 text-xs flex items-center gap-1.5 flex-wrap">
                  <span>${escapeHtml(student.unitCode || getKeyStagePreset(student.keyStage).labels.defaultTaskTitle)}</span>
                  <span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${getKeyStagePreset(student.keyStage).badgeClass}">${escapeHtml(getKeyStagePreset(student.keyStage).shortLabel)}</span>
                </div>
                <div class="text-[11px] text-slate-500">${escapeHtml(student.subject || '')}</div>
              </td>
              <td class="py-3 px-3 align-middle whitespace-nowrap">
                <span class="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-800">${actionCount} targets</span>
                <span class="ml-1 px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">${positiveCount} ✓✓</span>
              </td>
              <td class="py-3 px-3 align-middle">
                <select aria-label="Status for ${escapeHtml(student.studentName)}" data-roster-status-id="${escapeHtml(
            student.id
          )}" class="px-2 py-1 text-xs font-semibold rounded-lg border border-slate-300 bg-white">
                  ${statusOptions}
                </select>
              </td>
              <td class="py-3 px-3 align-middle text-right whitespace-nowrap space-x-1.5">
                <button type="button" data-roster-open-id="${escapeHtml(student.id)}"
                  class="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors">
                  Open in Studio
                </button>
                <button type="button" data-roster-delete-id="${escapeHtml(student.id)}"
                  aria-label="Delete ${escapeHtml(student.studentName)} from class roster"
                  class="px-2 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition-colors">
                  Delete
                </button>
              </td>
            </tr>
          `;
        })
        .join('');
    }
  }

  // Policy Editor List
  renderPolicyEditorList(policyList);

  // Comment Bank Manager
  renderCommentBankManager(commentBank, policyList, commentFilterCode);

  return starterSlide;
}

export function renderPolicyEditorList(policyList) {
  const container = document.getElementById('policy-editor-list');
  if (!container) return;

  const colorOptionsHtml = (selectedColor) =>
    Object.entries(COLOR_THEMES)
      .map(
        ([key, val]) =>
          `<option value="${key}" ${selectedColor === key ? 'selected' : ''}>${val.name}</option>`
      )
      .join('');

  container.innerHTML = policyList
    .map((p) => {
      const theme = COLOR_THEMES[p.color] || COLOR_THEMES.slate;
      return `
        <div class="p-3.5 rounded-xl border border-slate-200 bg-white grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center" data-policy-row="${escapeHtml(
          p.code
        )}">
          <div class="md:col-span-2 flex items-center gap-2">
            <span class="px-2 py-1 rounded-md text-xs font-extrabold border ${theme.badge}">${escapeHtml(
        p.display || p.code
      )}</span>
            <span class="text-xs font-bold text-slate-700 truncate">${escapeHtml(p.name)}</span>
          </div>
          <div class="md:col-span-3">
            <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">Ribbon Label</label>
            <input type="text" data-policy-field="shortRule" data-policy-code="${escapeHtml(
              p.code
            )}" value="${escapeHtml(p.shortRule || p.name)}"
              aria-label="Ribbon label for ${escapeHtml(p.code)}"
              class="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300" />
          </div>
          <div class="md:col-span-4">
            <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">Default Green-Pen Rule</label>
            <input type="text" data-policy-field="defaultAction" data-policy-code="${escapeHtml(
              p.code
            )}" value="${escapeHtml(p.defaultAction || '')}"
              aria-label="Default green-pen rule for ${escapeHtml(p.code)}"
              class="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300" />
          </div>
          <div class="md:col-span-2">
            <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">Colour</label>
            <select data-policy-field="color" data-policy-code="${escapeHtml(p.code)}"
              aria-label="Colour theme for ${escapeHtml(p.code)}"
              class="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 bg-white">
              ${colorOptionsHtml(p.color)}
            </select>
          </div>
          <div class="md:col-span-1 flex justify-end">
            ${
              p.builtIn
                ? '<span class="text-[10px] font-semibold text-slate-400">Core</span>'
                : `<button type="button" data-delete-policy-code="${escapeHtml(p.code)}"
                    aria-label="Delete custom policy code ${escapeHtml(p.code)}"
                    class="px-2 py-1 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50">Remove</button>`
            }
          </div>
        </div>
      `;
    })
    .join('');
}

export function renderCommentBankManager(commentBank, policyList, filterCode = 'all') {
  const container = document.getElementById('comment-bank-list');
  const filterSelect = document.getElementById('cb-filter-code');
  if (!container) return;

  const policyMap = getPolicyMap(policyList);

  if (filterSelect) {
    const prev = filterCode || 'all';
    filterSelect.innerHTML =
      `<option value="all">All Policy Codes</option>` +
      policyList
        .map(
          (p) =>
            `<option value="${escapeHtml(p.code)}">${escapeHtml(p.display || p.code)} (${escapeHtml(
              p.name
            )})</option>`
        )
        .join('');
    filterSelect.value = prev;
  }

  const filtered =
    filterCode === 'all' ? commentBank : commentBank.filter((c) => c.code === filterCode);

  if (filtered.length === 0) {
    container.innerHTML = `<p class="text-xs text-slate-400 italic py-4 text-center">No saved comments for this code yet.</p>`;
    return;
  }

  container.innerHTML = filtered
    .map((c) => {
      const style = policyMap[c.code] || COLOR_THEMES.slate;
      const display = style.display || c.code;
      return `
        <div class="p-4 rounded-xl border border-slate-200 bg-white space-y-2 shadow-2xs">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded text-xs font-extrabold border ${style.badge}">${escapeHtml(
        display
      )}</span>
              <h4 class="text-sm font-bold text-slate-900">${escapeHtml(c.title)}</h4>
            </div>
            <div class="flex items-center gap-1.5">
              <button type="button" data-use-comment-id="${escapeHtml(c.id)}"
                class="px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 transition-colors">
                Use in Studio
              </button>
              <button type="button" data-delete-comment-id="${escapeHtml(c.id)}"
                aria-label="Delete saved comment ${escapeHtml(c.title)}"
                class="px-2 py-1 rounded-lg text-xs font-semibold text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors">
                Delete
              </button>
            </div>
          </div>
          <p class="text-xs text-slate-700"><strong class="text-slate-500">Guidance:</strong> ${escapeHtml(
            c.model
          )}</p>
          <p class="text-xs text-emerald-800"><strong class="text-emerald-700">Green Pen:</strong> ${escapeHtml(
            c.action
          )}</p>
        </div>
      `;
    })
    .join('');
}
