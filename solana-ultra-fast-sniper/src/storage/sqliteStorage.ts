import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type {
  CandidateDecisionRecord,
  CreatorStats,
  ExecutionResult,
  LatencySample,
  Position,
  ReplayEventRecord
} from "../core/types.js";
import type { StorageDriver } from "./storage.js";
import { parseFromStorage, serializeForStorage } from "./storage.js";

export class SqliteStorageDriver implements StorageDriver {
  private db: Database.Database | undefined;

  constructor(private readonly dbPath: string) {}

  async init(): Promise<void> {
    const parent = path.dirname(this.dbPath);
    mkdirSync(parent, { recursive: true });

    this.db = new Database(this.dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = NORMAL");

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS seen_mints (
        mint TEXT PRIMARY KEY,
        candidate_id TEXT NOT NULL,
        detected_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS candidate_decisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        candidate_id TEXT NOT NULL,
        decided_at INTEGER NOT NULL,
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS executions (
        request_id TEXT PRIMARY KEY,
        occurred_at INTEGER NOT NULL,
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS positions (
        position_id TEXT PRIMARY KEY,
        updated_at INTEGER NOT NULL,
        status TEXT NOT NULL,
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS creators (
        creator TEXT PRIMARY KEY,
        updated_at INTEGER NOT NULL,
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS latency_samples (
        id TEXT PRIMARY KEY,
        recorded_at INTEGER NOT NULL,
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS counters (
        key TEXT PRIMARY KEY,
        value REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS replay_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recorded_at INTEGER NOT NULL,
        json TEXT NOT NULL
      );
    `);
  }

  async close(): Promise<void> {
    this.db?.close();
  }

  async saveSeenMint(mint: string, candidateId: string, detectedAt: number): Promise<void> {
    this.ensureDb()
      .prepare(
        `INSERT INTO seen_mints (mint, candidate_id, detected_at)
         VALUES (?, ?, ?)
         ON CONFLICT(mint)
         DO UPDATE SET candidate_id = excluded.candidate_id, detected_at = excluded.detected_at`
      )
      .run(mint, candidateId, detectedAt);
  }

  async hasSeenMint(mint: string): Promise<boolean> {
    const row = this.ensureDb()
      .prepare("SELECT mint FROM seen_mints WHERE mint = ?")
      .get(mint) as { mint: string } | undefined;
    return Boolean(row);
  }

  async saveCandidateDecision(record: CandidateDecisionRecord): Promise<void> {
    this.ensureDb()
      .prepare(
        "INSERT INTO candidate_decisions (candidate_id, decided_at, json) VALUES (?, ?, ?)"
      )
      .run(record.candidate.candidateId, record.decidedAt, serializeForStorage(record));
  }

  async listRecentCandidateDecisions(limit: number): Promise<CandidateDecisionRecord[]> {
    const rows = this.ensureDb()
      .prepare(
        "SELECT json FROM candidate_decisions ORDER BY decided_at DESC, id DESC LIMIT ?"
      )
      .all(limit) as { json: string }[];
    return rows.map((row) => parseFromStorage<CandidateDecisionRecord>(row.json));
  }

  async saveExecutionResult(result: ExecutionResult): Promise<void> {
    this.ensureDb()
      .prepare(
        `INSERT INTO executions (request_id, occurred_at, json)
         VALUES (?, ?, ?)
         ON CONFLICT(request_id) DO UPDATE SET occurred_at = excluded.occurred_at, json = excluded.json`
      )
      .run(result.requestId, result.occurredAt, serializeForStorage(result));
  }

  async listRecentExecutions(limit: number): Promise<ExecutionResult[]> {
    const rows = this.ensureDb()
      .prepare("SELECT json FROM executions ORDER BY occurred_at DESC LIMIT ?")
      .all(limit) as { json: string }[];
    return rows.map((row) => parseFromStorage<ExecutionResult>(row.json));
  }

  async upsertPosition(position: Position): Promise<void> {
    const updatedAt = position.closedAt ?? position.openedAt;
    this.ensureDb()
      .prepare(
        `INSERT INTO positions (position_id, updated_at, status, json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(position_id)
         DO UPDATE SET updated_at = excluded.updated_at, status = excluded.status, json = excluded.json`
      )
      .run(position.positionId, updatedAt, position.status, serializeForStorage(position));
  }

  async listOpenPositions(): Promise<Position[]> {
    const rows = this.ensureDb()
      .prepare("SELECT json FROM positions WHERE status = 'open' ORDER BY updated_at DESC")
      .all() as { json: string }[];
    return rows.map((row) => parseFromStorage<Position>(row.json));
  }

  async listRecentPositions(limit: number): Promise<Position[]> {
    const rows = this.ensureDb()
      .prepare("SELECT json FROM positions ORDER BY updated_at DESC LIMIT ?")
      .all(limit) as { json: string }[];
    return rows.map((row) => parseFromStorage<Position>(row.json));
  }

  async saveCreatorStats(stats: CreatorStats): Promise<void> {
    this.ensureDb()
      .prepare(
        `INSERT INTO creators (creator, updated_at, json)
         VALUES (?, ?, ?)
         ON CONFLICT(creator)
         DO UPDATE SET updated_at = excluded.updated_at, json = excluded.json`
      )
      .run(stats.creator, stats.updatedAt, serializeForStorage(stats));
  }

  async getCreatorStats(creator: string): Promise<CreatorStats | undefined> {
    const row = this.ensureDb()
      .prepare("SELECT json FROM creators WHERE creator = ?")
      .get(creator) as { json: string } | undefined;

    return row ? parseFromStorage<CreatorStats>(row.json) : undefined;
  }

  async saveLatencySample(sample: LatencySample): Promise<void> {
    this.ensureDb()
      .prepare(
        `INSERT INTO latency_samples (id, recorded_at, json)
         VALUES (?, ?, ?)
         ON CONFLICT(id)
         DO UPDATE SET recorded_at = excluded.recorded_at, json = excluded.json`
      )
      .run(sample.id, sample.recordedAt, serializeForStorage(sample));
  }

  async incrementCounter(key: string, by = 1): Promise<void> {
    this.ensureDb()
      .prepare(
        `INSERT INTO counters (key, value)
         VALUES (?, ?)
         ON CONFLICT(key)
         DO UPDATE SET value = counters.value + excluded.value`
      )
      .run(key, by);
  }

  async getCounters(): Promise<Record<string, number>> {
    const rows = this.ensureDb().prepare("SELECT key, value FROM counters").all() as {
      key: string;
      value: number;
    }[];

    const output: Record<string, number> = {};
    for (const row of rows) {
      output[row.key] = row.value;
    }
    return output;
  }

  async saveReplayEvent(event: ReplayEventRecord): Promise<void> {
    this.ensureDb()
      .prepare("INSERT INTO replay_events (recorded_at, json) VALUES (?, ?)")
      .run(event.recordedAt, serializeForStorage(event));
  }

  private ensureDb(): Database.Database {
    if (!this.db) {
      throw new Error("SQLite database not initialized");
    }
    return this.db;
  }
}
