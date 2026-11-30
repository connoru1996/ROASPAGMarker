import { DEFAULT_KEY_STAGE, isValidKeyStage } from './keyStages.js';
import { SUBJECT_LIST } from './wordBanks.js';

export const ALL_CLASSES_ID = 'all';
export const UNASSIGNED_CLASS_ID = '';
export const DEFAULT_SUBJECT = SUBJECT_LIST[0] || 'Business & Enterprise';

export function sanitizeClassGroupName(raw = '') {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

export function sanitizeTaskTitle(raw = '') {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function sanitizeTeacherName(raw = '') {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);
}

export function parseClassStudentList(rawText = '') {
  const lines = String(rawText ?? '').split(/\r?\n/);
  const seen = new Set();
  const students = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    let name = '';
    let email = '';

    // Pattern 1: Name <email@domain>
    const angleMatch = line.match(/^([^<>]+?)\s*<([^<>\s]+@[^<>\s]+)>$/);
    if (angleMatch) {
      name = angleMatch[1].trim();
      email = angleMatch[2].trim();
    } else if (line.includes('\t')) {
      // Pattern 2: Tab-separated (Excel / Google Sheets copy-paste)
      const parts = line.split('\t').map((p) => p.trim()).filter(Boolean);
      const emailIdx = parts.findIndex((p) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p));
      if (emailIdx >= 0) {
        email = parts[emailIdx];
        name = parts.filter((_, i) => i !== emailIdx).join(' ').trim();
      } else {
        name = parts.join(' ').trim();
      }
    } else if (line.includes(',')) {
      // Pattern 3: Comma-separated (Name, email@school.org.uk)
      const parts = line.split(',').map((p) => p.trim()).filter(Boolean);
      const emailIdx = parts.findIndex((p) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p));
      if (emailIdx >= 0) {
        email = parts[emailIdx];
        name = parts.filter((_, i) => i !== emailIdx).join(' ').trim();
      } else {
        name = parts.join(' ').trim();
      }
    } else {
      name = line;
    }

    name = name.replace(/^[-•*\d.)]+\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    email = email.slice(0, 120);
    if (!name) continue;

    const dedupeKey = name.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    students.push({ name, email });

    if (students.length >= 60) break;
  }

  return students;
}

function normalizeStudentEntries(rawStudents) {
  if (!Array.isArray(rawStudents)) return [];
  const seen = new Set();
  const clean = [];
  for (const s of rawStudents) {
    if (!s || typeof s !== 'object') continue;
    const name = String(s.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const email = String(s.email ?? '').trim().slice(0, 120);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ name, email });
    if (clean.length >= 60) break;
  }
  return clean;
}

export function isValidSubject(subject) {
  return typeof subject === 'string' && SUBJECT_LIST.includes(subject);
}

export function normalizeClassGroup(raw = {}) {
  const name = sanitizeClassGroupName(raw.name);
  if (!name) return null;
  const id =
    typeof raw.id === 'string' && raw.id.trim().length > 0
      ? raw.id.trim().slice(0, 64)
      : `grp-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const students = Array.isArray(raw.students)
    ? normalizeStudentEntries(raw.students)
    : typeof raw.studentsText === 'string'
    ? parseClassStudentList(raw.studentsText)
    : [];
  return {
    id,
    name,
    keyStage: isValidKeyStage(raw.keyStage) ? raw.keyStage : DEFAULT_KEY_STAGE,
    subject: isValidSubject(raw.subject) ? raw.subject : DEFAULT_SUBJECT,
    defaultTask: sanitizeTaskTitle(raw.defaultTask || ''),
    students,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
  };
}

export function normalizeClassGroupsList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const result = [];
  for (const item of rawList) {
    const normalized = normalizeClassGroup(item);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    result.push(normalized);
  }
  return result;
}

export function upsertClassGroup(groups = [], input = {}) {
  const list = Array.isArray(groups) ? groups.map((g) => ({ ...g })) : [];
  const name = sanitizeClassGroupName(input.name);
  if (!name) {
    return { groups: list, savedGroup: null, error: 'Please enter a class name (e.g. 10B History or Year 5 Oak).' };
  }

  const existingById = input.id ? list.findIndex((g) => g.id === input.id) : -1;
  const duplicateByName = list.findIndex(
    (g, idx) => idx !== existingById && g.name.toLowerCase() === name.toLowerCase()
  );
  if (duplicateByName >= 0) {
    return { groups: list, savedGroup: null, error: `A class group named "${name}" already exists.` };
  }

  const savedGroup = normalizeClassGroup({
    ...(existingById >= 0 ? list[existingById] : {}),
    ...input,
    name,
  });

  if (existingById >= 0) {
    list[existingById] = savedGroup;
  } else {
    list.push(savedGroup);
  }

  return { groups: list, savedGroup, error: null };
}

export function deleteClassGroup(groups = [], roster = [], groupId = '') {
  const nextGroups = (Array.isArray(groups) ? groups : []).filter((g) => g.id !== groupId);
  const nextRoster = (Array.isArray(roster) ? roster : []).map((student) =>
    student.classGroupId === groupId ? { ...student, classGroupId: '' } : student
  );
  return { groups: nextGroups, roster: nextRoster };
}

export function filterRosterByClassGroup(roster = [], classGroupId = ALL_CLASSES_ID) {
  const list = Array.isArray(roster) ? roster : [];
  if (!classGroupId || classGroupId === ALL_CLASSES_ID) {
    return list;
  }
  if (classGroupId === 'unassigned') {
    return list.filter((s) => !s.classGroupId);
  }
  return list.filter((s) => s.classGroupId === classGroupId);
}

export function getClassGroupCounts(roster = [], groups = []) {
  const list = Array.isArray(roster) ? roster : [];
  const counts = {
    all: list.length,
    unassigned: 0,
    byGroupId: {},
  };

  for (const g of groups || []) {
    counts.byGroupId[g.id] = 0;
  }

  for (const student of list) {
    const gid = student.classGroupId || '';
    if (gid && Object.prototype.hasOwnProperty.call(counts.byGroupId, gid)) {
      counts.byGroupId[gid] += 1;
    } else {
      counts.unassigned += 1;
    }
  }

  return counts;
}

export function normalizeTeacherPrefs(raw = {}, groups = []) {
  const validGroupIds = new Set((Array.isArray(groups) ? groups : []).map((g) => g.id));
  const rawActiveId = typeof raw?.activeClassGroupId === 'string' ? raw.activeClassGroupId : '';
  const activeClassGroupId = validGroupIds.has(rawActiveId) ? rawActiveId : '';

  return {
    teacherName: sanitizeTeacherName(raw?.teacherName || ''),
    keyStage: isValidKeyStage(raw?.keyStage) ? raw.keyStage : DEFAULT_KEY_STAGE,
    subject: isValidSubject(raw?.subject) ? raw.subject : DEFAULT_SUBJECT,
    activeClassGroupId,
    lastTaskTitle: sanitizeTaskTitle(raw?.lastTaskTitle || ''),
  };
}
