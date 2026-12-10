import { roleDescriptions, roleLabels } from "../../data/roles";
const roleResponsibilities = (["TPA_DESK", "CLINICAL", "ADMIN"] as const).map((role) => ({ role: roleLabels[role], description: roleDescriptions[role] }));

const claimLifecycle = [
  { stage: "01 · Patient documents", detail: "Documents arrive by email or upload and are read automatically; the TPA / Insurance Desk checks and verifies them." },
  { stage: "02 · Hospital documents", detail: "The Clinical Team verifies the hospital's reports and bill; the TPA / Insurance Desk then confirms and creates the claim." },
  { stage: "03 · Insurer reply", detail: "The TPA / Insurance Desk submits the claim, answers queries and records the insurer's decision." },
  { stage: "04 · Claim payment", detail: "The TPA / Insurance Desk records the insurer's payment and reference." },
  { stage: "05 · Denial", detail: "If the claim is rejected, the patient is told and asked to pay the hospital." },
  { stage: "06 · Collect", detail: "The TPA / Insurance Desk confirms the settlement or the amount collected, and the claim closes." },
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
      <h3 className="mb-3 mt-6 text-sm font-semibold text-slate-900">Six-stage claim journey</h3>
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
