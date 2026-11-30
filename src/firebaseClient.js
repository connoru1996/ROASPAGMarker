import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  onSnapshot,
  query,
  where,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  sanitizeTeacherProfilePayload,
  sanitizeClassGroupPayload,
  sanitizeRosterRecordPayload,
  toSafeFirestoreId,
  VALID_ROSTER_STATUSES,
} from '../public/shared/cloudSync.js';

let app = null;
let db = null;
let auth = null;

try {
  app = initializeApp(firebaseConfig);
  db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  auth = getAuth(app);
} catch (error) {
  console.warn('Firebase initialization unavailable; continuing in offline local mode.', error);
}

export { db, auth };

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
});

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid ?? null,
      email: auth?.currentUser?.email ?? null,
      emailVerified: auth?.currentUser?.emailVerified ?? null,
      isAnonymous: auth?.currentUser?.isAnonymous ?? null,
      tenantId: auth?.currentUser?.tenantId ?? null,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

export function subscribeToAuthState(callback) {
  if (!auth) {
    try {
      callback(null);
    } catch {
      // Ignore callback error in offline mode
    }
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogle() {
  if (!auth) {
    throw new Error('Cloud sign-in is unavailable in this browser session. Your work is saved locally.');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutTeacher() {
  if (!auth) return;
  await signOut(auth);
}

export async function loadTeacherCloudWorkspace(uid) {
  if (!db) return { profile: null, classGroups: [], roster: [] };
  const safeUid = toSafeFirestoreId(uid, 'user');
  const profilePath = `teachers/${safeUid}`;
  const groupsPath = `teachers/${safeUid}/classGroups`;
  const rosterPath = `teachers/${safeUid}/roster`;

  let profile = null;
  try {
    const profileSnap = await getDoc(doc(db, 'teachers', safeUid));
    if (profileSnap.exists()) {
      profile = profileSnap.data();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }

  let classGroups = [];
  try {
    const qGroups = query(collection(db, groupsPath), where('ownerId', '==', safeUid));
    const snap = await getDocs(qGroups);
    classGroups = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, groupsPath);
  }

  let roster = [];
  try {
    const qRoster = query(collection(db, rosterPath), where('ownerId', '==', safeUid));
    const snap = await getDocs(qRoster);
    roster = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, rosterPath);
  }

  return { profile, classGroups, roster };
}

export function subscribeTeacherCloudWorkspace(uid, handlers = {}) {
  if (!db) return () => {};
  const safeUid = toSafeFirestoreId(uid, 'user');
  const profilePath = `teachers/${safeUid}`;
  const groupsPath = `teachers/${safeUid}/classGroups`;
  const rosterPath = `teachers/${safeUid}/roster`;

  const unsubProfile = onSnapshot(
    doc(db, 'teachers', safeUid),
    (snap) => {
      if (snap.exists() && typeof handlers.onProfile === 'function') {
        handlers.onProfile(snap.data());
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, profilePath);
      } catch (wrapped) {
        if (typeof handlers.onError === 'function') handlers.onError(wrapped);
      }
    }
  );

  const qGroups = query(collection(db, groupsPath), where('ownerId', '==', safeUid));
  const unsubGroups = onSnapshot(
    qGroups,
    (snap) => {
      if (typeof handlers.onClassGroups === 'function') {
        handlers.onClassGroups(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, groupsPath);
      } catch (wrapped) {
        if (typeof handlers.onError === 'function') handlers.onError(wrapped);
      }
    }
  );

  const qRoster = query(collection(db, rosterPath), where('ownerId', '==', safeUid));
  const unsubRoster = onSnapshot(
    qRoster,
    (snap) => {
      if (typeof handlers.onRoster === 'function') {
        handlers.onRoster(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, rosterPath);
      } catch (wrapped) {
        if (typeof handlers.onError === 'function') handlers.onError(wrapped);
      }
    }
  );

  return () => {
    unsubProfile();
    unsubGroups();
    unsubRoster();
  };
}

export async function saveTeacherProfileToCloud(uid, email, state) {
  if (!db) return;
  const safeUid = toSafeFirestoreId(uid, 'user');
  const profilePath = `teachers/${safeUid}`;
  const ref = doc(db, 'teachers', safeUid);
  const sanitized = sanitizeTeacherProfilePayload({ ...state, email }, safeUid);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const { ownerId: _o, ...mutableFields } = sanitized;
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
}

export async function saveClassGroupToCloud(uid, group) {
  if (!db) return;
  const safeUid = toSafeFirestoreId(uid, 'user');
  const sanitized = sanitizeClassGroupPayload(group, safeUid);
  const groupPath = `teachers/${safeUid}/classGroups/${sanitized.id}`;
  const ref = doc(db, 'teachers', safeUid, 'classGroups', sanitized.id);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const { id: _id, ownerId: _o, ...mutableFields } = sanitized;
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, groupPath);
  }
}

