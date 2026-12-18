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
    <main className="min-h-screen bg-surface-3 px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto grid max-w-7xl items-start gap-6 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <section className="rounded-2xl border border-line bg-surface p-6 shadow-sm sm:p-8">
          <div className="mb-6">
            <div className="flex items-center gap-3">
              <span className="rounded-xl bg-gold p-2 text-on-gold"><Activity /></span>
              <div><p className="text-sm font-semibold text-ink">Pulse Track</p><h1 className="text-2xl font-bold">Sign in</h1></div>
            </div>
            <p className="mt-3 text-sm text-muted">Sign in with your email and password, or choose a demo staff role.</p>
          </div>
          <form onSubmit={(event) => void submit(event)} className="space-y-4">
            <label className="block text-sm font-medium text-muted">
              Email
              <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 block w-full rounded-lg border border-line px-3 py-2" />
            </label>
            <label className="block text-sm font-medium text-muted">
              Password
              <input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 block w-full rounded-lg border border-line px-3 py-2" />
            </label>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <button type="submit" disabled={Boolean(signingIn)} className="w-full rounded-lg bg-gold py-2.5 font-semibold text-on-gold transition hover:bg-gold-hover disabled:opacity-60">Sign in to Pulse Track</button>
          </form>

          <div className="mt-6 border-t border-line pt-5">
            <p className="mb-3 text-xs font-medium text-muted">One-Click Demo Role Pills</p>
            <div className="grid grid-cols-2 gap-2">
              {demoStaffAccounts.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  disabled={Boolean(signingIn)}
                  aria-busy={signingIn === account.email}
                  onClick={() => void signInAs(account.email)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm text-muted transition hover:border-line-strong hover:bg-surface-3 hover:text-ink disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {signingIn === account.email && <Loader2 aria-hidden="true" size={14} className="animate-spin" />}
                  {roleLabels[account.role]}
                  {isDemoStaffAccount(account) && " (Demo Account)"}
                </button>
              ))}
            </div>
          </div>
          <p className="mt-5 text-center text-sm text-muted">
            No account yet?{" "}
            <Link to="/register" className="font-semibold text-ink hover:underline">Create an account</Link>
          </p>
        </section>
        <QuickReferenceGuide />
      </div>
    </main>
  );
}
