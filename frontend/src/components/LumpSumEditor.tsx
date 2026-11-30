import { useState } from "react";
import { Plus, Wallet } from "lucide-react";
import type { LumpSumDraft } from "../types/loan";
import { formatINR, groupIndian, inrHelperText } from "../utils/format";
import { Button } from "./ui/button";
import { Label } from "./ui/label";
import { Input } from "./ui/input";

interface LumpSumEditorProps {
  lumps: LumpSumDraft[];
  maxMonth: number;
  onUpsert: (lump: LumpSumDraft) => void;
  onRemove: (id: string) => void;
}

type EditingState = { id: string; month: string; amount: string } | null;

const newId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `lump-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function LumpSumEditor({ lumps, maxMonth, onUpsert, onRemove }: LumpSumEditorProps) {
  const [editing, setEditing] = useState<EditingState>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const startAdd = () => {
    setLocalError(null);
    setEditing({ id: newId(), month: "", amount: "" });
  };

  const startEdit = (lump: LumpSumDraft) => {
    setLocalError(null);
    setEditing({ id: lump.id, month: String(lump.month), amount: lump.amount });
  };

  const setAmount = (raw: string) => {
    const digits = raw.replace(/[^\d]/g, "");
    setEditing((prev) => (prev ? { ...prev, amount: digits ? groupIndian(digits) : "" } : prev));
  };

  const setMonth = (raw: string) => {
    const digits = raw.replace(/[^\d]/g, "").slice(0, 4);
    setEditing((prev) => (prev ? { ...prev, month: digits } : prev));
  };

  const save = () => {
    if (!editing) return;
    const month = Number(editing.month);
    const amountNum = Number(editing.amount.replace(/[₹,\s]/g, ""));
    if (!Number.isFinite(month) || month < 1 || month > maxMonth) {
      setLocalError(`Choose a month between 1 and ${maxMonth}.`);
      return;
    }
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setLocalError("Enter an amount greater than ₹0.");
      return;
    }
    onUpsert({
      id: editing.id,
      month,
      amount: String(amountNum),
    });
    setEditing(null);
  };

  const editingMonthTooLarge = editing !== null && Number(editing.month) > maxMonth;
  const amountHelper = editing ? inrHelperText(editing.amount) : "";

  const renderEditForm = () => {
    if (!editing) return null;
    return (
      <div
        className="border border-primary-container bg-surface-container-low p-3"
        role="group"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor={`lump-month-${editing.id}`}>Month</Label>
            <div className="flex border border-outline-variant focus-within:border-primary-container focus-within:ring-1 focus-within:ring-primary-container">
              <Input
                id={`lump-month-${editing.id}`}
                className="tabular-nums"
                inputMode="numeric"
                placeholder="e.g. 24"
                value={editing.month}
                onChange={(e) => setMonth(e.target.value)}
                aria-invalid={editingMonthTooLarge}
                aria-describedby={`lump-month-helper-${editing.id}`}
              />
            </div>
            <p
              id={`lump-month-helper-${editing.id}`}
              className="mt-1 font-body-sm text-body-sm text-on-surface-variant"
            >
              Month 1 is the first month of your remaining term.
            </p>
          </div>
          <div>
            <Label htmlFor={`lump-amount-${editing.id}`}>Amount</Label>
            <div className="flex border border-outline-variant focus-within:border-primary-container focus-within:ring-1 focus-within:ring-primary-container">
              <span className="inline-flex items-center border-r border-outline-variant bg-surface-container-low px-3 font-label-md text-label-md font-semibold text-on-surface-variant">
                ₹
              </span>
              <Input
                id={`lump-amount-${editing.id}`}
                className="tabular-nums"
                inputMode="numeric"
                placeholder="e.g. 10000"
                value={editing.amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-describedby={`lump-amount-helper-${editing.id}`}
              />
            </div>
            <p
              id={`lump-amount-helper-${editing.id}`}
              className="mt-1 font-body-sm text-body-sm text-on-surface-variant tabular-nums"
            >
              {amountHelper || "We'll show this in lakh/crore as you type."}
            </p>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Button variant="primary" size="default" onClick={save}>
            Save
          </Button>
          <Button variant="ghost" size="default" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </div>
        {editingMonthTooLarge && (
          <p className="mt-2 font-body-sm text-body-sm text-error">
            Max month for this loan is {maxMonth}.
          </p>
        )}
        {localError && (
          <p role="alert" className="mt-2 font-body-sm text-body-sm text-error">
            {localError}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="mb-5 border border-outline-variant bg-surface-container-lowest p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <h3 className="break-words font-headline-md text-headline-md tracking-tight text-on-surface">
            One-time payments
          </h3>
          <p className="mt-1 max-w-prose break-words font-body-sm text-body-sm leading-relaxed text-on-surface-variant">
            Have extra cash at a particular time? Add a one-time payment and see how it could affect
            your payoff.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="flex w-full shrink-0 items-center justify-center gap-1.5 normal-case tracking-normal sm:w-auto"
          onClick={startAdd}
        >
          <Plus aria-hidden="true" className="text-sm" /> Add one-time payment
        </Button>
      </div>

      <div className="mt-3 space-y-2">
        {lumps.map((lump) => {
          const isEditing = editing?.id === lump.id;
          if (isEditing) {
            return (
              <div key={lump.id}>
                {renderEditForm()}
              </div>
            );
          }
          return (
            <div
              key={lump.id}
              className="flex flex-col gap-2.5 border border-outline-variant bg-surface-container-low p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <Wallet aria-hidden="true" className="hidden self-center text-base text-primary-container sm:block" />
                <span className="break-words font-semibold tabular-nums text-on-surface">
                  {formatINR(lump.amount, 0)}
                </span>
                <span className="break-words font-body-sm text-body-sm text-on-surface-variant">
                  in month {lump.month} of your remaining term
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-4 font-label-sm text-label-sm">
                <button
                  type="button"
                  className="font-semibold text-primary underline underline-offset-2 hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  onClick={() => startEdit(lump)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="font-semibold text-error underline underline-offset-2 hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-error"
                  onClick={() => onRemove(lump.id)}
                >
                  Remove
                </button>
              </div>
            </div>
          );
        })}

        {editing && !lumps.some((l) => l.id === editing.id) && renderEditForm()}

        {lumps.length === 0 && editing === null && (
          <p className="py-2 font-body-sm text-body-sm text-on-surface-variant">
            No one-time payments added yet.
          </p>
        )}
      </div>

      <p className="mt-3 border-t border-outline-variant pt-3 font-body-sm text-body-sm leading-relaxed text-on-surface-variant">
        In LoanPilot's model, interest is calculated first, then your regular payment, then the
        one-time payment reduces the remaining balance. Lenders may apply payments differently. See{" "}
        <a
          href="/assumptions"
          className="font-semibold text-primary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          how we calculate results
        </a>
        .
      </p>
    </div>
  );
}