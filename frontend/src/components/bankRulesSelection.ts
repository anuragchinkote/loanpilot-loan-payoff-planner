import type { PresetPrepaymentRuleRecord } from "../types/presets";
import { SUPPORTED_CHARGE_BASES } from "../types/charges";

export function normalizeBank(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

// Shared validation for the integrated optional bank-charge workflow. Only
// selectable, verified records with a supported charge basis may be matched.
export function isSelectablePrepaymentRule(
  record: PresetPrepaymentRuleRecord,
): boolean {
  return (
    record.selectable === true &&
    record.provenance.verification_status === "verified" &&
    (record.interest_type === "fixed" || record.interest_type === "floating") &&
    (SUPPORTED_CHARGE_BASES as readonly string[]).includes(record.charge.basis) &&
    !("rate" in record) &&
    !("record_kind" in record) &&
    !("regulator" in record)
  );
}
