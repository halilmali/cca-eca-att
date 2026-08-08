// ============================================================================
//  Bulk import from Excel (.xls / .xlsx): pick a file → preview validated
//  rows → import valid ones in batched Firestore writes.
// ============================================================================
import { db } from "./firebase.js";
import { doc, writeBatch, serverTimestamp } from "firebase/firestore";
import { listActivities, listUsers, listStudents } from "./data.js";
import { matrixToRows, templateRows } from "./import-parse.js";
import { $, escapeHtml, toast, openDialog, closeDialog, friendlyError } from "./ui.js";

const META = {
  activities: {
    title: "Bulk import — activities",
    sub: "Columns: Name · Type (CCA/ECA) · Days (e.g. Mon,Wed,Fri) · Time (e.g. 3:30 PM) · Teacher email(s). Separate multiple teachers with commas. Every email must already be whitelisted — import teachers first. Unknown teachers are skipped with a warning.",
    tableLabel: "Name",
  },
  teachers: {
    title: "Bulk import — teachers",
    sub: "Columns: Name · Email. Only imported emails can sign in to the app. Existing emails are skipped.",
    tableLabel: "Name / Email",
  },
  students: {
    title: "Bulk import — students",
    sub: "Columns: Name · Grade · Class · Parent email · CT email · Activities (comma-separated activity names). Unknown activity names are ignored with a warning; existing students are skipped.",
    tableLabel: "Name",
  },
};

let importCtx = null; // { type, onDone, rows }

// ---------------------------------------------------------------------------
// Dialog lifecycle
// ---------------------------------------------------------------------------
export function openImportDialog(type, onDone) {
  importCtx = { type, onDone, rows: [] };
  const meta = META[type];

  $("#import-title").textContent = meta.title;
  $("#import-sub").textContent = meta.sub;
  $("#import-file").value = "";
  $("#import-preview-wrap").hidden = true;
  $("#import-status").hidden = true;
  $("#import-error").hidden = true;
  $("#import-error").textContent = "";
  $("#import-tbody").innerHTML = "";
  const runBtn = $("#import-run");
  runBtn.disabled = true;
  runBtn.textContent = "Import records";
  openDialog($("#dialog-import"));
}

function closeImportDialog() {
  closeDialog($("#dialog-import"));
  importCtx = null;
}

// ---------------------------------------------------------------------------
// File → preview
// ---------------------------------------------------------------------------
async function buildContext(type) {
  if (type === "activities") {
    const [acts, users] = await Promise.all([listActivities(), listUsers()]);
    return {
      existingNames: new Set(acts.map((a) => a.name.trim().toLowerCase())),
      teacherEmails: new Set(users.map((u) => u.id.toLowerCase())),
    };
  }
  if (type === "teachers") {
    const users = await listUsers();
    return { existingEmails: new Set(users.map((u) => u.id.toLowerCase())) };
  }
  const [students, acts] = await Promise.all([listStudents(), listActivities()]);
  return {
    existingStudents: new Set(students.map((s) => `${s.name.trim().toLowerCase()}|${(s.className || "").trim().toLowerCase()}`)),
    activityNames: new Set(acts.map((a) => a.name.trim().toLowerCase())),
  };
}

