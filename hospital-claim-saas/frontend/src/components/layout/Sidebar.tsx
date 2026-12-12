import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { axiosClient } from "../../api/axiosClient";
import { Activity, ClipboardList, LayoutDashboard, Mail, Settings } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { canUseMailbox } from "../../data/roles";

const links = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/claims", label: "Claims", icon: ClipboardList },
  { to: "/settings", label: "Settings", icon: Settings },
];

/**
 * The logo and the navigation. Beside the page on wide screens, where it stays the full height of the window;
 * a bar across the top on narrow ones. It stays in place either way while the page scrolls.
 */
/** New received mail this person can see in the Mailbox and has not opened it since. */
function useUnseenMail(enabled: boolean): number {
  const [count, setCount] = useState(0);
  const { pathname } = useLocation();
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    const load = () => void axiosClient.get<{ count: number }>("/gmail/mailbox/unseen")
      .then(({ data }) => !stopped && setCount(data.count))
      .catch(() => !stopped && setCount(0));
    const cleared = () => setCount(0);
    load();
    window.addEventListener("mail-updated", load);
    window.addEventListener("mailbox-seen", cleared);
    return () => {
      stopped = true;
      window.removeEventListener("mail-updated", load);
      window.removeEventListener("mailbox-seen", cleared);
    };
  }, [enabled, pathname]);
  return enabled ? count : 0;
}

export function Sidebar() {
  const { user } = useAuth();
  const unseen = useUnseenMail(canUseMailbox(user?.role));
  const shown = canUseMailbox(user?.role) ? [...links, { to: "/mailbox", label: "Mailbox", icon: Mail }] : links;
  return (
    <aside className="sticky top-0 z-30 flex h-28 w-full shrink-0 flex-col bg-slate-950 p-3 text-white md:h-screen md:w-64 md:overflow-y-auto md:p-5">
      <div className="mb-2 flex items-center gap-3 md:mb-9">
        <span className="rounded-xl bg-teal-500 p-2"><Activity size={21} /></span>
        <div><p className="font-semibold">Pulse Track</p><p className="text-xs text-slate-400">Claims workspace</p></div>
      </div>
      <nav className="flex gap-1 md:flex-col md:gap-2">
        {shown.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) =>
            `flex items-center gap-1 rounded-lg px-1.5 py-2.5 text-xs sm:gap-2 sm:px-2 sm:text-sm md:gap-3 md:px-3 ${isActive ? "bg-teal-700 text-white" : "text-slate-300 hover:bg-slate-800"}`
          }>
            <Icon size={18} className="hidden shrink-0 min-[375px]:block" />{label}
            {to === "/mailbox" && unseen > 0 && <span aria-label={`${unseen} new`} className="ml-auto rounded-full bg-amber-400 px-1.5 text-[10px] font-bold leading-4 text-slate-950">{unseen > 99 ? "99+" : unseen}</span>}
          </NavLink>
        ))}
      </nav>
      <p className="mt-auto hidden pt-8 text-xs text-slate-500 md:block">{user?.role?.replace("_", " ")}</p>
    </aside>
  );
}
