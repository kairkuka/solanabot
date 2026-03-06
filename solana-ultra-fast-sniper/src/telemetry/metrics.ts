import type { MetricsRepo } from "../storage/repositories/metricsRepo.js";
import { DEFAULT_COUNTER_KEYS } from "../core/constants.js";

export class MetricsCollector {
  private readonly counters: Record<string, number> = {};

  constructor(private readonly repo: MetricsRepo) {
    for (const key of DEFAULT_COUNTER_KEYS) {
      this.counters[key] = 0;
    }
  }

  async hydrate(): Promise<void> {
    const stored = await this.repo.getCounters();
    for (const [key, value] of Object.entries(stored)) {
      this.counters[key] = value;
    }
  }

  async increment(key: string, by = 1): Promise<void> {
    this.counters[key] = (this.counters[key] ?? 0) + by;
    await this.repo.increment(key, by);
  }

  snapshot(): Record<string, number> {
    return { ...this.counters };
  }
}
