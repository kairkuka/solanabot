import type { CandidateToken } from "../core/types.js";
import type { RawLaunchEvent } from "./adapterTypes.js";
import { buildFallbackCandidate, type FallbackLaunchParser } from "./candidateParser.js";
import {
  type AdapterFailure,
  type LaunchSourceRegistry,
  resolveMatchingAdapters
} from "./programRegistry.js";

export interface AdapterResolutionTrace {
  signature: string;
  slot: number;
  programId: string;
  matchedAdapterIds: string[];
  attemptedAdapterIds: string[];
  selectedAdapterId: string;
  fallbackUsed: boolean;
  warnings: string[];
  failures: AdapterFailure[];
}

export interface AdapterResolutionResult {
  candidate: CandidateToken;
  trace: AdapterResolutionTrace;
}

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function enrichFallbackCandidate(candidate: CandidateToken, fallbackParserId: string): CandidateToken {
  const tags = new Set(candidate.tags);
  tags.add("fallback_parser_used");
  tags.add(`source:${fallbackParserId}`);

  return {
    ...candidate,
    tags: [...tags]
  };
}

export async function resolveLaunchCandidate(params: {
  rawEvent: RawLaunchEvent;
  registry: LaunchSourceRegistry;
  fallbackParser: FallbackLaunchParser;
}): Promise<AdapterResolutionResult> {
  const { rawEvent, registry, fallbackParser } = params;

  const matchResolution = resolveMatchingAdapters(registry, rawEvent.logs, {
    programId: rawEvent.programId,
    signature: rawEvent.signature,
    slot: rawEvent.slot,
    err: rawEvent.err,
    receivedAt: rawEvent.receivedAt
  });

  const attemptedAdapterIds: string[] = [];
  const failures: AdapterFailure[] = [...matchResolution.matchFailures];

  for (const adapter of matchResolution.matchedAdapters) {
    attemptedAdapterIds.push(adapter.sourceId);

    try {
      const parsed = await adapter.parseCandidate(rawEvent);
      if (!parsed) {
        failures.push({
          adapterId: adapter.sourceId,
          reason: "Adapter returned null candidate"
        });
        continue;
      }

      return {
        candidate: parsed.candidate,
        trace: {
          signature: rawEvent.signature,
          slot: rawEvent.slot,
          programId: rawEvent.programId,
          matchedAdapterIds: matchResolution.matchedAdapters.map((item) => item.sourceId),
          attemptedAdapterIds,
          selectedAdapterId: parsed.adapterId,
          fallbackUsed: false,
          warnings: parsed.warnings.map((warning) => `${warning.code}: ${warning.message}`),
          failures
        }
      };
    } catch (error) {
      failures.push({
        adapterId: adapter.sourceId,
        reason: safeErrorMessage(error)
      });
    }
  }

  const fallbackParsed = await fallbackParser.parse(rawEvent);
  const fallbackCandidate = fallbackParsed.candidate
    ? enrichFallbackCandidate(fallbackParsed.candidate, fallbackParser.parserId)
    : buildFallbackCandidate(rawEvent, fallbackParsed);

  const warnings = [
    ...fallbackParsed.parseWarnings.map((warning) => `parse_warning: ${warning}`),
    ...fallbackParsed.parseErrors.map((error) => `parse_error: ${error}`)
  ];

  return {
    candidate: fallbackCandidate,
    trace: {
      signature: rawEvent.signature,
      slot: rawEvent.slot,
      programId: rawEvent.programId,
      matchedAdapterIds: matchResolution.matchedAdapters.map((item) => item.sourceId),
      attemptedAdapterIds,
      selectedAdapterId: fallbackParser.parserId,
      fallbackUsed: true,
      warnings,
      failures
    }
  };
}
