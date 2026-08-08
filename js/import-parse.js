// ============================================================================
//  Pure parsing & validation for Excel bulk imports (no DOM / Firebase deps,
//  so this module is unit-testable in Node).
//
//  Input is a "matrix" — an array of rows, each an array of cell strings —
//  as produced by XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }).
// ============================================================================

export const TYPE_SCHEMAS = {
  activities: {
    name: ["name", "activity", "activityname", "activity name", "activitynames"],
    type: ["type", "cat", "category"],
    days: ["days", "day", "weekdays", "schedule", "sessiondays"],
    time: ["time", "starttime", "start time", "timing"],
    teacher: ["teacheremail", "teacher", "teacher email", "teacher name", "email"],
  },
  teachers: {
    name: ["name", "teacher", "fullname", "teacher name", "full name"],
    email: ["email", "teacheremail", "email address", "emailaddress"],
  },
  students: {
    name: ["name", "student", "fullname", "student name", "studentname"],
    grade: ["grade", "year", "level", "standard"],
    class: ["class", "classname", "section", "section name", "division"],
    parent: ["parentemail", "parent email", "parent", "email1"],
    ct: ["ctemail", "ct email", "classroomteacher", "teacher email", "ct", "email2"],
    activities: ["activities", "activity", "activitynames", "activities list", "ccas", "ecas"],
  },
};

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const normFull = (s) => String(s ?? "").trim().toLowerCase();

function pickColumn(headers, aliases) {
  const wanted = new Set(aliases.map(norm));
  for (let i = 0; i < headers.length; i++) {
    if (wanted.has(norm(headers[i]))) return i;
  }
  return -1;
}

const DAY_ALIASES = {
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
  sun: 7, sunday: 7,
};

/** "Mon,Wed-Fri,7" → [1,3,4,5,7]. Returns null for blank input. */
export function parseDays(value) {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  if (!str) return null;
  const days = [];
  for (const raw of str.split(/[,;/|]+/)) {
    const token = raw.trim();
    if (!token) continue;
    const range = token.match(/^(\w+)\s*-\s*(\w+)$/);
    if (range) {
      const a = DAY_ALIASES[norm(range[1])];
      const b = DAY_ALIASES[norm(range[2])];
      if (a && b) {
        for (let d = Math.min(a, b); d <= Math.max(a, b); d++) if (!days.includes(d)) days.push(d);
      }
      continue;
    }
    const alias = DAY_ALIASES[norm(token)];
    if (alias) {
      if (!days.includes(alias)) days.push(alias);
      continue;
    }
    const num = Number(token);
    if (Number.isInteger(num) && num >= 1 && num <= 7 && !days.includes(num)) days.push(num);
  }
  return days.sort((a, b) => a - b);
}

/** "3:30 PM" / "15:30" / "3.30pm" / "10" → "15:30" / "10:00". Null when blank/invalid. */
export function parseTime(value) {
  if (value === null || value === undefined) return null;
  const str = String(value).trim().toLowerCase();
  if (!str) return null;
  let m = str.match(/^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2]);
    if (m[3] === "pm" && h < 12) h += 12;
    if (m[3] === "am" && h === 12) h = 0;
    if (h > 23 || min > 59) return null;
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  }
  m = str.match(/^(\d{1,2})\s*(am|pm)?$/);
  if (m) {
    let h = Number(m[1]);
    if (m[2] === "pm" && h < 12) h += 12;
    if (m[2] === "am" && h === 12) h = 0;
    if (h > 23) return null;
    return `${String(h).padStart(2, "0")}:00`;
  }
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isValidEmail = (e) => EMAIL_RE.test(String(e || "").trim());

/**
 * Convert a header + data matrix into validated rows.
 * ctx (all lowercase Sets): existingNames, existingEmails, existingStudents
 * (key `name|class`), teacherEmails, activityNames.
 * Returns { rows: [{ data, issues[], warnings[], valid }], warningsTotal }.
 */
