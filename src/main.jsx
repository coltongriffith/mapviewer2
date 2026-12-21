import React from "react";
import ReactDOM from "react-dom/client";
import AppRouter from "./AppRouter";
import SessionTelemetry from "./components/SessionTelemetry";
import "./styles.css";
import ErrorBoundary from "./components/ErrorBoundary";
import { AuthProvider } from "./hooks/useAuth.jsx";
import RecoveryGate from "./components/RecoveryGate";
import { captureAttribution } from "./utils/attribution";
import { inject } from "@vercel/analytics";
import { installErrorReporting } from "./utils/errorReporter";
import { installPreloadGuard } from "./utils/preloadGuard";
import { ensureRandomUUID } from "./utils/ensureRandomUUID";

// A tab left open across a deploy reloads once for the new build (unless it has unsaved work).
installPreloadGuard();

// Record first-touch acquisition context immediately, before any deep-link
// effect strips the query string, so signup_completed can be attributed.
captureAttribution();

ensureRandomUUID();

if (import.meta.env.DEV) {
  import('./utils/leadCapture').then(({ exportLeadsCsv }) => { window.__exportLeads = exportLeadsCsv; });
}

inject();

// Capture uncaught errors and unhandled rejections (audit P1-12).
installErrorReporting();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <SessionTelemetry />
        <AppRouter />
        <RecoveryGate />
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>
);

// Remove the static SEO/crawler fallback once the app has painted, so real
// users only see the app (crawlers that don't run JS keep the static content).
// rAF waits for the first paint so there's no blank flash between the two.
requestAnimationFrame(() => {
  document.getElementById("seo-fallback")?.remove();
});
