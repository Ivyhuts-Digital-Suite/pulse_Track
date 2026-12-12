import { Check, Lock, Minus, X } from "lucide-react";
import { stageShortTitles, type StageNumber, type StageTone, type StageView } from "../../types/journey";

const nodeClasses: Record<StageTone, string> = {
  done: "border-teal-700 bg-teal-700 text-white",
  current: "border-teal-700 bg-white text-teal-800 ring-4 ring-teal-600/15",
  attention: "border-amber-500 bg-amber-50 text-amber-800",
  denied: "border-rose-500 bg-rose-50 text-rose-700",
  pending: "border-slate-300 bg-white text-slate-500",
  na: "border-dashed border-slate-300 bg-slate-50 text-slate-400",
};

const labelClasses: Record<StageTone, string> = {
  done: "text-teal-800",
  current: "text-teal-800",
  attention: "text-amber-700",
  denied: "text-rose-700",
  pending: "text-slate-500",
  na: "text-slate-400",
};

/** The six-stage path. Every stage opens its pop-up. */
export function JourneyPath({
  stages,
  currentStage,
  closed,
  onSelect,
  compact = false,
}: {
  stages: StageView[];
  currentStage: StageNumber;
  closed: boolean;
  onSelect: (stage: StageNumber) => void;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "" : "mt-3 overflow-x-auto pb-1"}>
      <ol className={`flex items-start ${compact ? "gap-0" : "min-w-[640px]"}`} aria-label="Claim journey">
        {stages.map((stage, index) => {
          const description = `Stage ${stage.number}: ${stage.title} — ${stage.label}${stage.locked ? " (locked until stage 1 is verified)" : ""}`;
          return (
            <li key={stage.number} className={`relative ${compact ? "w-7" : "flex-1"}`}>
              {index > 0 && (
                <span aria-hidden="true" className={`absolute right-1/2 h-0.5 w-full ${compact ? "top-[11px]" : "top-[15px]"} ${stages[index - 1].tone === "done" ? "bg-teal-600" : "bg-slate-200"}`} />
              )}
              <button
                type="button"
                onClick={() => onSelect(stage.number)}
                title={description}
                aria-label={description}
                aria-current={!closed && stage.number === currentStage ? "step" : undefined}
                className="group relative z-10 flex w-full flex-col items-center rounded-lg px-0.5 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              >
                <span className={`flex items-center justify-center rounded-full border-2 text-xs font-semibold transition group-hover:scale-110 ${compact ? "h-6 w-6 text-[10px]" : "h-8 w-8"} ${nodeClasses[stage.tone]}`}>
                  {stage.tone === "done" ? <Check size={compact ? 12 : 15} /> : stage.tone === "denied" ? <X size={compact ? 12 : 15} /> : stage.tone === "na" ? <Minus size={compact ? 12 : 14} /> : stage.locked ? <Lock aria-hidden="true" size={compact ? 11 : 13} /> : stage.number}
                </span>
                {!compact && (
                  <>
                    <span className="mt-1.5 text-[11px] font-semibold leading-tight text-slate-800 group-hover:text-teal-800">{stageShortTitles[stage.number]}</span>
                    <span className={`mt-0.5 text-[10px] leading-tight ${labelClasses[stage.tone]}`}>{stage.label}</span>
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
