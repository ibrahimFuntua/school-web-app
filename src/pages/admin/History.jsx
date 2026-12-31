import { useEffect, useMemo, useState } from 'react'
import AdminLayout from '../../components/layout/AdminLayout'
import ReportCardView from '../../components/shared/ReportCardView'
import { supabase } from '../../lib/supabase'
import { useAuthStore } from '../../store/authStore'
import { useSections } from '../../hooks/useSections'
import { fetchAllRows } from '../../lib/feeUtils'
import {
  fullName, loadStudentsByIds, loadStudentTermDays, loadRegisterOnDate,
} from '../../lib/attendanceArchive'

const inputClass =
  'px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white'
const money = (n) => `₦${Number(n || 0).toLocaleString()}`
const dateText = (iso) => { if (!iso) return '—'; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}` }
const TERM_ORDER = ['First Term', 'Second Term', 'Third Term']
const termSort = (a, b) => {
  const ia = TERM_ORDER.indexOf(a.name), ib = TERM_ORDER.indexOf(b.name)
  return (ia < 0 ? 9 : ia) - (ib < 0 ? 9 : ib) || a.name.localeCompare(b.name)
}
const pct = (n, d) => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—')

const Empty = ({ children }) => (
  <div className="bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-10 text-center text-gray-400 text-sm">{children}</div>
)

// ---------------------------------------------------------------------------------------------
// Tab 1: report cards of earlier terms
// ---------------------------------------------------------------------------------------------
const ReportCardsTab = ({ sessions, terms, classNames, allowedClassIds, defaultSessionId }) => {
  const [sessionId, setSessionId] = useState(defaultSessionId)
  const [termId, setTermId] = useState('')
  const [cardRows, setCardRows] = useState([])
  const [classId, setClassId] = useState('')
  const [students, setStudents] = useState({})
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [viewId, setViewId] = useState(null)
  const [printIds, setPrintIds] = useState(null)

  const sessionTerms = terms.filter(t => t.session_id === sessionId).sort(termSort)
  useEffect(() => { setTermId(''); setClassId(''); setCardRows([]) }, [sessionId])

  useEffect(() => {
    const load = async () => {
      setClassId('')
      if (!termId) { setCardRows([]); return }
      setLoading(true)
      const rows = await fetchAllRows(() =>
        supabase.from('report_cards').select('student_id, class_id, arm_id, is_published').eq('term_id', termId).order('id'))
      setCardRows(rows.filter(r => r.class_id && allowedClassIds.has(r.class_id)))
      setLoading(false)
    }
    load()
  }, [termId])

  const classOptions = [...new Set(cardRows.map(r => r.class_id))]
    .map(id => ({ id, name: classNames[id] || 'Unknown class' }))
    .sort((a, b) => a.name.localeCompare(b.name))

  const inClass = cardRows.filter(r => r.class_id === classId)
  useEffect(() => {
    const loadNames = async () => {
      if (!classId) return
      setStudents(await loadStudentsByIds(inClass.map(r => r.student_id)))
    }
    loadNames()
  }, [classId, cardRows])

  const list = inClass
    .map(r => ({ ...r, s: students[r.student_id] }))
    .filter(r => r.s && (`${fullName(r.s)} ${r.s.admission_number || ''}`).toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (a.s.first_name || '').localeCompare(b.s.first_name || '') || (a.s.last_name || '').localeCompare(b.s.last_name || ''))

  return (
    <div>
      <div className="flex flex-wrap gap-3 mb-5">
        <select value={sessionId} onChange={(e) => setSessionId(e.target.value)} className={inputClass}>
          {sessions.map(s => <option key={s.id} value={s.id}>{s.name}{s.is_current ? ' (current)' : ''}</option>)}
        </select>
        <select value={termId} onChange={(e) => setTermId(e.target.value)} className={inputClass}>
          <option value="">Select a term</option>
          {sessionTerms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <select value={classId} onChange={(e) => setClassId(e.target.value)} className={inputClass} disabled={!termId}>
          <option value="">Select a class</option>
          {classOptions.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {classId && (
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search a student" className={inputClass} />
        )}
      </div>

      {loading && <p className="text-gray-400 animate-pulse text-sm">Loading report cards...</p>}
      {!loading && termId && classOptions.length === 0 && <Empty>No report cards were made for this term.</Empty>}
      {!termId && <Empty>Choose a session and a term to see its report cards.</Empty>}

      {classId && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-gray-600">{inClass.length} report card{inClass.length !== 1 ? 's' : ''} · {classNames[classId]}</p>
            <button
              onClick={() => setPrintIds(inClass.map(r => r.student_id))}
              className="bg-primary hover:bg-primary-light text-white text-sm font-semibold px-4 py-2 rounded-lg transition"
            >
              Print all ({inClass.length})
            </button>
          </div>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-gray-50">
              {list.map(r => (
                <tr key={r.student_id}>
                  <td className="px-6 py-3 font-medium text-gray-800">{fullName(r.s)}</td>
                  <td className="px-6 py-3 text-gray-500">{r.s.admission_number}</td>
                  <td className="px-6 py-3">
                    <span className={`text-xs px-2 py-1 rounded-full ${r.is_published ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                      {r.is_published ? 'Published' : 'Not published'}
                    </span>
                  </td>
                  <td className="px-6 py-3 text-right">
                    <button onClick={() => setViewId(r.student_id)} className="text-primary text-sm font-medium hover:underline">View</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {printIds && termId && (
        <ReportCardView studentIds={printIds} batchTitle={`${classNames[classId]} · ${sessionTerms.find(t => t.id === termId)?.name}`} termId={termId} sessionId={sessionId} onClose={() => setPrintIds(null)} />
      )}
      {viewId && termId && (
        <ReportCardView studentId={viewId} termId={termId} sessionId={sessionId} onClose={() => setViewId(null)} />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Tab 2: attendance of earlier sessions, and "was this student present on that day?"
// ---------------------------------------------------------------------------------------------
const AttendanceTab = ({ sessions, terms, classNames, allowedClassIds, defaultSessionId }) => {
  const [sessionId, setSessionId] = useState(defaultSessionId)
  const [classId, setClassId] = useState('')
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState([])
  const [students, setStudents] = useState({})
  const [loading, setLoading] = useState(false)
  const [drill, setDrill] = useState(null)
  const [showEvery, setShowEvery] = useState(false)
  const [day, setDay] = useState('')
  const [dayRows, setDayRows] = useState(null)
  const [dayLoading, setDayLoading] = useState(false)

  const sessionTerms = terms.filter(t => t.session_id === sessionId).sort(termSort)

  useEffect(() => {
    const load = async () => {
      if (!sessionId || sessionTerms.length === 0) { setRows([]); return }
      setLoading(true)
      const termIds = sessionTerms.map(t => t.id)
      const { data: overview } = await supabase.rpc('attendance_term_overview')
      const dailyTerms = (overview || []).filter(o => termIds.includes(o.term_id) && o.daily_rows > 0).map(o => o.term_id)

      const archived = await fetchAllRows(() =>
        supabase.from('attendance_summary').select('student_id, class_id, term_id, days_open, days_present').in('term_id', termIds).order('id'))
      const daily = dailyTerms.length === 0 ? [] : await fetchAllRows(() =>
        supabase.from('attendance').select('student_id, class_id, term_id, status').in('term_id', dailyTerms).order('id'))

      const byStudent = {}
      const cell = (sid, tid, cid) => {
        const s = (byStudent[sid] = byStudent[sid] || { studentId: sid, classId: cid, terms: {} })
        if (cid) s.classId = cid
        return (s.terms[tid] = s.terms[tid] || { open: 0, present: 0 })
      }
      archived.forEach(r => { const c = cell(r.student_id, r.term_id, r.class_id); c.open += r.days_open; c.present += r.days_present })
      daily.forEach(r => { const c = cell(r.student_id, r.term_id, r.class_id); c.open += 1; if (r.status === 'Present' || r.status === 'Late') c.present += 1 })
      const list = Object.values(byStudent).filter(r => !r.classId || allowedClassIds.has(r.classId))
      setStudents(await loadStudentsByIds(list.map(r => r.studentId)))
      setRows(list)
      setLoading(false)
    }
    load()
  }, [sessionId, terms.length])

  const classOptions = [...new Set(rows.map(r => r.classId).filter(Boolean))]
    .map(id => ({ id, name: classNames[id] || 'Unknown class' })).sort((a, b) => a.name.localeCompare(b.name))

  const shown = rows
    .filter(r => !classId || r.classId === classId)
    .map(r => ({ ...r, s: students[r.studentId] }))
    .filter(r => r.s && (`${fullName(r.s)} ${r.s.admission_number || ''}`).toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (a.s.first_name || '').localeCompare(b.s.first_name || '') || (a.s.last_name || '').localeCompare(b.s.last_name || ''))

  const openDrill = async (r) => {
    const perTerm = []
    for (const t of sessionTerms) perTerm.push({ term: t, days: await loadStudentTermDays(r.studentId, t.id) })
    setShowEvery(false)
    setDrill({ student: r.s, perTerm })
  }

  const checkDay = async () => {
    if (!day) return
    setDayLoading(true)
    const found = await loadRegisterOnDate(day)
    const visible = found.filter(r => !r.class_id || allowedClassIds.has(r.class_id))
    const names = await loadStudentsByIds(visible.map(r => r.student_id))
    setDayRows(visible.map(r => ({ ...r, s: names[r.student_id] })).filter(r => r.s))
    setDayLoading(false)
  }
  const dayShown = (dayRows || [])
    .filter(r => !classId || r.class_id === classId)
    .filter(r => (`${fullName(r.s)} ${r.s.admission_number || ''}`).toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (classNames[a.class_id] || '').localeCompare(classNames[b.class_id] || '') || (a.s.first_name || '').localeCompare(b.s.first_name || ''))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-3">
        <select value={sessionId} onChange={(e) => { setSessionId(e.target.value); setClassId('') }} className={inputClass}>
          {sessions.map(s => <option key={s.id} value={s.id}>{s.name}{s.is_current ? ' (current)' : ''}</option>)}
        </select>
        <select value={classId} onChange={(e) => setClassId(e.target.value)} className={inputClass}>
          <option value="">All classes</option>
          {classOptions.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search a student" className={inputClass} />
      </div>

      {/* Check a single day */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
        <h2 className="text-sm font-semibold text-gray-700 mb-1">Check a day</h2>
        <p className="text-xs text-gray-400 mb-3">See who was present, late or absent on one date, even in an archived term.</p>
        <div className="flex flex-wrap items-center gap-3">
          <input type="date" value={day} onChange={(e) => { setDay(e.target.value); setDayRows(null) }} className={inputClass} />
          <button onClick={checkDay} disabled={!day || dayLoading} className="bg-primary hover:bg-primary-light text-white text-sm font-semibold px-4 py-2 rounded-lg transition disabled:opacity-50">
            {dayLoading ? 'Looking...' : 'Show that day'}
          </button>
        </div>
        {dayRows && (
          dayShown.length === 0 ? (
            <p className="text-sm text-gray-400 mt-4">No register records were found for {dateText(day)}.</p>
          ) : (
            <div className="mt-4">
              <p className="text-sm text-gray-600 mb-2">
                {dateText(day)}: <b className="text-green-700">{dayShown.filter(r => r.status === 'Present').length} present</b>
                {' · '}<b className="text-amber-600">{dayShown.filter(r => r.status === 'Late').length} late</b>
                {' · '}<b className="text-red-600">{dayShown.filter(r => r.status === 'Absent').length} absent</b>
              </p>
              <div className="overflow-auto max-h-80 border border-gray-100 rounded-lg">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-gray-50">
                    {dayShown.map(r => (
                      <tr key={r.student_id}>
                        <td className="px-4 py-2 font-medium text-gray-800">{fullName(r.s)}</td>
                        <td className="px-4 py-2 text-gray-500">{classNames[r.class_id] || ''}</td>
                        <td className={`px-4 py-2 font-medium ${r.status === 'Present' ? 'text-green-700' : r.status === 'Late' ? 'text-amber-600' : 'text-red-600'}`}>{r.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )
        )}
      </div>

      {/* Term totals */}
      {loading ? (
        <p className="text-gray-400 animate-pulse text-sm">Loading attendance...</p>
      ) : shown.length === 0 ? (
        <Empty>No attendance was recorded for this session.</Empty>
      ) : (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                <th className="text-left px-4 py-3">Student</th>
                <th className="text-left px-4 py-3">Class</th>
                {sessionTerms.map(t => <th key={t.id} className="text-center px-4 py-3">{t.name}</th>)}
                <th className="text-center px-4 py-3">Whole session</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {shown.map(r => {
                const total = Object.values(r.terms).reduce((a, c) => ({ open: a.open + c.open, present: a.present + c.present }), { open: 0, present: 0 })
                return (
                  <tr key={r.studentId} onClick={() => openDrill(r)} className="hover:bg-gray-50 cursor-pointer">
                    <td className="px-4 py-3 font-medium text-gray-800">{fullName(r.s)}</td>
                    <td className="px-4 py-3 text-gray-500">{classNames[r.classId] || ''}</td>
                    {sessionTerms.map(t => {
                      const c = r.terms[t.id]
                      return <td key={t.id} className="px-4 py-3 text-center text-gray-700">{c ? `${c.present}/${c.open} (${pct(c.present, c.open)})` : '—'}</td>
                    })}
                    <td className="px-4 py-3 text-center font-semibold text-gray-800">{total.open ? `${total.present}/${total.open} (${pct(total.present, total.open)})` : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="px-4 py-3 text-xs text-gray-400 border-t border-gray-100">Present includes late. Tap a student to see the days.</p>
        </div>
      )}

      {drill && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center px-4" onClick={() => setDrill(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[85vh] overflow-auto p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-gray-800">{fullName(drill.student)}</h3>
            <p className="text-xs text-gray-400 mb-4">{drill.student.admission_number}</p>
            <label className="flex items-center gap-2 text-sm text-gray-600 mb-4">
              <input type="checkbox" checked={showEvery} onChange={(e) => setShowEvery(e.target.checked)} /> Show every day
            </label>
            {drill.perTerm.map(({ term, days }) => {
              const absent = days.filter(d => d.status === 'Absent'), late = days.filter(d => d.status === 'Late')
              return (
                <div key={term.id} className="mb-4">
                  <p className="font-semibold text-gray-700 text-sm">{term.name}</p>
                  {days.length === 0 ? <p className="text-xs text-gray-400">No attendance recorded.</p> : (
                    <>
                      <p className="text-xs text-gray-500">{days.length} days · {days.length - absent.length} present (incl. {late.length} late) · {absent.length} absent</p>
                      {absent.length > 0 && <p className="text-xs text-red-600 mt-1">Absent: {absent.map(d => dateText(d.date)).join(', ')}</p>}
                      {late.length > 0 && <p className="text-xs text-amber-600 mt-1">Late: {late.map(d => dateText(d.date)).join(', ')}</p>}
                      {showEvery && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {days.map(d => (
                            <span key={d.date} title={`${dateText(d.date)}: ${d.status}`} className={`text-[11px] px-1.5 py-0.5 rounded ${d.status === 'Present' ? 'bg-green-50 text-green-700' : d.status === 'Late' ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-red-700'}`}>
                              {dateText(d.date).slice(0, 5)} {d.status[0]}
                            </span>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )
            })}
            <button onClick={() => setDrill(null)} className="mt-2 px-5 py-2 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50">Close</button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Tab 3: payments of earlier sessions
// ---------------------------------------------------------------------------------------------
const PaymentsTab = ({ sessions, terms, classNames, allowedClassIds, defaultSessionId, schoolId, restricted }) => {
  const [sessionId, setSessionId] = useState(defaultSessionId)
  const [termId, setTermId] = useState('')
  const [classId, setClassId] = useState('')
  const [search, setSearch] = useState('')
  const [payments, setPayments] = useState([])
  const [people, setPeople] = useState({})
  const [classAt, setClassAt] = useState({})
  const [loading, setLoading] = useState(false)
  const [drill, setDrill] = useState(null)

  const sessionTerms = terms.filter(t => t.session_id === sessionId).sort(termSort)
  useEffect(() => { setTermId('') }, [sessionId])

  useEffect(() => {
    const load = async () => {
      if (!sessionId || !schoolId) return
      setLoading(true)
      const rows = await fetchAllRows(() => {
        let q = supabase
          .from('payments')
          .select('id, student_id, term_id, amount_paid, balance, payment_date, payment_method, receipt_number, fee_id, fees(name)')
          .eq('school_id', schoolId).eq('session_id', sessionId).eq('is_void', false)
          .order('payment_date').order('id')
        if (termId) q = q.eq('term_id', termId)
        return q
      })
      const ids = [...new Set(rows.map(r => r.student_id))]
      const names = await loadStudentsByIds(ids)
      // the class each student was in during the session (from their report cards), else today's class
      const cards = await fetchAllRows(() =>
        supabase.from('report_cards').select('student_id, term_id, class_id').eq('session_id', sessionId).order('id'))
      const at = {}
      cards.forEach(c => { if (c.class_id) at[`${c.student_id}|${c.term_id}`] = c.class_id })
      const current = {}
      for (let i = 0; i < ids.length; i += 150) {
        const { data } = await supabase.from('students').select('id, class_id').in('id', ids.slice(i, i + 150))
        ;(data || []).forEach(s => { current[s.id] = s.class_id })
      }
      setPayments(rows); setPeople(names)
      setClassAt({ at, current })
      setLoading(false)
    }
    load()
  }, [sessionId, termId, schoolId])

  const classOf = (p) => classAt.at?.[`${p.student_id}|${p.term_id}`] || classAt.current?.[p.student_id] || null

  const visible = payments.filter(p => {
    const c = classOf(p)
    if (c && !allowedClassIds.has(c)) return false
    // a Head Teacher / Principal never sees a payment whose class cannot be worked out
    if (!c && restricted) return false
    if (classId && c !== classId) return false
    const s = people[p.student_id]
    return !!s && (`${fullName(s)} ${s.admission_number || ''}`).toLowerCase().includes(search.toLowerCase())
  })

  const byStudent = useMemo(() => {
    const map = {}
    visible.forEach(p => {
      const m = (map[p.student_id] = map[p.student_id] || { studentId: p.student_id, classId: classOf(p), payments: [], latestPerFee: {} })
      m.payments.push(p)
      const key = `${p.term_id}|${p.fee_id}`
      const prev = m.latestPerFee[key]
      if (!prev || p.payment_date > prev.payment_date || (p.payment_date === prev.payment_date && p.id > prev.id)) m.latestPerFee[key] = p
    })
    return Object.values(map).map(m => ({
      ...m,
      s: people[m.studentId],
      total: m.payments.reduce((a, p) => a + Number(p.amount_paid || 0), 0),
      last: m.payments.reduce((a, p) => (p.payment_date > a ? p.payment_date : a), ''),
      owing: Object.values(m.latestPerFee).reduce((a, p) => a + Number(p.balance || 0), 0),
    })).sort((a, b) => (a.s?.first_name || '').localeCompare(b.s?.first_name || ''))
  }, [visible.length, payments, people, classId, search, termId])

  const grand = visible.reduce((a, p) => a + Number(p.amount_paid || 0), 0)
  const byTerm = {}
  visible.forEach(p => { byTerm[p.term_id] = (byTerm[p.term_id] || 0) + Number(p.amount_paid || 0) })
  const byMethod = {}
  visible.forEach(p => { const k = p.payment_method || 'Not stated'; byMethod[k] = (byMethod[k] || 0) + Number(p.amount_paid || 0) })

  const classOptions = [...new Set(payments.map(classOf).filter(c => c && allowedClassIds.has(c)))]
    .map(id => ({ id, name: classNames[id] || 'Unknown class' })).sort((a, b) => a.name.localeCompare(b.name))

  const download = async () => {
    const XLSX = await import('xlsx')
    const wb = XLSX.utils.book_new()
    const summary = [['Student', 'Admission No.', 'Class', 'Payments', 'Total paid', 'Last payment', 'Balance still owing (on fees paid toward)']]
    byStudent.forEach(r => summary.push([fullName(r.s), r.s.admission_number || '', classNames[r.classId] || '', r.payments.length, r.total, dateText(r.last), r.owing]))
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), 'By student')
    const all = [['Date', 'Receipt', 'Student', 'Admission No.', 'Class', 'Term', 'Fee', 'Amount', 'Balance after', 'Method']]
    visible.forEach(p => all.push([dateText(p.payment_date), p.receipt_number || '', fullName(people[p.student_id]), people[p.student_id]?.admission_number || '', classNames[classOf(p)] || '', terms.find(t => t.id === p.term_id)?.name || '', p.fees?.name || '', Number(p.amount_paid || 0), Number(p.balance || 0), p.payment_method || '']))
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(all), 'All payments')
    XLSX.writeFile(wb, `Payments_${sessions.find(s => s.id === sessionId)?.name || 'session'}.xlsx`.replace(/[\/\\: ]+/g, '_'))
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-3">
        <select value={sessionId} onChange={(e) => { setSessionId(e.target.value); setClassId('') }} className={inputClass}>
          {sessions.map(s => <option key={s.id} value={s.id}>{s.name}{s.is_current ? ' (current)' : ''}</option>)}
        </select>
        <select value={termId} onChange={(e) => setTermId(e.target.value)} className={inputClass}>
          <option value="">Whole session</option>
          {sessionTerms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <select value={classId} onChange={(e) => setClassId(e.target.value)} className={inputClass}>
          <option value="">All classes</option>
          {classOptions.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search a student" className={inputClass} />
        <button onClick={download} disabled={visible.length === 0} className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">Download Excel</button>
      </div>

      {loading ? <p className="text-gray-400 animate-pulse text-sm">Loading payments...</p> : visible.length === 0 ? (
        <Empty>No payments were recorded for this selection.</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4"><p className="text-xs text-gray-400">Total collected</p><p className="text-xl font-bold text-green-700">{money(grand)}</p></div>
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4"><p className="text-xs text-gray-400">Payments</p><p className="text-xl font-bold text-gray-800">{visible.length}</p></div>
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4"><p className="text-xs text-gray-400">Students who paid</p><p className="text-xl font-bold text-gray-800">{byStudent.length}</p></div>
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4">
              <p className="text-xs text-gray-400 mb-1">By term</p>
              {sessionTerms.filter(t => byTerm[t.id]).map(t => <p key={t.id} className="text-xs text-gray-600">{t.name}: <b>{money(byTerm[t.id])}</b></p>)}
              <p className="text-xs text-gray-400 mt-1">{Object.entries(byMethod).map(([k, v]) => `${k} ${money(v)}`).join(' · ')}</p>
            </div>
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                  <th className="text-left px-4 py-3">Student</th><th className="text-left px-4 py-3">Class</th>
                  <th className="text-right px-4 py-3">Payments</th><th className="text-right px-4 py-3">Total paid</th>
                  <th className="text-left px-4 py-3">Last payment</th><th className="text-right px-4 py-3">Balance still owing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {byStudent.map(r => (
                  <tr key={r.studentId} onClick={() => setDrill(r)} className="hover:bg-gray-50 cursor-pointer">
                    <td className="px-4 py-3 font-medium text-gray-800">{fullName(r.s)}<span className="block text-xs text-gray-400">{r.s.admission_number}</span></td>
                    <td className="px-4 py-3 text-gray-500">{classNames[r.classId] || ''}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{r.payments.length}</td>
                    <td className="px-4 py-3 text-right font-semibold text-green-700">{money(r.total)}</td>
                    <td className="px-4 py-3 text-gray-600">{dateText(r.last)}</td>
                    <td className="px-4 py-3 text-right text-amber-700">{money(r.owing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-4 py-3 text-xs text-gray-400 border-t border-gray-100">
              "Balance still owing" is taken from each student's last payment on each fee they paid toward. A fee a student never paid toward is not listed here.
            </p>
          </div>
        </>
      )}

      {drill && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center px-4" onClick={() => setDrill(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] overflow-auto p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-gray-800">{fullName(drill.s)}</h3>
            <p className="text-xs text-gray-400 mb-4">{drill.s.admission_number} · {classNames[drill.classId] || ''} · paid {money(drill.total)}</p>
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-gray-500 uppercase"><th className="text-left py-2">Date</th><th className="text-left py-2">Receipt</th><th className="text-left py-2">Fee</th><th className="text-right py-2">Amount</th><th className="text-right py-2">Balance</th></tr></thead>
              <tbody className="divide-y divide-gray-50">
                {drill.payments.map(p => (
                  <tr key={p.id}>
                    <td className="py-2 text-gray-600">{dateText(p.payment_date)}</td>
                    <td className="py-2 text-gray-500">{p.receipt_number}</td>
                    <td className="py-2 text-gray-700">{p.fees?.name || ''}<span className="block text-xs text-gray-400">{terms.find(t => t.id === p.term_id)?.name}</span></td>
                    <td className="py-2 text-right font-medium text-green-700">{money(p.amount_paid)}</td>
                    <td className="py-2 text-right text-gray-600">{money(p.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button onClick={() => setDrill(null)} className="mt-4 px-5 py-2 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50">Close</button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
const History = () => {
  const { schoolId } = useAuthStore()
  const { sectionNames, restricted, loading: sectionsLoading } = useSections()
  const [tab, setTab] = useState('cards')
  const [sessions, setSessions] = useState([])
  const [terms, setTerms] = useState([])
  const [classes, setClasses] = useState([])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const load = async () => {
      if (!schoolId || sectionsLoading) return
      const { data: sessionRows } = await supabase.from('sessions').select('id, name, is_current').eq('school_id', schoolId).order('name', { ascending: false })
      const ids = (sessionRows || []).map(s => s.id)
      const { data: termRows } = ids.length ? await supabase.from('terms').select('id, name, session_id, is_current').in('session_id', ids) : { data: [] }
      let classQuery = supabase.from('classes').select('id, name, section').eq('school_id', schoolId).order('name')
      if (restricted) classQuery = classQuery.in('section', sectionNames.length > 0 ? sectionNames : ['__none__'])
      const { data: classRows } = await classQuery
      setSessions(sessionRows || []); setTerms(termRows || []); setClasses(classRows || [])
      setReady(true)
    }
    load()
  }, [schoolId, sectionsLoading, restricted, sectionNames.join('|')])

  const classNames = useMemo(() => Object.fromEntries(classes.map(c => [c.id, c.name])), [classes])
  const allowedClassIds = useMemo(() => new Set(classes.map(c => c.id)), [classes])
  // start on the most recent finished session, or the current one when there is no earlier session
  const defaultSessionId = (sessions.find(s => !s.is_current) || sessions[0])?.id || ''

  const tabs = [['cards', 'Report Cards'], ['attendance', 'Attendance'], ['payments', 'Payments']]
  return (
    <AdminLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-primary">History</h1>
        <p className="text-gray-500 text-sm mt-1">Look back at earlier terms and sessions: report cards, attendance and payments.</p>
      </div>
      <div className="flex gap-2 mb-6 border-b border-gray-200">
        {tabs.map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`px-4 py-2 text-sm font-medium -mb-px border-b-2 transition ${tab === key ? 'border-primary text-primary' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
            {label}
          </button>
        ))}
      </div>
      {!ready ? <p className="text-gray-400 animate-pulse">Loading...</p> : sessions.length === 0 ? <Empty>No sessions yet.</Empty> : (
        <div className="max-w-6xl">
          {tab === 'cards' && <ReportCardsTab key="c" {...{ sessions, terms, classNames, allowedClassIds, defaultSessionId }} />}
          {tab === 'attendance' && <AttendanceTab key="a" {...{ sessions, terms, classNames, allowedClassIds, defaultSessionId }} />}
          {tab === 'payments' && <PaymentsTab key="p" {...{ sessions, terms, classNames, allowedClassIds, defaultSessionId, schoolId, restricted }} />}
        </div>
      )}
    </AdminLayout>
  )
}

export default History