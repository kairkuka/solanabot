import { createId } from "../core/ids.js";
import type { ExecutionResult, Position, PositionCloseReason, TradeIntent } from "../core/types.js";
import { computeRealizedPnlUsd, estimateUnrealizedPnlUsd } from "./pnl.js";
import type { PositionsRepo } from "../storage/repositories/positionsRepo.js";

export interface PositionOpenConfig {
  stopLossPct: number;
  takeProfitPct: number;
  timeoutExitSeconds: number;
  trailingEnabled: boolean;
  trailingExitPct: number;
}

export class PositionStore {
  constructor(
    private readonly repo: PositionsRepo,
    private readonly config: PositionOpenConfig
  ) {}

  async listOpen(): Promise<Position[]> {
    return this.repo.listOpen();
  }

  async listRecent(limit: number): Promise<Position[]> {
    return this.repo.listRecent(limit);
  }

  async openFromExecution(intent: TradeIntent, execution: ExecutionResult): Promise<Position | undefined> {
    if (!execution.success || execution.outAmountAtomic <= 0n) {
      return undefined;
    }

    const quantity = execution.outAmountAtomic;
    const qtyNumber = Number(quantity);
    if (qtyNumber <= 0) {
      return undefined;
    }

    const entryPriceUsd = intent.buySizeUsd / qtyNumber;
    const position: Position = {
      positionId: createId("pos"),
      sourceCandidateId: intent.candidateId,
      mint: intent.outputMint,
      status: "open",
      openedAt: execution.occurredAt,
      quantityAtomic: quantity,
      entryNotionalUsd: intent.buySizeUsd,
      entryPriceUsd,
      stopLossPct: this.config.stopLossPct,
      takeProfitPct: this.config.takeProfitPct,
      timeoutAt: execution.occurredAt + this.config.timeoutExitSeconds * 1000,
      trailingEnabled: this.config.trailingEnabled,
      trailingExitPct: this.config.trailingEnabled ? this.config.trailingExitPct : undefined,
      highestPriceUsd: entryPriceUsd
    };

    await this.repo.upsert(position);
    return position;
  }

  async updateUnrealized(position: Position, currentPriceUsd: number): Promise<Position> {
    const updated: Position = {
      ...position,
      unrealizedPnlUsd: estimateUnrealizedPnlUsd(position, currentPriceUsd)
    };

    await this.repo.upsert(updated);
    return updated;
  }

  async close(position: Position, reason: PositionCloseReason, priceUsd: number, nowMs: number): Promise<Position> {
    const updated: Position = {
      ...position,
      status: "closed",
      closeReason: reason,
      closedAt: nowMs,
      exitPriceUsd: priceUsd,
      realizedPnlUsd: computeRealizedPnlUsd(position, priceUsd),
      unrealizedPnlUsd: 0
    };

    await this.repo.upsert(updated);
    return updated;
  }
}
