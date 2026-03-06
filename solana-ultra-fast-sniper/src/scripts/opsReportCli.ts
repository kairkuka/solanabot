import type { HealthSnapshot } from "../core/types.js";
import {
  runDecisionAnalyticsCli,
  runDecisionExportCli,
  type DecisionCliRunResult,
  type DecisionCliRuntime
} from "./decisionCli.js";
import { buildDecisionFilterUsage } from "../telegram/decisionQuery.js";

type OpsReportSubcommand = "summary" | "analytics" | "export" | "health" | "config";

export interface OpsReportRuntime extends DecisionCliRuntime {
  getHealthSnapshot(): Promise<HealthSnapshot>;
  getSafeConfigText(): string;
}

const OPS_SUBCOMMANDS: OpsReportSubcommand[] = [
  "summary",
  "analytics",
  "export",
  "health",
  "config"
];

export function formatOpsReportSummary(): string {
  return [
    "ops:report subcommands:",
    "  summary   show this help",
    "  analytics decision analytics text",
    "  export    compact decision rows",
    "  health    runtime health snapshot",
    "  config    safe runtime config",
    "",
    "Examples:",
    "  npm run ops:report -- summary",
    "  npm run ops:report -- analytics",
    "  npm run ops:report -- analytics action=rejected_risk",
    "  npm run ops:report -- export limit=10",
    "  npm run ops:report -- health",
    "  npm run ops:report -- config",
    "",
    "Filters for analytics/export:",
    `  ${buildDecisionFilterUsage("npm run ops:report -- analytics")}`,
    `  ${buildDecisionFilterUsage("npm run ops:report -- export")}`
  ].join("\n");
}

function isOpsSubcommand(value: string): value is OpsReportSubcommand {
  return OPS_SUBCOMMANDS.includes(value as OpsReportSubcommand);
}

export async function runOpsReportCli(
  runtime: OpsReportRuntime,
  args: string[]
): Promise<DecisionCliRunResult> {
  const [rawSubcommand, ...subcommandArgs] = args;
  const subcommand = rawSubcommand ?? "summary";

  if (!isOpsSubcommand(subcommand)) {
    return {
      ok: false,
      output: [`Unknown subcommand: ${rawSubcommand}`, formatOpsReportSummary()].join("\n\n")
    };
  }

  if (subcommand === "summary") {
    return {
      ok: true,
      output: formatOpsReportSummary()
    };
  }

  if (subcommand === "analytics") {
    return runDecisionAnalyticsCli(runtime, subcommandArgs, {
      commandName: "npm run ops:report -- analytics"
    });
  }

  if (subcommand === "export") {
    return runDecisionExportCli(runtime, subcommandArgs, {
      commandName: "npm run ops:report -- export"
    });
  }

  if (subcommand === "health") {
    const health = await runtime.getHealthSnapshot();
    return {
      ok: true,
      output: JSON.stringify(health, null, 2)
    };
  }

  return {
    ok: true,
    output: runtime.getSafeConfigText()
  };
}
