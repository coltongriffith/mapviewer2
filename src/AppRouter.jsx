import React, { useEffect, useState } from 'react';
import LandingPage from './components/LandingPage';
import { useAuth } from './hooks/useAuth.jsx';
import { lazyGuarded } from './utils/preloadGuard';
import { embedShareId } from './utils/embedCode';

// Guarded: a tab opened before a deploy reloads for the new build (or offers to) instead of crashing.
const AdminPage = lazyGuarded(() => import('./components/AdminPage'), { page: true });
const EditorApp = lazyGuarded(() => import('./App'), { page: true });
const HowToUseModal = lazyGuarded(() => import('./components/HowToUseModal'));
const OAuthConsentPage = lazyGuarded(() => import('./components/OAuthConsentPage'), { page: true });
const QgisConnectPage = lazyGuarded(() => import('./components/QgisConnectPage'), { page: true });
const EmbedMapPage = lazyGuarded(() => import('./components/EmbedMapPage'), { page: true });

// Auth sends an expired or already used sign-in link back with the error in the
// address. Read here, before the auth client or the editor tidies it away.
const failedSignInLink = /[#&?]error_(code|description)=/.test(window.location.hash + window.location.search);

export function needsWorkspace(location = window.location) {
  const params = new URLSearchParams(location.search);
  return location.pathname !== '/' || ['intent', 'demo', 'claims', 'tenure', 'billing', 'code', 'project'].some((key) => params.has(key))
    || /access_token=|type=recovery|error_(code|description)=/.test((location.hash || '') + location.search);
}

// Keep the workspace mounted once opened, so a trip home cannot lose edits.
export default function AppRouter() {
  const { user, loading } = useAuth();
  // A direct admin visit must not initialize the map editor, drafts or demos.
  const [adminEntry, setAdminEntry] = useState(() => /^\/admin\/?$/.test(window.location.pathname));
  const [workspace, setWorkspace] = useState(() => needsWorkspace());
  const [help, setHelp] = useState(false);
  const [initialAction, setInitialAction] = useState(null);
  const [recentProjects, setRecentProjects] = useState([]);
  useEffect(() => {
    let cancelled = false;
    // Fresh visitors never load compression/export dependencies. Returning
    // local users retain their existing recent-map shortcuts.
    try {
      if (localStorage.getItem('mapviewer.projects.v1')) {
        import('./utils/projectStorage').then(({ listProjects }) => {
          if (!cancelled) setRecentProjects(listProjects());
        });
      }
    } catch { /* storage is optional */ }
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { if (!loading && user) setWorkspace(true); }, [loading, user]);
  useEffect(() => {
    const pop = () => {
      if (!/^\/admin\/?$/.test(window.location.pathname)) setAdminEntry(false);
      if (needsWorkspace()) setWorkspace(true);
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  const open = (params = {}, path = '/') => {
    const query = new URLSearchParams(params).toString();
    window.history.pushState({}, '', path + (query ? `?${query}` : ''));
    setWorkspace(true);
  };
  // The live investor web map, framed by other sites: the map alone, never the editor. vercel.json lets any
  // /embed/map/<x> be framed, so a malformed id still renders the embed page (as unavailable).
  const embedId = embedShareId(window.location.pathname);
  if (embedId || window.location.pathname.startsWith('/embed/map/')) return <React.Suspense fallback={<div className="shared-map-loading" role="status">Loading map…</div>}><EmbedMapPage shareId={embedId} /></React.Suspense>;
  // Supabase's OAuth server sends an assistant's account-connection request here.
  if (window.location.pathname === '/oauth/consent') {
    return <React.Suspense fallback={<div className="shared-map-loading" role="status">Loading…</div>}><OAuthConsentPage /></React.Suspense>;
  }
  // The QGIS plugin's "Sign in with browser" lands here to be approved.
  if (window.location.pathname === '/connect/qgis') {
    return <React.Suspense fallback={<div className="shared-map-loading" role="status">Loading…</div>}><QgisConnectPage /></React.Suspense>;
  }
  if (adminEntry) return <React.Suspense fallback={<div className="shared-map-loading" role="status">Opening analytics…</div>}>
    <AdminPage onExit={() => { window.history.pushState({}, '', '/'); setAdminEntry(false); }} />
  </React.Suspense>;
  if (workspace) return <React.Suspense fallback={<div className="shared-map-loading" role="status">Opening your workspace…</div>}><EditorApp initialAction={initialAction} failedSignInLink={failedSignInLink} /></React.Suspense>;
  return <>
    <LandingPage
      recentProjects={recentProjects}
      onOpenProject={(entry) => { setInitialAction({ type: 'project', entry }); open({ intent: 'resume' }); }}
      onOpenEditor={() => open({ intent: 'claims' })}
      onLoadSample={() => open({ demo: 'aurora_demo' })}
      onLoadSampleStyle={(demo) => open({ demo })}
      onSearchBCClaims={(query) => open({ intent: 'claims', ...(typeof query === 'string' && query.trim() ? { query: query.trim() } : {}) })}
      onUploadFile={() => open({ intent: 'claims-upload' })}
      onOpenAccount={() => open({}, '/dashboard')}
      onOpenTenureMonitor={() => open({}, '/tenure-monitor')}
      onShowHelp={() => setHelp(true)}
    />
    {help && <React.Suspense fallback={null}><HowToUseModal onClose={() => setHelp(false)} /></React.Suspense>}
  </>;
}
