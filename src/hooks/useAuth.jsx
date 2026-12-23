import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { trackEvent } from '../utils/track';
import { getAttribution, recordSignupOnce } from '../utils/attribution';
import { authRedirectUrl } from '../utils/authRedirect';
import { isUnreachable, sendLinkViaServer } from '../utils/authLinkRelay';
import { isGrandfathered } from '../utils/pricing';
import {
  resolveTier, entitlementsFor, rememberProGrace, clearProGrace, TIERS,
} from '../utils/entitlements';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const currentUserRef = useRef(null);
  const planRequestRef = useRef(0);
  const [loading, setLoading] = useState(true);
  // Billing plan. FAILS CLOSED: while the plan is unknown (loading, or the
  // lookup errored) the user falls back to FREE entitlements — unless this
  // exact account was recently CONFIRMED Pro, in which case a bounded grace
  // window keeps their access during an outage. An unconfirmed account is
  // never silently upgraded (the old fail-open behaviour handed Pro to
  // anyone whose plan request failed).
  const [planState, setPlanState] = useState({ plan: null, source: null, ready: false });
  // True between following a recovery link and setting the new password.
  const [recovering, setRecovering] = useState(false);

  const refreshPlan = useCallback(async (u) => {
    const target = u || currentUserRef.current;
    if (target?.id !== currentUserRef.current?.id) return;
    const request = ++planRequestRef.current;
    const current = () => request === planRequestRef.current && target?.id === currentUserRef.current?.id;
    if (!supabase || !target) {
      setPlanState({ plan: null, source: null, ready: Boolean(target) === false });
      return;
    }
    // Grandfather backstop: any account created before the billing launch is
    // Pro forever, even if its user_plans row is missing for some reason.
    if (isGrandfathered(target)) {
      // This entitlement is already known: an optional Company lookup must
      // not delay Pro access on a fresh browser or an unavailable network.
      // Keep a confirmed Company tier during a same-account refresh; account
      // changes reset planState before reaching this branch.
      rememberProGrace(target.id);
      setPlanState(previous => previous.ready && previous.plan === 'company'
        ? previous : { plan: 'pro', source: 'grandfathered', ready: true });
      // Existing grandfathered accounts stay Pro even if the plan service
      // fails, but an explicit Company assignment must not be hidden by
      // that fallback. Only the authenticated user's own plan is read.
      try {
        const { data } = await supabase
          .from('user_plans')
          .select('plan, source')
          .eq('user_id', target.id)
          .maybeSingle();
        if (!current()) return;
        if (data?.plan === 'company') {
          rememberProGrace(target.id);
          setPlanState({ plan: 'company', source: data.source, ready: true });
          return;
        }
      } catch { /* preserve the grandfathered Pro fallback */ }
      if (!current()) return;
      rememberProGrace(target.id);
      setPlanState({ plan: 'pro', source: 'grandfathered', ready: true });
      return;
    }
    try {
      const { data, error } = await supabase
        .from('user_plans')
        .select('plan, status, source')
        .eq('user_id', target.id)
        .maybeSingle();
      if (!current()) return;
      if (error) {
        // Lookup failed → unresolved. Entitlements fall back to free unless a
        // prior confirmed-Pro grace record covers this user.
        setPlanState({ plan: null, source: null, ready: false });
        return;
      }
      if (!data) {
        // No row (trigger raced the lookup) — a post-launch account is free.
        clearProGrace();
        setPlanState({ plan: 'free', source: 'signup', ready: true });
        return;
      }
      // Definitive answer — refresh or revoke the offline grace record.
      if (data.plan === 'pro' || data.plan === 'company') rememberProGrace(target.id);
      else clearProGrace();
      setPlanState({ plan: data.plan, source: data.source, ready: true });
    } catch {
      if (current()) setPlanState({ plan: null, source: null, ready: false });
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      // Supabase not configured — app runs in anonymous localStorage-only mode.
      setLoading(false);
      return;
    }

    let closed = false;
    let authEventSeen = false;
    const invalidatePlan = () => { ++planRequestRef.current; };
    const acceptSession = (session, event) => {
      if (closed) return;
      const next = session?.user ?? null;
      const previousId = currentUserRef.current?.id;
      if (previousId !== next?.id) {
        // A late request for another account must never change entitlements.
        invalidatePlan();
        setPlanState({ plan: null, source: null, ready: !next });
        if (previousId) {
          clearProGrace();
          // An invite link saved by the previous account must not follow the
          // next one on a shared browser (WS-6). Same key as utils/workspace.js.
          try { localStorage.removeItem('em.pendingInvite.v1'); } catch { /* optional */ }
        }
      }
      currentUserRef.current = next;
      setUser(next);
      setLoading(false);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      if (next) {
        refreshPlan(next);
        if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
          // Supabase releases the auth callback lock before telemetry runs.
          setTimeout(() => {
            if (!closed && currentUserRef.current?.id === next.id) recordSignupOnce(next, trackEvent);
          }, 0);
        }
      } else {
        invalidatePlan();
        clearProGrace();
        setPlanState({ plan: null, source: null, ready: false });
      }
    };
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!authEventSeen) acceptSession(session, 'INITIAL_SESSION');
    }).catch(() => { if (!authEventSeen) acceptSession(null, 'INITIAL_SESSION'); });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      authEventSeen = true;
      acceptSession(session, event);
    });
    return () => {
      closed = true;
      invalidatePlan();
      subscription.unsubscribe();
    };
  }, [refreshPlan]);

  async function signIn(email, password) {
    if (!supabase) throw new Error('Auth not configured');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }

  async function signUp(email, password, { redirectPath = null } = {}) {
    if (!supabase) throw new Error('Auth not configured');
    // Return the user to the page they signed up from (e.g. a /map/:id share
    // link) after they confirm their email, so a pending "edit a copy" resumes.
    const emailRedirectTo = typeof window !== 'undefined' ? authRedirectUrl(redirectPath ? new URL(redirectPath, window.location.origin).href : window.location.href) : undefined;
    const { error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo, data: { em_acquisition: getAttribution() } } });
    if (error) throw error;
  }

  // redirectPath sends the link somewhere other than this page: the phone
  // viewer's hand-off points it at a shared map, opened on another device.
  async function signInWithMagicLink(email, { resumeEditor = false, redirectPath = null, context = null } = {}) {
    if (!supabase) throw new Error('Auth not configured');
    const target = redirectPath || (resumeEditor ? '/?intent=resume' : null);
    const emailRedirectTo = authRedirectUrl(target ? new URL(target, window.location.origin).href : window.location.href);
    const label = context || (resumeEditor ? 'export' : 'auth');
    const data = { em_acquisition: getAttribution() };
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo, data } });
    if (error) {
      const detail = { context: label, code: error.code || 'send_failed', name: error.name || null, status: error.status ?? null };
      // No answer from Auth at all (blocked or unreachable from this browser):
      // ask our own server to send it instead.
      if (isUnreachable(error)) {
        const relayed = await sendLinkViaServer({ email, redirectTo: emailRedirectTo, data });
        if (relayed.ok) {
          trackEvent('signup_link_sent', { context: label, via: 'server' });
          return;
        }
        detail.relay = relayed.code;
      }
      trackEvent('signup_link_failed', detail);
      throw error;
    }
    trackEvent('signup_link_sent', { context: label });
  }

  async function signOut() {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (!error) return;
    // The server could not be reached. Signing out on this device still has
    // to work: a click that silently keeps the session is worse (WS-6).
    const local = await supabase.auth.signOut({ scope: 'local' });
    if (local?.error) throw local.error;
  }

  async function resetPassword(email, { redirectPath = '/' } = {}) {
    if (!supabase) throw new Error('Auth not configured');
    // Send the user back to this origin so the PASSWORD_RECOVERY listener and
    // the reset form can pick the session up. Without redirectTo, Supabase
    // falls back to the project's Site URL, which may not be this deployment.
    const redirectTo = typeof window !== 'undefined' ? authRedirectUrl(new URL(redirectPath || '/', window.location.origin).href) : undefined;
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    // Do NOT surface "user not found" — that discloses whether an address has
    // an account. Supabase already returns success for unknown addresses;
    // this guard covers rate-limit style errors leaking the same signal.
    if (error && !/user not found|not found/i.test(error.message || '')) throw error;
  }

  // THE resolved tier + entitlement object. Every gate reads `entitlements`;
  // `tier` is for copy/telemetry. Unknown plans resolve to free unless the
  // grace record proves a recent confirmed Pro (see resolveTier).
  const tier = resolveTier(user, planState);
  const entitlements = entitlementsFor(tier);

  // Kept for existing call sites and pricing copy. isPro now means "entitled
  // to Pro", not "not yet proven free" — it no longer fails open.
  const isPro = tier === TIERS.PRO || tier === TIERS.COMPANY;
  const planDenied = tier !== TIERS.PRO && tier !== TIERS.COMPANY;

  return (
    <AuthContext.Provider value={{
      user, loading, signIn, signUp, signInWithMagicLink, signOut, resetPassword,
      recovering, endRecovery: () => setRecovering(false),
      tier, entitlements,
      isPro, planDenied, planSource: planState.source, planReady: planState.ready, refreshPlan,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
