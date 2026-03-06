import type {
  LiquidityReadInput,
  NormalizedLaunchLiquiditySnapshot
} from "../accountReaders.js";
import type { EnrichmentStep } from "../enrichmentTypes.js";

export interface LiquiditySnapshotReader {
  getNormalizedLaunchLiquiditySnapshot(
    input: LiquidityReadInput
  ): Promise<NormalizedLaunchLiquiditySnapshot | undefined>;
}

function resolveSourceId(tags: string[]): string | undefined {
  const sourceTag = tags.find((tag) => tag.startsWith("source:"));
  if (!sourceTag) {
    return undefined;
  }

  const sourceId = sourceTag.slice("source:".length).trim();
  return sourceId.length > 0 ? sourceId : undefined;
}

export function createLiquidityEnrichmentStep(
  reader: LiquiditySnapshotReader,
  timeoutMs = 180
): EnrichmentStep {
  const stepId = "liquidity";

  return {
    stepId,
    timeoutMs,
    async run(input) {
      if (input.candidate.initialLiquiditySol !== undefined) {
        return {
          skippedReason: "already_present",
          metadata: {
            hasLiquidity: true
          }
        };
      }

      const snapshot = await reader.getNormalizedLaunchLiquiditySnapshot({
        mint: input.candidate.mint,
        sourceId: resolveSourceId(input.candidate.tags),
        sourceProgram: input.candidate.sourceProgram,
        tags: input.candidate.tags,
        rawLogs: input.rawEvent?.logs,
        contextId:
          input.rawEvent?.signature ??
          input.candidate.rawEventRef.signature ??
          input.candidate.candidateId
      });

      if (!snapshot || snapshot.normalizedLiquiditySol === undefined) {
        return {
          warnings: [
            {
              stepId,
              code: "liquidity_unavailable",
              message: "Source-aware liquidity snapshot did not provide a trustworthy liquidity signal"
            }
          ],
          metadata: {
            liquiditySource: snapshot?.metadata.source ?? "unavailable",
            liquidityStatus: snapshot?.metadata.status ?? "unavailable",
            liquiditySignalKind: snapshot?.liquiditySignalKind ?? "unavailable",
            signalAgreement: snapshot?.signalAgreement ?? "unavailable",
            liquidityConfidence: snapshot?.confidence ?? "unavailable",
            launchMechanism: snapshot?.launchMechanism ?? "unknown",
            poolMechanism: snapshot?.poolMechanism ?? "unknown"
          }
        };
      }

      return {
        patch: {
          initialLiquiditySol: snapshot.normalizedLiquiditySol,
          tagsToAdd: ["enriched:liquidity"]
        },
        metadata: {
          liquiditySource: snapshot.metadata.source,
          liquidityStatus: snapshot.metadata.status,
          normalizedLiquiditySol: snapshot.normalizedLiquiditySol,
          liquiditySignalKind: snapshot.liquiditySignalKind,
          liquidityConfidence: snapshot.confidence,
          launchMechanism: snapshot.launchMechanism,
          poolMechanism: snapshot.poolMechanism,
          signalAgreement: snapshot.signalAgreement,
          declaredLiquiditySol: snapshot.declaredLaunchLiquiditySol ?? null,
          observedLiquiditySol: snapshot.observedReserveLiquiditySol ?? null
        }
      };
    }
  };
}
