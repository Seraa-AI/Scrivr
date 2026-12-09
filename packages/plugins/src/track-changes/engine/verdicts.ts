import type { Transaction } from "@scrivr/core/pm";

import type { ReviewOutcome } from "../reviewPlan";
import type { TrackingResult } from "../types";

/** What the engine decided about a decision and a gesture, carried to plugin state. */
export interface Verdicts {
  review?: ReviewOutcome;
  tracking?: TrackingResult;
}

// Keyed by the transaction the engine itself appends, which no host holds
// before it applies: a meta is a string anyone can write, so it would let a
// host forge `lastReview` or `lastTracking`.
const verdictsByTr = new WeakMap<Transaction, Verdicts>();

export function recordVerdicts(tr: Transaction, verdicts: Verdicts): void {
  if (verdicts.review || verdicts.tracking) verdictsByTr.set(tr, verdicts);
}

export const verdictsOf = (tr: Transaction): Verdicts | undefined => verdictsByTr.get(tr);
