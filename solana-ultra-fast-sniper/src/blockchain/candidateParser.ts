import { createId } from "../core/ids.js";
import type { CandidateToken, ParsedLaunchEvent } from "../core/types.js";
import type {
  AdapterParseWarning,
  ParsedAdapterResult,
  RawLaunchEvent
} from "./adapterTypes.js";

export type RawLaunchInput = RawLaunchEvent;

export interface LaunchEventParser {
  readonly parserId: string;
  parse(input: RawLaunchInput): ParsedLaunchEvent;
}

export interface FallbackLaunchParser {
  readonly parserId: string;
  parse(input: RawLaunchEvent): Promise<ParsedLaunchEvent>;
}

function extractNumber(logs: string[], key: string): number | undefined {
  const pattern = new RegExp(`${key}=([0-9]+(?:\\.[0-9]+)?)`, "i");
  for (const log of logs) {
    const match = log.match(pattern);
    if (match) {
      return Number(match[1]);
    }
  }
  return undefined;
}

function extractString(logs: string[], key: string): string | undefined {
  const pattern = new RegExp(`${key}=([A-Za-z0-9_:\-.]+)`, "i");
  for (const log of logs) {
    const match = log.match(pattern);
    if (match) {
      return match[1];
    }
  }
  return undefined;
}

function parseMigrationState(value: string | undefined): CandidateToken["migrationState"] {
  if (value === "pre" || value === "migrating" || value === "post") {
    return value;
  }
  return "unknown";
}

function buildCandidateBase(input: RawLaunchInput, mint: string, creator: string): Omit<CandidateToken, "tags"> {
  return {
    candidateId: createId("cand"),
    sourceProgram: input.programId,
    mint,
    creator,
    detectedAt: input.receivedAt,
    rawEventRef: input.rawEventRef
  };
}

function enrichTags(candidate: CandidateToken, sourceId: string): CandidateToken {
  const sourceTag = `source:${sourceId}`;
  if (candidate.tags.includes(sourceTag)) {
    return candidate;
  }
  return {
    ...candidate,
    tags: [...candidate.tags, sourceTag]
  };
}

function toAdapterWarnings(parsed: ParsedLaunchEvent): AdapterParseWarning[] {
  const warnings: AdapterParseWarning[] = [];

  for (const warning of parsed.parseWarnings) {
    warnings.push({
      code: "parse_warning",
      message: warning
    });
  }

  for (const error of parsed.parseErrors) {
    warnings.push({
      code: "parse_error",
      message: error
    });
  }

  return warnings;
}

export function toParsedAdapterResult(
  sourceId: string,
  parsed: ParsedLaunchEvent
): ParsedAdapterResult | null {
  if (!parsed.candidate) {
    return null;
  }

  return {
    adapterId: sourceId,
    candidate: enrichTags(parsed.candidate, sourceId),
    warnings: toAdapterWarnings(parsed)
  };
}

export class GenericLogParser implements LaunchEventParser {
  constructor(
    private readonly id: string = "generic_v1",
    private readonly parsedTag: string = "parsed_generic"
  ) {}

  get parserId(): string {
    return this.id;
  }

  parse(input: RawLaunchInput): ParsedLaunchEvent {
    const parseErrors: string[] = [];
    const parseWarnings: string[] = [];

    const mint = extractString(input.logs, "MINT") ?? extractString(input.logs, "mint");
    const creator = extractString(input.logs, "CREATOR") ?? extractString(input.logs, "creator");

    if (!mint) {
      parseErrors.push("Missing mint in logs");
    }
    if (!creator) {
      parseErrors.push("Missing creator in logs");
    }

    const sellable = extractString(input.logs, "SELLABLE");
    const migrationState = extractString(input.logs, "MIGRATION_STATE");

    let candidate: CandidateToken | undefined;
    if (mint && creator) {
      candidate = {
        ...buildCandidateBase(input, mint, creator),
        initialLiquiditySol: extractNumber(input.logs, "LIQ_SOL"),
        devAllocationPct: extractNumber(input.logs, "DEV_PCT"),
        top10HolderPct: extractNumber(input.logs, "TOP10_PCT"),
        firstBuyerCount: extractNumber(input.logs, "FIRST_BUYERS"),
        sellable: sellable ? ["1", "true", "yes"].includes(sellable.toLowerCase()) : undefined,
        migrationState: parseMigrationState(migrationState),
        tags: [this.parsedTag]
      };
    } else {
      parseWarnings.push("Parsed with fallback candidate due to missing required fields");
    }

    return {
      parserId: this.parserId,
      sourceProgram: input.programId,
      parsedAt: Date.now(),
      parseWarnings,
      parseErrors,
      rawEventRef: input.rawEventRef,
      candidate
    };
  }
}

export class GenericFallbackParser implements FallbackLaunchParser {
  private readonly parser: GenericLogParser;

  constructor(parserId = "generic_fallback_v1") {
    this.parser = new GenericLogParser(parserId, "parsed_generic_fallback");
  }

  get parserId(): string {
    return this.parser.parserId;
  }

  async parse(input: RawLaunchEvent): Promise<ParsedLaunchEvent> {
    return this.parser.parse(input);
  }
}

