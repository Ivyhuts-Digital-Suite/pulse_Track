import axios from "axios";
import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { axiosClient } from "../api/axiosClient";
import { SmartCombobox } from "../components/SmartCombobox";
import { QuickReferenceGuide } from "../components/auth/QuickReferenceGuide";
import { wardDepartmentPresets } from "../data/claimOptions";
import { useAuth } from "../context/AuthContext";
import type { UserRole } from "../types";

const roles: Array<{ value: UserRole; label: string; description: string }> = [
  { value: "FRONT_DESK", label: "Front Desk", description: "Patient Registration, KYC & Final Billing" },
  { value: "TPA_DESK", label: "TPA Desk", description: "Policy Verification, Pre-Auth & Claim Settlement" },
  { value: "CLINICAL", label: "Clinical", description: "Medical Estimates, Treatment & Discharge Summary" },
  { value: "ADMIN", label: "Admin", description: "System Oversight, Staff Approval & Tenant Config" },
];

const departmentsByRole: Record<UserRole, string[]> = {
  FRONT_DESK: ["Front Desk / Admissions", "Patient Registration", "Billing"],
  TPA_DESK: ["TPA & Insurance Cell", "Policy Verification", "Claims & Settlement"],
  CLINICAL: ["General Surgery", "Medicine", "Orthopedics", "Emergency", "Nursing"],
  ADMIN: ["Administration", "IT & Systems", "Hospital Operations"],
};
type DepartmentsByRole = Partial<Record<UserRole, string[]>>;

function uniqueDepartments(departments: string[]): string[] {
  const options = new Map<string, string>();
  for (const department of departments) {
    const trimmed = department.trim();
    if (trimmed && !options.has(trimmed.toLocaleLowerCase())) options.set(trimmed.toLocaleLowerCase(), trimmed);
  }
  return [...options.values()];
}

interface RegistrationForm {
  fullName: string;
  email: string;
  department: string;
  password: string;
  confirmPassword: string;
}

const emptyForm: RegistrationForm = {
  fullName: "",
  email: "",
  department: "",
  password: "",
  confirmPassword: "",
};

export function RegisterPage() {
  const { user } = useAuth();
  const [form, setForm] = useState(emptyForm);
  const [role, setRole] = useState<UserRole | null>(null);
  const [liveDepartments, setLiveDepartments] = useState<DepartmentsByRole>({});
  const [departmentLoadError, setDepartmentLoadError] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    axiosClient.get<DepartmentsByRole>("/auth/departments")
      .then(({ data }) => setLiveDepartments(data))
      .catch(() => setDepartmentLoadError("Unable to load current department options. You can still choose a preset or enter one."));
  }, []);

  if (user) return <Navigate to="/" replace />;

  function updateForm(field: keyof RegistrationForm, value: string): void {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  const departmentOptions = role
    ? uniqueDepartments([
      ...departmentsByRole[role],
      ...wardDepartmentPresets,
      ...Object.values(liveDepartments).flatMap((departments) => departments ?? []),
    ])
    : [];

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (!role) {
      setError("Select your staff role to continue.");
      return;
    }
    if (form.password.length < 8) {
      setError("Password must contain at least 8 characters.");
      return;
    }
    if (form.password !== form.confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const department = form.department.trim();
      const { data } = await axiosClient.post<{ message: string }>("/auth/register", {
        fullName: form.fullName,
        email: form.email,
        password: form.password,
        role,
        ...(department ? { department } : {}),
      });
      setSuccess(data.message);
      setForm(emptyForm);
      setRole(null);
    } catch (requestError) {
      const message = axios.isAxiosError<{ message?: string }>(requestError)
        ? requestError.response?.data.message
        : undefined;
      setError(message ?? "Unable to create your account. Check your details and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto grid max-w-7xl items-start gap-6 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6">
            <p className="text-sm font-semibold text-teal-700">Pulse Track</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">Create your account</h1>
            <p className="mt-2 text-sm text-slate-500">Choose your hospital role and enter your staff details.</p>
          </div>

          <form onSubmit={(event) => void submit(event)} className="space-y-5">
            <fieldset>
              <legend className="mb-3 text-sm font-semibold text-slate-800">Choose your role <span className="text-red-600">*</span></legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {roles.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={role === item.value}
                    onClick={() => {
                      setRole(item.value);
                      setForm((previous) => ({ ...previous, department: "" }));
                    }}
                    className={`rounded-xl border p-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                      role === item.value
                        ? "border-teal-700 bg-teal-50 ring-1 ring-teal-700"
                        : "border-slate-200 bg-white hover:border-teal-400 hover:bg-slate-50"
                    }`}
                  >
                    <span className="block text-sm font-semibold text-slate-900">{item.label}</span>
                    <span className="mt-1 block text-xs leading-5 text-slate-600">{item.description}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
                Full Name <span className="text-red-600">*</span>
                <input required maxLength={120} autoComplete="name" value={form.fullName} onChange={(event) => updateForm("fullName", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
                Email <span className="text-red-600">*</span>
                <input required type="email" maxLength={254} autoComplete="email" value={form.email} onChange={(event) => updateForm("email", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
                Department
                <SmartCombobox
                  id="register-department"
                  disabled={!role}
                  value={form.department}
                  options={departmentOptions}
                  onChange={(value) => updateForm("department", value)}
                  placeholder={role ? "Choose or enter a department (optional)" : "Select a role first"}
                  menuHeading="Role presets and active hospital departments"
                />
                {role && departmentLoadError && <span role="status" className="mt-1 block text-xs text-amber-700">{departmentLoadError}</span>}
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Password <span className="text-red-600">*</span>
                <input required type="password" minLength={8} maxLength={128} autoComplete="new-password" value={form.password} onChange={(event) => updateForm("password", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Confirm Password <span className="text-red-600">*</span>
                <input required type="password" minLength={8} maxLength={128} autoComplete="new-password" value={form.confirmPassword} onChange={(event) => updateForm("confirmPassword", event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
            </div>

            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              An administrator must activate the account before you can sign in.
            </p>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            {success && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{success}</p>}
            <button type="submit" disabled={submitting} className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-400">
              {submitting ? "Creating Account…" : "Create Account"}
            </button>
          </form>

          <p className="mt-5 text-center text-sm text-slate-600">
            Already registered?{" "}
            <Link to="/login" className="font-semibold text-teal-800 hover:underline">Sign in</Link>
          </p>
        </section>
        <QuickReferenceGuide />
      </div>
    </main>
  );
}
