import {
  formatDecisionHistorySummaryRows,
  type DecisionSummaryExportQuery,
  type DecisionSummaryExportRow
} from "../app/decisionReporting.js";
import { buildDecisionFilterUsage, parseDecisionSummaryExportArgs } from "../telegram/decisionQuery.js";

export interface DecisionCliRuntime {
  getDecisionSummaryAnalyticsText(query?: DecisionSummaryExportQuery): Promise<string>;
  getRecentDecisionSummaryExport(query?: DecisionSummaryExportQuery): Promise<DecisionSummaryExportRow[]>;
}

export interface DecisionCliRunResult {
  ok: boolean;
  output: string;
}

export interface DecisionCliRunOptions {
  commandName?: string;
}

function buildFilterError(commandName: string, errors: string[]): string {
  return [`Invalid filters: ${errors.join("; ")}`, buildDecisionFilterUsage(commandName)].join("\n");
}

function parseQueryOrError(
  args: string[],
  commandName: string
): { ok: true; query: DecisionSummaryExportQuery } | { ok: false; output: string } {
  const parsed = parseDecisionSummaryExportArgs(args);
  if (parsed.errors.length > 0) {
    return {
      ok: false,
      output: buildFilterError(commandName, parsed.errors)
    };
  }

  return {
    ok: true,
    query: parsed.query
  };
}

export async function runDecisionAnalyticsCli(
  runtime: DecisionCliRuntime,
  args: string[],
  options: DecisionCliRunOptions = {}
): Promise<DecisionCliRunResult> {
  const parsed = parseQueryOrError(
    args,
    options.commandName ?? "npm run decision:analytics --"
  );
  if (!parsed.ok) {
    return {
      ok: false,
      output: parsed.output
    };
  }

  return {
    ok: true,
    output: await runtime.getDecisionSummaryAnalyticsText(parsed.query)
  };
}

export async function runDecisionExportCli(
  runtime: DecisionCliRuntime,
  args: string[],
  options: DecisionCliRunOptions = {}
): Promise<DecisionCliRunResult> {
  const parsed = parseQueryOrError(
    args,
    options.commandName ?? "npm run decision:export --"
  );
  if (!parsed.ok) {
    return {
      ok: false,
      output: parsed.output
    };
  }

  const rows = await runtime.getRecentDecisionSummaryExport(parsed.query);
  return {
    ok: true,
    output: formatDecisionHistorySummaryRows(rows)
  };
}
