import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";

import { AuthProvider, useAuth } from "./components/auth";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Loading, ToastProvider } from "./components/ui";
import LoginPage from "./pages/LoginPage";
import ProjectPage from "./pages/ProjectPage";
import ProjectsPage from "./pages/ProjectsPage";

const Workspace = lazy(() => import("./pages/Workspace"));

function Gate() {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <Loading />;
  if (!user) return <LoginPage next={loc.pathname + loc.search} />;
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/" element={<ProjectsPage />} />
        <Route path="/projects/:pid/*" element={<ProjectPage />} />
        <Route path="/tasks/:tid" element={<Workspace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <ToastProvider>
        <AuthProvider>
          <ErrorBoundary>
            <Gate />
          </ErrorBoundary>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