export class ExampleLaunchpadParser implements LaunchEventParser {
  constructor(private readonly id: string = "example_launchpad_v1") {}

  get parserId(): string {
    return this.id;
  }

  parse(input: RawLaunchInput): ParsedLaunchEvent {
    const parseErrors: string[] = [];
    const parseWarnings: string[] = [];

    const mint = extractString(input.logs, "LP_MINT") ?? extractString(input.logs, "MINT");
    const creator = extractString(input.logs, "LP_CREATOR") ?? extractString(input.logs, "CREATOR");

    if (!mint) {
      parseErrors.push("Missing LP_MINT in logs");
    }
    if (!creator) {
      parseErrors.push("Missing LP_CREATOR in logs");
    }

    const sellableRaw = extractString(input.logs, "LP_SELLABLE") ?? extractString(input.logs, "SELLABLE");
    const migrationState = extractString(input.logs, "LP_STAGE") ?? extractString(input.logs, "MIGRATION_STATE");

    let candidate: CandidateToken | undefined;
    if (mint && creator) {
      candidate = {
        ...buildCandidateBase(input, mint, creator),
        initialLiquiditySol: extractNumber(input.logs, "LP_LIQ_SOL") ?? extractNumber(input.logs, "LIQ_SOL"),
        devAllocationPct: extractNumber(input.logs, "LP_DEV_PCT") ?? extractNumber(input.logs, "DEV_PCT"),
        top10HolderPct: extractNumber(input.logs, "LP_TOP10_PCT") ?? extractNumber(input.logs, "TOP10_PCT"),
        firstBuyerCount:
          extractNumber(input.logs, "LP_FIRST_BUYERS") ?? extractNumber(input.logs, "FIRST_BUYERS"),
        sellable: sellableRaw ? ["1", "true", "yes"].includes(sellableRaw.toLowerCase()) : undefined,
        migrationState: parseMigrationState(migrationState),
        tags: ["parsed_example_launchpad"]
      };
    } else {
      parseWarnings.push("Example source parse incomplete; fallback candidate may be created");
    }

    return {
      parserId: this.parserId,
      sourceProgram: input.programId,
      parsedAt: Date.now(),
      parseWarnings,
      parseErrors,
      rawEventRef: input.rawEventRef,
      candidate
    };
  }
}

export class ExampleBondingCurveParser implements LaunchEventParser {
  constructor(private readonly id: string = "example_bonding_curve_v1") {}

  get parserId(): string {
    return this.id;
  }

  parse(input: RawLaunchInput): ParsedLaunchEvent {
    const parseErrors: string[] = [];
    const parseWarnings: string[] = [];

    const mint = extractString(input.logs, "BC_MINT") ?? extractString(input.logs, "MINT");
    const creator = extractString(input.logs, "BC_CREATOR") ?? extractString(input.logs, "CREATOR");

    if (!mint) {
      parseErrors.push("Missing BC_MINT in logs");
    }
    if (!creator) {
      parseErrors.push("Missing BC_CREATOR in logs");
    }

    const sellableRaw = extractString(input.logs, "BC_SELLABLE") ?? extractString(input.logs, "SELLABLE");
    const migrationState = extractString(input.logs, "BC_MIGRATION") ?? extractString(input.logs, "MIGRATION_STATE");

    let candidate: CandidateToken | undefined;
    if (mint && creator) {
      candidate = {
        ...buildCandidateBase(input, mint, creator),
        initialLiquiditySol: extractNumber(input.logs, "BC_LIQ_SOL") ?? extractNumber(input.logs, "LIQ_SOL"),
        devAllocationPct: extractNumber(input.logs, "BC_DEV_PCT") ?? extractNumber(input.logs, "DEV_PCT"),
        top10HolderPct: extractNumber(input.logs, "BC_TOP10_PCT") ?? extractNumber(input.logs, "TOP10_PCT"),
        firstBuyerCount:
          extractNumber(input.logs, "BC_FIRST_BUYERS") ?? extractNumber(input.logs, "FIRST_BUYERS"),
        sellable: sellableRaw ? ["1", "true", "yes"].includes(sellableRaw.toLowerCase()) : undefined,
        migrationState: parseMigrationState(migrationState),
        tags: ["parsed_example_bonding_curve"]
      };
    } else {
      parseWarnings.push("Bonding curve source parse incomplete; fallback candidate may be created");
    }

    return {
      parserId: this.parserId,
      sourceProgram: input.programId,
      parsedAt: Date.now(),
      parseWarnings,
      parseErrors,
      rawEventRef: input.rawEventRef,
      candidate
    };
  }
}

export function hasAnyKey(logs: string[], keys: string[]): boolean {
  return keys.some((key) => logs.some((logLine) => new RegExp(`${key}=`, "i").test(logLine)));
}

export function buildFallbackCandidate(input: RawLaunchInput, parsed: ParsedLaunchEvent): CandidateToken {
  return {
    candidateId: createId("cand"),
    sourceProgram: input.programId,
    mint: `unknown:${input.signature}`,
    creator: "unknown",
    detectedAt: input.receivedAt,
    sellable: false,
    migrationState: "unknown",
    tags: ["parse_failed", "source:generic_fallback_v1", "fallback_parser_used", ...parsed.parseErrors],
    rawEventRef: parsed.rawEventRef
  };
}
