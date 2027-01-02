import type { JobEntry, SessionStatus, WorkspaceChange } from "../port/port";
import { quoteAmount, type CurrencyAmount } from "../state/session";

export const NO_JOBS: JobEntry[] = [];
export const NO_COST: CurrencyAmount[] = [];
export const NO_CHANGES: WorkspaceChange[] = [];

// Structural JSON-value equality so /status polling avoids serialising two full snapshots every 250ms.
export function sameJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>;
  const ak = Object.keys(ao).filter((k) => ao[k] !== undefined), bk = Object.keys(bo).filter((k) => bo[k] !== undefined);
  return ak.length === bk.length && ak.every((k) => Object.prototype.hasOwnProperty.call(bo, k) && sameJson(ao[k], bo[k]));
}

export const totalsOf = (st: SessionStatus) => ({
  kind: "__totals",
  hit: st.cacheHit,
  miss: st.cacheMiss,
  cost: quoteAmount(st.sessionCostQuote),
  currency: st.sessionCostQuote?.selected?.currency || st.sessionCostQuote?.original.currency,
  coverage: st.sessionCostQuote?.coverage,
  incompleteReason: st.sessionCostQuote?.incompleteReason,
});

// Equality over only the SessionStatus fields read by Composer, Policy, and
// ComposerModelPicker so per-round usage/cost/job polls keep Composer memoized.
export function sameComposerStatus(a: SessionStatus | null, b: SessionStatus | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.running === b.running &&
    a.workspaceRoot === b.workspaceRoot &&
    a.cwd === b.cwd &&
    a.sessionPath === b.sessionPath &&
    a.modelRef === b.modelRef &&
    a.label === b.label &&
    a.effort === b.effort &&
    a.vision === b.vision &&
    a.visionDeclared === b.visionDeclared &&
    a.plan === b.plan &&
    a.planPhase === b.planPhase &&
    a.toolApprovalMode === b.toolApprovalMode &&
    a.toolDelivery === b.toolDelivery &&
    a.toolDeliveryLocked === b.toolDeliveryLocked &&
    sameJson(a.modes, b.modes) &&
    sameJson(a.toolDeliveryEstimates, b.toolDeliveryEstimates)
  );
}
