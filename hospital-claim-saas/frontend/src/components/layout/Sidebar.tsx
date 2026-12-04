import { NavLink } from "react-router-dom";
import { Activity, ClipboardList, LayoutDashboard, Settings } from "lucide-react";
import { useAuth } from "../../context/AuthContext";

const links = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/claims", label: "Claims", icon: ClipboardList },
  { to: "/settings", label: "Settings", icon: Settings },
];

/**
 * The logo and the navigation. Beside the page on wide screens, where it stays the full height of the window;
 * a bar across the top on narrow ones. It stays in place either way while the page scrolls.
 */
export function Sidebar() {
  const { user } = useAuth();
  return (
    <aside className="sticky top-0 z-30 flex h-28 w-full shrink-0 flex-col bg-slate-950 p-3 text-white md:h-screen md:w-64 md:overflow-y-auto md:p-5">
      <div className="mb-2 flex items-center gap-3 md:mb-9">
        <span className="rounded-xl bg-teal-500 p-2"><Activity size={21} /></span>
        <div><p className="font-semibold">Pulse Track</p><p className="text-xs text-slate-400">Claims workspace</p></div>
      </div>
      <nav className="flex gap-2 md:flex-col">
        {links.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) =>
            `flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm md:gap-3 md:px-3 ${isActive ? "bg-teal-700 text-white" : "text-slate-300 hover:bg-slate-800"}`
          }>
            <Icon size={18} />{label}
          </NavLink>
        ))}
      </nav>
      <p className="mt-auto hidden pt-8 text-xs text-slate-500 md:block">{user?.role?.replace("_", " ")}</p>
    </aside>
  );
}
