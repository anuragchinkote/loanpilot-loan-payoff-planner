import { useState } from "react";
import { cleanAmount, formatINR, groupIndian, inrHelperText } from "../utils/format";
import { cn } from "../lib/utils";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Slider } from "./ui/slider";

interface ExtraPaymentSliderProps {
  value: number;
  baseInstalment: string;
  onChange: (value: number) => void;
  disabled?: boolean;
  guide?: boolean;
}

const MIN_EXTRA = 0;
const MIN_SCALE = 25000;
const EXTRA_INPUT_HELPER = "Whole rupees. Leave blank to keep the current amount.";

// Dynamic ceiling so big loans get a meaningful slider scale instead of a fixed ₹25k.
const defaultMaxFor = (baseNum: number, value: number) => {
  const scale = Math.max(MIN_SCALE, Math.ceil(Math.max(baseNum, value) / 25000) * 25000);
  return scale;
};

const stepFor = (max: number) => (max >= 100000 ? 2500 : max >= 50000 ? 1000 : 500);

const parseAmount = (value: string): number =>
  Number(value.replace(/[₹,\s]/g, ""));

type ParsedAmountInput = {
  draft: string;
  amount?: number;
  error?: string;
};

/** Keeps the visible draft as a string while the committed value stays numeric. */
function parseAmountInput(raw: string): ParsedAmountInput {
  if (raw.trim() === "") return { draft: "" };

  const cleaned = cleanAmount(raw);
  if (!/^\d+$/.test(cleaned)) {
    return {
      draft: raw,
      error: /[-−]/.test(raw)
        ? "Enter ₹0 or more."
        : "Enter a whole amount in rupees.",
    };
  }

  const digits = cleaned.replace(/^0+(?=\d)/, "") || "0";
  const amount = Number(digits);
  if (!Number.isSafeInteger(amount)) {
    return { draft: groupIndian(digits), error: "Enter a smaller whole-rupee amount." };
  }

  return { draft: groupIndian(digits), amount };
}