async function handleFile(file) {
  if (!importCtx || !file) return;
  const statusEl = $("#import-status");
  const previewWrap = $("#import-preview-wrap");
  const errEl = $("#import-error");
  errEl.hidden = true;

  try {
    const buf = await file.arrayBuffer();
    if (typeof XLSX === "undefined") throw new Error("The Excel library failed to load. Refresh the page and try again.");
    const wb = XLSX.read(buf, { type: "array" });
    if (!wb.SheetNames || !wb.SheetNames.length) throw new Error("The file has no sheets.");

    // raw:false renders cells as their displayed text, so Excel time/date
    // cells (serial numbers) come through as readable values instead of floats.
    const matrix = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "", raw: false });
    while (matrix.length && matrix[0].every((c) => String(c ?? "").trim() === "")) matrix.shift();
    if (matrix.length < 2) throw new Error("No data rows found — the file needs a header row plus at least one data row.");

    const ctx = await buildContext(importCtx.type);
    if (!importCtx) return; // dialog was closed while reading
    const { rows, warningsTotal } = matrixToRows(importCtx.type, matrix, ctx);
    importCtx.rows = rows;
    renderPreview(rows);

    const valid = rows.filter((r) => r.valid).length;
    const invalid = rows.length - valid;
    statusEl.hidden = false;
    statusEl.innerHTML = `
      <span class="sum sum-total">${rows.length} row${rows.length === 1 ? "" : "s"} read</span>
      <span class="sum sum--present">${valid} valid</span>
      ${warningsTotal ? `<span class="sum sum--late">${warningsTotal} warning${warningsTotal === 1 ? "" : "s"}</span>` : ""}
      ${invalid ? `<span class="sum sum--absent-invalid">${invalid} skipped (fix or delete these rows)</span>` : ""}`;

    const runBtn = $("#import-run");
    runBtn.disabled = valid === 0;
    runBtn.textContent = `Import ${valid} record${valid === 1 ? "" : "s"}`;
    previewWrap.hidden = false;
  } catch (err) {
    errEl.textContent = err.message || friendlyError(err);
    errEl.hidden = false;
    previewWrap.hidden = true;
    $("#import-status").hidden = true;
    $("#import-run").disabled = true;
    $("#import-run").textContent = "Import records";
  }
}

