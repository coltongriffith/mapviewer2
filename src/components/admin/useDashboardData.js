import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../hooks/useAuth';
import { summaryWindow, pacificDate } from './dateWindow';

export function useDashboardWindow(range) {
  const [today, setToday] = useState(pacificDate);
  useEffect(() => {
    const update = () => setToday(pacificDate());
    const timer = setInterval(update, 60000);
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  return summaryWindow(range, new Date(`${today}T12:00:00Z`));
}

// One bounded cache per hook, scoped to the account and exact query window.
// Abort on tab/range/account changes; sequence checks also cover refresh races.
export function useRpc(fn, params, enabled = true) {
  const { user } = useAuth();
  const key = JSON.stringify([user?.id, fn, params || null]);
  const [state, setState] = useState({ key: null, data: null, error: null, updatedAt: null });
  const [pending, setPending] = useState(null);
  const [revision, setRevision] = useState(0);
  const cache = useRef(null);
  const sequence = useRef(0);
  const reload = useCallback(() => { cache.current = null; setRevision(n => n + 1); }, []);

  useEffect(() => {
    const id = ++sequence.current;
    let cancelled = false;
    if (!enabled || !supabase) return;
    if (cache.current?.key === key && Date.now() - cache.current.updatedAt < 60000) {
      setState(cache.current);
      setPending(null);
      return;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    setPending(key);
    const [, rpc, args] = JSON.parse(key);
    Promise.resolve(supabase.rpc(rpc, args || undefined).abortSignal(controller.signal))
      .then(({ data, error }) => {
        if (cancelled || sequence.current !== id) return;
        if (error) throw error;
        if (data == null) throw new Error('Report returned no data. Please retry.');
        const next = { key, data, error: null, updatedAt: Date.now() };
        cache.current = next;
        setState(next);
      })
      .catch(error => {
        if (!cancelled && sequence.current === id) setState({ key, data: null, error: error?.message || 'Report unavailable. Please retry.', updatedAt: null });
      })
      .finally(() => { clearTimeout(timeout); if (!cancelled && sequence.current === id) setPending(null); });
    return () => { cancelled = true; clearTimeout(timeout); controller.abort(); };
  }, [key, enabled, revision]);

  const current = state.key === key;
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    updatedAt: current ? state.updatedAt : null,
    loading: !!enabled && !!supabase && (pending === key || !current),
    reload,
  };
}

const reportingParams = window => ({ ...window, p_tz: window.p_start >= '2026-03-09' ? 'Etc/GMT+7' : 'America/Vancouver' });
export const useSummary = (window, enabled) => useRpc('admin_get_summary', reportingParams(window), enabled);
export const useThreeDUsage = (window, enabled) => useRpc('admin_get_three_d_usage', reportingParams(window), enabled);
export const useQgisFunnel = (window, enabled) => useRpc('admin_get_qgis_funnel', reportingParams(window), enabled);
export const useUsersOverview = enabled => useRpc('admin_get_users_overview', { p_tz: pacificDate() >= '2026-03-09' ? 'Etc/GMT+7' : 'America/Vancouver' }, enabled);
export const useRecentSessions = (days, enabled) => useRpc('admin_recent_sessions', { p_days: days, p_limit: 200 }, enabled);
export const useRevenue = enabled => useRpc('admin_get_billing_metrics', {}, enabled);
export const useTenureOps = enabled => useRpc('admin_get_tenure_ops', {}, enabled);
export const useFeedback = (enabled, status = null) => useRpc('admin_get_feedback', { p_status: status, p_limit: 100 }, enabled);
export const useClaimRequests = (enabled, openOnly = true) => useRpc('admin_get_claim_search_requests', { p_open_only: openOnly, p_limit: 200 }, enabled);
export const useTeamEnquiries = (enabled, openOnly = true) => useRpc('admin_get_team_enquiries', { p_open_only: openOnly, p_limit: 200 }, enabled);

export function useUserDetail() {
  const [userId, load] = useState(null);
  const result = useRpc('admin_get_user_detail', { p_user_id: userId }, !!userId);
  // Their 3D figures, links and exports: a report of its own, so the account opens even where it fails.
  const threeD = useRpc('admin_get_user_three_d', { p_user_id: userId }, !!userId);
  return {
    byId: result.data && !result.loading ? { [userId]: result.data } : {},
    threeDById: threeD.data && !threeD.loading ? { [userId]: threeD.data } : {},
    loadingId: result.loading ? userId : null, error: result.error,
    load: id => { if (id === userId) { result.reload(); threeD.reload(); } else load(id); },
  };
}
