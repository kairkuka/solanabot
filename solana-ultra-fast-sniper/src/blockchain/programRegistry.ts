import { PublicKey } from "@solana/web3.js";
import type { AppConfig } from "../config/schema.js";
import type {
  LaunchSourceAdapter,
  ParsedAdapterResult,
  RawLaunchEvent,
  SubscriptionEventContext
} from "./adapterTypes.js";
import { createPumpStyleAdapter } from "./adapters/pumpStyleAdapter.js";
import {
  ExampleBondingCurveParser,
  ExampleLaunchpadParser,
  GenericFallbackParser,
  type FallbackLaunchParser,
  type LaunchEventParser,
  hasAnyKey,
  toParsedAdapterResult
} from "./candidateParser.js";

export interface AdapterFailure {
  adapterId: string;
  reason: string;
}

export interface AdapterMatchResolution {
  matchedAdapters: LaunchSourceAdapter[];
  matchFailures: AdapterFailure[];
}

interface ParsedWatchEntry {
  sourceId: string;
  programIds: string[];
}

type SourceFactory = (sourceId: string, programIds: string[]) => LaunchSourceAdapter;

const DEFAULT_SOURCE_ID = "example_launchpad_v1";

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function validateProgramIds(programIds: string[]): string[] {
  const unique = new Set<string>();

  for (const programId of programIds) {
    const trimmed = programId.trim();
    if (!trimmed) {
      continue;
    }
    new PublicKey(trimmed);
    unique.add(trimmed);
  }

  return [...unique];
}

function createAdapter(
  sourceId: string,
  programIds: string[],
  parser: LaunchEventParser,
  match: LaunchSourceAdapter["match"]
): LaunchSourceAdapter {
  const normalizedProgramIds = validateProgramIds(programIds);

  return {
    sourceId,
    programIds: normalizedProgramIds,
    match,
    async parseCandidate(rawEvent: RawLaunchEvent): Promise<ParsedAdapterResult | null> {
      const parsed = parser.parse(rawEvent);
      const result = toParsedAdapterResult(sourceId, parsed);
      if (result) {
        return result;
      }

      const reasons = [...parsed.parseErrors, ...parsed.parseWarnings];
      if (reasons.length > 0) {
        throw new Error(reasons.join("; "));
      }

      return null;
    }
  };
}

function createExampleLaunchpadAdapter(sourceId: string, programIds: string[]): LaunchSourceAdapter {
  const parser = new ExampleLaunchpadParser(sourceId);

  return createAdapter(sourceId, programIds, parser, (logs, context) => {
    if (context.err) {
      return false;
    }
    return hasAnyKey(logs, ["LP_MINT", "LP_CREATOR"]);
  });
}

function createExampleBondingCurveAdapter(sourceId: string, programIds: string[]): LaunchSourceAdapter {
  const parser = new ExampleBondingCurveParser(sourceId);

  return createAdapter(sourceId, programIds, parser, (logs, context) => {
    if (context.err) {
      return false;
    }
    return hasAnyKey(logs, ["BC_MINT", "BC_CREATOR"]);
  });
}

const sourceFactories: Record<string, SourceFactory> = {
  pump_style_v1: createPumpStyleAdapter,
  example_launchpad_v1: createExampleLaunchpadAdapter,
  example_bonding_curve_v1: createExampleBondingCurveAdapter
};

