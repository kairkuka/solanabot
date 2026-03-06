import { PublicKey } from "@solana/web3.js";
import { createId } from "../../core/ids.js";
import type { CandidateToken } from "../../core/types.js";
import type {
  AdapterParseWarning,
  LaunchSourceAdapter,
  ParsedAdapterResult,
  RawLaunchEvent,
  SubscriptionEventContext
} from "../adapterTypes.js";

const PUBLIC_KEY_PATTERN = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;

function normalizeLogLine(line: string): string {
  return line.replace(/^Program log:\s*/i, "").trim();
}

function readLabeledValue(line: string, labels: string[]): string | undefined {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(?:^|\\b)${escaped}\\s*[:=]\\s*([^,\\s]+)`, "i");
    const match = line.match(pattern);
    if (match?.[1]) {
      return match[1].trim();
    }
  }

  return undefined;
}

function findFirstValidPublicKey(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  const candidates = value.match(PUBLIC_KEY_PATTERN) ?? [];
  for (const candidate of candidates) {
    try {
      const key = new PublicKey(candidate);
      return key.toBase58();
    } catch {
      // Continue searching for a valid key in the same value.
    }
  }

  return undefined;
}

function extractPublicKeyByLabels(logs: string[], labels: string[]): string | undefined {
  for (const rawLine of logs) {
    const line = normalizeLogLine(rawLine);
    const labeledValue = readLabeledValue(line, labels);
    const extracted = findFirstValidPublicKey(labeledValue ?? line);

    if (!labeledValue) {
      continue;
    }

    if (extracted) {
      return extracted;
    }
  }

  return undefined;
}

function extractNumberByLabels(logs: string[], labels: string[]): number | undefined {
  for (const rawLine of logs) {
    const line = normalizeLogLine(rawLine);

    for (const label of labels) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const pattern = new RegExp(`${escaped}\\s*[:=]\\s*([0-9]+(?:\\.[0-9]+)?)`, "i");
      const match = line.match(pattern);
      if (match?.[1]) {
        const parsed = Number(match[1]);
        if (!Number.isNaN(parsed) && Number.isFinite(parsed)) {
          return parsed;
        }
      }
    }
  }

  return undefined;
}

export function extractMintFromLogs(logs: string[]): string | undefined {
  return extractPublicKeyByLabels(logs, [
    "pump_mint",
    "mint",
    "token_mint",
    "coin_mint",
    "base_mint",
    "new_mint"
  ]);
}

export function extractCreatorFromLogs(logs: string[]): string | undefined {
  return extractPublicKeyByLabels(logs, [
    "pump_creator",
    "creator",
    "user",
    "authority",
    "deployer",
    "owner"
  ]);
}

export function extractLiquidityFromLogs(logs: string[]): number | undefined {
  return extractNumberByLabels(logs, [
    "pump_liq_sol",
    "initial_liquidity_sol",
    "initial_liquidity",
    "liquidity_sol",
    "liquidity"
  ]);
}

export function detectMigrationState(logs: string[]): CandidateToken["migrationState"] | undefined {
  const lines = logs.map((line) => normalizeLogLine(line).toLowerCase());

  if (lines.some((line) => /migration[^a-z0-9]*(complete|done|finalized)|migrated|raydium/.test(line))) {
    return "post";
  }

  if (lines.some((line) => /migrating|migration[^a-z0-9]*(start|in[_\s-]?progress)/.test(line))) {
    return "migrating";
  }

  if (lines.some((line) => /instruction:\s*create|bonding\s*curve|launch/.test(line))) {
    return "pre";
  }

  return undefined;
}

function hasPumpSignal(logs: string[]): boolean {
  const lines = logs.map((line) => normalizeLogLine(line).toLowerCase());

  return lines.some((line) => {
    return (
      line.includes("pump") ||
      line.includes("bonding curve") ||
      line.includes("instruction: create") ||
      line.includes("instruction: initialize")
    );
  });
}

export function buildPumpTags(input: {
  warnings: AdapterParseWarning[];
  migrationState?: CandidateToken["migrationState"];
  hasLiquidity: boolean;
}): string[] {
  const tags = ["pump_style", "early_launch"];

  if (input.hasLiquidity) {
    tags.push("liquidity_observed");
  }

  if (input.migrationState === "post" || input.migrationState === "migrating") {
    tags.push("migration_detected");
  }

  if (input.warnings.length > 0) {
    tags.push("partial_parse");
  }

  return tags;
}

export function isPumpStyleEvent(logs: string[], context: SubscriptionEventContext): boolean {
  if (context.err) {
    return false;
  }

  if (!hasPumpSignal(logs)) {
    return false;
  }

  return Boolean(extractMintFromLogs(logs) || extractCreatorFromLogs(logs));
}

function buildWarnings(input: {
  initialLiquiditySol: number | undefined;
  migrationState: CandidateToken["migrationState"] | undefined;
}): AdapterParseWarning[] {
  const warnings: AdapterParseWarning[] = [];

  if (input.initialLiquiditySol === undefined) {
    warnings.push({
      code: "liquidity_unavailable",
      message: "Initial liquidity was not derivable from logs"
    });
  }

  if (input.migrationState === undefined) {
    warnings.push({
      code: "migration_state_unavailable",
      message: "Migration state was not derivable from logs"
    });
  }

  return warnings;
}

function buildCandidate(input: {
  sourceId: string;
  rawEvent: RawLaunchEvent;
  mint: string;
  creator: string;
  initialLiquiditySol: number | undefined;
  migrationState: CandidateToken["migrationState"] | undefined;
  warnings: AdapterParseWarning[];
}): CandidateToken {
  const tags = buildPumpTags({
    warnings: input.warnings,
    migrationState: input.migrationState,
    hasLiquidity: input.initialLiquiditySol !== undefined
  });

  return {
    candidateId: createId("cand"),
    sourceProgram: input.rawEvent.programId,
    mint: input.mint,
    creator: input.creator,
    detectedAt: input.rawEvent.receivedAt,
    initialLiquiditySol: input.initialLiquiditySol,
    migrationState: input.migrationState,
    tags: [...tags, `source:${input.sourceId}`],
    rawEventRef: input.rawEvent.rawEventRef
  };
}

export function createPumpStyleAdapter(sourceId: string, programIds: string[]): LaunchSourceAdapter {
  const normalizedProgramIds = [...new Set(programIds.map((item) => item.trim()).filter(Boolean))];

  return {
    sourceId,
    programIds: normalizedProgramIds,
    match(logs: string[], context: SubscriptionEventContext): boolean {
      return isPumpStyleEvent(logs, context);
    },
    async parseCandidate(rawEvent: RawLaunchEvent): Promise<ParsedAdapterResult | null> {
      const mint = extractMintFromLogs(rawEvent.logs);
      const creator = extractCreatorFromLogs(rawEvent.logs);

      if (!mint || !creator) {
        const reasons: string[] = [];
        if (!mint) {
          reasons.push("mint not found");
        }
        if (!creator) {
          reasons.push("creator not found");
        }

        throw new Error(`pump_style_parse_failed: ${reasons.join(", ")}`);
      }

      const initialLiquiditySol = extractLiquidityFromLogs(rawEvent.logs);
      const migrationState = detectMigrationState(rawEvent.logs);
      const warnings = buildWarnings({
        initialLiquiditySol,
        migrationState
      });

      const candidate = buildCandidate({
        sourceId,
        rawEvent,
        mint,
        creator,
        initialLiquiditySol,
        migrationState,
        warnings
      });

      return {
        adapterId: sourceId,
        candidate,
        warnings
      };
    }
  };
}
