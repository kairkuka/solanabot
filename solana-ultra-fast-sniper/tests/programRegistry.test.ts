import { describe, expect, it } from "vitest";
import type { LaunchSourceAdapter, ParsedAdapterResult } from "../src/blockchain/adapterTypes.js";
import { LaunchSourceRegistry } from "../src/blockchain/programRegistry.js";

function makeAdapter(input: {
  sourceId: string;
  programIds: string[];
  matcher?: (logs: string[]) => boolean;
  parser?: () => Promise<ParsedAdapterResult | null>;
}): LaunchSourceAdapter {
  return {
    sourceId: input.sourceId,
    programIds: input.programIds,
    match: (logs) => input.matcher?.(logs) ?? true,
    parseCandidate: async () => input.parser?.() ?? null
  };
}

describe("LaunchSourceRegistry", () => {
  it("returns unique watched program ids across adapters", () => {
    const registry = new LaunchSourceRegistry([
      makeAdapter({
        sourceId: "a",
        programIds: ["11111111111111111111111111111111", "BPFLoader1111111111111111111111111111111111"]
      }),
      makeAdapter({
        sourceId: "b",
        programIds: ["BPFLoader1111111111111111111111111111111111"]
      })
    ]);

    const watched = registry.getWatchedProgramIds().sort();

    expect(watched).toEqual(
      [
        "11111111111111111111111111111111",
        "BPFLoader1111111111111111111111111111111111"
      ].sort()
    );
  });

  it("resolves matching adapters for a specific program in deterministic order", () => {
    const registry = new LaunchSourceRegistry([
      makeAdapter({
        sourceId: "first",
        programIds: ["11111111111111111111111111111111"],
        matcher: (logs) => logs.includes("A")
      }),
      makeAdapter({
        sourceId: "second",
        programIds: ["11111111111111111111111111111111"],
        matcher: (logs) => logs.includes("A")
      }),
      makeAdapter({
        sourceId: "other_program",
        programIds: ["BPFLoader1111111111111111111111111111111111"],
        matcher: () => true
      })
    ]);

    const resolution = registry.resolveMatchingAdapters(["A"], {
      programId: "11111111111111111111111111111111",
      signature: "sig",
      slot: 1,
      err: null,
      receivedAt: Date.now()
    });

    expect(resolution.matchFailures).toHaveLength(0);
    expect(resolution.matchedAdapters.map((adapter) => adapter.sourceId)).toEqual([
      "first",
      "second"
    ]);
  });
});
