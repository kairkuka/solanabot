import type { CandidateToken, RawEventRef } from "../core/types.js";

export interface SubscriptionEventContext {
  programId: string;
  signature: string;
  slot: number;
  err: unknown;
  receivedAt: number;
}

export interface RawLaunchEvent extends SubscriptionEventContext {
  logs: string[];
  rawEventRef: RawEventRef;
}

export interface AdapterParseWarning {
  code: string;
  message: string;
}

export interface ParsedAdapterResult {
  adapterId: string;
  candidate: CandidateToken;
  warnings: AdapterParseWarning[];
}

export interface LaunchSourceAdapter {
  sourceId: string;
  programIds: string[];
  match(logs: string[], context: SubscriptionEventContext): boolean;
  parseCandidate(rawEvent: RawLaunchEvent): Promise<ParsedAdapterResult | null>;
}

export function buildRawEventRef(event: {
  programId: string;
  signature: string;
  slot: number;
  err: unknown;
  logs: string[];
}): RawEventRef {
  return {
    source: "solana.logs",
    signature: event.signature,
    slot: event.slot,
    raw: JSON.stringify({
      programId: event.programId,
      signature: event.signature,
      slot: event.slot,
      err: event.err,
      logs: event.logs
    })
  };
}
