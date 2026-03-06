import { readFile } from "node:fs/promises";
import { parseFromStorage } from "../storage/storage.js";
import type { CandidateToken, ReplayEventRecord } from "../core/types.js";

export interface ReplayRunReport {
  eventsRead: number;
  eventsReplayed: number;
  invalidEvents: number;
  durationMs: number;
}

export interface ReplayerOptions {
  speed: number;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class Replayer {
  constructor(private readonly options: ReplayerOptions) {}

  async replay(
    filePath: string,
    sink: (candidate: CandidateToken) => Promise<void>
  ): Promise<ReplayRunReport> {
    const startedAt = Date.now();
    const content = await readFile(filePath, "utf8");

    const lines = content
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    let invalidEvents = 0;
    let eventsReplayed = 0;
    let previousTimestamp: number | undefined;

    for (const line of lines) {
      let event: ReplayEventRecord;
      try {
        event = parseFromStorage<ReplayEventRecord>(line);
      } catch {
        invalidEvents += 1;
        continue;
      }

      if (!event.candidate || !event.candidate.candidateId || !event.candidate.mint) {
        invalidEvents += 1;
        continue;
      }

      if (previousTimestamp !== undefined) {
        const delta = Math.max(0, event.recordedAt - previousTimestamp);
        const waitMs = Math.floor(delta / Math.max(this.options.speed, 0.01));
        await sleep(waitMs);
      }

      previousTimestamp = event.recordedAt;
      await sink(event.candidate);
      eventsReplayed += 1;
    }

    return {
      eventsRead: lines.length,
      eventsReplayed,
      invalidEvents,
      durationMs: Date.now() - startedAt
    };
  }
}
