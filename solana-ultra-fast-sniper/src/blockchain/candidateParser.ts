import { createId } from "../core/ids.js";
import type { CandidateToken, ParsedLaunchEvent, RawEventRef } from "../core/types.js";

export interface RawLaunchInput {
  programId: string;
  signature: string;
  slot: number;
  logs: string[];
  err: unknown;
  receivedAt: number;
}

export interface LaunchEventParser {
  readonly parserId: string;
  parse(input: RawLaunchInput): ParsedLaunchEvent;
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

function toRawEventRef(input: RawLaunchInput): RawEventRef {
  return {
    source: "solana.logs",
    signature: input.signature,
    slot: input.slot,
    raw: JSON.stringify({
      programId: input.programId,
      signature: input.signature,
      slot: input.slot,
      err: input.err,
      logs: input.logs
    })
  };
}

export class GenericLogParser implements LaunchEventParser {
  readonly parserId = "generic_v1";

  parse(input: RawLaunchInput): ParsedLaunchEvent {
    const parseErrors: string[] = [];
    const parseWarnings: string[] = [];
    const rawEventRef = toRawEventRef(input);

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
        candidateId: createId("cand"),
        sourceProgram: input.programId,
        mint,
        creator,
        detectedAt: input.receivedAt,
        initialLiquiditySol: extractNumber(input.logs, "LIQ_SOL"),
        devAllocationPct: extractNumber(input.logs, "DEV_PCT"),
        top10HolderPct: extractNumber(input.logs, "TOP10_PCT"),
        firstBuyerCount: extractNumber(input.logs, "FIRST_BUYERS"),
        sellable: sellable ? ["1", "true", "yes"].includes(sellable.toLowerCase()) : undefined,
        migrationState:
          migrationState === "pre" || migrationState === "migrating" || migrationState === "post"
            ? migrationState
            : "unknown",
        tags: ["parsed_generic"],
        rawEventRef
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
      rawEventRef,
      candidate
    };
  }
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
    tags: ["parse_failed", ...parsed.parseErrors],
    rawEventRef: parsed.rawEventRef
  };
}
