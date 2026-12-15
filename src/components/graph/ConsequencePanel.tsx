import type { ConsequenceForecast, ConsequenceLesson } from "@/lib/neural-consequence";
import { lessonDisplay } from "@/lib/consequence-explain";
import { cn } from "@/lib/utils";

type Props = {
  lesson: ConsequenceLesson | null;
  /** the anonymised industry benchmark, when the company has no history yet */
  industry?: ConsequenceForecast["industry"];
  className?: string;
};

const KIND_LABEL: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "Protected",
  "blind-spot": "Blind spot",
  "over-guard": "Over-guarded",
  "stable-path": "Stable",
  unproven: "Learning",
};

/** "Changes here break 31% ±3 of the time. Our guard was right 83% (n=6)." */
function calibrationLine(lesson: ConsequenceLesson) {
  const calibration = lesson.calibration;
  if (!calibration?.resolved) return null;
  const rate = calibration.breakRate
    ? `${Math.round(calibration.breakRate.center * 100)}% ±${Math.round((calibration.breakRate.high - calibration.breakRate.low) * 50)}`
    : "—";
  const flagged =
    calibration.falseAlarms + Math.round((calibration.recall ?? 0) * calibration.breaks);
  const right =
    calibration.gateRightPercent === null ? "—" : `${calibration.gateRightPercent}% (n=${flagged})`;
  return `Changes here break ${rate} of the time. Our guard was right ${right}.`;
}
const KIND_TITLE: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "Treat this path as protected",
  "blind-spot": "Our guard was too confident here",
  "over-guard": "Our guard cried wolf here",
  "stable-path": "This path has been stable",
  unproven: "Not enough outcomes yet",
};

const KIND_TONE: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "text-amber-600 dark:text-amber-400",
  "blind-spot": "text-rose-600 dark:text-rose-400",
  "over-guard": "text-sky-600 dark:text-sky-400",
  "stable-path": "text-emerald-600 dark:text-emerald-400",
  unproven: "text-muted-foreground",
};

/**
 * Shows what the company actually learned on this path. Deliberately honest:
 * when there is no outcome evidence yet it says so instead of guessing.
 */
export function ConsequencePanel({ lesson, industry, className }: Props) {
  if (!lesson) {
    return (
      <div className={cn("space-y-2", className)}>
        {industry ? (
          <div className="space-y-1">
            <p className="text-xs text-foreground">{industry.headline}</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {industry.detail} An anonymised industry benchmark — your own history will take over
              as soon as Napier observes your first outcomes here.
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            No consequence history for this path yet. Napier will start neutral and learn from the
            first real CI outcome.
          </p>
        )}
      </div>
    );
  }

  const unproven = lesson.kind === "unproven";
  const confidencePercent = Math.round(lesson.confidence * 100);

  return (
    <div className={cn("space-y-2.5", className)}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={cn("text-[11px] font-semibold", KIND_TONE[lesson.kind])}>
          {KIND_LABEL[lesson.kind]}
        </span>
        <span className="text-xs text-foreground">{KIND_TITLE[lesson.kind] ?? lesson.title}</span>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {lessonDisplay(lesson).summary}
      </p>
      {calibrationLine(lesson) && (
        <p className="text-xs leading-relaxed text-foreground">{calibrationLine(lesson)}</p>
      )}
      {!unproven && (
        <div className="space-y-1">
          <div className="h-1 overflow-hidden rounded-full bg-background">
            <div
              className="bg-primary h-full rounded-full transition-all"
              style={{ width: `${confidencePercent}%` }}
            />
          </div>
          <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px]">
            <span>confidence {confidencePercent}%</span>
            <span>
              {lesson.breaks}/{lesson.resolved} broke
            </span>
            <span>
              caught {lesson.caught} · missed {lesson.misses}
            </span>
            <span>
              {lesson.lift >= 1 ? `${lesson.lift}× baseline` : `${lesson.lift}× baseline`}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
