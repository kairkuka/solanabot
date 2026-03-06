import type { CandidateToken } from "../core/types.js";
import type { RawLaunchEvent } from "./adapterTypes.js";

export type EnrichmentMetadata = Record<string, string | number | boolean | null>;

export interface CandidateEnrichmentPatch {
  initialLiquiditySol?: number | undefined;
  firstBuyerCount?: number | undefined;
  top10HolderPct?: number | undefined;
  sellable?: boolean | undefined;
  migrationState?: CandidateToken["migrationState"] | undefined;
  tagsToAdd?: string[] | undefined;
}

export interface EnrichmentWarning {
  stepId: string;
  code: string;
  message: string;
}

export interface EnrichmentFailure {
  stepId: string;
  code: string;
  message: string;
  timedOut?: boolean | undefined;
}

export interface EnrichmentStepResult {
  patch?: CandidateEnrichmentPatch | undefined;
  warnings?: EnrichmentWarning[] | undefined;
  failures?: EnrichmentFailure[] | undefined;
  metadata?: EnrichmentMetadata | undefined;
  skippedReason?: string | undefined;
}

export interface CandidateEnrichmentInput {
  candidate: CandidateToken;
  rawEvent?: RawLaunchEvent | undefined;
}

export interface EnrichmentStep {
  stepId: string;
  timeoutMs: number;
  run(input: CandidateEnrichmentInput): Promise<EnrichmentStepResult>;
}

export interface EnrichmentTraceStep {
  stepId: string;
  durationMs: number;
  timedOut: boolean;
  warnings: EnrichmentWarning[];
  failures: EnrichmentFailure[];
  appliedFields: string[];
  metadata?: EnrichmentMetadata | undefined;
  skippedReason?: string | undefined;
}

export interface EnrichmentTrace {
  candidateId: string;
  startedAt: number;
  endedAt: number;
  steps: EnrichmentTraceStep[];
  warnings: EnrichmentWarning[];
  failures: EnrichmentFailure[];
}

export interface CandidateEnrichmentOutput {
  candidate: CandidateToken;
  trace: EnrichmentTrace;
}
