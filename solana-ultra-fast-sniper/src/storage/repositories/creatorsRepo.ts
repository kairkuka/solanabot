import type { CreatorStats } from "../../core/types.js";
import type { StorageDriver } from "../storage.js";

export class CreatorsRepo {
  constructor(private readonly driver: StorageDriver) {}

  async get(creator: string): Promise<CreatorStats | undefined> {
    return this.driver.getCreatorStats(creator);
  }

  async save(stats: CreatorStats): Promise<void> {
    await this.driver.saveCreatorStats(stats);
  }
}
