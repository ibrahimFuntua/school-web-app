// Printable score sheets: blank sheets for teachers to write CA1, CA2 and Exam scores on by hand,
// so the marks can be typed in later in the same order. The student list is loaded and ordered
// exactly as the Enter Grades screen does, and the same department rules decide who takes which subject.
import { supabase } from './supabase'
import { attachDepartmentLinks, subjectFitsDepartment } from './departmentUtils'

// Same format as the Enter Grades screen: first name, middle initial, last name
export const studentDisplayName = (s) =>
  `${s.first_name} ${s.middle_name ? s.middle_name[0] + '. ' : ''}${s.last_name}`

// option: { classId, armId, armDepartmentId, section, viaSubject, subjectIds }
export const loadSheetData = async ({ schoolId, option, departmentSectionName, departmentMode }) => {
  const section = option.section

  // Subjects: this section's subjects plus the ones for every section (same as Enter Grades)
  const { data: subjectRows } = await supabase
    .from('subjects')
    .select('*')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .or(`section.eq.${section},section.is.null`)
    .order('name')
  let subjects = await attachDepartmentLinks(subjectRows || [])

  // By-arm departments: an arm only takes its own department's subjects
  if (section === departmentSectionName && departmentMode === 'by_arm' && option.armId) {
    subjects = subjects.filter(s => subjectFitsDepartment(s, option.armDepartmentId || null))
  }
  // A subject teacher only gets the subjects they teach in this class
  if (option.viaSubject) {
    subjects = subjects.filter(s => (option.subjectIds || []).includes(s.id))
  }

  // Students: active students of the class, ordered by first name (the order Enter Grades uses).
  // Last name and id only break ties, so two students with the same first name never swap places.
  let query = supabase
    .from('students')
    .select('id, first_name, middle_name, last_name, admission_number, arm_id, department_id')
    .eq('class_id', option.classId)
    .eq('status', 'Active')
    .order('first_name')
    .order('last_name')
    .order('id')
  if (option.armId) query = query.eq('arm_id', option.armId)
  const { data: students } = await query

  const armDepartments = {}
  if (section === departmentSectionName && departmentMode === 'by_arm') {
    const { data: armRows } = await supabase
      .from('arms').select('id, department_id').eq('class_id', option.classId)
    ;(armRows || []).forEach(a => { armDepartments[a.id] = a.department_id })
  }

  return { subjects, students: students || [], armDepartments }
}

// Does this student take this subject? (departments only apply in the department section)
export const subjectAppliesTo = (subject, student, ctx) => {
  const { section, departmentSectionName, departmentMode, armDepartments } = ctx
  if (!departmentSectionName || section !== departmentSectionName) return true
  const departmentId = departmentMode === 'by_arm' ? (armDepartments || {})[student.arm_id] : student.department_id
  return subjectFitsDepartment(subject, departmentId)
}

