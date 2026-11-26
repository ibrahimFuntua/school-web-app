import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuthStore } from '../store/authStore'

// Who may record fee payments: the Admin, and any staff member the Admin has chosen as a fee collector.
// A Head Teacher or Principal can only see payments, unless the Admin has chosen them too.
export const useFeeCollector = () => {
  const role = useAuthStore((s) => s.role)
  const user = useAuthStore((s) => s.user)
  const [isCollector, setIsCollector] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      if (!role || !user?.id) return
      if (role === 'Admin' || role === 'Parent') {
        if (!cancelled) setLoading(false)
        return
      }
      const { data } = await supabase
        .from('staff')
        .select('can_collect_fees')
        .eq('auth_user_id', user.id)
        .maybeSingle()
      if (!cancelled) {
        setIsCollector(!!data?.can_collect_fees)
        setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [role, user?.id])

  return {
    isCollector,
    canRecord: role === 'Admin' || isCollector,
    loading: role === 'Admin' || role === 'Parent' ? false : loading,
  }
}