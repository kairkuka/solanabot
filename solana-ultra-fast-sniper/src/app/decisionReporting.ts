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

export interface DecisionSummaryCountEntry {
  value: string;
  count: number;
}

export interface DecisionSummaryAnalytics {
  totalRows: number;
  countsByAction: Record<CandidateDecisionAction, number>;
  countsByGatingOutcomeKind: Record<DecisionHistorySummaryRow["gatingOutcomeKind"], number>;
  countsByBlockStage: Record<DecisionHistorySummaryRow["blockStage"], number>;
  topPrimaryGatingReasons: Array<{ reason: string; count: number }>;
  topHardFilterFlags: Array<{ flag: string; count: number }>;
  topRiskFlags: Array<{ flag: string; count: number }>;
  liquiditySemanticsDelta: {
    positiveCount: number;
    negativeCount: number;
    zeroOrMissingCount: number;
    averageDelta?: number | undefined;
    minDelta?: number | undefined;
    maxDelta?: number | undefined;
  };
}

const ACTION_VALUES: CandidateDecisionAction[] = [
  "rejected_hard",
  "rejected_risk",
  "executed",
  "execution_failed"
];
const GATING_KIND_VALUES: DecisionHistorySummaryRow["gatingOutcomeKind"][] = [
  "clear",
  "caution_only",
  "hard_block"
];
const BLOCK_STAGE_VALUES: DecisionHistorySummaryRow["blockStage"][] = ["none", "hard_filter", "risk"];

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

function rankCountEntries(
  counts: Map<string, number>,
  limit: number
): DecisionSummaryCountEntry[] {
  return [...counts.entries()]
    .sort((left, right) => {
      const byCount = right[1] - left[1];
      if (byCount !== 0) {
        return byCount;
      }
      return left[0].localeCompare(right[0]);
    })
    .slice(0, Math.max(0, limit))
    .map(([value, count]) => ({
      value,
      count
    }));
}

export function aggregateDecisionSummaryAnalytics(
  rows: DecisionSummaryExportRow[],
  topLimit = 5
): DecisionSummaryAnalytics {
  const countsByAction: DecisionSummaryAnalytics["countsByAction"] = {
    rejected_hard: 0,
    rejected_risk: 0,
    executed: 0,
    execution_failed: 0
  };
  const countsByGatingOutcomeKind: DecisionSummaryAnalytics["countsByGatingOutcomeKind"] = {
    clear: 0,
    caution_only: 0,
    hard_block: 0
  };
  const countsByBlockStage: DecisionSummaryAnalytics["countsByBlockStage"] = {
    none: 0,
    hard_filter: 0,
    risk: 0
  };

  const reasonCounts = new Map<string, number>();
  const hardFlagCounts = new Map<string, number>();
  const riskFlagCounts = new Map<string, number>();

  let positiveCount = 0;
  let negativeCount = 0;
  let zeroOrMissingCount = 0;
  let sumDefinedDeltas = 0;
  let definedDeltaCount = 0;
  let minDelta: number | undefined;
  let maxDelta: number | undefined;

  for (const row of rows) {
    countsByAction[row.action] += 1;
    countsByGatingOutcomeKind[row.gatingOutcomeKind] += 1;
    countsByBlockStage[row.blockStage] += 1;

    if (row.primaryGatingReason) {
      reasonCounts.set(row.primaryGatingReason, (reasonCounts.get(row.primaryGatingReason) ?? 0) + 1);
    }

    for (const flag of row.hardFilterFlags) {
      hardFlagCounts.set(flag, (hardFlagCounts.get(flag) ?? 0) + 1);
    }
    for (const flag of row.riskFlags) {
      riskFlagCounts.set(flag, (riskFlagCounts.get(flag) ?? 0) + 1);
    }

    const delta = row.liquiditySemanticsDelta;
    if (delta === undefined || delta === 0) {
      zeroOrMissingCount += 1;
      if (delta === undefined) {
        continue;
      }
    }

    if (delta > 0) {
      positiveCount += 1;
    } else if (delta < 0) {
      negativeCount += 1;
    }

    sumDefinedDeltas += delta;
    definedDeltaCount += 1;
    minDelta = minDelta === undefined ? delta : Math.min(minDelta, delta);
    maxDelta = maxDelta === undefined ? delta : Math.max(maxDelta, delta);
  }

  for (const action of ACTION_VALUES) {
    countsByAction[action] = countsByAction[action] ?? 0;
  }
  for (const kind of GATING_KIND_VALUES) {
    countsByGatingOutcomeKind[kind] = countsByGatingOutcomeKind[kind] ?? 0;
  }
  for (const stage of BLOCK_STAGE_VALUES) {
    countsByBlockStage[stage] = countsByBlockStage[stage] ?? 0;
  }

  const rankedReasons = rankCountEntries(reasonCounts, topLimit).map((entry) => ({
    reason: entry.value,
    count: entry.count
  }));
  const rankedHardFlags = rankCountEntries(hardFlagCounts, topLimit).map((entry) => ({
    flag: entry.value,
    count: entry.count
  }));
  const rankedRiskFlags = rankCountEntries(riskFlagCounts, topLimit).map((entry) => ({
    flag: entry.value,
    count: entry.count
  }));

  return {
    totalRows: rows.length,
    countsByAction,
    countsByGatingOutcomeKind,
    countsByBlockStage,
    topPrimaryGatingReasons: rankedReasons,
    topHardFilterFlags: rankedHardFlags,
    topRiskFlags: rankedRiskFlags,
    liquiditySemanticsDelta: {
      positiveCount,
      negativeCount,
      zeroOrMissingCount,
      averageDelta: definedDeltaCount > 0 ? sumDefinedDeltas / definedDeltaCount : undefined,
      minDelta,
      maxDelta
    }
  };
}

