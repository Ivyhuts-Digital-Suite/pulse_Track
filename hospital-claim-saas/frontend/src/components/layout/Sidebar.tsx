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
/** Mail this person has not yet seen in the Mailbox, received and sent together. */
function useUnseenMail(enabled: boolean): number {
  const [count, setCount] = useState(0);
  const { pathname } = useLocation();
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let latest = 0;
    const load = () => {
      const request = ++latest;
      void axiosClient.get<{ count: number }>("/gmail/mailbox/unseen")
        .then(({ data }) => !stopped && request === latest && setCount(data.count))
        .catch(() => undefined);
    };
    // Opening a Mailbox tab answers with what is still new, such as the other tab's mail.
    const seen = (event: Event) => {
      const left = (event as CustomEvent<{ count: number } | undefined>).detail?.count;
      if (typeof left === "number") { latest++; setCount(left); } else load();
    };
    // Mail can arrive without this screen syncing: from another screen, a push from Gmail or the server's own check.
    // The check pauses while the tab is hidden, and runs once as soon as it is visible again.
    let timer = 0;
    const whenVisible = () => {
      window.clearInterval(timer);
      if (document.visibilityState !== "visible") return;
      load();
      timer = window.setInterval(load, 60_000);
    };
    whenVisible();
    window.addEventListener("mail-updated", load);
    window.addEventListener("mailbox-count", load);
    window.addEventListener("mailbox-seen", seen);
    document.addEventListener("visibilitychange", whenVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("mail-updated", load);
      window.removeEventListener("mailbox-count", load);
      window.removeEventListener("mailbox-seen", seen);
      document.removeEventListener("visibilitychange", whenVisible);
    };
  }, [enabled, pathname]);
  return enabled ? count : 0;
}

export function Sidebar() {
  const { user } = useAuth();
  const unseen = useUnseenMail(canUseMailbox(user?.role));
  const shown = canUseMailbox(user?.role) ? [...links, { to: "/mailbox", label: "Mailbox", icon: Mail }] : links;
  return (
    <aside className="sticky top-0 z-30 flex h-28 w-full shrink-0 flex-col border-b border-line-edge bg-chrome p-3 text-ink md:h-screen md:border-b-0 md:border-r md:w-64 md:overflow-y-auto md:p-5">
      <div className="mb-2 flex items-center gap-3 md:mb-9">
        <span className="rounded-xl border border-line-strong bg-surface-2 p-2 text-gold"><Activity size={21} /></span>
        <div><p className="font-semibold">Pulse Track</p><p className="text-xs text-muted-dim">Claims workspace</p></div>
      </div>
      <nav className="flex gap-1 md:flex-col md:gap-2">
        {shown.map(({ to, label, icon: Icon }) => (
          // The open page: a 3px gold bar on a soft gold-to-plum pill, with a gold icon.
          <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) =>
            `flex items-center gap-1 rounded-lg px-1.5 py-2.5 text-xs sm:gap-2 sm:px-2 sm:text-sm md:gap-3 md:px-3 ${isActive ? "bg-gradient-to-r from-gold/[0.14] via-glow/25 to-glow/10 font-medium text-ink shadow-[inset_3px_0_0_0_rgb(var(--pt-gold))]" : "text-muted transition-colors hover:bg-surface-2 hover:text-ink"}`
          }>
            {({ isActive }) => (
              <>
                <Icon size={18} className={`hidden shrink-0 min-[375px]:block ${isActive ? "text-gold" : ""}`} />{label}
                {to === "/mailbox" && unseen > 0 && <span aria-label={`${unseen} new`} className="ml-auto rounded-full bg-gold px-1.5 text-[10px] font-bold leading-4 text-on-gold">{unseen > 99 ? "99+" : unseen}</span>}
              </>
            )}
          </NavLink>
        ))}
      </nav>
      <p className="mt-auto hidden pt-8 text-xs text-muted md:block">{user?.role?.replace("_", " ")}</p>
    </aside>
  );
}
