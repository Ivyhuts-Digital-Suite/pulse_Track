import axios from "axios";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Activity, Loader2 } from "lucide-react";
import { QuickReferenceGuide } from "../components/auth/QuickReferenceGuide";
import { useAuth } from "../context/AuthContext";
import { demoStaffAccounts, isDemoStaffAccount } from "../data/demoStaff";
import { roleLabels } from "../data/roles";

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  /** The demo account being signed in with, while it is. */
  const [signingIn, setSigningIn] = useState("");
  if (user) return <Navigate to="/" replace />;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await signIn(email, password);
  }

  /** Fills the form with a demo account and signs in with it at once. */
  async function signInAs(account: string): Promise<void> {
    if (signingIn) return;
    setEmail(account);
    setPassword("Password@123");
    setSigningIn(account);
    try {
      await signIn(account, "Password@123");
    } finally {
      setSigningIn("");
    }
  }

  async function signIn(email: string, password: string): Promise<void> {
    setError("");
    try {
      await login(email, password);
      navigate("/", { replace: true });
    } catch (requestError) {
      if (axios.isAxiosError<{ message?: string }>(requestError)) {
        const message = requestError.response?.data.message;
        if (message) {
          setError(message);
        } else if (requestError.response?.status === 404) {
          setError("The sign-in API route was not found. Check the /api deployment routing.");
        } else if (requestError.response) {
          setError(`The sign-in service returned HTTP ${requestError.response.status}. Check the backend logs.`);
        } else {
          setError("Cannot reach the sign-in API. Check the backend service and /api routing.");
        }
      } else {
        setError("Sign in failed. Please try again.");
      }
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto grid max-w-7xl items-start gap-6 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6">
            <div className="flex items-center gap-3">
              <span className="rounded-xl bg-teal-700 p-2 text-white"><Activity /></span>
              <div><p className="text-sm font-semibold text-teal-700">Pulse Track</p><h1 className="text-2xl font-bold">Sign in</h1></div>
            </div>
            <p className="mt-3 text-sm text-slate-500">Sign in with your email and password, or choose a demo staff role.</p>
          </div>
          <form onSubmit={(event) => void submit(event)} className="space-y-4">
            <label className="block text-sm font-medium text-slate-700">
              Email
              <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Password
              <input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <button type="submit" disabled={Boolean(signingIn)} className="w-full rounded-lg bg-teal-700 py-2.5 font-semibold text-white transition hover:bg-teal-800 disabled:opacity-60">Sign in to Pulse Track</button>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-5">
            <p className="mb-3 text-xs font-medium text-slate-500">One-Click Demo Role Pills</p>
            <div className="grid grid-cols-2 gap-2">
              {demoStaffAccounts.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  disabled={Boolean(signingIn)}
                  aria-busy={signingIn === account.email}
                  onClick={() => void signInAs(account.email)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 transition hover:border-teal-600 hover:bg-teal-50 hover:text-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {signingIn === account.email && <Loader2 aria-hidden="true" size={14} className="animate-spin" />}
                  {roleLabels[account.role]}
                  {isDemoStaffAccount(account) && " (Demo Account)"}
                </button>
              ))}
            </div>
          </div>
          <p className="mt-5 text-center text-sm text-slate-600">
            No account yet?{" "}
            <Link to="/register" className="font-semibold text-teal-800 hover:underline">Create an account</Link>
          </p>
        </section>
        <QuickReferenceGuide />
      </div>
    </main>
  );
}
