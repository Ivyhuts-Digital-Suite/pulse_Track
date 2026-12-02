import { useEffect, useState } from "react";
import { Mail, Users } from "lucide-react";
import { axiosClient } from "../api/axiosClient";
import { SmartCombobox } from "../components/SmartCombobox";
import { useAuth } from "../context/AuthContext";
import { getStaffDisplayName, mergeStaffAccounts, type StaffAccount } from "../data/demoStaff";
import { uniqueOptions, wardDepartmentPresets } from "../data/claimOptions";
import type { UserRole } from "../types";

type ManagedUser = StaffAccount;

const roleLabels: Record<UserRole, string> = {
  ADMIN: "Admin",
  FRONT_DESK: "Front Desk",
  TPA_DESK: "TPA Desk",
  CLINICAL: "Clinical",
};

export function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [updatingId, setUpdatingId] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    axiosClient.get<ManagedUser[]>(isAdmin ? "/users" : "/users/active")
      .then(({ data }) => {
        if (active) setUsers(data);
      })
      .catch(() => {
        if (active) setError("Unable to load hospital staff accounts.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAdmin, user]);

  async function updateStatus(staffUser: ManagedUser, status: "ACTIVE" | "REJECTED"): Promise<void> {
    setUpdatingId(staffUser._id);
    setError("");
    setNotice("");
    try {
      const { data } = await axiosClient.patch<ManagedUser>(`/users/${staffUser._id}/status`, { status });
      setUsers((previous) => previous.map((item) => item._id === staffUser._id ? data : item));
      setNotice(status === "ACTIVE"
        ? `${staffUser.name} can now sign in.`
        : `${staffUser.name}'s account was rejected.`);
    } catch {
      setError(`Unable to ${status === "ACTIVE" ? "approve" : "reject"} ${staffUser.name}'s account.`);
    } finally {
      setUpdatingId("");
    }
  }

  const pendingUsers = users.filter((staffUser) => staffUser.status === "PENDING_APPROVAL");
  const activeStaff = mergeStaffAccounts(users.filter((staffUser) => staffUser.status === "ACTIVE" && staffUser.isActive));
  const staffDepartmentOptions = uniqueOptions([
    ...wardDepartmentPresets,
    ...activeStaff.map((staffUser) => staffUser.department),
  ]);
  const visibleActiveStaff = departmentFilter
    ? activeStaff.filter((staffUser) => staffUser.department?.toLocaleLowerCase().includes(departmentFilter.trim().toLocaleLowerCase()))
    : activeStaff;

  return (
    <div>
      <h1 className="text-2xl font-bold">Settings</h1>
      <p className="mt-1 text-sm text-slate-500">Hospital team and integration settings.</p>

      {isAdmin && (
        <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-3">
            <Users className="text-teal-700" />
            <div>
              <h2 className="font-semibold">Pending Staff Approvals</h2>
              <p className="text-sm text-slate-500">Review staff accounts before granting hospital access.</p>
            </div>
          </div>
          {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
          {loading ? (
            <p className="mt-5 text-sm text-slate-500">Loading staff accounts…</p>
          ) : pendingUsers.length === 0 ? (
            <p className="mt-5 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">No staff accounts are awaiting approval.</p>
          ) : (
            <ul className="mt-5 divide-y divide-slate-100">
              {pendingUsers.map((staffUser) => (
                <li key={staffUser._id} className="flex flex-col gap-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-medium text-slate-900">{staffUser.name}</p>
                    <p className="mt-1 text-sm text-slate-600">{staffUser.email} · {roleLabels[staffUser.role]}</p>
                    {staffUser.department && <p className="mt-1 text-xs text-slate-500">{staffUser.department}</p>}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      disabled={Boolean(updatingId)}
                      onClick={() => void updateStatus(staffUser, "ACTIVE")}
                      className="rounded-md bg-teal-700 px-3 py-2 text-xs font-semibold text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {updatingId === staffUser._id ? "Activating…" : "Approve & Activate"}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(updatingId)}
                      onClick={() => void updateStatus(staffUser, "REJECTED")}
                      className="rounded-md border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {updatingId === staffUser._id ? "Rejecting…" : "Reject"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-3">
          <Users className="text-teal-700" />
          <div>
            <h2 className="font-semibold">Active Staff Directory</h2>
            <p className="text-sm text-slate-500">Demo staff and approved hospital accounts available to the team.</p>
          </div>
        </div>
        {!isAdmin && error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {loading && <p className="mt-4 text-sm text-slate-500">Loading active staff…</p>}
        <div className="mt-4 max-w-sm">
          <label htmlFor="staff-department-filter" className="block text-sm font-medium text-slate-700">Filter by department</label>
          <SmartCombobox
            id="staff-department-filter"
            value={departmentFilter}
            options={staffDepartmentOptions}
            onChange={setDepartmentFilter}
            placeholder="All departments or enter a department"
            menuHeading="Active staff departments"
          />
        </div>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visibleActiveStaff.map((staffUser) => (
            <li key={staffUser.email} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
              <p className="text-sm font-medium text-slate-900">{getStaffDisplayName(staffUser)}</p>
              <p className="mt-1 text-xs text-slate-600">{staffUser.email} · {roleLabels[staffUser.role]}</p>
              {staffUser.department && <p className="mt-1 text-xs text-slate-500">{staffUser.department}</p>}
            </li>
          ))}
        </ul>
        {!loading && visibleActiveStaff.length === 0 && <p className="mt-4 text-sm text-slate-500">No active staff match this department.</p>}
      </section>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-3"><Users className="text-teal-700" /><div><h2 className="font-semibold">Hospital team</h2><p className="text-sm text-slate-500">Manage tenant users and access roles.</p></div></div>
          <p className="mt-5 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
            {isAdmin ? "Staff approvals and access are managed above." : "Contact your hospital administrator to manage staff access."}
          </p>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5"><div className="flex items-center gap-3"><Mail className="text-teal-700" /><div><h2 className="font-semibold">Email sync</h2><p className="text-sm text-slate-500">Connect insurer and TPA mailboxes.</p></div></div><p className="mt-5 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">IMAP / SMTP integration is not configured yet.</p></section>
      </div>
    </div>
  );
}
