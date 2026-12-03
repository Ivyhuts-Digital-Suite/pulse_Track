import { Outlet } from "react-router-dom";
import { useMailAutoSync } from "../journey/useMailAutoSync";
import { Header } from "./Header";
import { Sidebar } from "./Sidebar";

export function AppLayout() {
  useMailAutoSync();
  return (
    <div className="min-h-screen md:flex">
      <Sidebar />
      <div className="min-w-0 flex-1"><Header /><main className="p-5 md:p-8"><Outlet /></main></div>
    </div>
  );
}
