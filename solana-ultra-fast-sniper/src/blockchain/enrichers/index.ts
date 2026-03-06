import type { AppConfig } from "../../config/schema.js";
import type { JupiterAdapter } from "../../execution/jupiterAdapter.js";
import type { CreatorsRepo } from "../../storage/repositories/creatorsRepo.js";
import type { AccountReaders } from "../accountReaders.js";
import type { EnrichmentStep } from "../enrichmentTypes.js";
import { createCreatorStatsEnrichmentStep } from "./creatorStatsEnricher.js";
import { createFirstBuyerEnrichmentStep } from "./firstBuyerEnricher.js";
import { createLiquidityEnrichmentStep } from "./liquidityEnricher.js";
import { createSellabilityEnrichmentStep } from "./sellabilityEnricher.js";
import { createTopHolderEnrichmentStep } from "./topHolderEnricher.js";

export interface BuildEnrichmentStepsInput {
  accountReaders: AccountReaders;
  creatorsRepo: CreatorsRepo;
  jupiterAdapter: JupiterAdapter;
  config: AppConfig;
}

export function buildDefaultEnrichmentSteps(input: BuildEnrichmentStepsInput): EnrichmentStep[] {
  return [
    createLiquidityEnrichmentStep(input.accountReaders),
    createFirstBuyerEnrichmentStep(input.accountReaders),
    createTopHolderEnrichmentStep(input.accountReaders),
    createCreatorStatsEnrichmentStep(input.creatorsRepo),
    createSellabilityEnrichmentStep(input.jupiterAdapter, input.config.defaultSlippageBps)
  ];
}