function parseWatchEntry(entry: string, index: number): ParsedWatchEntry {
  const trimmed = entry.trim();
  if (!trimmed) {
    throw new Error(`Invalid WATCHED_PROGRAMS entry at index ${index}: empty`);
  }

  if (trimmed.includes("@")) {
    const [sourceIdRaw, programIdsRaw] = trimmed.split("@");
    const sourceId = sourceIdRaw?.trim();
    const idsRaw = programIdsRaw?.trim();

    if (!sourceId || !idsRaw) {
      throw new Error(`Invalid WATCHED_PROGRAMS entry at index ${index}: ${entry}`);
    }

    const programIds = idsRaw
      .split("|")
      .map((value) => value.trim())
      .filter((value) => value.length > 0);

    if (programIds.length === 0) {
      throw new Error(`No program ids found for source ${sourceId}`);
    }

    return {
      sourceId,
      programIds
    };
  }

  if (trimmed.includes(":")) {
    const [programIdRaw, sourceIdRaw] = trimmed.split(":");
    const programId = programIdRaw?.trim();
    if (!programId) {
      throw new Error(`Invalid WATCHED_PROGRAMS legacy entry at index ${index}: ${entry}`);
    }

    return {
      sourceId: sourceIdRaw?.trim() || DEFAULT_SOURCE_ID,
      programIds: [programId]
    };
  }

  return {
    sourceId: DEFAULT_SOURCE_ID,
    programIds: [trimmed]
  };
}

export class LaunchSourceRegistry {
  private readonly adaptersByProgram = new Map<string, LaunchSourceAdapter[]>();

  constructor(private readonly adapters: LaunchSourceAdapter[]) {
    for (const adapter of adapters) {
      for (const programId of adapter.programIds) {
        const existing = this.adaptersByProgram.get(programId) ?? [];
        existing.push(adapter);
        this.adaptersByProgram.set(programId, existing);
      }
    }
  }

  listAdapters(): LaunchSourceAdapter[] {
    return [...this.adapters];
  }

  getWatchedProgramIds(): string[] {
    return [...this.adaptersByProgram.keys()];
  }

  getAdaptersForProgram(programId: string): LaunchSourceAdapter[] {
    return [...(this.adaptersByProgram.get(programId) ?? [])];
  }

  resolveMatchingAdapters(
    logs: string[],
    context: SubscriptionEventContext
  ): AdapterMatchResolution {
    const adaptersForProgram = this.getAdaptersForProgram(context.programId);
    const matchedAdapters: LaunchSourceAdapter[] = [];
    const matchFailures: AdapterFailure[] = [];

    for (const adapter of adaptersForProgram) {
      try {
        if (adapter.match(logs, context)) {
          matchedAdapters.push(adapter);
        }
      } catch (error) {
        matchFailures.push({
          adapterId: adapter.sourceId,
          reason: safeErrorMessage(error)
        });
      }
    }

    return {
      matchedAdapters,
      matchFailures
    };
  }
}

export function buildLaunchSourceRegistry(config: AppConfig): LaunchSourceRegistry {
  const parsedEntries = config.watchedPrograms
    .map((entry, index) => parseWatchEntry(entry, index))
    .filter((entry) => entry.programIds.length > 0);

  if (parsedEntries.length === 0) {
    return new LaunchSourceRegistry([]);
  }

  const grouped = new Map<string, Set<string>>();

  for (const entry of parsedEntries) {
    const set = grouped.get(entry.sourceId) ?? new Set<string>();
    for (const programId of entry.programIds) {
      set.add(programId);
    }
    grouped.set(entry.sourceId, set);
  }

  const adapters: LaunchSourceAdapter[] = [];

  for (const [sourceId, programIdSet] of grouped.entries()) {
    const factory = sourceFactories[sourceId];
    if (!factory) {
      throw new Error(
        `Unknown source id '${sourceId}'. Supported sources: ${Object.keys(sourceFactories).join(", ")}`
      );
    }

    const programIds = validateProgramIds([...programIdSet]);
    adapters.push(factory(sourceId, programIds));
  }

  return new LaunchSourceRegistry(adapters);
}

export function collectWatchedProgramIds(registry: LaunchSourceRegistry): string[] {
  return registry.getWatchedProgramIds();
}

export function resolveMatchingAdapters(
  registry: LaunchSourceRegistry,
  logs: string[],
  context: SubscriptionEventContext
): AdapterMatchResolution {
  return registry.resolveMatchingAdapters(logs, context);
}

export function buildFallbackParser(): FallbackLaunchParser {
  return new GenericFallbackParser("generic_fallback_v1");
}

export function listSupportedSourceIds(): string[] {
  return Object.keys(sourceFactories);
}
