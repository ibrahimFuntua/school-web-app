import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCircle, AlertCircle } from 'lucide-react'
import AdminLayout from '../../../components/layout/AdminLayout'
import { supabase } from '../../../lib/supabase'
import { useAuthStore } from '../../../store/authStore'
import { useSections } from '../../../hooks/useSections'
import { loadClassCoverage, loadTeachersForSection } from '../../../lib/classCoverage'

// Every class (and arm) with its teacher, so you can see which ones still need one and fix it here.
const ClassTeachers = () => {
  const navigate = useNavigate()
  const { schoolId } = useAuthStore()
  const { sectionNames, restricted, loading: sectionsLoading } = useSections()

  const [units, setUnits] = useState([])
  const [allSections, setAllSections] = useState([])
  const [loading, setLoading] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const [teachersBySection, setTeachersBySection] = useState({})
  const [picked, setPicked] = useState({})
  const [savingKey, setSavingKey] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async () => {
    if (!schoolId || sectionsLoading) return
    setLoading(true)
    try {
      const result = await loadClassCoverage({ schoolId, sectionNames: restricted ? sectionNames : null })
      setUnits(result.units)
      setAllSections(result.allSections)

      // Teachers each section could use, loaded once per section that needs a class teacher
      const needed = [...new Set(result.units.filter(u => u.issues.length > 0).map(u => u.section))]
      const entries = await Promise.all(needed.map(async name =>
        [name, await loadTeachersForSection({ schoolId, sectionName: name, allSections: result.allSections })]))
      setTeachersBySection(Object.fromEntries(entries))
    } catch (err) {
      console.error('Class teachers load error:', err)
      setError('Could not load the classes. Please refresh and try again.')
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [schoolId, sectionsLoading, restricted, sectionNames.join('|')])

  const needing = units.filter(u => u.issues.length > 0)
  const shown = showAll ? units : needing

  const assign = async (unit) => {
    const staffId = picked[unit.key]
    if (!staffId) return
    setSavingKey(unit.key)
    setError('')
    setNotice('')
    // Same row the staff profile saves. In a "by subject" section it means Form Master / Mistress.
    const { error: insertError } = await supabase.from('teacher_classes').insert([{
      staff_id: staffId,
      class_id: unit.classId,
      arm_id: unit.armId || null,
      is_class_teacher: unit.mode === 'by_subject',
    }])
    setSavingKey('')
    if (insertError) {
      setError('Could not assign the teacher. Please try again.')
      return
    }
    const teacher = (teachersBySection[unit.section] || []).find(t => t.id === staffId)
    setNotice(`${teacher ? teacher.first_name + ' ' + teacher.last_name : 'The teacher'} is now assigned to ${unit.className}${unit.armName ? ' ' + unit.armName : ''}.`)
    await load()
  }

  return (
    <AdminLayout>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-primary">Class Teachers</h1>
          <p className="text-gray-500 text-sm mt-1">
            Every class and who teaches it. Classes that still need a teacher are shown first.
          </p>
        </div>
        <button
          onClick={() => navigate('/admin/dashboard')}
          className="px-5 py-2.5 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50 transition"
        >
          Back to dashboard
        </button>
      </div>

      {error && <div className="mb-5 bg-red-50 border border-red-200 text-red-600 text-sm rounded-lg px-4 py-3 max-w-5xl">{error}</div>}
      {notice && <div className="mb-5 bg-green-50 border border-green-200 text-green-700 text-sm rounded-lg px-4 py-3 max-w-5xl">{notice}</div>}

      {loading ? (
        <p className="text-gray-400 animate-pulse">Loading classes...</p>
      ) : (
        <div className="max-w-5xl">
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <button
              onClick={() => setShowAll(false)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition ${!showAll ? 'bg-primary text-white' : 'border border-gray-300 text-gray-600 hover:bg-gray-50'}`}
            >
              Needs a teacher ({needing.length})
            </button>
            <button
              onClick={() => setShowAll(true)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition ${showAll ? 'bg-primary text-white' : 'border border-gray-300 text-gray-600 hover:bg-gray-50'}`}
            >
              All classes ({units.length})
            </button>
          </div>

          {shown.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-12 text-center">
              <CheckCircle size={28} className="text-green-500 mx-auto mb-2" />
              <p className="text-gray-600 font-medium">Every class has a teacher.</p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                    <th className="text-left px-6 py-3">Class</th>
                    <th className="text-left px-6 py-3">Section</th>
                    <th className="text-left px-6 py-3">Teacher</th>
                    <th className="text-left px-6 py-3">Assign</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {shown.map(u => {
                    const needsClassTeacher = u.issues.some(i => i.type === 'class_teacher' || i.type === 'form_master')
                    const teachers = teachersBySection[u.section] || []
                    return (
                      <tr key={u.key} className={u.issues.length > 0 ? 'bg-amber-50/40' : ''}>
                        <td className="px-6 py-4 font-medium text-gray-800">
                          {u.className}{u.armName ? ' ' + u.armName : ''}
                        </td>
                        <td className="px-6 py-4 text-gray-600">{u.section}</td>
                        <td className="px-6 py-4">
                          {u.mode === 'by_subject' ? (
                            <div>
                              <p className="text-gray-700">
                                {u.formMasterNames.length > 0 ? `Form Master: ${u.formMasterNames.join(', ')}` : <span className="text-amber-700">No Form Master / Mistress</span>}
                              </p>
                              <p className="text-xs text-gray-400 mt-0.5">
                                {u.subjectCount > 0 ? `${u.subjectCount} subject${u.subjectCount !== 1 ? 's' : ''} have a teacher` : <span className="text-amber-700">No subject teachers yet</span>}
                              </p>
                            </div>
                          ) : u.teacherNames.length > 0 ? (
                            <span className="text-gray-700">{u.teacherNames.join(', ')}</span>
                          ) : (
                            <span className="flex items-center gap-1 text-amber-700"><AlertCircle size={14} /> No class teacher</span>
                          )}
                        </td>
                        <td className="px-6 py-4">
                          {needsClassTeacher ? (
                            teachers.length > 0 ? (
                              <div className="flex items-center gap-2">
                                <select
                                  value={picked[u.key] || ''}
                                  onChange={(e) => setPicked(p => ({ ...p, [u.key]: e.target.value }))}
                                  className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary"
                                >
                                  <option value="">Choose a teacher</option>
                                  {teachers.map(t => <option key={t.id} value={t.id}>{t.first_name} {t.last_name}</option>)}
                                </select>
                                <button
                                  onClick={() => assign(u)}
                                  disabled={!picked[u.key] || savingKey === u.key}
                                  className="bg-primary hover:bg-primary-light text-white text-sm font-semibold px-4 py-2 rounded-lg transition disabled:opacity-50"
                                >
                                  {savingKey === u.key ? 'Saving...' : 'Assign'}
                                </button>
                              </div>
                            ) : (
                              <button onClick={() => navigate('/admin/staff')} className="text-sm text-primary hover:underline">
                                No teacher in this section yet. Go to Staff
                              </button>
                            )
                          ) : u.issues.some(i => i.type === 'subject_teachers') ? (
                            <button onClick={() => navigate('/admin/staff')} className="text-sm text-primary hover:underline">
                              Assign subjects from a teacher's profile
                            </button>
                          ) : (
                            <span className="text-xs text-gray-300">Done</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </AdminLayout>
  )
}

export default ClassTeachers