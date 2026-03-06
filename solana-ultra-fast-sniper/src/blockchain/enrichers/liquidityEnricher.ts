import type { LiquidityPoolSnapshot, LiquidityReadInput } from "../accountReaders.js";
import type { EnrichmentStep } from "../enrichmentTypes.js";

export interface LiquiditySnapshotReader {
  getLiquidityPoolSnapshot(input: LiquidityReadInput): Promise<LiquidityPoolSnapshot | undefined>;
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

      const snapshot = await reader.getLiquidityPoolSnapshot({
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

      if (!snapshot || snapshot.liquiditySol === undefined) {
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
            recognizedPool: snapshot?.recognizedPool ?? false
          }
        };
      }

      return {
        patch: {
          initialLiquiditySol: snapshot.liquiditySol,
          tagsToAdd: ["enriched:liquidity"]
        },
        metadata: {
          liquiditySource: snapshot.metadata.source,
          liquidityStatus: snapshot.metadata.status,
          recognizedPool: snapshot.recognizedPool,
          poolAddress: snapshot.poolAddress ?? "unknown",
          quoteReserveSol: snapshot.quoteReserve?.amountSol ?? null
        }
      };
    }
  };
}

