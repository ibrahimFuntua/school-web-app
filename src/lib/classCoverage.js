// Which classes (and arms) have a teacher, and which still need one.
// A teacher is "assigned" to a class through a teacher_classes row. In a section where every subject has its own
// teacher ("by subject"), that row is the Form Master / Mistress, and the subject teachers are listed separately.
// This does not depend on the session: the app does not save a session when a teacher is assigned.
import { supabase } from './supabase'
import { classModeOf } from './teacherAssignments'

const fullName = (s) => (s ? `${s.first_name} ${s.last_name}` : '')

// sectionNames: null = the whole school; an array = only those sections (a Head Teacher / Principal)
export const loadClassCoverage = async ({ schoolId, sectionNames = null }) => {
  let classQuery = supabase
    .from('classes')
    .select('id, name, section, has_arms, arms(id, name, is_active)')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .order('section')
    .order('name')
  if (sectionNames) classQuery = classQuery.in('section', sectionNames.length > 0 ? sectionNames : ['__none__'])

  const [{ data: classes }, { data: sections }] = await Promise.all([
    classQuery,
    supabase.from('school_sections').select('id, name, assignment_mode').eq('school_id', schoolId),
  ])
  const classList = classes || []
  const allSections = sections || []
  if (classList.length === 0) return { units: [], problemClassCount: 0, allSections }

  const classIds = classList.map(c => c.id)
  const [{ data: classRows }, { data: subjectRows }] = await Promise.all([
    supabase.from('teacher_classes')
      .select('class_id, arm_id, is_class_teacher, staff(id, first_name, last_name)')
      .in('class_id', classIds),
    supabase.from('teaching_assignments')
      .select('class_id, arm_id, subject_id')
      .in('class_id', classIds),
  ])

  const units = []
  classList.forEach(c => {
    const mode = classModeOf(c, allSections)
    const activeArms = (c.arms || []).filter(a => a.is_active)
    const parts = c.has_arms && activeArms.length > 0
      ? activeArms.map(a => ({ armId: a.id, armName: a.name }))
      : [{ armId: null, armName: '' }]

    parts.forEach(p => {
      // a row for the whole class (no arm) covers every arm
      const covers = (r) => r.class_id === c.id && (!r.arm_id || r.arm_id === p.armId)
      const teachers = (classRows || []).filter(covers)
      const formMasters = teachers.filter(r => r.is_class_teacher)
      const subjectCount = new Set((subjectRows || []).filter(covers).map(r => r.subject_id)).size

      const issues = []
      if (mode === 'by_subject') {
        if (formMasters.length === 0) issues.push({ type: 'form_master', text: 'No Form Master / Mistress' })
        if (subjectCount === 0) issues.push({ type: 'subject_teachers', text: 'No subject teachers yet' })
      } else if (teachers.length === 0) {
        issues.push({ type: 'class_teacher', text: 'No class teacher' })
      }

      units.push({
        key: `${c.id}_${p.armId || ''}`,
        classId: c.id,
        className: c.name,
        section: c.section,
        armId: p.armId,
        armName: p.armName,
        mode,
        teacherNames: [...new Set(teachers.map(r => fullName(r.staff)).filter(Boolean))],
        formMasterNames: [...new Set(formMasters.map(r => fullName(r.staff)).filter(Boolean))],
        subjectCount,
        issues,
      })
    })
  })

  const problemClassCount = new Set(units.filter(u => u.issues.length > 0).map(u => u.classId)).size
  return { units, problemClassCount, allSections }
}

// Teaching staff who belong to a section, for assigning a class teacher
export const loadTeachersForSection = async ({ schoolId, sectionName, allSections }) => {
  const section = allSections.find(s => s.name === sectionName)
  const { data } = await supabase
    .from('staff')
    .select('id, first_name, last_name, section_id, staff_type, employment_status, staff_sections(section_id)')
    .eq('school_id', schoolId)
    .eq('staff_type', 'Teaching')
    .order('first_name')
  return (data || []).filter(s =>
    s.employment_status !== 'Inactive' && section &&
    ((s.staff_sections || []).some(x => x.section_id === section.id) || s.section_id === section.id)
  )
}