export async function deleteClassGroupFromCloud(uid, groupId) {
  if (!db) return;
  const safeUid = toSafeFirestoreId(uid, 'user');
  const safeGroupId = toSafeFirestoreId(groupId, 'grp');
  const groupPath = `teachers/${safeUid}/classGroups/${safeGroupId}`;
  try {
    await deleteDoc(doc(db, 'teachers', safeUid, 'classGroups', safeGroupId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, groupPath);
  }
}

export async function saveRosterRecordToCloud(uid, record) {
  if (!db) return;
  const safeUid = toSafeFirestoreId(uid, 'user');
  const sanitized = sanitizeRosterRecordPayload(record, safeUid);
  const recordPath = `teachers/${safeUid}/roster/${sanitized.id}`;
  const ref = doc(db, 'teachers', safeUid, 'roster', sanitized.id);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const { id: _id, ownerId: _o, ...mutableFields } = sanitized;
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, recordPath);
  }
}

export async function updateRosterStatusInCloud(uid, recordId, status) {
  if (!db) return;
  const safeUid = toSafeFirestoreId(uid, 'user');
  const safeRecordId = toSafeFirestoreId(recordId, 'student');
  const safeStatus = VALID_ROSTER_STATUSES.includes(status) ? status : 'Marked';
  const recordPath = `teachers/${safeUid}/roster/${safeRecordId}`;

  try {
    await updateDoc(doc(db, 'teachers', safeUid, 'roster', safeRecordId), {
      status: safeStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, recordPath);
  }
}

export async function deleteRosterRecordFromCloud(uid, recordId) {
  if (!db) return;
  const safeUid = toSafeFirestoreId(uid, 'user');
  const safeRecordId = toSafeFirestoreId(recordId, 'student');
  const recordPath = `teachers/${safeUid}/roster/${safeRecordId}`;
  try {
    await deleteDoc(doc(db, 'teachers', safeUid, 'roster', safeRecordId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, recordPath);
  }
}

export async function batchSyncWorkspaceToCloud(uid, email, workspace, options = {}) {
  if (!db) return;
  const safeUid = toSafeFirestoreId(uid, 'user');
  const profilePath = `teachers/${safeUid}`;
  const profileRef = doc(db, 'teachers', safeUid);
  const isNewCloudProfile = Boolean(options.isNewCloudProfile);
  const groupsToUpload = Array.isArray(options.groupsToUpload) ? options.groupsToUpload : [];
  const rosterToUpload = Array.isArray(options.rosterToUpload) ? options.rosterToUpload : [];

  const profilePayload = sanitizeTeacherProfilePayload(
    {
      teacherName: workspace.teacherPrefs?.teacherName || '',
      email,
      defaultKeyStage: workspace.teacherPrefs?.keyStage,
      defaultSubject: workspace.teacherPrefs?.subject,
      activeClassGroupId: workspace.teacherPrefs?.activeClassGroupId || '',
      lastTaskTitle: workspace.teacherPrefs?.lastTaskTitle || '',
      tutorialDismissed: Boolean(workspace.tutorialDismissed),
      markingPolicy: workspace.markingPolicy || [],
      commentBank: workspace.commentBank || [],
    },
    safeUid
  );

  // Build list of operations and commit in chunks of 400 (well under Firestore's 500-op batch limit)
  const ops = [];
  ops.push((batch) => {
    if (isNewCloudProfile) {
      batch.set(profileRef, {
        ...profilePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { ownerId: _o, ...mutableFields } = profilePayload;
      batch.update(profileRef, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    }
  });

  for (const grp of groupsToUpload) {
    const cleanGrp = sanitizeClassGroupPayload(grp, safeUid);
    const grpRef = doc(db, 'teachers', safeUid, 'classGroups', cleanGrp.id);
    ops.push((batch) => {
      batch.set(grpRef, {
        ...cleanGrp,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  }

  for (const rec of rosterToUpload) {
    const cleanRec = sanitizeRosterRecordPayload(rec, safeUid);
    const recRef = doc(db, 'teachers', safeUid, 'roster', cleanRec.id);
    ops.push((batch) => {
      batch.set(recRef, {
        ...cleanRec,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  }

  try {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const applyOp of ops.slice(i, i + CHUNK_SIZE)) {
        applyOp(batch);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
}
