import { lazy } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { AppLayout } from "./components/layout/AppLayout";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";

// Loaded when first opened; AppLayout shows a loading line in the page area meanwhile.
const ClaimDetailPage = lazy(() => import("./pages/ClaimDetailPage").then((module) => ({ default: module.ClaimDetailPage })));
const ClaimsListPage = lazy(() => import("./pages/ClaimsListPage").then((module) => ({ default: module.ClaimsListPage })));
const MailboxPage = lazy(() => import("./pages/MailboxPage").then((module) => ({ default: module.MailboxPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then((module) => ({ default: module.SettingsPage })));

function ProtectedRoutes() {
  const { user, token } = useAuth();
  return user && token ? <Outlet /> : <Navigate to="/login" replace />;
}

function ApplicationRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route element={<ProtectedRoutes />}>
        <Route element={<AppLayout />}>
          <Route index element={<DashboardPage />} />
          <Route path="/overview" element={<DashboardPage />} />
          <Route path="/claims" element={<ClaimsListPage />} />
          <Route path="/claims/:id" element={<ClaimDetailPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/mailbox" element={<MailboxPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return <AuthProvider><BrowserRouter><ApplicationRoutes /></BrowserRouter></AuthProvider>;
}
