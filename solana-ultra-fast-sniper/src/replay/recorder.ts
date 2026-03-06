import type { CandidateToken, ReplayEventRecord } from "../core/types.js";
import type { CandidatesRepo } from "../storage/repositories/candidatesRepo.js";

export class ReplayRecorder {
  constructor(
    private readonly enabled: boolean,
    private readonly repo: CandidatesRepo
  ) {}

  async record(candidate: CandidateToken): Promise<void> {
    if (!this.enabled) {
      return;
    }

    const event: ReplayEventRecord = {
      recordedAt: Date.now(),
      candidate
    };

    await this.repo.saveReplayEvent(event);
  }
}
