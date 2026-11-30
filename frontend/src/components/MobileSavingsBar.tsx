import type { LoanPlanResponse } from "../types/loan";
import {
  compactINR,
  formatDurationShort,
  hasMoneyValue,
  isNegativeMoney,
} from "../utils/format";

interface MobileSavingsBarProps {
  comparison: LoanPlanResponse["comparison"];
  updating?: boolean;
}

/** Compact, always-visible result summary for narrow screens. The values come
 *  from the same live comparison as the full results panel, so dragging a plan
 *  slider updates the bar without scrolling back up. */
export function MobileSavingsBar({ comparison, updating = false }: MobileSavingsBarProps) {
  const interestAvailable = hasMoneyValue(comparison.interest_saved);
  const interestText = interestAvailable
    ? `${isNegativeMoney(comparison.interest_saved) ? "−" : ""}${compactINR(
        comparison.interest_saved.replace(/^-/, ""),
      )}`
    : "—";
  const monthsAvailable = Number.isFinite(comparison.months_saved);
  const timeText = monthsAvailable ? formatDurationShort(comparison.months_saved) : "—";

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 border-t border-outline-variant bg-surface-container-lowest px-4 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-4px_16px_rgba(10,31,30,0.08)] sm:hidden"
      role="group"
      aria-label="Savings summary"
    >
      <div className="mx-auto flex max-w-[1200px] items-center gap-3">
        <div className="min-w-0 flex-1">
          <span className="block font-label-sm text-label-sm text-on-surface-variant">
            Interest saved
          </span>
          <span
            id="mobile-interest-saved"
            className="block break-words font-headline-sm text-headline-sm font-serif tabular-nums text-primary"
          >
            {interestText}
          </span>
        </div>
        <div className="h-9 w-px shrink-0 bg-outline-variant" aria-hidden="true" />
        <div className="min-w-0 flex-1 pl-1">
          <span className="block font-label-sm text-label-sm text-on-surface-variant">
            Time saved
          </span>
          <span
            id="mobile-time-saved"
            className="block break-words font-headline-sm text-headline-sm font-serif tabular-nums text-primary"
          >
            {timeText}
          </span>
        </div>
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${updating ? "bg-tertiary" : "bg-primary-container"}`}
          aria-label={updating ? "Updating" : "Up to date"}
          role="img"
        />
      </div>
    </div>
  );
}
