import { mkdir, readFile, appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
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

interface SeenMintRecord {
  mint: string;
  candidateId: string;
  detectedAt: number;
}

interface JsonlFiles {
  seenMints: string;
  candidateDecisions: string;
  executions: string;
  positions: string;
  creators: string;
  counters: string;
  latency: string;
  replay: string;
}

export class JsonlStorageDriver implements StorageDriver {
  private readonly files: JsonlFiles;
  private readonly seenMints = new Set<string>();
  private readonly candidateDecisions: CandidateDecisionRecord[] = [];
  private readonly executions: ExecutionResult[] = [];
  private readonly positions = new Map<string, Position>();
  private readonly creators = new Map<string, CreatorStats>();
  private readonly counters: Record<string, number> = {};

  constructor(private readonly directory: string) {
    this.files = {
      seenMints: path.join(directory, "seen_mints.jsonl"),
      candidateDecisions: path.join(directory, "candidate_decisions.jsonl"),
      executions: path.join(directory, "executions.jsonl"),
      positions: path.join(directory, "positions.jsonl"),
      creators: path.join(directory, "creators.jsonl"),
      counters: path.join(directory, "counters.jsonl"),
      latency: path.join(directory, "latency_samples.jsonl"),
      replay: path.join(directory, "replay_events.jsonl")
    };
  }

  async init(): Promise<void> {
    await mkdir(this.directory, { recursive: true });

    const filePaths = Object.values(this.files);
    await Promise.all(
      filePaths.map(async (filePath) => {
        if (!existsSync(filePath)) {
          await appendFile(filePath, "", "utf8");
        }
      })
    );

    await this.loadSeenMints();
    await this.loadCandidateDecisions();
    await this.loadExecutions();
    await this.loadPositions();
    await this.loadCreators();
    await this.loadCounters();
  }

  async close(): Promise<void> {
    return Promise.resolve();
  }

  async saveSeenMint(mint: string, candidateId: string, detectedAt: number): Promise<void> {
    this.seenMints.add(mint);
    const record: SeenMintRecord = { mint, candidateId, detectedAt };
    await this.appendJsonl(this.files.seenMints, record);
  }

  async hasSeenMint(mint: string): Promise<boolean> {
    return this.seenMints.has(mint);
  }

  async saveCandidateDecision(record: CandidateDecisionRecord): Promise<void> {
    this.candidateDecisions.push(record);
    await this.appendJsonl(this.files.candidateDecisions, record);
  }

  async listRecentCandidateDecisions(limit: number): Promise<CandidateDecisionRecord[]> {
    return this.candidateDecisions.slice(-limit).reverse();
  }

  async saveExecutionResult(result: ExecutionResult): Promise<void> {
    this.executions.push(result);
    await this.appendJsonl(this.files.executions, result);
  }

  async listRecentExecutions(limit: number): Promise<ExecutionResult[]> {
    return this.executions.slice(-limit).reverse();
  }

  async upsertPosition(position: Position): Promise<void> {
    this.positions.set(position.positionId, position);
    await this.appendJsonl(this.files.positions, position);
  }

  async listOpenPositions(): Promise<Position[]> {
    return [...this.positions.values()]
      .filter((position) => position.status === "open")
      .sort((a, b) => b.openedAt - a.openedAt);
  }

  async listRecentPositions(limit: number): Promise<Position[]> {
    return [...this.positions.values()]
      .sort((a, b) => {
        const aTimestamp = a.closedAt ?? a.openedAt;
        const bTimestamp = b.closedAt ?? b.openedAt;
        return bTimestamp - aTimestamp;
      })
      .slice(0, limit);
  }

  async saveCreatorStats(stats: CreatorStats): Promise<void> {
    this.creators.set(stats.creator, stats);
    await this.appendJsonl(this.files.creators, stats);
  }

  async getCreatorStats(creator: string): Promise<CreatorStats | undefined> {
    return this.creators.get(creator);
  }

  async saveLatencySample(sample: LatencySample): Promise<void> {
    await this.appendJsonl(this.files.latency, sample);
  }

  async incrementCounter(key: string, by = 1): Promise<void> {
    this.counters[key] = (this.counters[key] ?? 0) + by;
    await this.appendJsonl(this.files.counters, {
      key,
      value: this.counters[key],
      updatedAt: Date.now()
    });
  }

  async getCounters(): Promise<Record<string, number>> {
    return { ...this.counters };
  }

  async saveReplayEvent(event: ReplayEventRecord): Promise<void> {
    await this.appendJsonl(this.files.replay, event);
  }

  private async appendJsonl(filePath: string, value: unknown): Promise<void> {
    await appendFile(filePath, `${serializeForStorage(value)}\n`, "utf8");
  }

  private async readLines(filePath: string): Promise<string[]> {
    const content = await readFile(filePath, "utf8");
    if (!content.trim()) {
      return [];
    }
    return content
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }

  private async loadSeenMints(): Promise<void> {
    const lines = await this.readLines(this.files.seenMints);
    for (const line of lines) {
      const record = parseFromStorage<SeenMintRecord>(line);
      this.seenMints.add(record.mint);
    }
  }

  private async loadCandidateDecisions(): Promise<void> {
    const lines = await this.readLines(this.files.candidateDecisions);
    for (const line of lines) {
      this.candidateDecisions.push(parseFromStorage<CandidateDecisionRecord>(line));
    }
  }

  private async loadExecutions(): Promise<void> {
    const lines = await this.readLines(this.files.executions);
    for (const line of lines) {
      this.executions.push(parseFromStorage<ExecutionResult>(line));
    }
  }

  private async loadPositions(): Promise<void> {
    const lines = await this.readLines(this.files.positions);
    for (const line of lines) {
      const position = parseFromStorage<Position>(line);
      this.positions.set(position.positionId, position);
    }
  }

  private async loadCreators(): Promise<void> {
    const lines = await this.readLines(this.files.creators);
    for (const line of lines) {
      const creator = parseFromStorage<CreatorStats>(line);
      this.creators.set(creator.creator, creator);
    }
  }

  private async loadCounters(): Promise<void> {
    const lines = await this.readLines(this.files.counters);
    for (const line of lines) {
      const record = parseFromStorage<{ key: string; value: number }>(line);
      this.counters[record.key] = record.value;
    }
  }
}
