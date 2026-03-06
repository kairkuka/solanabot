import type { LatencySample } from "../../core/types.js";
import type { StorageDriver } from "../storage.js";

export class MetricsRepo {
  constructor(private readonly driver: StorageDriver) {}

  async increment(key: string, by = 1): Promise<void> {
    await this.driver.incrementCounter(key, by);
  }

  async getCounters(): Promise<Record<string, number>> {
    return this.driver.getCounters();
  }

  async saveLatency(sample: LatencySample): Promise<void> {
    await this.driver.saveLatencySample(sample);
  }
}