// Turn the loaded data into sheets.
//  layout 'subject': one sheet per subject, with the students who take it
//  layout 'grid':    all the chosen subjects across, split over pages of `subjectsPerPage` subjects
export const buildSheets = ({ data, layout, subjectIds, subjectsPerPage, ctx, className, armName }) => {
  const chosen = data.subjects.filter(s => subjectIds.includes(s.id))
  if (layout === 'subject') {
    return chosen.map(subject => ({
      className, armName, subjectName: subject.name,
      rows: data.students
        .filter(s => subjectAppliesTo(subject, s, ctx))
        .map(s => ({ name: studentDisplayName(s), admission: s.admission_number || '' })),
    }))
  }
  const size = Math.max(1, subjectsPerPage || 7)
  const sheets = []
  for (let i = 0; i < chosen.length; i += size) {
    const group = chosen.slice(i, i + size)
    sheets.push({
      className, armName,
      subjects: group.map(g => g.name),
      rows: data.students.map(s => ({
        name: studentDisplayName(s),
        admission: s.admission_number || '',
        notTaken: group.map(g => !subjectAppliesTo(g, s, ctx)),
      })),
    })
  }
  return sheets
}

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// The printable page(s) as one HTML document
export const buildScoreSheetsHtml = ({
  school, session, term, scoreConfig, layout, sheets, extraRows = 0, teacherName = '', autoPrint = false,
}) => {
  const max = { ca1: scoreConfig?.max_ca1 ?? 20, ca2: scoreConfig?.max_ca2 ?? 20, exam: scoreConfig?.max_exam ?? 60 }
  const landscape = layout === 'grid'

  const head = (sheet, title) => `
    <div class="head">
      ${school?.logoUrl ? `<img src="${esc(school.logoUrl)}" alt="" />` : ''}
      <div class="school">${esc(school?.name || '')}</div>
      <div class="title">${esc(title)}</div>
    </div>
    <div class="meta">
      <span><b>Session:</b> ${esc(session || '')}</span>
      <span><b>Term:</b> ${esc(term || '')}</span>
      <span><b>Class:</b> ${esc(sheet.className)}${sheet.armName ? ' ' + esc(sheet.armName) : ''}</span>
      ${sheet.subjectName ? `<span><b>Subject:</b> ${esc(sheet.subjectName)}</span>` : ''}
      <span><b>Teacher:</b> ${teacherName ? esc(teacherName) : '<i class="line"></i>'}</span>
      <span><b>Date:</b> <i class="line short"></i></span>
    </div>`

  const blankRows = (cols, startNumber) =>
    Array.from({ length: extraRows }, (_, i) =>
      `<tr><td class="sn">${startNumber + i}</td>${'<td></td>'.repeat(cols - 1)}</tr>`).join('')

  const subjectSheet = (sheet) => `
    <section class="sheet">
      ${head(sheet, 'CONTINUOUS ASSESSMENT AND EXAM SCORE SHEET')}
      <table>
        <colgroup><col class="c-sn" /><col class="c-adm" /><col /><col class="c-mark" /><col class="c-mark" /><col class="c-mark" /></colgroup>
        <thead><tr>
          <th>S/N</th><th>Admission No.</th><th>Student</th>
          <th>CA 1<small>/${max.ca1}</small></th><th>CA 2<small>/${max.ca2}</small></th><th>Exam<small>/${max.exam}</small></th>
        </tr></thead>
        <tbody>
          ${sheet.rows.map((r, i) => `<tr><td class="sn">${i + 1}</td><td class="adm">${esc(r.admission)}</td><td class="name">${esc(r.name)}</td><td></td><td></td><td></td></tr>`).join('')}
          ${blankRows(6, sheet.rows.length + 1)}
        </tbody>
      </table>
    </section>`

  const gridSheet = (sheet) => {
    const n = sheet.subjects.length
    return `
    <section class="sheet">
      ${head(sheet, 'CONTINUOUS ASSESSMENT AND EXAM SCORE SHEET (ALL SUBJECTS)')}
      <table class="grid">
        <colgroup><col class="c-sn" /><col class="c-gname" />${'<col /><col /><col />'.repeat(n)}</colgroup>
        <thead>
          <tr>
            <th rowspan="2">S/N</th><th rowspan="2">Student</th>
            ${sheet.subjects.map(s => `<th colspan="3" class="subj">${esc(s)}</th>`).join('')}
          </tr>
          <tr>
            ${sheet.subjects.map(() => `<th class="mk">CA1<small>/${max.ca1}</small></th><th class="mk">CA2<small>/${max.ca2}</small></th><th class="mk">Exam<small>/${max.exam}</small></th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${sheet.rows.map((r, i) => `<tr><td class="sn">${i + 1}</td><td class="name">${esc(r.name)}</td>${
            r.notTaken.map(na => (na ? '<td class="na"></td><td class="na"></td><td class="na"></td>' : '<td></td><td></td><td></td>')).join('')
          }</tr>`).join('')}
          ${blankRows(2 + n * 3, sheet.rows.length + 1)}
        </tbody>
      </table>
    </section>`
  }

  return `<!doctype html>
<html><head><meta charset="utf-8" />
<title>Score sheets</title>
<style>
  @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 10mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: Arial, Helvetica, sans-serif; color: #000; margin: 0; font-size: 11px; }
  .sheet { page-break-after: always; }
  .sheet:last-child { page-break-after: auto; }
  .head { text-align: center; margin-bottom: 4px; }
  .head img { height: 14mm; vertical-align: middle; margin-bottom: 2px; }
  .school { font-size: 16px; font-weight: 700; text-transform: uppercase; }
  .title { font-size: 11px; font-weight: 700; letter-spacing: .4px; margin: 2px 0 6px; }
  .meta { display: flex; flex-wrap: wrap; gap: 3px 16px; justify-content: space-between; margin-bottom: 6px; font-size: 11px; }
  .line { display: inline-block; width: 38mm; border-bottom: 1px solid #000; height: 11px; vertical-align: bottom; }
  .line.short { width: 24mm; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 1px solid #000; padding: 0 3px; height: 8.2mm; font-size: 11px; overflow: hidden; }
  th { background: #eee; font-weight: 700; text-align: center; height: auto; padding: 3px; }
  th small { display: block; font-weight: 400; font-size: 9px; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  td.sn { text-align: center; }
  td.adm { font-size: 10px; text-align: center; }
  td.name { text-align: left; white-space: nowrap; text-overflow: ellipsis; }
  .c-sn { width: 9mm; } .c-adm { width: 32mm; } .c-mark { width: 24mm; } .c-gname { width: 44mm; }
  table.grid th, table.grid td { height: 7.4mm; padding: 0 1px; }
  table.grid th.subj { font-size: 10px; text-transform: uppercase; }
  table.grid th.mk { font-size: 8px; padding: 1px 0; }
  table.grid th.mk small { font-size: 7px; }
  td.na { background: repeating-linear-gradient(45deg, #cfcfcf, #cfcfcf 2px, #fff 2px, #fff 5px); }
</style></head>
<body>
${sheets.map(s => (layout === 'grid' ? gridSheet(s) : subjectSheet(s))).join('\n')}
${autoPrint ? '<script>window.onload = function () { setTimeout(function () { window.focus(); window.print(); }, 350); };</script>' : ''}
</body></html>`
}