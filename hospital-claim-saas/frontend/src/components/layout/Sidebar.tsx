import { NavLink } from "react-router-dom";
import { Activity, ClipboardList, LayoutDashboard, Settings } from "lucide-react";
import { useAuth } from "../../context/AuthContext";

const links = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/claims", label: "Claims", icon: ClipboardList },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function Sidebar() {
  const { user } = useAuth();
  return (
    <aside className="flex w-full flex-col bg-slate-950 p-5 text-white md:min-h-screen md:w-64">
      <div className="mb-9 flex items-center gap-3">
        <span className="rounded-xl bg-teal-500 p-2"><Activity size={21} /></span>
        <div><p className="font-semibold">Pulse Track</p><p className="text-xs text-slate-400">Pulse Track — Claims workspace</p></div>
      </div>
      <nav className="flex gap-2 md:flex-col">
        {links.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) =>
            `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${isActive ? "bg-teal-700 text-white" : "text-slate-300 hover:bg-slate-800"}`
          }>
            <Icon size={18} />{label}
          </NavLink>
        ))}
      </nav>
      <p className="mt-auto hidden pt-8 text-xs text-slate-500 md:block">{user?.role?.replace("_", " ")}</p>
    </aside>
  );
}
