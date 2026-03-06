import type { EnrichmentStep } from "../enrichmentTypes.js";

const LIQUIDITY_LABELS = [
  "initial_liquidity_sol",
  "liquidity_sol",
  "liq_sol",
  "lp_liq_sol",
  "pump_liq_sol"
];

function normalize(line: string): string {
  return line.replace(/^Program log:\s*/i, "").trim();
}

export function extractLiquidityFromLogs(logs: string[]): number | undefined {
  for (const raw of logs) {
    const line = normalize(raw);
    for (const label of LIQUIDITY_LABELS) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = line.match(new RegExp(`${escaped}\\s*[:=]\\s*([0-9]+(?:\\.[0-9]+)?)`, "i"));
      if (!match?.[1]) {
        continue;
      }

      const value = Number(match[1]);
      if (Number.isFinite(value)) {
        return value;
      }
    }
  }

  return undefined;
}

export function createLiquidityEnrichmentStep(timeoutMs = 180): EnrichmentStep {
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

      if (!input.rawEvent) {
        return {
          warnings: [
            {
              stepId,
              code: "raw_event_unavailable",
              message: "Raw event logs are unavailable for liquidity enrichment"
            }
          ]
        };
      }

      const parsedLiquidity = extractLiquidityFromLogs(input.rawEvent.logs);
      if (parsedLiquidity === undefined) {
        return {
          warnings: [
            {
              stepId,
              code: "liquidity_unavailable",
              message: "Could not derive liquidity from source logs"
            }
          ]
        };
      }

      return {
        patch: {
          initialLiquiditySol: parsedLiquidity,
          tagsToAdd: ["enriched:liquidity"]
        },
        metadata: {
          liquiditySource: "logs"
        }
      };
    }
  };
}

