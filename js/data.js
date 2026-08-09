// ============================================================================
//  Firestore data layer.
//
//  Collections:
//    users/{email}            { name, role: 'admin' | 'teacher' }
//    activities/{id}          { name, type: 'CCA' | 'ECA', days: [1..7],
//                               time, teacherIds: [], teacherNames: [],
//                               studentIds: [] }
//    (legacy activities may still carry the singular teacherId/teacherName;
//     the activityTeacherEmails/Names helpers read both forms)
//    students/{id}            { name, grade, className, parentEmail, ctEmail,
//                               activityIds: [] }
//    attendance/{actId}__{date}__{studentId}
//                             { activityId, studentId, date, status, reason,
//                               note, recordedByEmail, recordedByName,
//                               notifiedTo: [], notifiedAt }
//
//  Attendance uses deterministic doc ids, so the daily view is fetched with
//  point reads instead of range queries (which keeps Firestore index setup
//  to zero).
// ============================================================================
import { db } from "./firebase.js";
import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  query,
  where,
  deleteDoc,
  writeBatch,
  serverTimestamp,
} from "firebase/firestore";

const usersCol = collection(db, "users");
const activitiesCol = collection(db, "activities");
const studentsCol = collection(db, "students");
const attendanceCol = collection(db, "attendance");

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
export async function getUser(email) {
  if (!email) return null;
  const snap = await getDoc(doc(usersCol, email));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function ensureUser(email, name, role) {
  await setDoc(doc(usersCol, email), { name, role, createdAt: serverTimestamp() }, { merge: true });
}

export async function listUsers() {
  const snap = await getDocs(usersCol);
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
}

export async function listTeachers() {
  const users = await listUsers();
  return users.filter((u) => u.role === "teacher");
}

export async function createTeacher({ name, email }) {
  await setDoc(doc(usersCol, email), {
    name,
    email,
    role: "teacher",
    createdAt: serverTimestamp(),
  });
}

export async function updateTeacher(email, { name }) {
  await setDoc(doc(usersCol, email), { name }, { merge: true });
}

/** Create a new admin, or promote an existing teacher to admin (Admin → Admins). */
export async function createAdmin({ name, email }) {
  await setDoc(doc(usersCol, email), { name, email, role: "admin", createdAt: serverTimestamp() }, { merge: true });
}

export async function updateAdmin(email, { name }) {
  await setDoc(doc(usersCol, email), { name }, { merge: true });
}

/** Demote an admin back to a regular teacher (they keep their whitelisted access). */
export async function demoteAdmin(email) {
  await setDoc(doc(usersCol, email), { role: "teacher" }, { merge: true });
}

/**
 * Delete a teacher and unassign them from any activities they lead
 * (handles both the legacy singular teacherId and the new teacherIds[]).
 */
export async function deleteTeacher(email) {
  const batch = writeBatch(db);
  const [legacy, assigned] = await Promise.all([
    getDocs(query(activitiesCol, where("teacherId", "==", email))),
    getDocs(query(activitiesCol, where("teacherIds", "array-contains", email))),
  ]);
  const seen = new Set();
  for (const a of [...legacy.docs, ...assigned.docs]) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    const data = a.data();
    if (Array.isArray(data.teacherIds)) {
      const teacherIds = [];
      const teacherNames = [];
      data.teacherIds.forEach((id, i) => {
        if (id !== email) {
          teacherIds.push(id);
          teacherNames.push((data.teacherNames || [])[i] || "");
        }
      });
      batch.update(a.ref, { teacherIds, teacherNames });
    } else {
      batch.update(a.ref, { teacherId: "", teacherName: "" });
    }
  }
  batch.delete(doc(usersCol, email));
  await batch.commit();
}

// ---------------------------------------------------------------------------
// Activities
// ---------------------------------------------------------------------------

/**
 * Emails of the teacher(s) in charge of an activity.
 * Reads the new teacherIds[] field, falling back to the legacy singular
 * teacherId so existing records keep working.
 */
