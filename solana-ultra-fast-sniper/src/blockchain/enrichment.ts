import type { Logger } from "pino";
import type { CandidateToken } from "../core/types.js";
import type { RawLaunchEvent } from "./adapterTypes.js";
import type {
  CandidateEnrichmentInput,
  CandidateEnrichmentOutput,
  CandidateEnrichmentPatch,
  EnrichmentFailure,
  EnrichmentStep,
  EnrichmentWarning
} from "./enrichmentTypes.js";

interface RunStepResult<T> {
  timedOut: boolean;
  value?: T;
}

const CONFLICT_EPSILON = 1e-9;

class EnrichmentStepTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Enrichment step timed out after ${timeoutMs}ms`);
    this.name = "EnrichmentStepTimeoutError";
  }
}

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function withStepId(warning: Omit<EnrichmentWarning, "stepId">, stepId: string): EnrichmentWarning {
  return {
    stepId,
    code: warning.code,
    message: warning.message
  };
}

function withFailureStepId(
  failure: Omit<EnrichmentFailure, "stepId">,
  stepId: string
): EnrichmentFailure {
  return {
    stepId,
    code: failure.code,
    message: failure.message,
    timedOut: failure.timedOut
  };
}

function maybeRawEventFromCandidate(candidate: CandidateToken): RawLaunchEvent | undefined {
  try {
    const parsed = JSON.parse(candidate.rawEventRef.raw) as Record<string, unknown>;
    const rawLogs = parsed.logs;
    if (!Array.isArray(rawLogs)) {
      return undefined;
    }

    const logs = rawLogs.filter((item): item is string => typeof item === "string");
    if (logs.length === 0) {
      return undefined;
    }

    const signature =
      typeof parsed.signature === "string"
        ? parsed.signature
        : candidate.rawEventRef.signature ?? `replay_${candidate.candidateId}`;
    const slot =
      typeof parsed.slot === "number"
        ? parsed.slot
        : candidate.rawEventRef.slot ?? 0;
    const programId =
      typeof parsed.programId === "string" ? parsed.programId : candidate.sourceProgram;

    return {
      programId,
      signature,
      slot,
      err: parsed.err ?? null,
      logs,
      receivedAt: candidate.detectedAt,
      rawEventRef: candidate.rawEventRef
    };
  } catch {
    return undefined;
  }
}

function numbersEqual(left: number, right: number): boolean {
  return Math.abs(left - right) < CONFLICT_EPSILON;
}

interface MergeResult {
  candidate: CandidateToken;
  appliedFields: string[];
  warnings: EnrichmentWarning[];
}

function mergePatch(
  candidate: CandidateToken,
  patch: CandidateEnrichmentPatch,
  stepId: string
): MergeResult {
  const warnings: EnrichmentWarning[] = [];
  const appliedFields: string[] = [];
  let next = candidate;

  const applyNumberField = (
    field: "initialLiquiditySol" | "firstBuyerCount" | "top10HolderPct",
    incoming: number | undefined
  ): void => {
    if (incoming === undefined) {
      return;
    }

    const existing = next[field];
    if (existing === undefined) {
      next = {
        ...next,
        [field]: incoming
      };
      appliedFields.push(field);
      return;
    }

    if (!numbersEqual(existing, incoming)) {
      warnings.push(
        withStepId(
          {
            code: `${field}_conflict`,
            message: `Conflict for ${field}. Keeping existing value ${existing} over enriched value ${incoming}`
          },
          stepId
        )
      );
    }
  };

  applyNumberField("initialLiquiditySol", patch.initialLiquiditySol);
  applyNumberField("firstBuyerCount", patch.firstBuyerCount);
  applyNumberField("top10HolderPct", patch.top10HolderPct);

  if (patch.sellable !== undefined) {
    if (next.sellable === undefined) {
      next = {
        ...next,
        sellable: patch.sellable
      };
      appliedFields.push("sellable");
    } else if (next.sellable !== patch.sellable) {
      warnings.push(
        withStepId(
          {
            code: "sellable_conflict",
            message: `Conflict for sellable. Keeping existing value ${String(
              next.sellable
            )} over enriched value ${String(patch.sellable)}`
          },
          stepId
        )
      );
    }
  }

  if (patch.migrationState !== undefined) {
    if (next.migrationState === undefined || next.migrationState === "unknown") {
      next = {
        ...next,
        migrationState: patch.migrationState
      };
      appliedFields.push("migrationState");
    } else if (next.migrationState !== patch.migrationState) {
      warnings.push(
        withStepId(
          {
            code: "migration_state_conflict",
            message: `Conflict for migrationState. Keeping existing value ${String(
              next.migrationState
            )} over enriched value ${String(patch.migrationState)}`
          },
          stepId
        )
      );
    }
  }

  if (patch.tagsToAdd && patch.tagsToAdd.length > 0) {
    const tags = new Set(next.tags);
    let added = 0;
    for (const tag of patch.tagsToAdd) {
      if (!tag) {
        continue;
      }
      if (!tags.has(tag)) {
        tags.add(tag);
        added += 1;
      }
    }

    if (added > 0) {
      next = {
        ...next,
        tags: [...tags]
      };
      appliedFields.push("tags");
    }
  }

  return {
    candidate: next,
    appliedFields,
    warnings
  };
}

async function runWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<RunStepResult<T>> {
  let timeoutId: NodeJS.Timeout | undefined;

  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutId = setTimeout(() => {
        reject(new EnrichmentStepTimeoutError(timeoutMs));
      }, Math.max(1, timeoutMs));
    });

    const value = await Promise.race([fn(), timeoutPromise]);
    return {
      timedOut: false,
      value
    };
  } catch (error) {
    if (error instanceof EnrichmentStepTimeoutError) {
      return {
        timedOut: true
      };
    }
    throw error;
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

export interface CandidateEnricherOptions {
  steps: EnrichmentStep[];
  logger: Logger;
}

export class CandidateEnricher {
  private readonly steps: EnrichmentStep[];
  private readonly logger: Logger;

  constructor(options: CandidateEnricherOptions) {
    this.steps = options.steps;
    this.logger = options.logger;
  }

  async enrich(input: CandidateEnrichmentInput): Promise<CandidateEnrichmentOutput> {
    const startedAt = Date.now();
    let candidate = input.candidate;
    const rawEvent = input.rawEvent ?? maybeRawEventFromCandidate(input.candidate);

    const traceSteps: CandidateEnrichmentOutput["trace"]["steps"] = [];
    const warnings: EnrichmentWarning[] = [];
    const failures: EnrichmentFailure[] = [];

    for (const step of this.steps) {
      const stepStartedAt = Date.now();
      let stepWarnings: EnrichmentWarning[] = [];
      let stepFailures: EnrichmentFailure[] = [];
      let appliedFields: string[] = [];
      let metadata = undefined;
      let skippedReason = undefined;
      let timedOut = false;

      try {
        const runResult = await runWithTimeout(
          () =>
            step.run({
              candidate,
              rawEvent
            }),
          step.timeoutMs
        );

        timedOut = runResult.timedOut;
        if (timedOut) {
          stepFailures.push(
            withFailureStepId(
              {
                code: "step_timeout",
                message: `Step timed out after ${step.timeoutMs}ms`,
                timedOut: true
              },
              step.stepId
            )
          );
        } else {
          const result = runResult.value;
          if (result) {
            for (const warning of result.warnings ?? []) {
              stepWarnings.push(withStepId({ code: warning.code, message: warning.message }, step.stepId));
            }
            for (const failure of result.failures ?? []) {
              stepFailures.push(
                withFailureStepId(
                  {
                    code: failure.code,
                    message: failure.message,
                    timedOut: failure.timedOut
                  },
                  step.stepId
                )
              );
            }

            if (result.patch) {
              const merged = mergePatch(candidate, result.patch, step.stepId);
              candidate = merged.candidate;
              appliedFields = merged.appliedFields;
              stepWarnings = [...stepWarnings, ...merged.warnings];
            }

            metadata = result.metadata;
            skippedReason = result.skippedReason;
          }
        }
      } catch (error) {
        stepFailures.push(
          withFailureStepId(
            {
              code: "step_exception",
              message: safeErrorMessage(error)
            },
            step.stepId
          )
        );
      }

      warnings.push(...stepWarnings);
      failures.push(...stepFailures);
      const durationMs = Date.now() - stepStartedAt;

      traceSteps.push({
        stepId: step.stepId,
        durationMs,
        timedOut,
        warnings: stepWarnings,
        failures: stepFailures,
        appliedFields,
        metadata,
        skippedReason
      });
    }

    const trace = {
      candidateId: candidate.candidateId,
      startedAt,
      endedAt: Date.now(),
      steps: traceSteps,
      warnings,
      failures
    };

    this.logger.debug(
      {
        candidateId: candidate.candidateId,
        steps: trace.steps.map((item) => ({
          stepId: item.stepId,
          durationMs: item.durationMs,
          timedOut: item.timedOut,
          appliedFields: item.appliedFields,
          warnings: item.warnings.length,
          failures: item.failures.length
        })),
        warningCount: trace.warnings.length,
        failureCount: trace.failures.length
      },
      "Candidate enrichment completed"
    );

    return {
      candidate,
      trace
    };
  }
}

