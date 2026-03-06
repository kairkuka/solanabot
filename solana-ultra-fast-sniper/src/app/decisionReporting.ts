import type { CandidateDecisionAction, CandidateDecisionRecord } from "../core/types.js";

export interface DecisionHistorySummaryRow {
  candidateId: string;
  mint: string;
  action: CandidateDecisionAction;
  totalScore?: number | undefined;
  liquiditySemanticsDelta?: number | undefined;
  hardFilterFlags: string[];
  riskFlags: string[];
  gatingOutcomeKind: "clear" | "caution_only" | "hard_block";
  blockStage: "none" | "hard_filter" | "risk";
  primaryGatingReason?: string | undefined;
  decidedAt: number;
}

export interface DecisionSummaryExportQuery {
  action?: CandidateDecisionAction | CandidateDecisionAction[] | undefined;
  gatingOutcomeKind?: DecisionHistorySummaryRow["gatingOutcomeKind"] | DecisionHistorySummaryRow["gatingOutcomeKind"][] | undefined;
  blockStage?: DecisionHistorySummaryRow["blockStage"] | DecisionHistorySummaryRow["blockStage"][] | undefined;
  mint?: string | string[] | undefined;
  decidedAtFrom?: number | undefined;
  decidedAtTo?: number | undefined;
  limit?: number | undefined;
}

export type DecisionSummaryExportRow = DecisionHistorySummaryRow;

function fallbackGatingKind(input: {
  action: CandidateDecisionAction;
  hardFilterFlags: string[];
  riskFlags: string[];
}): DecisionHistorySummaryRow["gatingOutcomeKind"] {
  if (input.action === "rejected_hard" || input.action === "rejected_risk") {
    return "hard_block";
  }

  return input.hardFilterFlags.length > 0 || input.riskFlags.length > 0 ? "caution_only" : "clear";
}

function fallbackBlockStage(action: CandidateDecisionAction): DecisionHistorySummaryRow["blockStage"] {
  if (action === "rejected_hard") {
    return "hard_filter";
  }
  if (action === "rejected_risk") {
    return "risk";
  }
  return "none";
}

function fallbackPrimaryGatingReason(record: CandidateDecisionRecord): string | undefined {
  if (record.action === "rejected_hard") {
    return record.hardFilter.reasons[0]?.message;
  }
  if (record.action === "rejected_risk") {
    return record.risk?.reasons[0];
  }
  return undefined;
}

function formatNumber(value: number | undefined): string {
  return value === undefined ? "n/a" : value.toFixed(2);
}

function formatReason(reason: string | undefined): string {
  if (!reason) {
    return "n/a";
  }
  return reason.length > 96 ? `${reason.slice(0, 93)}...` : reason;
}

function compactFlags(flags: string[]): string {
  return flags.length > 0 ? flags.join(",") : "-";
}

export function toDecisionHistorySummaryRow(record: CandidateDecisionRecord): DecisionHistorySummaryRow {
  const explainability = record.policyExplainability;

  const hardFilterFlags = [...(explainability?.riskSignals.hardFilterFlags ?? record.hardFilter.flags ?? [])];
  const riskFlags = [...(explainability?.riskSignals.riskFlags ?? record.risk?.flags ?? [])];

  return {
    candidateId: record.candidate.candidateId,
    mint: record.candidate.mint,
    action: record.action,
    totalScore: explainability?.scoringAdjustments.totalScore ?? record.score?.totalScore,
    liquiditySemanticsDelta:
      explainability?.scoringAdjustments.liquiditySemanticsDelta ??
      record.score?.liquiditySemanticsAdjustment,
    hardFilterFlags,
    riskFlags,
    gatingOutcomeKind:
      explainability?.gatingOutcome.kind ??
      fallbackGatingKind({
        action: record.action,
        hardFilterFlags,
        riskFlags
      }),
    blockStage: explainability?.gatingOutcome.blockStage ?? fallbackBlockStage(record.action),
    primaryGatingReason:
      explainability?.gatingOutcome.blockReasons[0]?.message ?? fallbackPrimaryGatingReason(record),
    decidedAt: record.decidedAt
  };
}

export function summarizeDecisionHistory(
  records: CandidateDecisionRecord[]
): DecisionHistorySummaryRow[] {
  return records.map((record) => toDecisionHistorySummaryRow(record));
}

function matchesOptionalFilter<T extends string>(
  value: T,
  filter: T | T[] | undefined
): boolean {
  if (filter === undefined) {
    return true;
  }

  const allowedValues = Array.isArray(filter) ? filter : [filter];
  return allowedValues.includes(value);
}

function matchesOptionalMint(
  mint: string,
  filter: string | string[] | undefined
): boolean {
  if (filter === undefined) {
    return true;
  }

  const allowedMints = Array.isArray(filter) ? filter : [filter];
  return allowedMints.includes(mint);
}

function matchesTimeWindow(
  decidedAt: number,
  from: number | undefined,
  to: number | undefined
): boolean {
  if (from !== undefined && decidedAt < from) {
    return false;
  }
  if (to !== undefined && decidedAt > to) {
    return false;
  }
  return true;
}

export function filterDecisionHistorySummaries(
  rows: DecisionHistorySummaryRow[],
  query: DecisionSummaryExportQuery = {}
): DecisionSummaryExportRow[] {
  const filtered = rows.filter((row) => {
    if (!matchesOptionalFilter(row.action, query.action)) {
      return false;
    }

    if (!matchesOptionalFilter(row.gatingOutcomeKind, query.gatingOutcomeKind)) {
      return false;
    }

    if (!matchesOptionalFilter(row.blockStage, query.blockStage)) {
      return false;
    }

    if (!matchesOptionalMint(row.mint, query.mint)) {
      return false;
    }

    if (!matchesTimeWindow(row.decidedAt, query.decidedAtFrom, query.decidedAtTo)) {
      return false;
    }

    return true;
  });

  if (query.limit === undefined) {
    return filtered;
  }

  return filtered.slice(0, Math.max(0, query.limit));
}

export function formatDecisionHistorySummaryRows(
  rows: DecisionHistorySummaryRow[]
): string {
  if (rows.length === 0) {
    return "No candidate decisions yet";
  }

  return rows
    .map(
      (row) =>
        `${row.candidateId} action=${row.action} score=${formatNumber(row.totalScore)} liq_delta=${formatNumber(
          row.liquiditySemanticsDelta
        )} hard_flags=${compactFlags(row.hardFilterFlags)} risk_flags=${compactFlags(
          row.riskFlags
        )} gate=${row.gatingOutcomeKind}/${row.blockStage} reason=${formatReason(row.primaryGatingReason)} mint=${row.mint}`
    )
    .join("\n");
}
