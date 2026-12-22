import { Suspense } from "react";
import { Outlet } from "react-router-dom";
import { useAutoExtract } from "../journey/useAutoExtract";
import { useMailAutoSync } from "../journey/useMailAutoSync";
import { ConfirmDialog } from "./ConfirmDialog";
import { EmailToasts } from "./EmailToasts";
import { Header } from "./Header";
import { PageLoading } from "./PageLoading";
import { Sidebar } from "./Sidebar";

export function AppLayout() {
  useMailAutoSync();
  useAutoExtract();
  return (
    <div className="min-h-screen md:flex">
      <Sidebar />
      <div className="min-w-0 flex-1"><Header /><main className="p-5 md:p-8"><Suspense fallback={<PageLoading />}><Outlet /></Suspense></main></div>
      <EmailToasts />
      <ConfirmDialog />
    </div>
  );
}
