import { Check, Lock, Minus, X } from "lucide-react";
import { stageShortTitles, type StageNumber, type StageTone, type StageView } from "../../types/journey";

const nodeClasses: Record<StageTone, string> = {
  done: "border-emerald-300 bg-emerald-50 text-emerald-700",
  current: "border-ink/70 bg-surface-2 text-ink ring-4 ring-line",
  attention: "border-amber-500 bg-amber-50 text-amber-800",
  denied: "border-rose-500 bg-rose-50 text-rose-700",
  pending: "border-line bg-surface text-muted",
  na: "border-dashed border-line bg-surface-2 text-muted-dim",
};

const labelClasses: Record<StageTone, string> = {
  done: "text-ink",
  current: "text-ink",
  attention: "text-amber-700",
  denied: "text-rose-700",
  pending: "text-muted",
  na: "text-muted-dim",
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
                <span aria-hidden="true" className={`absolute right-1/2 h-0.5 w-full ${compact ? "top-[11px]" : "top-[15px]"} ${stages[index - 1].tone === "done" ? "bg-emerald-500/45" : "bg-surface-4"}`} />
              )}
              <button
                type="button"
                onClick={() => onSelect(stage.number)}
                title={description}
                aria-label={description}
                aria-current={!closed && stage.number === currentStage ? "step" : undefined}
                className="group relative z-10 flex w-full flex-col items-center rounded-lg px-0.5 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
              >
                <span className={`flex items-center justify-center rounded-full border-2 text-xs font-semibold transition group-hover:scale-110 ${compact ? "h-6 w-6 text-[10px]" : "h-8 w-8"} ${nodeClasses[stage.tone]}`}>
                  {stage.tone === "done" ? <Check size={compact ? 12 : 15} /> : stage.tone === "denied" ? <X size={compact ? 12 : 15} /> : stage.tone === "na" ? <Minus size={compact ? 12 : 14} /> : stage.locked ? <Lock aria-hidden="true" size={compact ? 11 : 13} /> : stage.number}
                </span>
                {!compact && (
                  <>
                    <span className="mt-1.5 text-[11px] font-semibold leading-tight text-ink group-hover:text-ink">{stageShortTitles[stage.number]}</span>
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
