const roleResponsibilities = [
  { role: "Front Desk", description: "Patient Registration, KYC & Final Billing" },
  { role: "TPA Desk", description: "Policy Verification, Pre-Auth & Claim Settlement" },
  { role: "Clinical", description: "Medical Estimates, Treatment & Discharge Summary" },
  { role: "Admin", description: "System Oversight, Staff Approval & Tenant Config" },
];

const claimLifecycle = [
  { stage: "01 · Register", detail: "Front Desk captures patient details, consent and ID proof." },
  { stage: "02 · Assess & verify", detail: "Clinical records diagnosis and plan; TPA Desk verifies KYC and policy." },
  { stage: "03 · Pre-authorize", detail: "Clinical provides the estimate; TPA Desk records the pre-authorization decision." },
  { stage: "04 · Treat & monitor", detail: "Clinical records treatment progress and enhancement needs." },
  { stage: "05 · Discharge", detail: "Clinical completes the summary; Front Desk finalizes the bill." },
  { stage: "06 · Submit claim", detail: "TPA Desk dispatches the final packet and handles insurer queries." },
  { stage: "07 · Settle & close", detail: "TPA Desk records payout, deductions and settlement reference." },
];

export function QuickReferenceGuide() {
  return (
    <aside className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Quick Reference Guide</h2>
        <p className="mt-1 text-sm text-slate-500">Roles and handoffs across the hospital claim lifecycle.</p>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {roleResponsibilities.map(({ role, description }) => (
          <section key={role} className="rounded-xl bg-slate-50 p-3">
            <h3 className="text-sm font-semibold text-slate-800">{role}</h3>
            <p className="mt-1 text-xs leading-5 text-slate-600">{description}</p>
          </section>
        ))}
      </div>
      <h3 className="mb-3 mt-6 text-sm font-semibold text-slate-900">Seven-stage claim lifecycle</h3>
      <ol className="space-y-3">
        {claimLifecycle.map(({ stage, detail }) => (
          <li key={stage} className="flex gap-3">
            <span className="mt-0.5 h-fit shrink-0 rounded-full bg-teal-50 px-2 py-1 text-[10px] font-semibold text-teal-800">{stage.slice(0, 2)}</span>
            <div>
              <p className="text-xs font-semibold text-slate-800">{stage.slice(5)}</p>
              <p className="mt-0.5 text-xs leading-5 text-slate-600">{detail}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-5 rounded-lg border border-indigo-100 bg-indigo-50/60 p-3 text-xs leading-5 text-indigo-900">
        Admin oversees all stages, activates staff accounts and manages tenant configuration.
      </p>
    </aside>
  );
}
