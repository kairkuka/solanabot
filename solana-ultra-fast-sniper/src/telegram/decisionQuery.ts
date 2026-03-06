import type { DecisionSummaryExportQuery } from "../app/decisionReporting.js";

const ACTION_VALUES = ["rejected_hard", "rejected_risk", "executed", "execution_failed"] as const;
const GATING_KIND_VALUES = ["clear", "caution_only", "hard_block"] as const;
const BLOCK_STAGE_VALUES = ["none", "hard_filter", "risk"] as const;

export interface DecisionSummaryQueryParseResult {
  query: DecisionSummaryExportQuery;
  errors: string[];
}

function parseList<T extends string>(
  value: string,
  allowed: readonly T[],
  field: string,
  errors: string[]
): T | T[] | undefined {
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter((item): item is T => item.length > 0);

  if (items.length === 0) {
    errors.push(`Invalid ${field}: expected non-empty value`);
    return undefined;
  }

  for (const item of items) {
    if (!(allowed as readonly string[]).includes(item)) {
      errors.push(`Invalid ${field}: ${item}`);
      return undefined;
    }
  }

  return items.length === 1 ? items[0] : items;
}

function parseMint(value: string): string | string[] | undefined {
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  if (items.length === 0) {
    return undefined;
  }
  return items.length === 1 ? items[0] : items;
}

export function parseDecisionSummaryExportArgs(args: string[]): DecisionSummaryQueryParseResult {
  const query: DecisionSummaryExportQuery = {};
  const errors: string[] = [];

  for (const arg of args) {
    const separator = arg.indexOf("=");
    if (separator <= 0 || separator === arg.length - 1) {
      errors.push(`Invalid filter token: ${arg}`);
      continue;
    }

    const key = arg.slice(0, separator).trim();
    const rawValue = arg.slice(separator + 1).trim();
    if (!key || !rawValue) {
      errors.push(`Invalid filter token: ${arg}`);
      continue;
    }

    switch (key) {
      case "action": {
        const parsed = parseList(rawValue, ACTION_VALUES, "action", errors);
        if (parsed !== undefined) {
          query.action = parsed;
        }
        break;
      }
      case "gating":
      case "gatingOutcomeKind": {
        const parsed = parseList(rawValue, GATING_KIND_VALUES, "gating", errors);
        if (parsed !== undefined) {
          query.gatingOutcomeKind = parsed;
        }
        break;
      }
      case "block":
      case "blockStage": {
        const parsed = parseList(rawValue, BLOCK_STAGE_VALUES, "blockStage", errors);
        if (parsed !== undefined) {
          query.blockStage = parsed;
        }
        break;
      }
      case "mint": {
        const parsed = parseMint(rawValue);
        if (parsed === undefined) {
          errors.push("Invalid mint filter");
        } else {
          query.mint = parsed;
        }
        break;
      }
      case "limit": {
        const parsed = Number(rawValue);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          errors.push(`Invalid limit: ${rawValue}`);
        } else {
          query.limit = parsed;
        }
        break;
      }
      case "from": {
        const parsed = Number(rawValue);
        if (!Number.isFinite(parsed)) {
          errors.push(`Invalid from timestamp: ${rawValue}`);
        } else {
          query.decidedAtFrom = parsed;
        }
        break;
      }
      case "to": {
        const parsed = Number(rawValue);
        if (!Number.isFinite(parsed)) {
          errors.push(`Invalid to timestamp: ${rawValue}`);
        } else {
          query.decidedAtTo = parsed;
        }
        break;
      }
      default:
        errors.push(`Unknown filter key: ${key}`);
    }
  }

  return {
    query,
    errors
  };
}

export function buildDecisionFilterUsage(commandName: string): string {
  return `Usage: ${commandName} action=<...> block=<none|hard_filter|risk> gating=<clear|caution_only|hard_block> mint=<mint[,mint]> limit=<n> from=<ms> to=<ms>`;
}