export function activityTeacherEmails(a) {
  a = a || {};
  if (Array.isArray(a.teacherIds) && a.teacherIds.length) return a.teacherIds;
  return a.teacherId ? [a.teacherId] : [];
}

/** Display names of the teacher(s) in charge, parallel to activityTeacherEmails(). */
export function activityTeacherNames(a) {
  a = a || {};
  if (Array.isArray(a.teacherNames) && a.teacherNames.length) return a.teacherNames;
  return a.teacherName ? [a.teacherName] : [];
}

export async function listActivities() {
  const snap = await getDocs(activitiesCol);
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
}

/**
 * Activities taught by an email. Uses an array-contains query on `teacherIds`
 * to avoid downloading every activity. Falls back to a legacy `teacherId` match
 * because older activity docs store a single teacher as a scalar string.
 */
export async function listActivitiesByTeacher(email) {
  const byArray = await getDocs(query(activitiesCol, where("teacherIds", "array-contains", email)));
  const byLegacy = await getDocs(query(activitiesCol, where("teacherId", "==", email)));
  const seen = new Set();
  const out = [];
  for (const snap of [...byArray.docs, ...byLegacy.docs]) {
    if (seen.has(snap.id)) continue;
    seen.add(snap.id);
    out.push({ id: snap.id, ...snap.data() });
  }
  return out.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
}

