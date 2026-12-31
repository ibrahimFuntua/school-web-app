// Attendance archive helpers: read a term's register (from the daily rows, from the compact archive, or both),
// and build the Excel backup the school can keep (for example in the school Gmail).
import { supabase } from './supabase'
import { fetchAllRows } from './feeUtils'

const CODE_TEXT = { P: 'Present', L: 'Late', A: 'Absent' }

// "PPLA-P" with the term's dates -> [{ date, status }]
export const decodeCodes = (dates, codes) => {
  const out = []
  for (let i = 0; i < (dates || []).length; i++) {
    const status = CODE_TEXT[(codes || '')[i]]
    if (status) out.push({ date: dates[i], status })
  }
  return out
}

export const fullName = (s) => [s?.first_name, s?.middle_name, s?.last_name].filter(Boolean).join(' ')
const ddmm = (iso) => { const [, m, d] = iso.split('-'); return `${d}/${m}` }
const ddmmyyyy = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}` }
const letter = (status) => (status === 'Present' ? 'P' : status === 'Late' ? 'L' : status === 'Absent' ? 'A' : '')

const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out }

// Every (student, date, status) of one term, whether the term is still daily rows, archived, or both
export const loadTermEntries = async (termId) => {
  const entries = []
  const { data: arch } = await supabase
    .from('attendance_archive_terms').select('dates').eq('term_id', termId).maybeSingle()
  if (arch?.dates?.length) {
    const rows = await fetchAllRows(() =>
      supabase.from('attendance_summary').select('student_id, class_id, codes').eq('term_id', termId).order('id'))
    rows.forEach(r => decodeCodes(arch.dates, r.codes).forEach(e => entries.push({ student_id: r.student_id, class_id: r.class_id, ...e })))
  }
  const live = await fetchAllRows(() =>
    supabase.from('attendance').select('student_id, class_id, date, status').eq('term_id', termId).order('id'))
  live.forEach(r => entries.push({ student_id: r.student_id, class_id: r.class_id, date: r.date, status: r.status }))
  return entries
}

export const loadStudentsByIds = async (ids) => {
  const map = {}
  for (const part of chunk([...new Set(ids)], 150)) {
    const { data } = await supabase
      .from('students').select('id, first_name, middle_name, last_name, admission_number').in('id', part)
    ;(data || []).forEach(s => { map[s.id] = s })
  }
  return map
}

const safeSheetName = (name, used) => {
  let base = String(name || 'Class').replace(/[\[\]:*?/\\]/g, ' ').trim().slice(0, 28) || 'Class'
  let candidate = base; let n = 2
  while (used.has(candidate.toLowerCase())) { candidate = `${base.slice(0, 26)} ${n++}` }
  used.add(candidate.toLowerCase())
  return candidate
}

// One sheet per class (students down, school days across) and one "All days" list that is easy to filter.
export const buildRegisterWorkbook = (XLSX, { entries, students, classNames, title }) => {
  const dates = [...new Set(entries.map(e => e.date))].sort()
  const byStudent = {}
  entries.forEach(e => { (byStudent[e.student_id] = byStudent[e.student_id] || []).push(e) })

  // a student sits on the sheet of the class they were in last
  const byClass = {}
  Object.entries(byStudent).forEach(([sid, list]) => {
    const last = [...list].sort((a, b) => (a.date < b.date ? -1 : 1)).pop()
    const key = last.class_id || 'none'
    ;(byClass[key] = byClass[key] || []).push(sid)
  })

  const wb = XLSX.utils.book_new()
  const used = new Set(['all days'])
  Object.keys(byClass)
    .sort((a, b) => (classNames[a] || 'zzz').localeCompare(classNames[b] || 'zzz'))
    .forEach(classId => {
      const rows = [[title], [], ['Admission No.', 'Student', ...dates.map(ddmm), 'Open', 'Present', 'Absent', 'Late']]
      byClass[classId]
        .map(sid => ({ sid, s: students[sid] || {} }))
        .sort((x, y) => (x.s.first_name || '').localeCompare(y.s.first_name || '') || (x.s.last_name || '').localeCompare(y.s.last_name || ''))
        .forEach(({ sid, s }) => {
          const statusOn = {}
          byStudent[sid].forEach(e => { statusOn[e.date] = e.status })
          const marks = dates.map(d => letter(statusOn[d]))
          const open = marks.filter(Boolean).length
          rows.push([
            s.admission_number || '', fullName(s), ...marks, open,
            marks.filter(m => m === 'P' || m === 'L').length, marks.filter(m => m === 'A').length, marks.filter(m => m === 'L').length,
          ])
        })
      rows.push([], ['P = present, L = late (counted as present), A = absent, blank = not marked that day'])
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), safeSheetName(classNames[classId] || 'No class', used))
    })

  const list = [['Date', 'Class', 'Admission No.', 'Student', 'Status']]
  entries
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .forEach(e => list.push([ddmmyyyy(e.date), classNames[e.class_id] || '', (students[e.student_id] || {}).admission_number || '', fullName(students[e.student_id]), e.status]))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(list), 'All days')
  return wb
}

// Download a term's register as an Excel file
export const downloadTermRegister = async ({ schoolId, termId, sessionName, termName }) => {
  const entries = await loadTermEntries(termId)
  if (entries.length === 0) throw new Error('This term has no attendance records to save.')
  const students = await loadStudentsByIds(entries.map(e => e.student_id))
  const { data: classRows } = await supabase.from('classes').select('id, name').eq('school_id', schoolId)
  const classNames = Object.fromEntries((classRows || []).map(c => [c.id, c.name]))
  const XLSX = await import('xlsx')
  const title = `Attendance register: ${sessionName} ${termName}`
  const wb = buildRegisterWorkbook(XLSX, { entries, students, classNames, title })
  const fileName = `Attendance_${sessionName}_${termName}.xlsx`.replace(/[\/\\: ]+/g, '_')
  XLSX.writeFile(wb, fileName)
  return { fileName, rows: entries.length }
}

// One student's day-by-day record for one term (the compact archive and any daily rows together)
export const loadStudentTermDays = async (studentId, termId) => {
  const days = []
  const { data: arch } = await supabase
    .from('attendance_archive_terms').select('dates').eq('term_id', termId).maybeSingle()
  if (arch?.dates?.length) {
    const { data: summary } = await supabase
      .from('attendance_summary').select('codes').eq('student_id', studentId).eq('term_id', termId).maybeSingle()
    if (summary) decodeCodes(arch.dates, summary.codes).forEach(d => days.push(d))
  }
  const { data: live } = await supabase
    .from('attendance').select('date, status').eq('student_id', studentId).eq('term_id', termId).order('date')
  ;(live || []).forEach(r => days.push({ date: r.date, status: r.status }))
  return days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

// Everyone's status on one date: "was this student present that day?"
export const loadRegisterOnDate = async (date) => {
  const rows = []
  const { data: archived } = await supabase
    .from('attendance_archive_terms').select('term_id, dates').contains('dates', [date])
  for (const t of archived || []) {
    const idx = t.dates.indexOf(date)
    if (idx < 0) continue
    const summaries = await fetchAllRows(() =>
      supabase.from('attendance_summary').select('student_id, class_id, codes').eq('term_id', t.term_id).order('id'))
    summaries.forEach(r => {
      const status = CODE_TEXT[(r.codes || '')[idx]]
      if (status) rows.push({ student_id: r.student_id, class_id: r.class_id, status })
    })
  }
  const live = await fetchAllRows(() =>
    supabase.from('attendance').select('student_id, class_id, status').eq('date', date).order('id'))
  live.forEach(r => rows.push({ student_id: r.student_id, class_id: r.class_id, status: r.status }))
  return rows
}