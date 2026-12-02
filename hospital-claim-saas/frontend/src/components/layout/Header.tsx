import { LogOut } from "lucide-react";
import { useAuth } from "../../context/AuthContext";

export function Header() {
  const { user, logout } = useAuth();
  return (
    <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
      <div><p className="text-sm font-semibold text-slate-800">Hospital workspace</p><p className="text-xs text-slate-500">Tenant: {user?.hospitalId ?? "—"}</p></div>
      <div className="flex items-center gap-3">
        <span className="hidden text-right sm:block"><span className="block text-sm font-medium">{user?.name}</span><span className="text-xs text-slate-500">{user?.email}</span></span>
        <button onClick={logout} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Sign Out"><LogOut size={18} /></button>
      </div>
    </header>
  );
}
