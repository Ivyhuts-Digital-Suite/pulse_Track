import { Check } from "lucide-react";
import { workflowLabels, workflowStages, type WorkflowStage } from "../../types";

export function StageStepper({ currentStage, isClosed = false }: { currentStage: WorkflowStage; isClosed?: boolean }) {
  const activeIndex = isClosed ? workflowStages.length : workflowStages.indexOf(currentStage);
  return (
    <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
      {workflowStages.map((stage, index) => (
        <li key={stage} className={`rounded-xl border p-3 ${index === activeIndex ? "border-teal-600 bg-teal-50" : index < activeIndex ? "border-teal-200 bg-teal-50/50" : "border-slate-200 bg-white"}`}>
          <span className={`mb-2 flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${index <= activeIndex ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-500"}`}>
            {index < activeIndex ? <Check size={15} /> : `0${index + 1}`}
          </span>
          <span className="text-xs font-medium text-slate-700">{workflowLabels[stage]}</span>
        </li>
      ))}
    </ol>
  );
}
