import type { Logger } from "pino";
import type { Position } from "../core/types.js";
import { evaluateExitDecision } from "./exits.js";
import { PositionStore } from "./positionStore.js";

export interface PriceProvider {
  getTokenPriceUsd(mint: string): Promise<number | undefined>;
}

export type ExitHandler = (position: Position, reason: Position["closeReason"], priceUsd: number) => Promise<void>;

export class PositionMonitor {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly store: PositionStore,
    private readonly priceProvider: PriceProvider,
    private readonly logger: Logger,
    private readonly intervalMs: number,
    private readonly onExit: ExitHandler
  ) {}

  start(): void {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async tick(): Promise<void> {
    const openPositions = await this.store.listOpen();

    for (const position of openPositions) {
      const currentPriceUsd = await this.priceProvider.getTokenPriceUsd(position.mint);
      if (currentPriceUsd === undefined) {
        continue;
      }

      const decision = evaluateExitDecision({
        position,
        currentPriceUsd,
        nowMs: Date.now()
      });

      const positionWithHigh: Position = {
        ...position,
        highestPriceUsd: decision.updatedHighestPriceUsd ?? position.highestPriceUsd
      };

      await this.store.updateUnrealized(positionWithHigh, currentPriceUsd);

      if (decision.shouldExit && decision.reason !== "none") {
        this.logger.info(
          {
            positionId: position.positionId,
            reason: decision.reason,
            currentPriceUsd
          },
          "Position exit triggered"
        );

        await this.onExit(positionWithHigh, decision.reason, currentPriceUsd);
      }
    }
  }
}