function formatTopReasonEntries(
  items: DecisionSummaryAnalytics["topPrimaryGatingReasons"],
  topN: number
): string {
  const scoped = items.slice(0, Math.max(0, topN));
  if (scoped.length === 0) {
    return "-";
  }
  return scoped.map((item) => `${item.reason}(${item.count})`).join("; ");
}

function formatTopFlagEntries(
  items: Array<{ flag: string; count: number }>,
  topN: number
): string {
  const scoped = items.slice(0, Math.max(0, topN));
  if (scoped.length === 0) {
    return "-";
  }
  return scoped.map((item) => `${item.flag}(${item.count})`).join("; ");
}

function formatDeltaMetric(value: number | undefined): string {
  return value === undefined ? "n/a" : value.toFixed(3);
}

export function formatDecisionSummaryAnalytics(
  analytics: DecisionSummaryAnalytics,
  topN = 3
): string {
  if (analytics.totalRows === 0) {
    return "decision_analytics: empty";
  }

  return [
    `total=${analytics.totalRows}`,
    `actions: executed=${analytics.countsByAction.executed} execution_failed=${analytics.countsByAction.execution_failed} rejected_hard=${analytics.countsByAction.rejected_hard} rejected_risk=${analytics.countsByAction.rejected_risk}`,
    `gating: clear=${analytics.countsByGatingOutcomeKind.clear} caution_only=${analytics.countsByGatingOutcomeKind.caution_only} hard_block=${analytics.countsByGatingOutcomeKind.hard_block}`,
    `block_stages: none=${analytics.countsByBlockStage.none} hard_filter=${analytics.countsByBlockStage.hard_filter} risk=${analytics.countsByBlockStage.risk}`,
    `top_reasons: ${formatTopReasonEntries(analytics.topPrimaryGatingReasons, topN)}`,
    `hard_flags: ${formatTopFlagEntries(analytics.topHardFilterFlags, topN)}`,
    `risk_flags: ${formatTopFlagEntries(analytics.topRiskFlags, topN)}`,
    `liq_delta: +=${analytics.liquiditySemanticsDelta.positiveCount} -=${analytics.liquiditySemanticsDelta.negativeCount} zero_or_missing=${analytics.liquiditySemanticsDelta.zeroOrMissingCount} avg=${formatDeltaMetric(analytics.liquiditySemanticsDelta.averageDelta)} min=${formatDeltaMetric(analytics.liquiditySemanticsDelta.minDelta)} max=${formatDeltaMetric(analytics.liquiditySemanticsDelta.maxDelta)}`
  ].join("\n");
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
