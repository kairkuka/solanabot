import type {
  CandidateDecisionRecord,
  CreatorStats,
  ExecutionResult,
  LatencySample,
  Position,
  ReplayEventRecord
} from "../core/types.js";
import type { AppConfig } from "../config/schema.js";
import { JsonlStorageDriver } from "./jsonlStorage.js";
import { SqliteStorageDriver } from "./sqliteStorage.js";

export interface StorageDriver {
  init(): Promise<void>;
  close(): Promise<void>;
  saveSeenMint(mint: string, candidateId: string, detectedAt: number): Promise<void>;
  hasSeenMint(mint: string): Promise<boolean>;
  saveCandidateDecision(record: CandidateDecisionRecord): Promise<void>;
  listRecentCandidateDecisions(limit: number): Promise<CandidateDecisionRecord[]>;
  saveExecutionResult(result: ExecutionResult): Promise<void>;
  listRecentExecutions(limit: number): Promise<ExecutionResult[]>;
  upsertPosition(position: Position): Promise<void>;
  listOpenPositions(): Promise<Position[]>;
  listRecentPositions(limit: number): Promise<Position[]>;
  saveCreatorStats(stats: CreatorStats): Promise<void>;
  getCreatorStats(creator: string): Promise<CreatorStats | undefined>;
  saveLatencySample(sample: LatencySample): Promise<void>;
  incrementCounter(key: string, by?: number): Promise<void>;
  getCounters(): Promise<Record<string, number>>;
  saveReplayEvent(event: ReplayEventRecord): Promise<void>;
}

export function serializeForStorage(value: unknown): string {
  return JSON.stringify(value, (_key, val) => {
    if (typeof val === "bigint") {
      return { __type: "bigint", value: val.toString() };
    }
    return val;
  });
}

export function parseFromStorage<T>(json: string): T {
  return JSON.parse(json, (_key, val) => {
    if (
      typeof val === "object" &&
      val !== null &&
      "__type" in val &&
      (val as { __type?: string }).__type === "bigint"
    ) {
      return BigInt((val as { value: string }).value);
    }
    return val;
  }) as T;
}

export function createStorageDriver(config: AppConfig): StorageDriver {
  if (config.storageBackend === "sqlite") {
    return new SqliteStorageDriver(config.storagePath);
  }
  return new JsonlStorageDriver(config.jsonlDir);
}
