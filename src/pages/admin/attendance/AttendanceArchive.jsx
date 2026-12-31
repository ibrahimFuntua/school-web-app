import { useEffect, useState } from 'react'
import { Download, Archive, RotateCcw, AlertCircle } from 'lucide-react'
import AdminLayout from '../../../components/layout/AdminLayout'
import { supabase } from '../../../lib/supabase'
import { useAuthStore } from '../../../store/authStore'
import { downloadTermRegister } from '../../../lib/attendanceArchive'

// Roughly how much room a term of daily rows takes (about 257 bytes a row, indexes included)
const sizeText = (rows) => {
  const bytes = rows * 257
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

const statusOf = (t) => {
  if (t.term_is_current) return { label: 'In use this term', tone: 'blue' }
  if (t.daily_rows > 0 && t.archived_students > 0) return { label: 'Archived, with newer daily rows', tone: 'amber' }
  if (t.daily_rows > 0) return { label: 'Daily records', tone: 'gray' }
  if (t.archived_students > 0) return { label: 'Archived (compact)', tone: 'green' }
  return { label: 'No attendance', tone: 'gray' }
}

const tones = {
  blue: 'bg-blue-50 text-blue-700', green: 'bg-green-50 text-green-700',
  amber: 'bg-amber-50 text-amber-700', gray: 'bg-gray-100 text-gray-600',
}

// Admin only. A finished term's daily attendance is kept in a compact form: every date and every status is
// kept, it just takes about 3% of the space. Download the Excel backup first, then archive. Restore at any time.
const AttendanceArchive = () => {
  const { schoolId } = useAuthStore()
  const [terms, setTerms] = useState([])
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState({})        // term id -> the backup was downloaded and saved
  const [confirmed, setConfirmed] = useState({}) // term id -> "I have saved the backup" ticked
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async () => {
    if (!schoolId) return
    setLoading(true)
    const { data, error: rpcError } = await supabase.rpc('attendance_term_overview')
    if (rpcError) setError('Could not load the terms. Please refresh and try again.')
    setTerms(data || [])
    setLoading(false)
  }
  useEffect(() => { load() }, [schoolId])

  const backup = async (t) => {
    setBusy(`backup-${t.term_id}`); setError(''); setNotice('')
    try {
      const res = await downloadTermRegister({ schoolId, termId: t.term_id, sessionName: t.session_name, termName: t.term_name })
      setSaved(s => ({ ...s, [t.term_id]: true }))
      setNotice(`Downloaded ${res.fileName} (${res.rows} records). Save it in the school Gmail or another safe place.`)
    } catch (err) {
      setError(err.message || 'Could not create the Excel file.')
    }
    setBusy('')
  }

  const archive = async (t) => {
    if (!window.confirm(`Archive ${t.session_name} ${t.term_name}?\n\nEvery date and status is kept in a compact form and can be restored at any time.`)) return
    setBusy(`archive-${t.term_id}`); setError(''); setNotice('')
    const { data, error: rpcError } = await supabase.rpc('archive_attendance_term', { p_term_id: t.term_id })
    setBusy('')
    if (rpcError) { setError(rpcError.message || 'Could not archive this term.'); return }
    setNotice(`Archived ${t.session_name} ${t.term_name}: ${data.students} students, ${data.rows_removed} daily records packed.`)
    // every archive needs a fresh backup confirmation
    setConfirmed(c => ({ ...c, [t.term_id]: false }))
    setSaved(s => ({ ...s, [t.term_id]: false }))
    await load()
  }

  const restore = async (t) => {
    if (!window.confirm(`Restore ${t.session_name} ${t.term_name} to normal daily records?`)) return
    setBusy(`restore-${t.term_id}`); setError(''); setNotice('')
    const { data, error: rpcError } = await supabase.rpc('restore_attendance_term', { p_term_id: t.term_id })
    setBusy('')
    if (rpcError) { setError(rpcError.message || 'Could not restore this term.'); return }
    setNotice(`Restored ${data.rows_restored} daily records for ${t.session_name} ${t.term_name}.`)
    setConfirmed(c => ({ ...c, [t.term_id]: false }))
    setSaved(s => ({ ...s, [t.term_id]: false }))
    await load()
  }

  return (
    <AdminLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-primary">Attendance Archive</h1>
        <p className="text-gray-500 text-sm mt-1 max-w-3xl">
          Daily attendance takes the most room in the database. Once a term is over, it can be packed into a compact form that
          keeps <b>every date and every status</b> (so you can always check whether a student was present on a given day) but
          takes only about 3% of the space. You can restore a term to normal daily records at any time.
        </p>
      </div>

      {error && <div className="mb-5 bg-red-50 border border-red-200 text-red-600 text-sm rounded-lg px-4 py-3 max-w-5xl">{error}</div>}
      {notice && <div className="mb-5 bg-green-50 border border-green-200 text-green-700 text-sm rounded-lg px-4 py-3 max-w-5xl">{notice}</div>}

      {loading ? (
        <p className="text-gray-400 animate-pulse">Loading terms...</p>
      ) : terms.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-10 text-center text-gray-400 max-w-5xl">No terms yet.</div>
      ) : (
        <div className="max-w-5xl space-y-3">
          {terms.map(t => {
            const st = statusOf(t)
            const canArchive = !t.term_is_current && t.daily_rows > 0
            const canBackup = t.daily_rows > 0 || t.archived_students > 0
            return (
              <div key={t.term_id} className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-gray-800">{t.session_name} · {t.term_name}</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {t.daily_rows > 0 ? `${t.daily_rows.toLocaleString()} daily records (about ${sizeText(t.daily_rows)})` : 'No daily records'}
                      {t.archived_students > 0 ? ` · ${t.archived_students} students archived` : ''}
                    </p>
                  </div>
                  <span className={`text-xs font-medium px-3 py-1 rounded-full ${tones[st.tone]}`}>{st.label}</span>
                </div>

                {(canBackup || canArchive || t.archived_students > 0) && !t.term_is_current && (
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    {canBackup && (
                      <button
                        onClick={() => backup(t)}
                        disabled={busy === `backup-${t.term_id}`}
                        className="flex items-center gap-2 px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50 transition disabled:opacity-60"
                      >
                        <Download size={15} />
                        {busy === `backup-${t.term_id}` ? 'Preparing...' : 'Download Excel backup'}
                      </button>
                    )}
                    {canArchive && (
                      <>
                        <label className="flex items-center gap-2 text-sm text-gray-600">
                          <input
                            type="checkbox"
                            checked={!!confirmed[t.term_id]}
                            onChange={(e) => setConfirmed(c => ({ ...c, [t.term_id]: e.target.checked }))}
                          />
                          I have saved the Excel backup{saved[t.term_id] ? '' : ' (download it first)'}
                        </label>
                        <button
                          onClick={() => archive(t)}
                          disabled={!confirmed[t.term_id] || busy === `archive-${t.term_id}`}
                          className="flex items-center gap-2 bg-primary hover:bg-primary-light text-white text-sm font-semibold px-4 py-2 rounded-lg transition disabled:opacity-50"
                        >
                          <Archive size={15} />
                          {busy === `archive-${t.term_id}` ? 'Archiving...' : 'Archive this term'}
                        </button>
                      </>
                    )}
                    {t.archived_students > 0 && (
                      <button
                        onClick={() => restore(t)}
                        disabled={busy === `restore-${t.term_id}`}
                        className="flex items-center gap-2 px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50 transition disabled:opacity-60"
                      >
                        <RotateCcw size={15} />
                        {busy === `restore-${t.term_id}` ? 'Restoring...' : 'Restore daily records'}
                      </button>
                    )}
                  </div>
                )}
                {t.term_is_current && (
                  <p className="mt-3 flex items-center gap-2 text-xs text-gray-400">
                    <AlertCircle size={13} /> The current term stays as daily records so registers can still be marked.
                  </p>
                )}
              </div>
            )
          })}
        </div>
      )}
    </AdminLayout>
  )
}

export default AttendanceArchive