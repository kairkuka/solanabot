import type { Position } from "../../core/types.js";
import type { StorageDriver } from "../storage.js";

export class PositionsRepo {
  constructor(private readonly driver: StorageDriver) {}

  async upsert(position: Position): Promise<void> {
    await this.driver.upsertPosition(position);
  }

  async listOpen(): Promise<Position[]> {
    return this.driver.listOpenPositions();
  }

  async listRecent(limit: number): Promise<Position[]> {
    return this.driver.listRecentPositions(limit);
  }

  async getDailyRealizedLossUsd(dayStartMs: number): Promise<number> {
    const positions = await this.driver.listRecentPositions(1_000);
    let totalLoss = 0;

    for (const position of positions) {
      if (position.status !== "closed") {
        continue;
      }
      if (!position.closedAt || position.closedAt < dayStartMs) {
        continue;
      }
      if ((position.realizedPnlUsd ?? 0) < 0) {
        totalLoss += Math.abs(position.realizedPnlUsd ?? 0);
      }
    }

    return totalLoss;
  }
}
