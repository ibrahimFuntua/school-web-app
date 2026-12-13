import { useEffect, useMemo, useState } from 'react'
import { Printer } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuthStore } from '../../store/authStore'
import { useTermStore } from '../../store/termStore'
import { useSections } from '../../hooks/useSections'
import { useDepartmentConfig } from '../../hooks/useDepartmentConfig'
import { loadTeacherClasses, classModeOf } from '../../lib/teacherAssignments'
import { loadSheetData, buildSheets, buildScoreSheetsHtml } from '../../lib/scoreSheets'

const inputClass =
  'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white'

// Printable score sheets: teachers write CA1, CA2 and Exam scores by hand, then the marks are typed in
// from the sheet in the same order as the Enter Grades screen.
// mode "admin": Admin, Head Teacher or Principal (their own sections).
// mode "teacher": a teacher, for the classes and subjects they handle.
const ScoreSheetsView = ({ mode }) => {
  const { schoolId, user, schoolName, schoolLogo } = useAuthStore()
  const { currentSession, currentTerm } = useTermStore()
  const { allSections, sectionNames, restricted, loading: sectionsLoading } = useSections()
  const { departmentSectionName, departmentMode } = useDepartmentConfig()

  const [options, setOptions] = useState([])
  const [loadedOptions, setLoadedOptions] = useState(false)
  const [selectedKey, setSelectedKey] = useState('')
  const [teacherName, setTeacherName] = useState('')
  const [scoreConfig, setScoreConfig] = useState({ max_ca1: 20, max_ca2: 20, max_exam: 60 })

  const [data, setData] = useState(null)
  const [loadingData, setLoadingData] = useState(false)
  const [layout, setLayout] = useState('subject')
  const [subjectIds, setSubjectIds] = useState([])
  const [subjectsPerPage, setSubjectsPerPage] = useState(7)
  const [extraRows, setExtraRows] = useState(0)
  const [error, setError] = useState('')

  // The classes this person can print sheets for
  useEffect(() => {
    const loadOptions = async () => {
      if (!schoolId || sectionsLoading) return

      if (mode === 'teacher') {
        const { data: me } = await supabase
          .from('staff').select('id, first_name, last_name').eq('auth_user_id', user.id).maybeSingle()
        if (!me) { setOptions([]); setLoadedOptions(true); return }
        setTeacherName(`${me.first_name} ${me.last_name}`)
        const { gradeClasses } = await loadTeacherClasses(me.id)
        setOptions(gradeClasses.filter(c => c.classes).map(c => ({
          key: `${c.class_id}_${c.arm_id || ''}_${c.viaSubject ? 's' : 'w'}`,
          classId: c.class_id,
          armId: c.arm_id || null,
          armDepartmentId: c.arms?.department_id || null,
          section: c.classes.section,
          className: c.classes.name,
          armName: c.arms?.name || '',
          viaSubject: !!c.viaSubject,
          subjectIds: c.subjectIds || [],
          label: `${c.classes.name}${c.arms ? ' ' + c.arms.name : ''}${c.viaSubject ? ' (my subjects)' : ''}`,
        })))
      } else {
        let query = supabase
          .from('classes')
          .select('id, name, section, has_arms, arms(id, name, is_active, department_id)')
          .eq('school_id', schoolId)
          .eq('is_active', true)
          .order('section').order('name')
        if (restricted) query = query.in('section', sectionNames.length > 0 ? sectionNames : ['__none__'])
        const { data: rows } = await query
        const list = []
        ;(rows || []).forEach(c => {
          const activeArms = (c.arms || []).filter(a => a.is_active)
          if (c.has_arms && activeArms.length > 0) {
            activeArms.forEach(a => list.push({
              key: `${c.id}_${a.id}`, classId: c.id, armId: a.id, armDepartmentId: a.department_id || null,
              section: c.section, className: c.name, armName: a.name, viaSubject: false, subjectIds: [],
              label: `${c.name} ${a.name}`,
            }))
          } else {
            list.push({
              key: `${c.id}_`, classId: c.id, armId: null, armDepartmentId: null,
              section: c.section, className: c.name, armName: '', viaSubject: false, subjectIds: [],
              label: c.name,
            })
          }
        })
        setOptions(list)
      }
      setLoadedOptions(true)
    }
    loadOptions()
  }, [schoolId, sectionsLoading, mode, restricted, sectionNames.join('|')])

  // Maximum scores for the column headings
  useEffect(() => {
    const loadConfig = async () => {
      if (!schoolId) return
      const { data: school } = await supabase.from('schools').select('score_config').eq('id', schoolId).single()
      if (school?.score_config) setScoreConfig(school.score_config)
    }
    loadConfig()
  }, [schoolId])

  const option = options.find(o => o.key === selectedKey) || null

  // Load the subjects and students of the chosen class
  useEffect(() => {
    const load = async () => {
      if (!option) { setData(null); return }
      setLoadingData(true)
      setError('')
      try {
        const loaded = await loadSheetData({ schoolId, option, departmentSectionName, departmentMode })
        setData(loaded)
        setSubjectIds(loaded.subjects.map(s => s.id))
        // Subject teachers' sections print one subject per sheet; class-teacher sections print every subject on one sheet
        const sectionMode = classModeOf({ section: option.section }, allSections)
        setLayout(sectionMode === 'by_subject' ? 'subject' : 'grid')
      } catch (err) {
        console.error('Score sheet load error:', err)
        setError('Could not load this class. Please check your connection and try again.')
        setData(null)
      }
      setLoadingData(false)
    }
    load()
  }, [selectedKey, schoolId, departmentSectionName, departmentMode, allSections.length])

  const sheets = useMemo(() => {
    if (!data || !option) return []
    return buildSheets({
      data,
      layout,
      subjectIds,
      subjectsPerPage,
      ctx: {
        section: option.section,
        departmentSectionName,
        departmentMode,
        armDepartments: data.armDepartments,
      },
      className: option.className,
      armName: option.armName,
    })
  }, [data, layout, subjectIds, subjectsPerPage, departmentSectionName, departmentMode, selectedKey])

  const htmlArgs = {
    school: { name: schoolName || '', logoUrl: schoolLogo || '' },
    session: currentSession?.name || '',
    term: currentTerm?.name || '',
    scoreConfig,
    layout,
    sheets,
    extraRows,
    teacherName: mode === 'teacher' ? teacherName : '',
  }
  const previewHtml = useMemo(
    () => buildScoreSheetsHtml({ ...htmlArgs, autoPrint: false }),
    [sheets, layout, extraRows, scoreConfig, schoolName, schoolLogo, currentSession?.id, currentTerm?.id, teacherName]
  )

  const handlePrint = () => {
    const w = window.open('', '_blank', 'width=1000,height=800')
    if (!w) {
      setError('Your browser blocked the print window. Please allow pop-ups for this site and try again.')
      return
    }
    w.document.write(buildScoreSheetsHtml({ ...htmlArgs, autoPrint: true }))
    w.document.close()
  }

  const toggleSubject = (id) =>
    setSubjectIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))

  const studentCount = data?.students.length || 0

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-primary">Score Sheets</h1>
        <p className="text-gray-500 text-sm mt-1">
          Print sheets for teachers to write CA 1, CA 2 and Exam scores on. The names come in the same order
          as the Enter Grades screen, so typing the marks in is easy.
        </p>
      </div>

      {error && (
        <div className="mb-5 bg-red-50 border border-red-200 text-red-600 text-sm rounded-lg px-4 py-3 max-w-4xl">
          {error}
        </div>
      )}

      {loadedOptions && options.length === 0 && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-10 text-center text-gray-400 max-w-4xl">
          {mode === 'teacher'
            ? 'You have no classes or subjects assigned yet. Please ask the Admin.'
            : 'There are no classes to print yet.'}
        </div>
      )}

      {options.length > 0 && (
        <div className="max-w-5xl space-y-6">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Class *</label>
                <select value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)} className={inputClass}>
                  <option value="">Select a class</option>
                  {options.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Layout</label>
                <select value={layout} onChange={(e) => setLayout(e.target.value)} className={inputClass} disabled={!data}>
                  <option value="subject">One subject per sheet</option>
                  <option value="grid">All subjects on one sheet</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Extra blank rows at the end</label>
                <select value={extraRows} onChange={(e) => setExtraRows(parseInt(e.target.value, 10))} className={inputClass} disabled={!data}>
                  {[0, 1, 2, 3, 5].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
              {layout === 'grid' && data && (
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Subjects on each page</label>
                  <select value={subjectsPerPage} onChange={(e) => setSubjectsPerPage(parseInt(e.target.value, 10))} className={inputClass}>
                    {[4, 5, 6, 7, 8, 9, 10].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              )}
            </div>

            {loadingData && <p className="text-gray-400 animate-pulse text-sm mt-4">Loading the class...</p>}

            {data && (
              <div className="mt-5">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-medium text-gray-500">
                    Subjects to print ({subjectIds.length} of {data.subjects.length})
                  </p>
                  <div className="flex gap-3 text-xs">
                    <button type="button" onClick={() => setSubjectIds(data.subjects.map(s => s.id))} className="text-primary hover:underline">All</button>
                    <button type="button" onClick={() => setSubjectIds([])} className="text-gray-500 hover:underline">None</button>
                  </div>
                </div>
                {data.subjects.length === 0 ? (
                  <p className="text-sm text-gray-400">No subjects are set up for this class yet.</p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1">
                    {data.subjects.map(s => (
                      <label key={s.id} className="flex items-center gap-2 text-sm text-gray-700">
                        <input type="checkbox" checked={subjectIds.includes(s.id)} onChange={() => toggleSubject(s.id)} />
                        {s.name}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {data && (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-gray-700">Preview</h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {studentCount} student{studentCount !== 1 ? 's' : ''} · {sheets.length} sheet{sheets.length !== 1 ? 's' : ''}
                    {layout === 'grid' ? ' (landscape)' : ' (portrait)'}
                  </p>
                </div>
                <button
                  onClick={handlePrint}
                  disabled={sheets.length === 0 || studentCount === 0}
                  className="flex items-center gap-2 bg-primary hover:bg-primary-light text-white font-semibold px-5 py-2.5 rounded-lg transition disabled:opacity-50 text-sm"
                >
                  <Printer size={16} />
                  Print
                </button>
              </div>
              {studentCount === 0 ? (
                <p className="px-6 py-10 text-center text-gray-400 text-sm">This class has no active students yet.</p>
              ) : sheets.length === 0 ? (
                <p className="px-6 py-10 text-center text-gray-400 text-sm">Tick at least one subject to preview and print.</p>
              ) : (
                <iframe title="Score sheet preview" srcDoc={previewHtml} className="w-full bg-gray-100" style={{ height: '70vh', border: 0 }} />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default ScoreSheetsView