export function ExtraPaymentSlider({
  value,
  baseInstalment,
  onChange,
  disabled,
  guide,
}: ExtraPaymentSliderProps) {
  // `draft` is only the text currently being edited. An empty or invalid draft
  // is never committed to `value`, so it cannot become a calculation payload.
  const [draft, setDraft] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);

  const baseNum = parseAmount(baseInstalment);
  const sliderMax = defaultMaxFor(baseNum, value);
  const sliderStep = stepFor(sliderMax);
  // Native range inputs snap programmatic values to their step. Use the
  // original coarse step whenever the amount matches it, and ₹1 only when an
  // exact entered amount needs to stay visible on the thumb.
  const effectiveStep =
    Number.isFinite(value) && Number.isInteger(value) && value % sliderStep === 0
      ? sliderStep
      : 1;
  const stepCount = Math.max(4, Math.round(sliderMax / sliderStep));
  const midLabel = Math.round((sliderStep * stepCount) / 2 / 5000) * 5000;
  const safeValue = Math.min(value, sliderMax);
  const totalNum = Number.isFinite(baseNum) ? baseNum + safeValue : safeValue;
  const extraHelper = inrHelperText(String(value));
  const displayedAmount = draft ?? groupIndian(String(value));

  const handleSliderChange = (next: number) => {
    setDraft(null);
    setInputError(null);
    onChange(next);
  };

  const handleInputChange = (raw: string) => {
    const parsed = parseAmountInput(raw);
    setDraft(parsed.draft);
    setInputError(parsed.error ?? null);
    if (parsed.amount !== undefined) onChange(parsed.amount);
  };

  const handleInputBlur = () => {
    // Keep an invalid draft visible so the user can correct it. Otherwise,
    // fall back to the last committed numeric value.
    if (draft === "" || !inputError) {
      setDraft(null);
      if (draft === "") setInputError(null);
    }
  };

  return (
    <div
      id="extra-slider"
      className={cn(
        "mb-4 scroll-mt-24 border border-outline-variant bg-surface-container-lowest p-4 md:p-5",
        guide && "border-primary",
      )}
    >
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <label
            htmlFor="extra-slider"
            className="block font-headline-md text-headline-md text-primary"
          >
            Extra monthly payment
          </label>
          <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">
            How much more would you like to pay each month?
          </p>
        </div>
        <div className="flex max-w-full items-baseline gap-1.5 border-b border-outline-variant pb-1 text-right">
          <span
            id="slider-display-badge"
            className="max-w-full break-all font-metric-md text-metric-md font-semibold tabular-nums text-primary"
          >
            {formatINR(String(value), 0)}
          </span>
          <span className="shrink-0 font-label-sm text-label-sm text-on-surface-variant">/ mo</span>
        </div>
      </div>

      <div className="border-t border-outline-variant pt-4">
        <div className="grid gap-4 min-[600px]:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] min-[600px]:items-start">
          <div className="min-w-0">
            <Label htmlFor="extra-amount-input" className="font-label-md text-label-md">
              Exact extra monthly payment
            </Label>
            <div
              className={cn(
                "flex h-11 min-w-0 items-stretch border border-outline-variant bg-surface-container-lowest focus-within:border-primary focus-within:ring-1 focus-within:ring-primary",
                inputError && "border-error focus-within:border-error focus-within:ring-error",
              )}
            >
              <span
                aria-hidden="true"
                className="inline-flex shrink-0 items-center border-r border-outline-variant bg-surface-container-low px-2.5 font-body-md text-body-md text-on-surface-variant"
              >
                ₹
              </span>
              <Input
                id="extra-amount-input"
                className="min-w-0 flex-1 border-0 bg-transparent px-2 py-0 text-right font-body-md text-body-md tabular-nums focus:outline-none"
                inputMode="numeric"
                pattern="[0-9,]*"
                autoComplete="off"
                placeholder="e.g. 5,000"
                value={displayedAmount}
                disabled={disabled}
                onChange={(event) => handleInputChange(event.target.value)}
                onBlur={handleInputBlur}
                aria-invalid={Boolean(inputError)}
                aria-describedby={
                  inputError ? "extra-amount-input-error" : "extra-amount-input-helper"
                }
              />
              <span
                aria-hidden="true"
                className="inline-flex shrink-0 items-center border-l border-outline-variant bg-surface-container-low px-2.5 font-body-sm text-body-sm text-on-surface-variant"
              >
                /mo
              </span>
            </div>
            {inputError ? (
              <p
                id="extra-amount-input-error"
                role="alert"
                className="mt-1 font-body-sm text-body-sm text-error"
              >
                {inputError}
              </p>
            ) : (
              <p
                id="extra-amount-input-helper"
                className="mt-1 font-body-sm text-body-sm text-on-surface-variant"
              >
                {EXTRA_INPUT_HELPER}
              </p>
            )}
          </div>

          <div className="min-w-0">
            <p className="mb-1 font-label-md text-label-md text-on-surface-variant">
              Or use the slider
            </p>
            <div className="flex h-11 items-center gap-3">
              <Slider
                id="extra-slider-range"
                min={MIN_EXTRA}
                max={sliderMax}
                step={effectiveStep}
                value={value}
                disabled={disabled}
                onValueChange={handleSliderChange}
                aria-label="Extra monthly payment"
                aria-describedby="extra-amount-helper"
                className="min-w-0 flex-1"
              />
              <span className="shrink-0 font-body-sm text-body-sm tabular-nums text-on-surface-variant">
                {formatINR(String(sliderMax), 0)}
              </span>
            </div>
            <div className="mt-1 flex justify-between gap-2 font-body-sm text-body-sm tabular-nums text-on-surface-variant">
              <span className="min-w-0 break-words">₹0</span>
              <span className="min-w-0 break-words">{formatINR(String(midLabel), 0)}</span>
              <span className="min-w-0 break-words">Max</span>
            </div>
          </div>
        </div>

        <p
          id="extra-amount-helper"
          className="mt-3 font-body-sm text-body-sm text-on-surface-variant tabular-nums"
        >
          {extraHelper || "We'll show this in lakh/crore as you type."}
        </p>
        {guide && (
          <p
            role="status"
            className="mt-2 font-body-sm text-body-sm text-primary"
          >
            Drag the slider to choose an extra monthly amount.
          </p>
        )}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 border-t border-outline-variant pt-3 font-body-sm text-body-sm min-[360px]:grid-cols-3">
        <div className="min-w-0">
          <span className="block font-label-sm text-label-sm text-on-surface-variant">
            Current payment
          </span>
          <span className="block break-all tabular-nums text-on-surface">
            {formatINR(baseInstalment, 0)}
          </span>
        </div>
        <div className="min-w-0">
          <span className="block font-label-sm text-label-sm text-on-surface-variant">
            Extra each month
          </span>
          <span className="block break-all tabular-nums text-primary">
            +{formatINR(String(value), 0)}
          </span>
        </div>
        <div className="col-span-2 min-w-0 min-[360px]:col-span-1">
          <span className="block font-label-sm text-label-sm text-on-surface-variant">
            Total monthly payment
          </span>
          <span className="block break-all font-semibold tabular-nums text-primary">
            {formatINR(String(totalNum), 0)}
          </span>
        </div>
      </div>

      <p className="mt-3 border-t border-outline-variant pt-3 font-body-sm text-body-sm leading-relaxed text-on-surface-variant">
        Paying extra reduces the balance sooner, so later months can accrue less interest.
      </p>
    </div>
  );
}
