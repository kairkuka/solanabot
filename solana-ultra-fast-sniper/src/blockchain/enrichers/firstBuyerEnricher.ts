import type { EnrichmentStep, EnrichmentWarning } from "../enrichmentTypes.js";
import type { BuyerActivitySnapshot, EarlyBuyerReadInput } from "../accountReaders.js";

const FIRST_BUYER_LABELS = [
  "first_buyers",
  "first_buyer_count",
  "unique_first_buyers",
  "buyers_initial"
];

function normalize(line: string): string {
  return line.replace(/^Program log:\s*/i, "").trim();
}

export function extractFirstBuyerCountFromLogs(logs: string[]): number | undefined {
  for (const raw of logs) {
    const line = normalize(raw);
    for (const label of FIRST_BUYER_LABELS) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = line.match(new RegExp(`${escaped}\\s*[:=]\\s*([0-9]+)`, "i"));
      if (!match?.[1]) {
        continue;
      }

      const value = Number(match[1]);
      if (Number.isInteger(value) && value >= 0) {
        return value;
      }
    }
  }

  return undefined;
}

export interface EarlyBuyerReader {
  getEarlyBuyerSnapshot(input: EarlyBuyerReadInput): Promise<BuyerActivitySnapshot | undefined>;
}

export function createFirstBuyerEnrichmentStep(
  reader?: EarlyBuyerReader,
  timeoutMs = 180
): EnrichmentStep {
  const stepId = "first_buyers";

  return {
    stepId,
    timeoutMs,
    async run(input) {
      const warnings: EnrichmentWarning[] = [];

      if (input.candidate.firstBuyerCount !== undefined) {
        return {
          skippedReason: "already_present",
          metadata: {
            hasFirstBuyerCount: true
          }
        };
      }

      if (input.rawEvent) {
        const firstBuyerCount = extractFirstBuyerCountFromLogs(input.rawEvent.logs);
        if (firstBuyerCount !== undefined) {
          return {
            patch: {
              firstBuyerCount,
              tagsToAdd: ["enriched:first_buyers"]
            },
            metadata: {
              firstBuyerSource: "logs"
            }
          };
        }
      } else {
        warnings.push({
          stepId,
          code: "raw_event_unavailable",
          message: "Raw event logs are unavailable for first-buyer enrichment"
        });
      }

      if (!reader) {
        return {
          warnings: [
            ...warnings,
            {
              stepId,
              code: "first_buyers_unavailable",
              message: "Could not derive first buyer count from source logs"
            }
          ]
        };
      }

      const snapshot = await reader.getEarlyBuyerSnapshot({
        mint: input.candidate.mint
      });
      if (snapshot?.firstBuyerCount === undefined) {
        return {
          warnings: [
            ...warnings,
            {
              stepId,
              code: "first_buyers_chain_unavailable",
              message: "Bounded chain reader did not produce a first buyer count"
            }
          ],
          metadata: {
            firstBuyerSource: snapshot?.metadata.source ?? "unavailable",
            buyerSnapshotStatus: snapshot?.metadata.status ?? "unavailable",
            boundedWindowScanned: snapshot?.boundedWindowScanned ?? 0,
            parsedTransactions: snapshot?.parsedTransactions ?? 0
          }
        };
      }

      return {
        patch: {
          firstBuyerCount: snapshot.firstBuyerCount,
          tagsToAdd: ["enriched:first_buyers_chain"]
        },
        metadata: {
          firstBuyerSource: snapshot.metadata.source,
          buyerSnapshotStatus: snapshot.metadata.status,
          boundedWindowScanned: snapshot.boundedWindowScanned,
          parsedTransactions: snapshot.parsedTransactions
        }
      };
    }
  };
}