function renderPreview(rows) {
  const thead = $("#import-thead");
  const tbody = $("#import-tbody");

  const primary = (r) => (importCtx.type === "teachers" ? r.data.email : r.data.name) || "(no name)";
  const notes = (r) => [...r.issues.map((i) => ({ text: i, cls: "badge--absent-invalid" })), ...r.warnings.map((w) => ({ text: w, cls: "badge--late" }))];

  thead.innerHTML = `<th>#</th><th>${escapeHtml(META[importCtx.type].tableLabel)}</th><th>Status</th><th>Notes</th>`;
  tbody.innerHTML = importCtx.rows
    .map((r, i) => {
      const badge = r.valid
        ? `<span class="badge badge--present">Valid</span>`
        : `<span class="badge badge--absent-invalid">Invalid</span>`;
      const notesHtml = notes(r)
        .map((n) => `<span class="badge badge--small ${n.cls}">${escapeHtml(n.text)}</span>`)
        .join(" ") || `<span class="muted">—</span>`;
      return `<tr class="${r.valid ? "" : "row-invalid"}">
        <td class="muted">${i + 1}</td>
        <td class="cell-strong">${escapeHtml(primary(r))}</td>
        <td>${badge}</td>
        <td class="cell-wrap">${notesHtml}</td>
      </tr>`;
    })
    .join("");
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------
function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function runImport() {
  if (!importCtx) return;
  const { type, onDone } = importCtx;
  const valid = importCtx.rows.filter((r) => r.valid);
  if (!valid.length) return;

  const runBtn = $("#import-run");
  runBtn.disabled = true;
  runBtn.innerHTML = `<span class="spinner spinner--sm"></span> Importing…`;

  let created = 0;
  let skipped = 0;
  let warnings = 0;

  try {
    if (type === "activities") {
      const [acts, users] = await Promise.all([listActivities(), listUsers()]);
      const seen = new Set(acts.map((a) => a.name.trim().toLowerCase()));
      const userByEmail = new Map(users.map((u) => [u.id.toLowerCase(), u]));
      for (const chunkRows of chunk(valid, 300)) {
        const batch = writeBatch(db);
        for (const row of chunkRows) {
          const name = row.data.name.trim();
          if (seen.has(name.toLowerCase())) { skipped++; continue; }
          seen.add(name.toLowerCase());
          const ts = row.data.teacherEmails.map((em) => userByEmail.get(em.toLowerCase())).filter(Boolean);
          if (ts.length < row.data.teacherEmails.length) warnings++;
          batch.set(doc(db, "activities"), {
            name,
            type: row.data.type,
            days: row.data.days,
            time: row.data.time,
            teacherIds: ts.map((t) => t.id),
            teacherNames: ts.map((t) => t.name || t.id),
            createdAt: serverTimestamp(),
          });
          created++;
        }
        await batch.commit();
      }
    } else if (type === "teachers") {
      const users = await listUsers();
      const seen = new Set(users.map((u) => u.id.toLowerCase()));
      for (const chunkRows of chunk(valid, 300)) {
        const batch = writeBatch(db);
        for (const row of chunkRows) {
          const email = row.data.email;
          if (seen.has(email)) { skipped++; continue; }
          seen.add(email);
          batch.set(doc(db, "users", email), {
            name: row.data.name,
            email,
            role: "teacher",
            createdAt: serverTimestamp(),
          });
          created++;
        }
        await batch.commit();
      }
    } else {
      // students
      const [students, acts] = await Promise.all([listStudents(), listActivities()]);
      const seen = new Set(students.map((s) => `${s.name.trim().toLowerCase()}|${(s.className || "").trim().toLowerCase()}`));
      const activityByName = new Map(acts.map((a) => [a.name.trim().toLowerCase(), a]));
      const activityById = new Map(acts.map((a) => [a.id, a]));
      const newStudentIds = [];

      for (const chunkRows of chunk(valid, 80)) {
        const batch = writeBatch(db);
        for (const row of chunkRows) {
          const name = row.data.name.trim();
          const key = `${name.toLowerCase()}|${row.data.className.toLowerCase()}`;
          if (seen.has(key)) { skipped++; continue; }
          seen.add(key);
          const ref = doc(db, "students");
          const activityIds = row.data.activityNames
            .map((a) => activityByName.get(a.toLowerCase()))
            .filter(Boolean)
            .map((a) => a.id);
          if (row.data.activityNames.length && activityIds.length < row.data.activityNames.length) warnings++;
          batch.set(ref, {
            name,
            grade: row.data.grade,
            className: row.data.className,
            parentEmail: row.data.parentEmail,
            ctEmail: row.data.ctEmail,
            activityIds,
            createdAt: serverTimestamp(),
          });
          newStudentIds.push({ id: ref.id, activityIds });
          created++;
        }
        await batch.commit();
      }

      // Link new students into their activities' rosters (chunked to stay
      // under the 500-op batch limit even for large cohorts).
      if (newStudentIds.length) {
        const activityIds = [...new Set(newStudentIds.flatMap((s) => s.activityIds))];
        for (const chunkIds of chunk(activityIds, 250)) {
          const batch = writeBatch(db);
          for (const actId of chunkIds) {
            const act = activityById.get(actId);
            if (!act) continue;
            const add = newStudentIds.filter((s) => s.activityIds.includes(actId)).map((s) => s.id);
            batch.update(doc(db, "activities", actId), { studentIds: [...new Set([...(act.studentIds || []), ...add])] });
          }
          await batch.commit();
        }
      }
    }

    toast(`Imported ${created} ${type === "activities" ? "activities" : type}${skipped ? ` · ${skipped} skipped as duplicates` : ""}${warnings ? ` · ${warnings} warnings` : ""}`, "success");
    closeImportDialog();
    if (onDone) onDone();
  } catch (err) {
    toast(`Import failed: ${friendlyError(err)} — some records may already have been saved.`, "error");
  } finally {
    runBtn.disabled = false;
    runBtn.innerHTML = "Import records";
  }
}

// ---------------------------------------------------------------------------
// Template download
// ---------------------------------------------------------------------------
function downloadTemplate() {
  if (!importCtx) return;
  const { headers, rows } = templateRows(importCtx.type);
  if (typeof XLSX === "undefined") {
    toast("The Excel library failed to load.", "error");
    return;
  }
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws["!cols"] = headers.map((h) => ({ wch: Math.max(16, h.length + 6) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Import");
  XLSX.writeFile(wb, `cca-eca-import-${importCtx.type}.xls`, { bookType: "xls" });
}

// ---------------------------------------------------------------------------
// Wire the dialog
// ---------------------------------------------------------------------------
$("#import-file").addEventListener("change", (e) => handleFile(e.target.files[0]));
$("#import-cancel").addEventListener("click", closeImportDialog);
$("#import-run").addEventListener("click", runImport);
$("#import-template").addEventListener("click", downloadTemplate);
