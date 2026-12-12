import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { AppLayout } from "./components/layout/AppLayout";
import { ClaimDetailPage } from "./pages/ClaimDetailPage";
import { ClaimsListPage } from "./pages/ClaimsListPage";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { MailboxPage } from "./pages/MailboxPage";
import { RegisterPage } from "./pages/RegisterPage";
import { SettingsPage } from "./pages/SettingsPage";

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