export function matrixToRows(type, matrix, ctx = {}) {
  const schema = TYPE_SCHEMAS[type];
  if (!schema) return { rows: [], warningsTotal: 0 };

  const headers = (matrix[0] || []).map((h) => String(h ?? "").trim());
  const col = {};
  for (const key of Object.keys(schema)) col[key] = pickColumn(headers, schema[key]);

  const rows = [];
  let warningsTotal = 0;
  // Track duplicates within the file itself (in addition to the database).
  const fileSeen = new Set();

  for (let r = 1; r < matrix.length; r++) {
    const line = matrix[r] || [];
    const get = (key) => (col[key] >= 0 ? String(line[col[key]] ?? "").trim() : "");
    const issues = [];
    const warnings = [];

    if (type === "activities") {
      const name = get("name");
      const rawType = get("type").toUpperCase();
      const typeV = ["CCA", "ECA"].includes(rawType) ? rawType : "CCA";
      const days = parseDays(get("days"));
      const time = parseTime(get("time"));
      // Comma-separated list of teacher emails is allowed (multiple teachers in charge).
      const teacherEmails = get("teacher")
        .split(/[,;|]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

      if (!name) issues.push("Name is required");
      else if (ctx.existingNames?.has(normFull(name)) || fileSeen.has(normFull(name))) issues.push("Already exists");
      else fileSeen.add(normFull(name));

      if (get("type") && !["CCA", "ECA"].includes(rawType)) {
        warnings.push(`Unknown type "${get("type")}" — used CCA`);
      }
      const invalidEmails = teacherEmails.filter((e) => !isValidEmail(e));
      if (invalidEmails.length) issues.push(`Invalid teacher email(s): ${invalidEmails.join(", ")}`);
      const unknownTeachers = teacherEmails.filter((e) => !ctx.teacherEmails?.has(e));
      if (unknownTeachers.length) {
        warnings.push(`Teacher(s) not found (skipped): ${unknownTeachers.join(", ")}`);
        warningsTotal++;
      }

      rows.push({
        data: {
          name,
          type: typeV,
          days: days && days.length ? days : [1, 2, 3, 4, 5],
          time: time || "",
          teacherEmails,
        },
        issues,
        warnings,
        valid: issues.length === 0,
      });
    } else if (type === "teachers") {
      const name = get("name");
      const email = normFull(get("email"));

      if (!name) issues.push("Name is required");
      if (!email) issues.push("Email is required");
      else if (!isValidEmail(email)) issues.push("Email is invalid");
      else if (ctx.existingEmails?.has(email) || fileSeen.has(email)) issues.push("Already exists");
      else fileSeen.add(email);

      rows.push({ data: { name, email }, issues, warnings, valid: issues.length === 0 });
    } else {
      // students
      const name = get("name");
      const grade = get("grade");
      const cls = get("class");
      const parent = normFull(get("parent"));
      const ct = normFull(get("ct"));

      if (!name) issues.push("Name is required");
      if (parent && !isValidEmail(parent)) issues.push("Parent email is invalid");
      if (ct && !isValidEmail(ct)) issues.push("CT email is invalid");

      const key = normFull(name) + "|" + normFull(cls);
      if (name && (ctx.existingStudents?.has(key) || fileSeen.has(key))) issues.push("Already exists");
      else if (name) fileSeen.add(key);

      const activityNames = get("activities")
        .split(/[,;/|\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const known = activityNames.filter((a) => ctx.activityNames?.has(normFull(a)));
      const unknown = activityNames.filter((a) => !ctx.activityNames?.has(normFull(a)));
      if (unknown.length) {
        warnings.push(`Unknown activities ignored: ${unknown.join(", ")}`);
        warningsTotal++;
      }

      rows.push({
        data: { name, grade, className: cls, parentEmail: parent, ctEmail: ct, activityNames: known },
        issues,
        warnings,
        valid: issues.length === 0,
      });
    }
  }

  return { rows, warningsTotal };
}

/** Suggested example rows for the downloadable template. */
export function templateRows(type) {
  if (type === "activities") {
    return {
      headers: ["Name", "Type", "Days", "Time", "Teacher email"],
      rows: [
        ["Robotics Club", "CCA", "Mon,Wed", "15:30", "anita.rao@school.edu"],
        ["Football", "ECA", "Tue,Thu", "16:00", "john.doe@school.edu, ms.tan@school.edu"],
      ],
    };
  }
  if (type === "teachers") {
    return {
      headers: ["Name", "Email"],
      rows: [
        ["Ms. Anita Rao", "anita.rao@school.edu"],
        ["Mr. John Doe", "john.doe@school.edu"],
      ],
    };
  }
  return {
    headers: ["Name", "Grade", "Class", "Parent email", "CT email", "Activities"],
    rows: [
      ["Aarav Sharma", "7", "7A", "parent1@example.com", "ct7a@school.edu", "Robotics Club, Football"],
      ["Meera Iyer", "8", "8B", "parent2@example.com", "ct8b@school.edu", ""],
    ],
  };
}
