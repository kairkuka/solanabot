import { createId } from "../core/ids.js";
import type { LatencySample } from "../core/types.js";

interface StageMarks {
  detectedAt: number;
  parsedAt?: number;
  filteredAt?: number;
  scoredAt?: number;
  riskedAt?: number;
  executedAt?: number;
}

export class LatencyTracker {
  private readonly marks: StageMarks;

  constructor(detectedAt = Date.now()) {
    this.marks = { detectedAt };
  }

  markParsed(at = Date.now()): void {
    this.marks.parsedAt = at;
  }

  markFiltered(at = Date.now()): void {
    this.marks.filteredAt = at;
  }

  markScored(at = Date.now()): void {
    this.marks.scoredAt = at;
  }

  markRisked(at = Date.now()): void {
    this.marks.riskedAt = at;
  }

  markExecuted(at = Date.now()): void {
    this.marks.executedAt = at;
  }

  toSample(candidateId: string, recordedAt = Date.now()): LatencySample {
    const parsedAt = this.marks.parsedAt ?? this.marks.detectedAt;
    const filteredAt = this.marks.filteredAt ?? parsedAt;
    const scoredAt = this.marks.scoredAt ?? filteredAt;
    const riskedAt = this.marks.riskedAt ?? scoredAt;
    const executedAt = this.marks.executedAt ?? riskedAt;

    return {
      id: createId("lat"),
      candidateId,
      detectToParseMs: Math.max(0, parsedAt - this.marks.detectedAt),
      parseToFilterMs: Math.max(0, filteredAt - parsedAt),
      filterToScoreMs: Math.max(0, scoredAt - filteredAt),
      scoreToRiskMs: Math.max(0, riskedAt - scoredAt),
      riskToExecuteMs: Math.max(0, executedAt - riskedAt),
      endToEndMs: Math.max(0, executedAt - this.marks.detectedAt),
      recordedAt
    };
  }
}
