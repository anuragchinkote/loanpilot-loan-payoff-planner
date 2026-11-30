import { Info } from "lucide-react";
import { formatYearsShort } from "../utils/format";
import { Slider } from "./ui/slider";

interface TargetTermProps {
  value: number;
  maxMonth: number;
  currentPayoff?: number | null;
  onChange: (value: number) => void;
}

export function TargetTerm({ value, maxMonth, currentPayoff, onChange }: TargetTermProps) {
  const min = maxMonth >= 6 ? 6 : 1;
  const clamped = Math.min(maxMonth, Math.max(min, value));
  const mid = Math.max(min, Math.round(maxMonth / 2));

  return (
    <div className="relative mb-5 border-2 border-primary-container bg-surface-container-low p-5">
      <div className="mb-3 flex flex-col gap-3 min-[380px]:flex-row min-[380px]:items-start min-[380px]:justify-between min-[380px]:gap-4">
        <div className="min-w-0">
          <label
            htmlFor="target-slider"
            className="mt-0.5 block font-headline-md text-headline-md font-semibold text-primary"
          >
            Choose payoff month
          </label>
          <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">
            Choose the month you would like the loan paid off.
          </p>
        </div>
        <div className="inline-flex max-w-full items-center gap-1.5 self-start border border-primary-container bg-surface-container-lowest px-3 py-1.5 text-right min-[380px]:self-auto">
          <span className="break-words font-metric-md text-metric-md font-bold tabular-nums text-primary-container" id="target-display-badge">
            {clamped} mo
          </span>
          <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">
            ({formatYearsShort(clamped)})
          </span>
        </div>
      </div>

      <div className="py-3">
        <Slider
          id="target-slider"
          min={min}
          max={maxMonth}
          step={1}
          value={value}
          onValueChange={onChange}
          aria-label="Target payoff term in months"
        />
        <div className="mt-2 flex flex-wrap justify-between gap-x-2 gap-y-1 font-mono font-label-sm text-label-sm text-on-surface-variant">
          <span className="min-w-0 break-words">{min} mo</span>
          <span className="min-w-0 break-words">{mid} mo</span>
          <span className="min-w-0 break-words">{maxMonth} mo (tenure)</span>
        </div>
      </div>

      {currentPayoff != null && currentPayoff > 0 && (
        <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
          Your current loan pays off in about {currentPayoff} months. Choose an earlier month to pay
          more each month and finish sooner, or a later month to pay less each month.
        </p>
      )}

      <p className="mt-1 font-body-sm text-body-sm italic text-tertiary-container">
        LoanPilot works out the monthly payment needed to finish in your chosen month.
      </p>

      <div className="mt-4 border border-outline-variant/60 border-t bg-surface-container-lowest p-4 pt-4">
        <div className="mb-1.5 flex items-center gap-2">
          <Info aria-hidden="true" className="text-base text-primary-container" />
          <h3 className="font-label-md text-label-md font-semibold uppercase tracking-wide text-primary">
            How choosing a payoff month works
          </h3>
        </div>
        <p className="font-body-sm text-body-sm leading-relaxed text-on-surface-variant">
          Instead of choosing an extra amount, choose the month you would like the loan cleared.
          LoanPilot works out the monthly payment needed to reach a zero balance by then — it may be
          higher or lower than your current instalment — and shows how that compares with continuing
          as you are.
        </p>
      </div>
    </div>
  );
}