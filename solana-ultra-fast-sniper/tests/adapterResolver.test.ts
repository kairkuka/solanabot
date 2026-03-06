import { describe, expect, it } from "vitest";
import { resolveLaunchCandidate } from "../src/blockchain/adapterResolver.js";
import { buildRawEventRef, type LaunchSourceAdapter, type RawLaunchEvent } from "../src/blockchain/adapterTypes.js";
import type { FallbackLaunchParser } from "../src/blockchain/candidateParser.js";
import { LaunchSourceRegistry } from "../src/blockchain/programRegistry.js";
import type { CandidateToken, ParsedLaunchEvent } from "../src/core/types.js";
import { runHardFilters } from "../src/strategy/hardFilters.js";

function buildRawEvent(overrides: Partial<RawLaunchEvent> = {}): RawLaunchEvent {
  const base = {
    programId: "11111111111111111111111111111111",
    signature: "sig_1",
    slot: 42,
    err: null,
    logs: ["LP_MINT=Mint111", "LP_CREATOR=Creator111"],
    receivedAt: Date.now()
  };

  const merged = {
    ...base,
    ...overrides
  };

  return {
    ...merged,
    rawEventRef:
      overrides.rawEventRef ??
      buildRawEventRef({
        programId: merged.programId,
        signature: merged.signature,
        slot: merged.slot,
        err: merged.err,
        logs: merged.logs
      })
  };
}

function makeCandidate(overrides: Partial<CandidateToken> = {}): CandidateToken {
  return {
    candidateId: "cand_adapter",
    sourceProgram: "11111111111111111111111111111111",
    mint: "Mint111111111111111111111111111111111111111",
    creator: "Creator11111111111111111111111111111111111",
    detectedAt: Date.now(),
    initialLiquiditySol: 50,
    devAllocationPct: 8,
    top10HolderPct: 35,
    firstBuyerCount: 30,
    sellable: true,
    migrationState: "post",
    tags: ["from_adapter"],
    rawEventRef: {
      source: "test",
      raw: "{}"
    },
    ...overrides
  };
}

function makeAdapter(input: {
  sourceId: string;
  matcher: (logs: string[]) => boolean;
  parser: () => Promise<CandidateToken | null>;
}): LaunchSourceAdapter {
  return {
    sourceId: input.sourceId,
    programIds: ["11111111111111111111111111111111"],
    match: (logs) => input.matcher(logs),
    parseCandidate: async () => {
      const candidate = await input.parser();
      if (!candidate) {
        return null;
      }
      return {
        adapterId: input.sourceId,
        candidate,
        warnings: []
      };
    }
  };
}

function makeFallbackParser(candidate: CandidateToken, parserId = "generic_fallback_v1"): FallbackLaunchParser {
  return {
    parserId,
    async parse(rawEvent: RawLaunchEvent): Promise<ParsedLaunchEvent> {
      return {
        parserId,
        sourceProgram: rawEvent.programId,
        parsedAt: Date.now(),
        parseWarnings: ["fallback_used"],
        parseErrors: [],
        rawEventRef: rawEvent.rawEventRef,
        candidate: {
          ...candidate,
          sourceProgram: rawEvent.programId,
          rawEventRef: rawEvent.rawEventRef
        }
      };
    }
  };
}

describe("resolveLaunchCandidate", () => {
  it("first successful adapter wins", async () => {
    let secondAdapterCalled = 0;

    const first = makeAdapter({
      sourceId: "first",
      matcher: () => true,
      parser: async () => makeCandidate({ candidateId: "cand_first" })
    });

    const second = makeAdapter({
      sourceId: "second",
      matcher: () => true,
      parser: async () => {
        secondAdapterCalled += 1;
        return makeCandidate({ candidateId: "cand_second" });
      }
    });

    const registry = new LaunchSourceRegistry([first, second]);
    const result = await resolveLaunchCandidate({
      rawEvent: buildRawEvent(),
      registry,
      fallbackParser: makeFallbackParser(makeCandidate({ candidateId: "fallback" }))
    });

    expect(result.trace.selectedAdapterId).toBe("first");
    expect(result.trace.fallbackUsed).toBe(false);
    expect(result.candidate.candidateId).toBe("cand_first");
    expect(secondAdapterCalled).toBe(0);
  });

  it("uses fallback parser when no adapter matches", async () => {
    const adapter = makeAdapter({
      sourceId: "no_match",
      matcher: () => false,
      parser: async () => makeCandidate()
    });

    const registry = new LaunchSourceRegistry([adapter]);
    const result = await resolveLaunchCandidate({
      rawEvent: buildRawEvent({ logs: ["UNRELATED=1"] }),
      registry,
      fallbackParser: makeFallbackParser(makeCandidate({ candidateId: "cand_fallback" }))
    });

    expect(result.trace.fallbackUsed).toBe(true);
    expect(result.trace.selectedAdapterId).toBe("generic_fallback_v1");
    expect(result.candidate.candidateId).toBe("cand_fallback");
    expect(result.candidate.tags).toContain("fallback_parser_used");
  });

  it("uses fallback parser when matched adapters fail", async () => {
    const broken = makeAdapter({
      sourceId: "broken",
      matcher: () => true,
      parser: async () => {
        throw new Error("broken parse");
      }
    });

    const nullParser = makeAdapter({
      sourceId: "null_parser",
      matcher: () => true,
      parser: async () => null
    });

    const registry = new LaunchSourceRegistry([broken, nullParser]);

    const result = await resolveLaunchCandidate({
      rawEvent: buildRawEvent(),
      registry,
      fallbackParser: makeFallbackParser(makeCandidate({ candidateId: "cand_fallback_failover" }))
    });

    expect(result.trace.fallbackUsed).toBe(true);
    expect(result.trace.matchedAdapterIds).toEqual(["broken", "null_parser"]);
    expect(result.trace.failures.map((item) => item.adapterId)).toEqual([
      "broken",
      "null_parser"
    ]);
  });

  it("returns normalized candidate that is pipeline-compatible regardless of adapter source", async () => {
    const adapter = makeAdapter({
      sourceId: "source_x",
      matcher: () => true,
      parser: async () =>
        makeCandidate({
          candidateId: "cand_pipeline_ready",
          tags: ["source_x"]
        })
    });

    const registry = new LaunchSourceRegistry([adapter]);
    const result = await resolveLaunchCandidate({
      rawEvent: buildRawEvent(),
      registry,
      fallbackParser: makeFallbackParser(makeCandidate({ candidateId: "unused_fallback" }))
    });

    const hardFilter = runHardFilters({
      candidate: result.candidate,
      duplicateMint: false,
      minLiquiditySol: 5,
      maxDevAllocationPct: 20,
      maxTop10Pct: 80,
      minFirstBuyers: 5,
      nowMs: Date.now()
    });

    expect(result.candidate.mint.length).toBeGreaterThan(0);
    expect(result.candidate.creator.length).toBeGreaterThan(0);
    expect(hardFilter.passed).toBe(true);
  });
});
