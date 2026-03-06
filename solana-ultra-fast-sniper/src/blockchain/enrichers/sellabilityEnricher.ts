import { USDC_MINT } from "../../core/constants.js";
import type { JupiterAdapter } from "../../execution/jupiterAdapter.js";
import type { EnrichmentStep } from "../enrichmentTypes.js";

const DEFAULT_PROBE_AMOUNT_ATOMIC = 1_000_000n;

function normalize(line: string): string {
  return line.replace(/^Program log:\s*/i, "").trim();
}

function parseSellableFlag(logs: string[]): boolean | undefined {
  for (const raw of logs) {
    const line = normalize(raw);
    const match = line.match(/\b(?:sellable|is_sellable|can_sell)\s*[:=]\s*([A-Za-z0-9]+)/i);
    if (!match?.[1]) {
      continue;
    }

    const normalized = match[1].toLowerCase();
    if (["1", "true", "yes", "y", "on"].includes(normalized)) {
      return true;
    }
    if (["0", "false", "no", "n", "off"].includes(normalized)) {
      return false;
    }
  }

  return undefined;
}

export function createSellabilityEnrichmentStep(
  jupiterAdapter: JupiterAdapter,
  defaultSlippageBps: number,
  timeoutMs = 300
): EnrichmentStep {
  const stepId = "sellability";

  return {
    stepId,
    timeoutMs,
    async run(input) {
      if (input.candidate.sellable !== undefined) {
        return {
          skippedReason: "already_present",
          metadata: {
            hasSellability: true
          }
        };
      }

      if (input.rawEvent) {
        const parsed = parseSellableFlag(input.rawEvent.logs);
        if (parsed !== undefined) {
          return {
            patch: {
              sellable: parsed,
              tagsToAdd: ["enriched:sellability_log"]
            },
            metadata: {
              sellabilitySource: "logs"
            }
          };
        }
      }

      try {
        const quote = await jupiterAdapter.fetchQuote({
          inputMint: input.candidate.mint,
          outputMint: USDC_MINT,
          amountLamports: DEFAULT_PROBE_AMOUNT_ATOMIC,
          slippageBps: defaultSlippageBps
        });

        if (quote.outAmountAtomic > 0n) {
          return {
            patch: {
              sellable: true,
              tagsToAdd: ["enriched:sellability_quote"]
            },
            metadata: {
              sellabilitySource: "jupiter_quote",
              quoteOutAmountAtomic: quote.outAmountAtomic.toString()
            }
          };
        }
      } catch (error) {
        return {
          warnings: [
            {
              stepId,
              code: "sellability_probe_failed",
              message: error instanceof Error ? error.message : String(error)
            }
          ]
        };
      }

      return {
        warnings: [
          {
            stepId,
            code: "sellability_unavailable",
            message: "Sellability could not be confirmed by logs or quote probe"
          }
        ]
      };
    }
  };
}

