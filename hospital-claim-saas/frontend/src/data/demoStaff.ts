import type { UserRole } from "../types";

export type StaffStatus = "ACTIVE" | "PENDING_APPROVAL" | "REJECTED";

export interface StaffAccount {
  _id: string;
  name: string;
  email: string;
  role: UserRole;
  department?: string;
  status: StaffStatus;
  isActive: boolean;
}

export const demoStaffAccounts: StaffAccount[] = [
  {
    _id: "demo-front-desk",
    name: "Front Desk User",
    email: "frontdesk@hospital.com",
    role: "FRONT_DESK",
    department: "Front Desk / Admissions",
    status: "ACTIVE",
    isActive: true,
  },
  {
    _id: "demo-tpa-desk",
    name: "TPA Desk User",
    email: "tpa@hospital.com",
    role: "TPA_DESK",
    department: "TPA & Insurance Cell",
    status: "ACTIVE",
    isActive: true,
  },
  {
    _id: "demo-clinical",
    name: "Clinical User",
    email: "clinical@hospital.com",
    role: "CLINICAL",
    department: "General Surgery",
    status: "ACTIVE",
    isActive: true,
  },
  {
    _id: "demo-admin",
    name: "Hospital Admin",
    email: "admin@hospital.com",
    role: "ADMIN",
    department: "Administration",
    status: "ACTIVE",
    isActive: true,
  },
];

const demoAccountEmails = new Set([
  "frontdesk@hospital.com",
  "clinical@hospital.com",
  "tpa@hospital.com",
  "admin@hospital.com",
]);

export function isDemoStaffAccount(account: Pick<StaffAccount, "email">): boolean {
  return demoAccountEmails.has(account.email.trim().toLowerCase());
}

export function getStaffDisplayName(account: Pick<StaffAccount, "name" | "email">): string {
  return isDemoStaffAccount(account) ? `${account.name} (Demo Account)` : account.name;
}

export function mergeStaffAccounts(activeAccounts: StaffAccount[]): StaffAccount[] {
  const merged = new Map<string, StaffAccount>();
  for (const account of demoStaffAccounts) {
    merged.set(account.email.toLowerCase(), account);
  }
  for (const account of activeAccounts) {
    if (account.status !== "ACTIVE" || !account.isActive) continue;
    const email = account.email.trim().toLowerCase();
    const demoAccount = merged.get(email);
    merged.set(email, {
      ...demoAccount,
      ...account,
      _id: account._id || demoAccount?._id || email,
      department: account.department?.trim() || demoAccount?.department,
    });
  }
  return [...merged.values()].sort((first, second) => first.name.localeCompare(second.name));
}
