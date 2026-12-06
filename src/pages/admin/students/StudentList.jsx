import { useEffect, useState } from 'react'
import AdminLayout from '../../../components/layout/AdminLayout'
import { supabase } from '../../../lib/supabase'
import { useAuthStore } from '../../../store/authStore'
import { PlusCircle, Search, Eye, ToggleLeft, ToggleRight, Upload } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useSections } from '../../../hooks/useSections'
import { fetchAllRows } from '../../../lib/feeUtils'
import { useDepartmentConfig } from '../../../hooks/useDepartmentConfig'
import { useTermStore } from '../../../store/termStore'

const WITHDRAW_REASONS = ['Relocated', 'Transferred to another school', 'School fees', 'Health', 'Other']

const StudentList = () => {
  const { schoolId } = useAuthStore()
  const { sectionNames, restricted, loading: sectionsLoading } = useSections()
  const navigate = useNavigate()
  const [students, setStudents] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterSection, setFilterSection] = useState('All')
  const [filterStatus, setFilterStatus] = useState('Active')
  const [activeCount, setActiveCount] = useState(0)
  const [loadError, setLoadError] = useState('')
  const [withdrawTarget, setWithdrawTarget] = useState(null)
  const [withdrawReason, setWithdrawReason] = useState('')
  const [withdrawDate, setWithdrawDate] = useState('')
  const [withdrawing, setWithdrawing] = useState(false)

  // Moving several students to another class
  const { currentTerm } = useTermStore()
  const { departmentSectionName, departmentMode, departments } = useDepartmentConfig()
  const [classes, setClasses] = useState([])
  const [filterClass, setFilterClass] = useState('All')
  const [selected, setSelected] = useState({})
  const [moveOpen, setMoveOpen] = useState(false)
  const [targetClassId, setTargetClassId] = useState('')
  const [targetArmId, setTargetArmId] = useState('')
  const [targetDepartmentId, setTargetDepartmentId] = useState('')
  const [moveTerm, setMoveTerm] = useState(true)
  const [moving, setMoving] = useState(false)
  const [notice, setNotice] = useState('')

  // A Head Teacher / Principal only sees students of the sections they manage
  const scopeToMySections = (query) =>
    restricted ? query.in('section', sectionNames.length > 0 ? sectionNames : ['__none__']) : query

  const fetchStudents = async () => {
    setLoading(true)
    setLoadError('')
    try {
      // Only the columns the list shows, and only the status being viewed.
      // fetchAllRows pages through the results, so nobody is lost past 1000 rows.
      const rows = await fetchAllRows(() => {
        let q = supabase
          .from('students')
          .select('id, first_name, middle_name, last_name, admission_number, section, gender, status, classes(name), arms(name)')
          .eq('school_id', schoolId)
          .order('first_name')
          .order('id')
        if (filterStatus !== 'All') q = q.eq('status', filterStatus)
        return scopeToMySections(q)
      })
      setStudents(rows)

      const { count } = await scopeToMySections(
        supabase
          .from('students')
          .select('id', { count: 'exact', head: true })
          .eq('school_id', schoolId)
          .eq('status', 'Active')
      )
      setActiveCount(count || 0)
    } catch (err) {
      console.error('Load students error:', err)
      setLoadError('Could not load the students. Please refresh and try again.')
    }
    setLoading(false)
  }

  useEffect(() => {
    if (schoolId && !sectionsLoading) fetchStudents()
  }, [schoolId, sectionsLoading, filterStatus])

  // Classes students can be moved into (a Head Teacher / Principal only sees their own sections)
  useEffect(() => {
    const loadClasses = async () => {
      if (!schoolId || sectionsLoading) return
      let q = supabase
        .from('classes')
        .select('*, arms(*)')
        .eq('school_id', schoolId)
        .eq('is_active', true)
        .order('name')
      if (restricted) q = q.in('section', sectionNames.length > 0 ? sectionNames : ['__none__'])
      const { data } = await q
      setClasses(data || [])
    }
    loadClasses()
  }, [schoolId, sectionsLoading, restricted, sectionNames.join('|')])

  const todayIso = () => new Date().toISOString().split('T')[0]

  const confirmWithdraw = async () => {
    if (!withdrawTarget) return
    setWithdrawing(true)
    const { error } = await supabase
      .from('students')
      .update({
        status: 'Withdrawn',
        withdrawn_on: withdrawDate || todayIso(),
        withdrawal_reason: withdrawReason || null,
      })
      .eq('id', withdrawTarget.id)
    setWithdrawing(false)
    if (error) {
      setLoadError('Could not withdraw this student. Please try again.')
      setWithdrawTarget(null)
      return
    }
    setWithdrawTarget(null)
    await fetchStudents()
  }

  const handleToggleStatus = async (student) => {
    // Withdrawing asks for a reason and date first
    if (student.status === 'Active') {
      setWithdrawTarget(student)
      setWithdrawReason('')
      setWithdrawDate(todayIso())
      return
    }
    // Bringing a student back clears the withdrawal details
    const { error } = await supabase
      .from('students')
      .update({ status: 'Active', withdrawn_on: null, withdrawal_reason: null })
      .eq('id', student.id)
    if (error) setLoadError('Could not reactivate this student. Please try again.')
    await fetchStudents()
  }

  const classOptions = [...new Set(students.map(s => s.classes?.name).filter(Boolean))].sort()

  const filtered = students.filter(s => {
    const fullName = `${s.first_name} ${s.last_name}`.toLowerCase()
    const matchSearch =
      fullName.includes(search.toLowerCase()) ||
      s.admission_number?.toLowerCase().includes(search.toLowerCase())
    const matchSection = filterSection === 'All' || s.section === filterSection
    const matchStatus = filterStatus === 'All' || s.status === filterStatus
    const matchClass = filterClass === 'All' || s.classes?.name === filterClass
    return matchSearch && matchSection && matchStatus && matchClass
  })

  const selectedIds = Object.keys(selected).filter(id => selected[id])
  const allShownSelected = filtered.length > 0 && filtered.every(s => selected[s.id])
  const toggleOne = (id) => setSelected(prev => ({ ...prev, [id]: !prev[id] }))
  const toggleAllShown = () => {
    setSelected(prev => {
      const next = { ...prev }
      filtered.forEach(s => { next[s.id] = !allShownSelected })
      return next
    })
  }

  const targetClass = classes.find(c => c.id === targetClassId) || null
  const targetArms = (targetClass?.arms || []).filter(a => a.is_active)
  const needsDepartment =
    departmentMode === 'by_student' && !!targetClass && targetClass.section === departmentSectionName
  const moveReady =
    !!targetClass && (targetArms.length === 0 || !!targetArmId) && (!needsDepartment || !!targetDepartmentId)

  const openMove = () => {
    setTargetClassId('')
    setTargetArmId('')
    setTargetDepartmentId('')
    setMoveTerm(true)
    setNotice('')
    setMoveOpen(true)
  }

  const confirmMove = async () => {
    if (!moveReady) return
    setMoving(true)
    const { data, error } = await supabase.rpc('move_students_to_class', {
      p_student_ids: selectedIds,
      p_class_id: targetClass.id,
      p_arm_id: targetArmId || null,
      p_department_id: needsDepartment ? (targetDepartmentId || null) : null,
      p_term_id: moveTerm && currentTerm ? currentTerm.id : null,
    })
    setMoving(false)
    setMoveOpen(false)
    if (error) {
      setLoadError(error.message || 'Could not move the students. Please try again.')
      return
    }
    const armName = targetArms.find(a => a.id === targetArmId)?.name
    setSelected({})
    setNotice(`${data} student${data !== 1 ? 's' : ''} moved to ${targetClass.name}${armName ? ' ' + armName : ''}.`)
    await fetchStudents()
  }

  if (loading) return (
    <AdminLayout>
      <p className="text-gray-400 animate-pulse">Loading students...</p>
    </AdminLayout>
  )

  return (
    <AdminLayout>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-primary">Students</h1>
          <p className="text-gray-500 text-sm mt-1">
            {activeCount} active student{activeCount !== 1 ? 's' : ''} enrolled
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/admin/students/import')}
            className="flex items-center gap-2 border border-gray-300 text-gray-700 hover:bg-gray-50 font-semibold px-5 py-2.5 rounded-lg transition"
          >
            <Upload size={16} />
            Import from Excel
          </button>
          <button
            onClick={() => navigate('/admin/students/enroll')}
            className="flex items-center gap-2 bg-primary hover:bg-primary-light text-white font-semibold px-5 py-2.5 rounded-lg transition"
          >
            <PlusCircle size={16} />
            Enroll Student
          </button>
        </div>
      </div>

      {notice && (
        <div className="mb-5 bg-green-50 border border-green-200 text-green-700 text-sm rounded-lg px-4 py-3">
          {notice}
        </div>
      )}

      {loadError && (
        <div className="mb-5 bg-red-50 border border-red-200 text-red-600 text-sm rounded-lg px-4 py-3">
          {loadError}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3 mb-5">
        <div className="relative flex-1 max-w-sm">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or admission number..."
            className="w-full pl-9 pr-4 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary transition"
          />
        </div>
        <div className="flex gap-2 flex-wrap">
          {['All', ...sectionNames].map(s => (
            <button
              key={s}
              onClick={() => setFilterSection(s)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
                filterSection === s
                  ? 'bg-primary text-white'
                  : 'bg-white border border-gray-300 text-gray-600 hover:bg-gray-50'
              }`}
            >
              {s}
            </button>
          ))}
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-4 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary transition"
          >
            {['Active', 'Withdrawn', 'Graduated', 'All'].map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            value={filterClass}
            onChange={(e) => setFilterClass(e.target.value)}
            className="px-4 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary transition"
          >
            <option value="All">All classes</option>
            {classOptions.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
      </div>

      {selectedIds.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3 bg-blue-50 border border-blue-100 rounded-xl px-4 py-3">
          <span className="text-sm text-gray-700">
            <span className="font-semibold">{selectedIds.length}</span> selected
          </span>
          <button
            onClick={openMove}
            className="bg-primary hover:bg-primary-light text-white text-sm font-semibold px-4 py-2 rounded-lg transition"
          >
            Change class
          </button>
          <button onClick={() => setSelected({})} className="text-sm text-gray-500 hover:underline">
            Clear
          </button>
        </div>
      )}

      {/* Table */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100">
                <th className="px-4 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={allShownSelected}
                    onChange={toggleAllShown}
                    title="Select everyone shown"
                  />
                </th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Name</th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Admission No.</th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Section</th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Class</th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Gender</th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Status</th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center py-10 text-gray-400">
                    No students found.
                  </td>
                </tr>
              )}
              {filtered.map((student) => (
                <tr key={student.id} className={`hover:bg-gray-50 transition ${selected[student.id] ? 'bg-blue-50/40' : ''}`}>
                  <td className="px-4 py-4">
                    <input
                      type="checkbox"
                      checked={!!selected[student.id]}
                      onChange={() => toggleOne(student.id)}
                    />
                  </td>
                  <td className="px-6 py-4 font-medium text-gray-800">
                    {student.first_name} {student.middle_name ? student.middle_name + ' ' : ''}{student.last_name}
                  </td>
                  <td className="px-6 py-4 text-gray-500">{student.admission_number}</td>
                  <td className="px-6 py-4">
                    <span className={`text-xs font-medium px-2 py-1 rounded-full ${
                      student.section === sectionNames[0]
                        ? 'bg-purple-50 text-purple-600'
                        : 'bg-blue-50 text-primary'
                    }`}>
                      {student.section}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-gray-600">
                    {student.classes?.name}
                    {student.arms?.name ? ` ${student.arms.name}` : ''}
                  </td>
                  <td className="px-6 py-4 text-gray-600">{student.gender}</td>
                  <td className="px-6 py-4">
                    <span className={`text-xs font-medium px-2 py-1 rounded-full ${
                      student.status === 'Active'
                        ? 'bg-green-50 text-green-700'
                        : student.status === 'Withdrawn'
                        ? 'bg-red-50 text-red-500'
                        : 'bg-gray-100 text-gray-500'
                    }`}>
                      {student.status}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => navigate(`/admin/students/${student.id}`)}
                        className="p-1.5 rounded-lg hover:bg-gray-100 transition text-gray-500"
                        title="View Profile"
                      >
                        <Eye size={15} />
                      </button>
                      <button
                        onClick={() => handleToggleStatus(student)}
                        className="p-1.5 rounded-lg hover:bg-gray-100 transition"
                        title="Toggle Status"
                      >
                        {student.status === 'Active'
                          ? <ToggleRight size={18} className="text-primary" />
                          : <ToggleLeft size={18} className="text-gray-400" />
                        }
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Change class modal */}
      {moveOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center px-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
            <h3 className="text-lg font-bold text-gray-800 mb-1">Change class</h3>
            <p className="text-sm text-gray-500 mb-5">
              {selectedIds.length} student{selectedIds.length !== 1 ? 's' : ''} will move to the class you choose.
            </p>

            <label className="block text-sm font-medium text-gray-700 mb-1">New class</label>
            <select
              value={targetClassId}
              onChange={(e) => { setTargetClassId(e.target.value); setTargetArmId(''); setTargetDepartmentId('') }}
              className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm mb-3 focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="">Select a class</option>
              {classes.map(c => <option key={c.id} value={c.id}>{c.name} ({c.section})</option>)}
            </select>

            {targetArms.length > 0 && (
              <>
                <label className="block text-sm font-medium text-gray-700 mb-1">Arm</label>
                <select
                  value={targetArmId}
                  onChange={(e) => setTargetArmId(e.target.value)}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm mb-3 focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">Select an arm</option>
                  {targetArms.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </>
            )}

            {needsDepartment && (
              <>
                <label className="block text-sm font-medium text-gray-700 mb-1">Department</label>
                <select
                  value={targetDepartmentId}
                  onChange={(e) => setTargetDepartmentId(e.target.value)}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm mb-3 focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">Select a department</option>
                  {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </>
            )}

            {currentTerm && (
              <label className="flex items-start gap-2 text-sm text-gray-600 mb-3">
                <input type="checkbox" className="mt-1" checked={moveTerm} onChange={(e) => setMoveTerm(e.target.checked)} />
                <span>
                  Also move this term's marks, attendance and report cards to the new class
                  <span className="block text-xs text-gray-400">
                    Leave this ticked unless the students should keep this term's records under the old class.
                  </span>
                </span>
              </label>
            )}

            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-4">
              Fees follow the class, so what these students owe may change. Payments already recorded stay as they are.
            </p>

            <div className="flex gap-3">
              <button
                onClick={confirmMove}
                disabled={!moveReady || moving}
                className="flex-1 bg-primary hover:bg-primary-light text-white font-semibold py-2.5 rounded-lg transition disabled:opacity-60"
              >
                {moving ? 'Moving...' : 'Move students'}
              </button>
              <button
                onClick={() => setMoveOpen(false)}
                className="px-6 py-2.5 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50 transition"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Withdraw student modal */}
      {withdrawTarget && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center px-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
            <h3 className="text-lg font-bold text-gray-800 mb-1">Withdraw student</h3>
            <p className="text-sm text-gray-500 mb-5">
              {withdrawTarget.first_name} {withdrawTarget.last_name} · {withdrawTarget.admission_number}
            </p>

            <label className="block text-sm font-medium text-gray-700 mb-1">Date</label>
            <input
              type="date"
              value={withdrawDate}
              onChange={(e) => setWithdrawDate(e.target.value)}
              className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-primary"
            />

            <label className="block text-sm font-medium text-gray-700 mb-1">Reason</label>
            <select
              value={WITHDRAW_REASONS.includes(withdrawReason) ? withdrawReason : (withdrawReason ? 'Other' : '')}
              onChange={(e) => setWithdrawReason(e.target.value)}
              className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm mb-3 focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="">Select a reason (optional)</option>
              {WITHDRAW_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            {withdrawReason !== '' && !WITHDRAW_REASONS.slice(0, -1).includes(withdrawReason) && (
              <input
                value={withdrawReason === 'Other' ? '' : withdrawReason}
                onChange={(e) => setWithdrawReason(e.target.value || 'Other')}
                placeholder="Type the reason"
                className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm mb-3 focus:outline-none focus:ring-2 focus:ring-primary"
              />
            )}

            <div className="flex gap-3 mt-4">
              <button
                onClick={confirmWithdraw}
                disabled={withdrawing}
                className="flex-1 bg-red-500 hover:bg-red-600 text-white font-semibold py-2.5 rounded-lg transition disabled:opacity-60"
              >
                {withdrawing ? 'Saving...' : 'Withdraw student'}
              </button>
              <button
                onClick={() => setWithdrawTarget(null)}
                className="px-6 py-2.5 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50 transition"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  )
}

export default StudentList