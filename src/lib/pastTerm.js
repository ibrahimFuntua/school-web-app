// Report cards of terms that have ended.
// A student's class changes when they are promoted or moved, so a report card from an earlier term must show the
// class the student was in THEN, and be ranked against the students who were in that class THAT term.
import { supabase } from './supabase'

// The class and arm on the student's report card for that term (null while the term is still running)
export const classAtTerm = async ({ student, reportCard, term }) => {
  if (!term || term.is_current || !reportCard?.class_id) return null
  const armId = reportCard.arm_id || null
  if (reportCard.class_id === student.class_id && armId === (student.arm_id || null)) {
    return { classId: student.class_id, armId, classes: student.classes, arms: student.arms }
  }
  const [{ data: cls }, armRes] = await Promise.all([
    supabase.from('classes').select('id, name, section').eq('id', reportCard.class_id).maybeSingle(),
    armId
      ? supabase.from('arms').select('id, name, department_id').eq('id', armId).maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  if (!cls) return null
  return { classId: cls.id, armId, classes: cls, arms: armRes.data || null }
}

// The students who were in that class that term: { id, arm_id, department_id }
export const pastTermRoster = async ({ pastClass, termId, studentId, rankByArm, role }) => {
  let rows = []
  if (role === 'Parent') {
    // parents cannot read other children's records, so a protected database function supplies the list
    const { data } = await supabase.rpc('report_card_classmates', { p_student_id: studentId, p_term_id: termId })
    rows = data || []
  } else {
    const { data: gradeRows } = await supabase
      .from('grades')
      .select('student_id, arm_id')
      .eq('class_id', pastClass.classId)
      .eq('term_id', termId)
    const armOf = new Map()
    ;(gradeRows || []).forEach(g => { if (!armOf.has(g.student_id)) armOf.set(g.student_id, g.arm_id) })
    const ids = [...armOf.keys()]
    const departmentOf = {}
    if (ids.length > 0) {
      const { data: studentRows } = await supabase.from('students').select('id, department_id').in('id', ids)
      ;(studentRows || []).forEach(s => { departmentOf[s.id] = s.department_id })
    }
    rows = ids.map(id => ({ id, arm_id: armOf.get(id), department_id: departmentOf[id] ?? null }))
  }
  return rankByArm ? rows.filter(r => r.arm_id === pastClass.armId) : rows
}