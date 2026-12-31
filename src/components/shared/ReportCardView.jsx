import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuthStore } from '../../store/authStore'
import { X } from 'lucide-react'
import { getSectionReportSettings } from '../../lib/reportSettings'
import { attachDepartmentLinks, subjectFitsDepartment } from '../../lib/departmentUtils'
import { classAtTerm, pastTermRoster } from '../../lib/pastTerm'
import { sheetBodyHtml, buildPrintDocument } from '../../lib/reportSheet'
import { commentsFor } from '../../lib/autoComments'
import { withAutoTraits } from '../../lib/autoTraits'

const ReportCardView = ({ studentId, studentIds, batchTitle, termId, sessionId, onClose }) => {
  const { schoolId, role } = useAuthStore()
  const [data, setData] = useState(null)
  const [school, setSchool] = useState(null)
  const [loading, setLoading] = useState(true)
  const [batchSheets, setBatchSheets] = useState([])
  const historyRole = useAuthStore((s) => s.role)

  // Which sections are run by a Principal: their report cards say "Principal's Comments" instead of "Head Teacher's Comments"
  const [sectionManagers, setSectionManagers] = useState({})

  // The Admin / Head Teacher / Principal can fill both comments automatically from each student's average when printing
  const commentRole = useAuthStore((s) => s.role)
  const canAutoComments = commentRole === 'Admin' || commentRole === 'Headmaster'
  const [autoCommentsOn, setAutoCommentsOn] = useState(false)
  const [remarkRows, setRemarkRows] = useState([])
  useEffect(() => {
    const loadRemarkRanges = async () => {
      if (!schoolId || !termId || !canAutoComments) return
      const { data: rows } = await supabase
        .from('remark_ranges')
        .select('range_type, class_id, min_score, max_score, remark')
        .eq('school_id', schoolId)
        .eq('term_id', termId)
      setRemarkRows(rows || [])
    }
    loadRemarkRanges()
  }, [schoolId, termId, canAutoComments])
  useEffect(() => {
    const loadManagers = async () => {
      if (!schoolId) return
      const { data: rows } = await supabase
        .from('school_sections')
        .select('name, managed_by')
        .eq('school_id', schoolId)
      setSectionManagers(Object.fromEntries((rows || []).map(s => [s.name, s.managed_by])))
    }
    loadManagers()
  }, [schoolId])
  const [batchProgress, setBatchProgress] = useState({ done: 0, total: 0 })
  const [batchError, setBatchError] = useState('')
  // The Admin, Head Teacher and Principal can fill the affective and psychomotor ratings automatically when printing
  const viewerRole = useAuthStore((s) => s.role)
  const canAutoTraits = viewerRole === 'Admin' || viewerRole === 'Headmaster'
  const [autoTraitsOn, setAutoTraitsOn] = useState(false)
  const [traitSeed, setTraitSeed] = useState(1)

  useEffect(() => {
    if (studentId && termId) fetchReportCard()
  }, [studentId, termId])

  useEffect(() => {
    if (studentIds && studentIds.length > 0 && termId) runBatch()
  }, [studentIds, termId])

  // Works out everything on one student's report sheet.
  // Used for a single card and, student by student, for a whole class.
  const loadReportData = async (studentId) => {
    {
      const [
        studentRes, gradesRes, attendanceRes,
        reportCardRes, schoolRes, termRes,
      ] = await Promise.all([
        supabase.from('students')
          .select('*, classes(id, name, section), arms(name, department_id), sessions(name)')
          .eq('id', studentId).single(),
        supabase.from('grades')
          .select('*, subjects(name)')
          .eq('student_id', studentId)
          .eq('term_id', termId)
          .order('subjects(name)'),
        supabase.from('attendance')
          .select('status')
          .eq('student_id', studentId)
          .eq('term_id', termId),
        supabase.from('report_cards')
          .select('*, next_class:classes!next_class_id(name)')
          .eq('student_id', studentId)
          .eq('term_id', termId)
          .single(),
        supabase.from('schools')
          .select('*, score_config, grade_scale, report_settings, logo_url')
          .eq('id', schoolId).single(),
        supabase.from('terms').select('*').eq('id', termId).single(),
      ])

      const student = studentRes.data
      let grades = gradesRes.data || []
      const attendance = attendanceRes.data || []
      const reportCard = reportCardRes.data
      const term = termRes.data
      const schoolData = schoolRes.data

      // A term that has ended: show the class the student was in then, not where they are today
      const pastClass = await classAtTerm({ student, reportCard, term })
      if (pastClass) {
        student.class_id = pastClass.classId
        student.arm_id = pastClass.armId
        student.classes = pastClass.classes
        student.arms = pastClass.arms
      }

      let usesDepartments = false
      // Departments: hide subjects that are not part of this student's department
      if (schoolData?.department_section_id && schoolData?.department_mode && grades.length > 0) {
        const { data: deptSection } = await supabase
          .from('school_sections').select('name').eq('id', schoolData.department_section_id).single()
        if (deptSection?.name && deptSection.name === student.classes?.section) {
          usesDepartments = true
          const studentDepartmentId = schoolData.department_mode === 'by_arm'
            ? student.arms?.department_id
            : student.department_id
          const subjectsWithLinks = await attachDepartmentLinks(grades.map(g => ({ id: g.subject_id })))
          grades = grades.filter(g =>
            subjectFitsDepartment(subjectsWithLinks.find(s => s.id === g.subject_id), studentDepartmentId)
          )
        }
      }

      // Fetch quality traits
      const { data: traits } = await supabase
        .from('quality_traits')
        .select('*')
        .eq('school_id', schoolId)
        .eq('is_active', true)
        .order('order_number')

      // Fetch social qualities scores
      const qualityQuery = supabase
        .from('social_qualities')
        .select('*')
        .eq('class_id', student.class_id)
        .eq('term_id', termId)
      if (student.arm_id) qualityQuery.eq('arm_id', student.arm_id)
      else qualityQuery.is('arm_id', null)
      const { data: qualityData } = await qualityQuery.single()

      // Get classmates for position calculation.
      // Departments grouped "by arm": Science, Arts and Commerce each rank on their own, so only the
      // students of the same arm are compared. Everywhere else the whole class is compared.
      const rankByArm = usesDepartments && schoolData.department_mode === 'by_arm' && !!student.arm_id
      // A parent cannot read other children's records, so a protected database function hands over
      // only what ranking needs (ids, arm, department) for the class of their own child
      let classmateRows
      if (role === 'Parent') {
        const { data: roster } = await supabase.rpc('report_card_classmates', { p_student_id: studentId })
        classmateRows = (roster || []).filter(s => !rankByArm || s.arm_id === student.arm_id)
      } else {
        let classmateQuery = supabase
          .from('students')
          .select('id, arm_id, department_id')
          .eq('class_id', student.class_id)
          .eq('status', 'Active')
        if (rankByArm) classmateQuery = classmateQuery.eq('arm_id', student.arm_id)
        const { data } = await classmateQuery
        classmateRows = data
      }

      // For an ended term, rank against the students who were in that class that term (not today's class list)
      const roster = pastClass
        ? await pastTermRoster({ pastClass, termId, studentId, rankByArm, role: historyRole })
        : classmateRows
      const allStudentIds = roster?.map(s => s.id) || []

      // For a parent the class marks come from the protected function, and only once the card is published
      let rawGrades
      if (role === 'Parent') {
        const { data: classGrades } = await supabase
          .rpc('report_card_classmate_grades', { p_student_id: studentId, p_term_id: termId })
        const wanted = new Set(allStudentIds)
        rawGrades = (classGrades || []).filter(g => wanted.has(g.student_id))
      } else {
        const { data } = await supabase
          .from('grades')
          .select('student_id, total, subject_id')
          .eq('term_id', termId)
          .in('student_id', allStudentIds)
        rawGrades = data
      }

      // Count only the subjects each classmate really takes, so a subject outside someone's
      // department never changes anyone's total or position
      let allGrades = rawGrades
      if (usesDepartments && rawGrades?.length > 0) {
        const { data: armRows } = await supabase
          .from('arms').select('id, department_id').eq('class_id', student.class_id)
        const armDepartment = {}
        armRows?.forEach(a => { armDepartment[a.id] = a.department_id })
        const departmentByStudent = {}
        roster?.forEach(s => {
          departmentByStudent[s.id] = schoolData.department_mode === 'by_arm'
            ? armDepartment[s.arm_id]
            : s.department_id
        })
        const uniqueSubjects = [...new Set(rawGrades.map(g => g.subject_id))].map(id => ({ id }))
        const linkedSubjects = await attachDepartmentLinks(uniqueSubjects)
        allGrades = rawGrades.filter(g =>
          subjectFitsDepartment(linkedSubjects.find(s => s.id === g.subject_id), departmentByStudent[g.student_id])
        )
      }

      // Overall position
      const studentTotals = {}
      allStudentIds.forEach(id => { studentTotals[id] = 0 })
      allGrades?.forEach(g => {
        studentTotals[g.student_id] = (studentTotals[g.student_id] || 0) + Number(g.total || 0)
      })
      const myTotal = studentTotals[studentId] || 0
      const overallPosition = Object.values(studentTotals).filter(t => t > myTotal).length + 1
      const totalStudents = allStudentIds.length

      // Subject positions
      const subjectPositions = {}
      const subjectAverages = {}
      const subjectHighest = {}
      const subjectLowest = {}
      grades.forEach(grade => {
        const subjectGrades = allGrades?.filter(g => g.subject_id === grade.subject_id) || []
        const mySubjectScore = Number(grade.total || 0)
        const pos = subjectGrades.filter(g => Number(g.total || 0) > mySubjectScore).length + 1
        subjectPositions[grade.subject_id] = pos

        // Class average per subject
        const sum = subjectGrades.reduce((s, g) => s + Number(g.total || 0), 0)
        subjectAverages[grade.subject_id] = subjectGrades.length > 0
          ? (sum / subjectGrades.length).toFixed(1) : 0

        // Highest and lowest mark in the class (a zero counts as "not entered")
        const entered = subjectGrades.map(g => Number(g.total || 0)).filter(t => t > 0)
        subjectHighest[grade.subject_id] = entered.length > 0 ? Math.max(...entered) : 0
        subjectLowest[grade.subject_id] = entered.length > 0 ? Math.min(...entered) : 0
      })

      // Attendance
      let totalPresent = attendance.filter(a =>
        a.status === 'Present' || a.status === 'Late'
      ).length
      let totalDays = attendance.length
      // After a term is archived its daily rows are packed away; the archive keeps the totals
      if (totalDays === 0) {
        const { data: archived } = await supabase
          .from('attendance_summary')
          .select('days_open, days_present')
          .eq('student_id', studentId)
          .eq('term_id', termId)
          .maybeSingle()
        if (archived) {
          totalDays = archived.days_open
          totalPresent = archived.days_present
        }
      }
      const attendancePct = totalDays > 0
        ? Math.round((totalPresent / totalDays) * 100) : 0

      // Scores
      const totalObtainable = grades.length * 100
      const totalObtained = grades.reduce((s, g) => s + Number(g.total || 0), 0)
      const average = grades.length > 0
        ? (totalObtained / grades.length).toFixed(1) : 0

      const gradeScale = schoolData?.grade_scale || []
      const overallGrade = gradeScale.find(g =>
        Number(average) >= g.min && Number(average) <= g.max
      )
      const scoreConfig = schoolData?.score_config || { max_ca1: 20, max_ca2: 20, max_exam: 60 }
      const reportSettings = schoolData?.report_settings || {}
      const section = student.classes?.section

      const sectionSettings = getSectionReportSettings(reportSettings, section)
      const usePosition = sectionSettings.use_position
      const useGrade = sectionSettings.use_grade
      const showSubjectPosition = sectionSettings.show_subject_position

      return {
        schoolData,
        data: {
          student, grades, attendance: { totalPresent, totalDays, attendancePct },
          reportCard, totalObtainable, totalObtained,
          average: Number(average), overallGrade,
          overallPosition, totalStudents,
          subjectPositions, subjectAverages, subjectHighest, subjectLowest,
          qualityData, term, scoreConfig,
          gradeScale, traits: traits || [],
          usePosition, useGrade, showSubjectPosition,
          showAffective: reportSettings.show_affective !== false,
          showPsychomotor: reportSettings.show_psychomotor !== false,
        },
      }
    }
  }

  const fetchReportCard = async () => {
    setLoading(true)
    try {
      const result = await loadReportData(studentId)
      setData(result.data)
      setSchool(result.schoolData)
    } catch (err) {
      console.error('Error:', err)
    } finally {
      setLoading(false)
    }
  }

  // Prepares the sheets of a whole class, a few at a time
  const runBatch = async () => {
    setBatchSheets([])
    setBatchError('')
    setBatchProgress({ done: 0, total: studentIds.length })
    const sheets = []
    try {
      for (let i = 0; i < studentIds.length; i += 4) {
        const chunk = studentIds.slice(i, i + 4)
        const results = await Promise.all(chunk.map(id => loadReportData(id)))
        results.forEach(r => sheets.push(r))
        setBatchProgress({ done: sheets.length, total: studentIds.length })
      }
      setBatchSheets(sheets)
    } catch (err) {
      setBatchError(err.message || 'Could not prepare the report cards.')
    }
  }

  // One document with every sheet on its own page
  const handlePrintBatch = () => {
    // Every student is exactly one A4 page (see lib/reportSheet.js)
    const html = buildPrintDocument(
      batchSheets.map(r => renderSheetBody(r.data, r.schoolData)),
      'Report Cards'
    )

    const printWindow = window.open('', '_blank', 'width=850,height=1100')
    printWindow.document.write(html)
    printWindow.document.close()
    printWindow.focus()
    setTimeout(() => { printWindow.print() }, 800)
  }

  const ordinal = (n) => {
    const s = ['th', 'st', 'nd', 'rd']
    const v = n % 100
    return n + (s[(v - 20) % 10] || s[v] || s[0])
  }

  const getGradeForScore = (score, gradeScale) => {
    const found = gradeScale?.find(g => Number(score) >= g.min && Number(score) <= g.max)
    return found?.grade || '—'
  }

  const buildPrintHTML = (override) => {
    const useData = override ? override.data : data
    const useSchool = override ? override.school : school
    if (!useData || !useSchool) return ''
    return renderSheet(useData, useSchool)
  }

  // The ratings to print: the automatic ones when the Admin / Head Teacher / Principal ticked the box
  // (this also works if that option has not been added), otherwise the class ratings the teacher saved
  const ratingsForSheet = (reportData) =>
    typeof canAutoTraits !== 'undefined' && canAutoTraits && autoTraitsOn
      ? withAutoTraits(reportData.qualityData, reportData.traits, reportData.student.id, traitSeed)
      : reportData.qualityData

  // Automatic comments from the student's average (your saved remark ranges, or the standard wording)
  const commentsForSheet = (reportData) =>
    canAutoComments && autoCommentsOn
      ? commentsFor({
          average: reportData.average,
          classId: reportData.student?.class_id,
          term: reportData.term,
          rows: remarkRows,
        })
      : null

  // One student's report sheet: large text, exactly one page. The layout is in lib/reportSheet.js
  const renderSheetBody = (reportData, school) =>
    sheetBodyHtml({
      reportData,
      school,
      comments: commentsForSheet(reportData),
      shownQuality: ratingsForSheet(reportData),
      managedBy: sectionManagers[reportData.student?.classes?.section] || 'Head Teacher',
    })

  const renderSheet = (reportData, school) =>
    buildPrintDocument(
      [renderSheetBody(reportData, school)],
      `Report Card - ${reportData.student?.first_name} ${reportData.student?.last_name}`
    )

  // The previous layout. It is no longer used and can be deleted.
  const renderSheetOld = (reportData, school) => {
    const {
      student, grades, attendance, reportCard,
      totalObtainable, totalObtained, average,
      overallGrade, overallPosition, totalStudents,
      subjectPositions, subjectAverages, subjectHighest, subjectLowest,
      qualityData, term, scoreConfig, gradeScale,
      traits, usePosition, useGrade, showSubjectPosition,
      showAffective, showPsychomotor,
    } = reportData

    const section = student.classes?.section
    // When ticked at printing, every trait gets a rating of 3, 4 or 5; otherwise the class ratings the teacher saved
    const shownQuality = canAutoTraits && autoTraitsOn
      ? withAutoTraits(qualityData, traits, student.id, traitSeed)
      : qualityData
    const affectiveTraits = traits.filter(t => t.category === 'affective')
    const psychomotorSkills = traits.filter(t => t.category === 'psychomotor')

    const gradesRows = grades.map((grade, i) => {
      const subjectPos = showSubjectPosition
        ? `<td style="padding:2px 4px;text-align:center;border:1px solid #d1d5db">${ordinal(subjectPositions[grade.subject_id] || 1)}</td>`
        : ''
      const gradeCell = useGrade
        ? `<td style="padding:2px 4px;text-align:center;border:1px solid #d1d5db;font-weight:700;color:${
            grade.grade === 'A' ? '#16a34a' :
            grade.grade === 'B' ? '#2563eb' :
            grade.grade === 'C' ? '#d97706' : '#ef4444'
          }">${grade.grade ?? '—'}</td>`
        : ''

      return `
        <tr style="background:${i % 2 === 0 ? '#fff' : '#f9fafb'}">
          <td style="padding:2px 6px;border:1px solid #d1d5db;font-size:9px">${grade.subjects?.name || ''}</td>
          <td style="padding:2px 4px;text-align:center;border:1px solid #d1d5db;font-size:9px">${grade.ca1 ?? 0}</td>
          <td style="padding:2px 4px;text-align:center;border:1px solid #d1d5db;font-size:9px">${grade.ca2 ?? 0}</td>
          <td style="padding:2px 4px;text-align:center;border:1px solid #d1d5db;font-size:9px">${grade.exam_score ?? 0}</td>
          <td style="padding:2px 4px;text-align:center;border:1px solid #d1d5db;font-weight:700;color:#1E3A8A;font-size:9px">${grade.total ?? 0}</td>
          <td style="padding:2px 4px;text-align:center;border:1px solid #d1d5db;font-size:9px">${subjectAverages[grade.subject_id] ?? 0}</td>
          <td style="padding:2px 4px;text-align:center;border:1px solid #d1d5db;font-size:9px">${subjectHighest[grade.subject_id] ?? 0}</td>
          <td style="padding:2px 4px;text-align:center;border:1px solid #d1d5db;font-size:9px">${subjectLowest[grade.subject_id] ?? 0}</td>
          ${subjectPos}
          ${gradeCell}
          <td style="padding:2px 4px;text-align:center;border:1px solid #d1d5db;font-size:8px">${grade.remark ?? '—'}</td>
          <td style="padding:2px 4px;border:1px solid #d1d5db;width:40px"></td>
        </tr>
      `
    }).join('')

    // Affective traits checkboxes
    const affectiveRows = affectiveTraits.map(trait => {
      const score = shownQuality?.trait_scores?.[trait.id] || shownQuality?.[trait.key] || 0
      const checks = [1,2,3,4,5].map(n =>
        `<td style="text-align:center;border:1px solid #d1d5db;width:16px;font-size:10px">${score >= n ? '✓' : ''}</td>`
      ).join('')
      return `<tr><td style="padding:1px 4px;border:1px solid #d1d5db;font-size:8px">${trait.name}</td>${checks}</tr>`
    }).join('')

    // Psychomotor skills checkboxes
    const psychomotorRows = psychomotorSkills.map(skill => {
      const score = shownQuality?.trait_scores?.[skill.id] || 0
      const checks = [1,2,3,4,5].map(n =>
        `<td style="text-align:center;border:1px solid #d1d5db;width:16px;font-size:10px">${score >= n ? '✓' : ''}</td>`
      ).join('')
      return `<tr><td style="padding:1px 4px;border:1px solid #d1d5db;font-size:8px">${skill.name}</td>${checks}</tr>`
    }).join('')

    const gradeKey = gradeScale.map(g =>
      `<span style="margin-right:8px"><b>${g.grade}</b> ${g.remark} (${g.min}-${g.max})</span>`
    ).join('')

    const positionHTML = usePosition
      ? `<tr><td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">No. in Class</td><td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;text-align:center">${totalStudents}</td></tr>
         <tr><td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">Position</td><td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;text-align:center;font-weight:700;color:#1E3A8A">${ordinal(overallPosition)}</td></tr>`
      : ''

    const subjectPosHeader = showSubjectPosition
      ? `<th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;background:#1E3A8A;color:white">POSITION IN SUBJECT</th>`
      : ''

    const gradeHeader = useGrade
      ? `<th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;background:#1E3A8A;color:white">GRADE</th>`
      : ''

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Report Card - ${student?.first_name} ${student?.last_name}</title>
        <style>
          * { margin:0; padding:0; box-sizing:border-box; }
          body { font-family:Arial,sans-serif; font-size:9px; padding:10px; color:#111; }
          table { border-collapse:collapse; }
          @page { size: A4; margin: 10mm; }
        </style>
      </head>
      <body>

        <!-- HEADER -->
        <table style="width:100%;margin-bottom:6px">
          <tr>
            <td style="width:80px;text-align:center;vertical-align:middle">
              ${school.logo_url
                ? `<img src="${school.logo_url}" style="width:70px;height:70px;object-fit:contain" />`
                : `<div style="width:70px;height:70px;border:1px solid #d1d5db;display:flex;align-items:center;justify-content:center;font-size:8px;color:#9ca3af">LOGO</div>`
              }
            </td>
            <td style="text-align:center;vertical-align:middle">
              <div style="font-size:18px;font-weight:700;text-transform:uppercase">${school.name || 'School Name'}</div>
              
              ${school.address ? `<div style="font-size:9px">${school.address}</div>` : ''}
              ${school.motto ? `<div style="font-size:9px">Motto: ${school.motto}</div>` : ''}
            </td>
            <td style="width:80px"></td>
          </tr>
        </table>

        <!-- TITLE -->
        <div style="text-align:center;font-size:11px;font-weight:700;margin-bottom:6px;text-transform:uppercase">
          ${student?.sessions?.name || ''} ${term?.name || ''} REPORT SHEET
        </div>
        <div style="font-size:9px">(${section || ''})</div>

        <!-- TOP SECTION: Student Info | Attendance | Summary -->
        <table style="width:100%;margin-bottom:6px;border:1px solid #d1d5db">
          <tr>
            <!-- Student Personal Data -->
            <td style="width:35%;vertical-align:top;padding:0">
              <table style="width:100%;border-collapse:collapse">
                <tr><td colspan="2" style="background:#e5e7eb;font-weight:700;font-size:8px;padding:3px 6px;text-align:center;border:1px solid #d1d5db">STUDENT'S PERSONAL DATA</td></tr>
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">Name</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px">${student?.first_name} ${student?.middle_name || ''} ${student?.last_name}</td>
                </tr>
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">Date Of Birth</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px">${student?.date_of_birth ? new Date(student.date_of_birth).toLocaleDateString('en-GB') : '—'}</td>
                </tr>
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">Sex</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px">${student?.gender || '—'}</td>
                </tr>
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">Class</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px">${student?.classes?.name || ''}${student?.arms?.name ? ' ' + student.arms.name : ''}</td>
                </tr>
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">Admission No.</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px">${student?.admission_number || '—'}</td>
                </tr>
              </table>
            </td>

            <!-- Attendance -->
            <td style="width:40%;vertical-align:top;padding:0">
              <table style="width:100%;border-collapse:collapse">
                <tr><td colspan="3" style="background:#e5e7eb;font-weight:700;font-size:8px;padding:3px 6px;text-align:center;border:1px solid #d1d5db">ATTENDANCE</td></tr>
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;text-align:center">No. of Times School Opened</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;text-align:center">No. of Times Present</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;text-align:center">No. of Times Absent</td>
                </tr>
                <tr>
                  <td style="padding:4px;border:1px solid #d1d5db;font-size:10px;text-align:center;font-weight:700">${attendance.totalDays}</td>
                  <td style="padding:4px;border:1px solid #d1d5db;font-size:10px;text-align:center;font-weight:700;color:#16a34a">${attendance.totalPresent}</td>
                  <td style="padding:4px;border:1px solid #d1d5db;font-size:10px;text-align:center;font-weight:700;color:#ef4444">${attendance.totalDays - attendance.totalPresent}</td>
                </tr>
                <tr><td colspan="3" style="background:#e5e7eb;font-weight:700;font-size:8px;padding:3px 6px;text-align:center;border:1px solid #d1d5db">TERMINAL DURATION</td></tr>
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;text-align:center">Term Begins</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;text-align:center">Term Ends</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;text-align:center">Next Term Begins</td>
                </tr>
                <tr>
                  <td style="padding:4px;border:1px solid #d1d5db;font-size:9px;text-align:center">${term?.start_date ? new Date(term.start_date).toLocaleDateString('en-GB') : '—'}</td>
                  <td style="padding:4px;border:1px solid #d1d5db;font-size:9px;text-align:center">${term?.end_date ? new Date(term.end_date).toLocaleDateString('en-GB') : '—'}</td>
                  <td style="padding:4px;border:1px solid #d1d5db;font-size:9px;text-align:center">${term?.next_term_begins ? new Date(term.next_term_begins).toLocaleDateString('en-GB') : '—'}</td>
                </tr>
              </table>
            </td>

            <!-- Summary -->
            <td style="width:25%;vertical-align:top;padding:0">
              <table style="width:100%;border-collapse:collapse">
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">TOTAL SCORE OBTAINABLE</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:9px;text-align:center;font-weight:700">${totalObtainable}</td>
                </tr>
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">TOTAL SCORE OBTAINED</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:9px;text-align:center;font-weight:700;color:#1E3A8A">${totalObtained}</td>
                </tr>
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">AVERAGE PERCENTAGE</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:9px;text-align:center;font-weight:700">${average}</td>
                </tr>
                ${positionHTML}
                <tr>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;font-weight:600">PROMOTION</td>
                  <td style="padding:2px 4px;border:1px solid #d1d5db;font-size:8px;text-align:center;font-weight:700;color:${reportCard?.promotion_status === 'Demoted' ? '#ef4444' : '#16a34a'}">${reportCard?.promotion_status || 'Promoted'}</td>
                </tr>
              </table>
            </td>
          </tr>
        </table>

        <!-- ACADEMIC PERFORMANCE -->
        <div style="font-size:9px;font-weight:700;text-align:center;background:#e5e7eb;padding:3px;border:1px solid #d1d5db;margin-bottom:0">
          ACADEMIC PERFORMANCE
        </div>
        <table style="width:100%;margin-bottom:4px">
          <thead>
            <tr style="background:#1E3A8A;color:white">
              <th style="padding:3px 6px;border:1px solid #6b7280;font-size:9px;text-align:left;width:30%">SUBJECT</th>
              <th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;text-align:center">CA<br>${scoreConfig.max_ca1}</th>
              <th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;text-align:center">CA<br>${scoreConfig.max_ca2}</th>
              <th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;text-align:center">EXAM<br>${scoreConfig.max_exam}</th>
              <th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;text-align:center">TOTAL<br>SCORE<br>100</th>
              <th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;text-align:center">CLASS<br>AVERAGE</th>
              <th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;text-align:center">HIGHEST<br>IN CLASS</th>
              <th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;text-align:center">LOWEST<br>IN CLASS</th>
              ${subjectPosHeader}
              ${gradeHeader}
              <th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;text-align:center">REMARKS</th>
              <th style="padding:3px 4px;border:1px solid #6b7280;font-size:8px;text-align:center">SIGN.</th>
            </tr>
          </thead>
          <tbody>${gradesRows}</tbody>
        </table>

        <!-- KEYS TO RATING -->
        <div style="font-size:8px;border:1px solid #d1d5db;padding:3px 6px;margin-bottom:4px">
          <b>KEYS TO RATING: </b>${gradeKey}
        </div>

        <!-- AFFECTIVE & PSYCHOMOTOR -->
        ${showAffective || showPsychomotor ? `
        <table style="width:100%;margin-bottom:4px">
          <tr>
            ${showAffective ? `
            <td style="width:${showPsychomotor ? '50%' : '100%'};vertical-align:top;padding-right:${showPsychomotor ? '4px' : '0'}">
              <table style="width:100%;border-collapse:collapse">
                <tr>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 4px;border:1px solid #d1d5db;text-align:center">AFFECTIVE TRAITS</td>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 0;border:1px solid #d1d5db;text-align:center">1</td>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 0;border:1px solid #d1d5db;text-align:center">2</td>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 0;border:1px solid #d1d5db;text-align:center">3</td>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 0;border:1px solid #d1d5db;text-align:center">4</td>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 0;border:1px solid #d1d5db;text-align:center">5</td>
                </tr>
                ${affectiveRows}
              </table>
            </td>
            ` : ''}

            ${showPsychomotor ? `
            <td style="width:${showAffective ? '50%' : '100%'};vertical-align:top">
              <table style="width:100%;border-collapse:collapse">
                <tr>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 4px;border:1px solid #d1d5db;text-align:center">PSYCHOMOTOR SKILLS</td>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 0;border:1px solid #d1d5db;text-align:center">1</td>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 0;border:1px solid #d1d5db;text-align:center">2</td>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 0;border:1px solid #d1d5db;text-align:center">3</td>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 0;border:1px solid #d1d5db;text-align:center">4</td>
                  <td style="background:#e5e7eb;font-weight:700;font-size:8px;padding:2px 0;border:1px solid #d1d5db;text-align:center">5</td>
                </tr>
                ${psychomotorRows}
                <tr>
                  <td colspan="6" style="padding:2px 4px;border:1px solid #d1d5db">
                    <div style="font-size:8px;font-weight:700;margin-bottom:2px">KEYS TO RATING</div>
                    <div style="font-size:8px">1 - Very Poor &nbsp; 2 - Poor &nbsp; 3 - Fair</div>
                    <div style="font-size:8px">4 - Good &nbsp; 5 - Excellent</div>
                  </td>
                </tr>
              </table>
            </td>
            ` : ''}
          </tr>
        </table>
        ` : ''}

        <!-- COMMENTS -->
        <table style="width:100%;border-collapse:collapse;margin-top:4px">
          <tr>
            <td style="padding:4px 6px;border:1px solid #d1d5db;font-size:9px">
              <b>Class Teacher's Comments:</b> ${reportCard?.teacher_remark || '________________________________________________'}
              &nbsp;&nbsp;&nbsp; <b>Sign.:</b> _____________________
              &nbsp;&nbsp;&nbsp; <b>Date:</b> ${new Date().toLocaleDateString('en-GB')}
            </td>
          </tr>
          <tr>
            <td style="padding:4px 6px;border:1px solid #d1d5db;font-size:9px">
              <b>HeadTeacher's Comments:</b> ${reportCard?.head_remark || '________________________________________________'}
              &nbsp;&nbsp;&nbsp; <b>Sign.:</b> _____________________
              &nbsp;&nbsp;&nbsp; <b>Date:</b> ${new Date().toLocaleDateString('en-GB')}
            </td>
          </tr>
        </table>

        <!-- PARENT SIGNATURE & SCHOOL STAMP -->
        <table style="width:100%;border-collapse:collapse;margin-top:6px">
          <tr>
            <td style="width:60%;padding:6px;border:1px solid #d1d5db;font-size:9px;vertical-align:bottom;height:70px">
              <b>Parent/Guardian's Signature:</b> ________________________ &nbsp;&nbsp; <b>Date:</b> ______________
            </td>
            <td style="width:40%;padding:6px;border:1px solid #d1d5db;font-size:8px;text-align:center;vertical-align:bottom;height:70px;color:#6b7280">
              School Stamp
            </td>
          </tr>
        </table>

      </body>
      </html>
    `
  }

  const handlePrint = () => {
    const html = buildPrintHTML()
    const printWindow = window.open('', '_blank', 'width=850,height=1100')
    printWindow.document.write(html)
    printWindow.document.close()
    printWindow.focus()
    setTimeout(() => {
      printWindow.print()
    }, 500)
  }

  if (studentIds) return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl p-8 w-full max-w-md text-center">
        <h2 className="text-lg font-bold text-primary mb-1">Print report cards</h2>
        <p className="text-sm text-gray-500 mb-5">{batchTitle}</p>
        {batchError ? (
          <p className="text-sm text-red-600 mb-4">{batchError}</p>
        ) : batchSheets.length === 0 ? (
          <>
            <div className="w-full bg-gray-100 rounded-full h-2 mb-2">
              <div
                className="bg-primary h-2 rounded-full transition-all"
                style={{ width: `${batchProgress.total ? (batchProgress.done / batchProgress.total) * 100 : 0}%` }}
              />
            </div>
            <p className="text-xs text-gray-400">
              Preparing {batchProgress.done} of {batchProgress.total}...
            </p>
          </>
        ) : (
          <>
            <p className="text-sm text-green-600 mb-4">
              {batchSheets.length} report card{batchSheets.length === 1 ? '' : 's'} ready.
            </p>
            {canAutoTraits && (
              <div className="mb-4 text-left bg-gray-50 border border-gray-200 rounded-xl px-4 py-3">
                <label className="flex items-start gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={autoTraitsOn}
                    onChange={(e) => setAutoTraitsOn(e.target.checked)}
                  />
                  <span>
                    Fill the affective and psychomotor ratings automatically
                    <span className="block text-xs text-gray-400">
                      Each student gets a random rating of 3, 4 or 5 on every trait. It is used for this printing only and is not saved.
                    </span>
                  </span>
                </label>
                {autoTraitsOn && (
                  <button
                    type="button"
                    onClick={() => setTraitSeed(s => s + 1)}
                    className="mt-2 text-xs text-primary hover:underline"
                  >
                    Shuffle again
                  </button>
                )}
              </div>
            )}
            {canAutoComments && (
              <div className="mb-4 text-left bg-gray-50 border border-gray-200 rounded-xl px-4 py-3">
                <label className="flex items-start gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={autoCommentsOn}
                    onChange={(e) => setAutoCommentsOn(e.target.checked)}
                  />
                  <span>
                    Fill the class teacher's and head's comments automatically
                    <span className="block text-xs text-gray-400">
                      Each comment is chosen from the student's average, using your remark ranges. It replaces the saved comments on this printing only and is not saved.
                    </span>
                  </span>
                </label>
              </div>
            )}
            <button
              onClick={handlePrintBatch}
              className="bg-primary hover:bg-primary-light text-white font-semibold px-6 py-2.5 rounded-lg transition"
            >
              Print all (one per page)
            </button>
            <p className="text-xs text-gray-400 mt-3">
              In the print window, choose "Save as PDF" to keep them as one file.
            </p>
          </>
        )}
        <button onClick={onClose} className="mt-5 text-sm text-gray-500 underline">Close</button>
      </div>
    </div>
  )

  if (loading) return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center">
      <div className="bg-white rounded-2xl p-8">
        <p className="text-gray-400 animate-pulse">Loading report card...</p>
      </div>
    </div>
  )

  if (!data) return null

  const {
    student, grades, attendance, reportCard,
    totalObtainable, totalObtained, average,
    overallGrade, overallPosition, totalStudents,
    subjectPositions, subjectAverages,
    qualityData, term, scoreConfig, gradeScale,
    traits, usePosition, useGrade, showSubjectPosition,
    showAffective, showPsychomotor,
  } = data

  const affectiveTraits = traits.filter(t => t.category === 'affective')
  const psychomotorSkills = traits.filter(t => t.category === 'psychomotor')
  const section = student?.classes?.section

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center px-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-4xl max-h-[95vh] flex flex-col">

        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 shrink-0">
          <h2 className="text-sm font-bold text-gray-700">
            Report Card — {student?.first_name} {student?.last_name}
          </h2>
          <div className="flex items-center gap-2">
            {canAutoTraits && (
              <label
                className="flex items-center gap-1.5 text-xs text-gray-600 mr-2"
                title="Each trait gets a random rating of 3, 4 or 5 on this printing only"
              >
                <input
                  type="checkbox"
                  checked={autoTraitsOn}
                  onChange={(e) => setAutoTraitsOn(e.target.checked)}
                />
                Auto ratings (3 to 5)
              </label>
            )}
            {canAutoTraits && autoTraitsOn && (
              <button
                type="button"
                onClick={() => setTraitSeed(s => s + 1)}
                className="text-xs text-primary hover:underline mr-2"
              >
                Shuffle
              </button>
            )}
            {canAutoComments && (
              <label
                className="flex items-center gap-1.5 text-xs text-gray-600 mr-2"
                title="Class teacher's and head's comments are chosen from the student's average on this printing only"
              >
                <input
                  type="checkbox"
                  checked={autoCommentsOn}
                  onChange={(e) => setAutoCommentsOn(e.target.checked)}
                />
                Auto comments
              </label>
            )}
            <button
              onClick={handlePrint}
              className="flex items-center gap-2 bg-primary text-white text-xs font-semibold px-4 py-2 rounded-lg hover:bg-primary-light transition"
            >
              🖨️Print / Download PDF
            </button>
            {onClose && (
              <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 transition text-gray-500">
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Preview */}
        <div className="overflow-y-auto flex-1 p-6">
          <div className="bg-gray-100 rounded-xl p-4 text-center text-gray-500 text-sm">
            <p className="font-medium">📄 Report Card Preview</p>
            <p className="text-xs mt-1 text-gray-400">
              Click <strong>Print / Download PDF</strong> to see and print the full formatted report card.
              The print version matches the sample format exactly.
            </p>
          </div>

          {/* Quick summary preview */}
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-gray-100 p-4 text-center">
              <p className="text-xs text-gray-400">Student</p>
              <p className="text-sm font-bold text-gray-800 mt-1">
                {student?.first_name} {student?.last_name}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-gray-100 p-4 text-center">
              <p className="text-xs text-gray-400">Average</p>
              <p className={`text-2xl font-bold mt-1 ${
                Number(average) >= 70 ? 'text-green-600' :
                Number(average) >= 50 ? 'text-amber-500' : 'text-red-500'
              }`}>{average}%</p>
            </div>
            <div className="bg-white rounded-xl border border-gray-100 p-4 text-center">
              <p className="text-xs text-gray-400">
                {usePosition ? 'Position' : 'Grade'}
              </p>
              <p className="text-2xl font-bold text-primary mt-1">
                {usePosition
                  ? ordinal(overallPosition)
                  : overallGrade?.grade || '—'
                }
              </p>
            </div>
            <div className="bg-white rounded-xl border border-gray-100 p-4 text-center">
              <p className="text-xs text-gray-400">Total Score</p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {totalObtained}/{totalObtainable}
              </p>
            </div>
          </div>

          {/* Grades preview table */}
          <div className="mt-4 bg-white rounded-xl border border-gray-100 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-primary text-white">
                    <th className="text-left px-3 py-2">Subject</th>
                    <th className="text-center px-2 py-2">CA{scoreConfig.max_ca1}</th>
                    <th className="text-center px-2 py-2">CA{scoreConfig.max_ca2}</th>
                    <th className="text-center px-2 py-2">Exam</th>
                    <th className="text-center px-2 py-2">Total</th>
                    <th className="text-center px-2 py-2">Avg</th>
                    {showSubjectPosition && <th className="text-center px-2 py-2">Pos.</th>}
                    {useGrade && <th className="text-center px-2 py-2">Grade</th>}
                    <th className="text-center px-2 py-2">Remark</th>
                  </tr>
                </thead>
                <tbody>
                  {grades.map((grade, i) => (
                    <tr key={grade.id} className={i % 2 === 0 ? 'bg-white' : 'bg-gray-50'}>
                      <td className="px-3 py-1.5 font-medium text-gray-800">{grade.subjects?.name}</td>
                      <td className="px-2 py-1.5 text-center">{grade.ca1 ?? 0}</td>
                      <td className="px-2 py-1.5 text-center">{grade.ca2 ?? 0}</td>
                      <td className="px-2 py-1.5 text-center">{grade.exam_score ?? 0}</td>
                      <td className="px-2 py-1.5 text-center font-bold text-primary">{grade.total ?? 0}</td>
                      <td className="px-2 py-1.5 text-center">{subjectAverages[grade.subject_id] ?? 0}</td>
                      {showSubjectPosition && (
                        <td className="px-2 py-1.5 text-center text-xs">
                          {ordinal(subjectPositions[grade.subject_id] || 1)}
                        </td>
                      )}
                      {useGrade && (
                        <td className="px-2 py-1.5 text-center font-bold">
                          <span className={
                            grade.grade === 'A' ? 'text-green-600' :
                            grade.grade === 'B' ? 'text-blue-600' :
                            grade.grade === 'C' ? 'text-amber-600' : 'text-red-500'
                          }>{grade.grade ?? '—'}</span>
                        </td>
                      )}
                      <td className="px-2 py-1.5 text-center text-gray-500">{grade.remark ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ReportCardView