export async function getActivity(id) {
  if (!id) return null;
  const snap = await getDoc(doc(activitiesCol, id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function saveActivity(data, id = null) {
  const ref = id ? doc(activitiesCol, id) : doc(activitiesCol);
  const payload = { ...data, updatedAt: serverTimestamp() };
  if (!id) payload.createdAt = serverTimestamp();
  // merge keeps fields that this form doesn't own (e.g. studentIds) intact
  await setDoc(ref, payload, { merge: true });
  return ref.id;
}

export async function deleteActivity(id) {
  const batch = writeBatch(db);
  const act = await getActivity(id);

  // Remove this activity from enrolled students.
  for (const sid of act?.studentIds || []) {
    const snap = await getDoc(doc(studentsCol, sid));
    if (snap.exists()) {
      const ids = (snap.data().activityIds || []).filter((x) => x !== id);
      batch.update(snap.ref, { activityIds: ids });
    }
  }
  // Remove its attendance records.
  const att = await getDocs(query(attendanceCol, where("activityId", "==", id)));
  for (const d of att.docs) batch.delete(d.ref);

  batch.delete(doc(activitiesCol, id));
  await batch.commit();
}

/**
 * Set the roster of an activity and keep both sides in sync
 * (activity.studentIds ⇆ student.activityIds).
 */
export async function setActivityStudents(activityId, studentIds) {
  const act = await getActivity(activityId);
  const before = new Set(act?.studentIds || []);
  const after = new Set(studentIds);
  const batch = writeBatch(db);

  for (const sid of after) {
    if (!before.has(sid)) {
      const snap = await getDoc(doc(studentsCol, sid));
      if (snap.exists()) {
        const ids = [...new Set([...(snap.data().activityIds || []), activityId])];
        batch.update(snap.ref, { activityIds: ids });
      }
    }
  }
  for (const sid of before) {
    if (!after.has(sid)) {
      const snap = await getDoc(doc(studentsCol, sid));
      if (snap.exists()) {
        const ids = (snap.data().activityIds || []).filter((x) => x !== activityId);
        batch.update(snap.ref, { activityIds: ids });
      }
    }
  }
  batch.update(doc(activitiesCol, activityId), { studentIds });
  await batch.commit();
}

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------
export async function listStudents() {
  const snap = await getDocs(studentsCol);
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
}

export async function saveStudent(data, id = null) {
  const ref = id ? doc(studentsCol, id) : doc(studentsCol);
  const payload = { ...data, updatedAt: serverTimestamp() };
  if (!id) payload.createdAt = serverTimestamp();
  await setDoc(ref, payload, { merge: true });
  return ref.id;
}

export async function deleteStudent(id) {
  const batch = writeBatch(db);
  const snap = await getDoc(doc(studentsCol, id));
  const student = snap.exists() ? snap.data() : null;

  if (student) {
    for (const actId of student.activityIds || []) {
      const a = await getActivity(actId);
      if (a) {
        batch.update(doc(activitiesCol, actId), {
          studentIds: (a.studentIds || []).filter((x) => x !== id),
        });
      }
    }
  }
  const att = await getDocs(query(attendanceCol, where("studentId", "==", id)));
  for (const d of att.docs) batch.delete(d.ref);

  batch.delete(doc(studentsCol, id));
  await batch.commit();
}

/**
 * Keep activity.studentIds in sync when a student's enrollments change.
 */
export async function syncStudentActivityIds(studentId, before = [], after = []) {
  const bSet = new Set(before);
  const aSet = new Set(after);
  const batch = writeBatch(db);
  for (const actId of after) {
    if (!bSet.has(actId)) {
      const a = await getActivity(actId);
      if (a) batch.update(doc(activitiesCol, actId), { studentIds: [...new Set([...(a.studentIds || []), studentId])] });
    }
  }
  for (const actId of before) {
    if (!aSet.has(actId)) {
      const a = await getActivity(actId);
      if (a) batch.update(doc(activitiesCol, actId), { studentIds: (a.studentIds || []).filter((x) => x !== studentId) });
    }
  }
  await batch.commit();
}

export async function getStudentsByIds(ids = []) {
  const unique = [...new Set(ids)];
  const out = [];
  for (let i = 0; i < unique.length; i += 10) {
    const chunk = unique.slice(i, i + 10);
    const snap = await getDocs(query(studentsCol, where("__name__", "in", chunk)));
    for (const d of snap.docs) out.push({ id: d.id, ...d.data() });
  }
  return out;
}

export async function getStudentsForActivity(activityId) {
  const snap = await getDocs(query(studentsCol, where("activityIds", "array-contains", activityId)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------
export function attendanceDocId(activityId, date, studentId) {
  return `${activityId}__${date}__${studentId}`;
}

export async function saveAttendance(activityId, studentId, date, payload) {
  await setDoc(
    doc(attendanceCol, attendanceDocId(activityId, date, studentId)),
    {
      activityId,
      studentId,
      date,
      ...payload,
      recordedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

/**
 * Batch-write attendance records for many students in a single Firestore commit.
 * Falls back to chunked commits of 500 writes (the Firestore batch limit).
 * Saves one network round-trip when marking entire rosters present/absent.
 */
export async function saveAttendanceBatch(activityId, date, writes) {
  const chunks = [];
  for (let i = 0; i < writes.length; i += 500) chunks.push(writes.slice(i, i + 500));
  for (const chunk of chunks) {
    const batch = writeBatch(db);
    for (const w of chunk) {
      const { studentId, ...payload } = w;
      batch.set(
        doc(attendanceCol, attendanceDocId(activityId, date, studentId)),
        { activityId, studentId, date, ...payload, recordedAt: serverTimestamp() },
        { merge: true }
      );
    }
    await batch.commit();
  }
}

/** Status map for one activity on one date: { studentId: record } */
export async function getAttendanceMap(activityId, date, studentIds = []) {
  const map = {};
  for (const sid of studentIds) {
    const snap = await getDoc(doc(attendanceCol, attendanceDocId(activityId, date, sid)));
    if (snap.exists()) map[sid] = { id: snap.id, ...snap.data() };
  }
  return map;
}

/** All attendance records for one activity (for history + reports). */
export async function getActivityAttendance(activityId) {
  const snap = await getDocs(query(attendanceCol, where("activityId", "==", activityId)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/** All attendance records for the selected activities (date filtering happens client-side). */
export async function getAttendanceForActivities(activityIds) {
  const out = [];
  for (const id of activityIds) {
    out.push(...(await getActivityAttendance(id)));
  }
  return out;
}

export async function deleteAttendanceFor(activityId, date, studentIds) {
  const batch = writeBatch(db);
  for (const sid of studentIds) {
    batch.delete(doc(attendanceCol, attendanceDocId(activityId, date, sid)));
  }
  await batch.commit();
}
