import type { CandidateDecisionRecord, CandidateToken, ExecutionResult, ReplayEventRecord } from "../../core/types.js";
import type { StorageDriver } from "../storage.js";

export class CandidatesRepo {
  constructor(private readonly driver: StorageDriver) {}

  async markSeen(candidate: CandidateToken): Promise<void> {
    await this.driver.saveSeenMint(candidate.mint, candidate.candidateId, candidate.detectedAt);
  }

  async hasSeenMint(mint: string): Promise<boolean> {
    return this.driver.hasSeenMint(mint);
  }

  async saveDecision(record: CandidateDecisionRecord): Promise<void> {
    await this.driver.saveCandidateDecision(record);
  }

  async listRecent(limit: number): Promise<CandidateDecisionRecord[]> {
    return this.driver.listRecentCandidateDecisions(limit);
  }

  async saveExecution(result: ExecutionResult): Promise<void> {
    await this.driver.saveExecutionResult(result);
  }

  async listRecentExecutions(limit: number): Promise<ExecutionResult[]> {
    return this.driver.listRecentExecutions(limit);
  }

  async saveReplayEvent(event: ReplayEventRecord): Promise<void> {
    await this.driver.saveReplayEvent(event);
  }
}
