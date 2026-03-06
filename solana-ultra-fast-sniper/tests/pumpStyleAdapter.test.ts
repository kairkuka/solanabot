import { describe, expect, it } from "vitest";
import { buildRawEventRef, type RawLaunchEvent } from "../src/blockchain/adapterTypes.js";
import {
  buildPumpTags,
  createPumpStyleAdapter,
  detectMigrationState,
  extractCreatorFromLogs,
  extractLiquidityFromLogs,
  extractMintFromLogs,
  isPumpStyleEvent
} from "../src/blockchain/adapters/pumpStyleAdapter.js";

const PROGRAM_ID = "11111111111111111111111111111111";
const MINT = "So11111111111111111111111111111111111111112";
const CREATOR = "11111111111111111111111111111111";

function buildRawEvent(logs: string[]): RawLaunchEvent {
  return {
    programId: PROGRAM_ID,
    signature: "sig_pump_1",
    slot: 11,
    err: null,
    logs,
    receivedAt: 1_700_000_000_000,
    rawEventRef: buildRawEventRef({
      programId: PROGRAM_ID,
      signature: "sig_pump_1",
      slot: 11,
      err: null,
      logs
    })
  };
}

describe("pumpStyleAdapter", () => {
  it("match() returns true for valid pump-style event", () => {
    const logs = [
      "Program log: Instruction: Create",
      "Program log: pump launch detected",
      `Program log: mint=${MINT}`,
      `Program log: creator=${CREATOR}`
    ];

    const matched = isPumpStyleEvent(logs, {
      programId: PROGRAM_ID,
      signature: "sig",
      slot: 1,
      err: null,
      receivedAt: Date.now()
    });

    expect(matched).toBe(true);
  });

  it("extracts mint and creator when present", () => {
    const logs = [
      `Program log: pump_mint=${MINT}`,
      `Program log: pump_creator=${CREATOR}`
    ];

    expect(extractMintFromLogs(logs)).toBe(MINT);
    expect(extractCreatorFromLogs(logs)).toBe(CREATOR);
  });

  it("extracts optional liquidity when parseable", () => {
    const logs = ["Program log: initial_liquidity_sol=12.5"];
    expect(extractLiquidityFromLogs(logs)).toBe(12.5);
  });

  it("detects migration state and builds tags", () => {
    const logs = ["Program log: migration completed to raydium"];
    const migrationState = detectMigrationState(logs);

    const tags = buildPumpTags({
      warnings: [],
      migrationState,
      hasLiquidity: true
    });

    expect(migrationState).toBe("post");
    expect(tags).toEqual(
      expect.arrayContaining(["pump_style", "early_launch", "migration_detected", "liquidity_observed"])
    );
  });

  it("returns warnings on partial data while producing valid candidate", async () => {
    const adapter = createPumpStyleAdapter("pump_style_v1", [PROGRAM_ID]);
    const rawEvent = buildRawEvent([
      "Program log: pump style event",
      `Program log: mint=${MINT}`,
      `Program log: creator=${CREATOR}`
    ]);

    const parsed = await adapter.parseCandidate(rawEvent);

    expect(parsed).not.toBeNull();
    expect(parsed?.warnings.map((warning) => warning.code)).toEqual(
      expect.arrayContaining(["liquidity_unavailable", "migration_state_unavailable"])
    );
    expect(parsed?.candidate.tags).toEqual(expect.arrayContaining(["pump_style", "partial_parse"]));
  });

  it("rejects gracefully on unusable malformed event", async () => {
    const adapter = createPumpStyleAdapter("pump_style_v1", [PROGRAM_ID]);
    const rawEvent = buildRawEvent([
      "Program log: Instruction: Create",
      "Program log: pump style launch",
      `Program log: creator=${CREATOR}`
    ]);

    await expect(adapter.parseCandidate(rawEvent)).rejects.toThrow("mint not found");
  });
});
