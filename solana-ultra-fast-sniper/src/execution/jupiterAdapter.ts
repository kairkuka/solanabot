import { ExecutionError } from "../core/errors.js";
import type { QuoteData, SwapBuildResult } from "../core/types.js";

export interface JupiterQuoteRequest {
  inputMint: string;
  outputMint: string;
  amountLamports: bigint;
  slippageBps: number;
}

export interface JupiterSwapRequest {
  quoteRaw: unknown;
  userPublicKey: string;
  priorityFeeMicroLamports: number;
}

export interface JupiterAdapter {
  fetchQuote(request: JupiterQuoteRequest): Promise<QuoteData>;
  buildSwapTransaction(request: JupiterSwapRequest): Promise<SwapBuildResult>;
}

interface QuoteApiResponse {
  inAmount: string;
  outAmount: string;
  inputMint: string;
  outputMint: string;
  priceImpactPct?: string;
  routePlan?: unknown[];
}

interface SwapApiResponse {
  swapTransaction: string;
}

export class JupiterHttpAdapter implements JupiterAdapter {
  constructor(private readonly baseUrl: string) {}

  async fetchQuote(request: JupiterQuoteRequest): Promise<QuoteData> {
    const query = new URLSearchParams({
      inputMint: request.inputMint,
      outputMint: request.outputMint,
      amount: request.amountLamports.toString(),
      slippageBps: request.slippageBps.toString()
    });

    const primaryUrl = `${this.baseUrl}/swap/v1/quote?${query.toString()}`;
    const fallbackUrl = `${this.baseUrl}/v6/quote?${query.toString()}`;

    const response = await this.tryFetchJson<QuoteApiResponse>(primaryUrl, fallbackUrl);

    const outAmount = BigInt(response.outAmount);
    const inAmount = BigInt(response.inAmount);
    const priceImpactBps = response.priceImpactPct
      ? Math.round(Number(response.priceImpactPct) * 10_000)
      : undefined;

    return {
      inAmountLamports: inAmount,
      outAmountAtomic: outAmount,
      inputMint: response.inputMint,
      outputMint: response.outputMint,
      slippageBps: request.slippageBps,
      priceImpactBps,
      raw: response
    };
  }

  async buildSwapTransaction(request: JupiterSwapRequest): Promise<SwapBuildResult> {
    const endpoint = `${this.baseUrl}/swap/v1/swap`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        quoteResponse: request.quoteRaw,
        userPublicKey: request.userPublicKey,
        dynamicComputeUnitLimit: true,
        prioritizationFeeLamports: {
          priorityLevelWithMaxLamports: {
            maxLamports: request.priorityFeeMicroLamports,
            priorityLevel: "high"
          }
        }
      })
    });

    if (!response.ok) {
      const body = await response.text();
      throw new ExecutionError(`Jupiter swap build failed (${response.status}): ${body}`);
    }

    const json = (await response.json()) as SwapApiResponse;
    if (!json.swapTransaction) {
      throw new ExecutionError("Jupiter swap build returned empty transaction payload");
    }

    return {
      serializedTransactionBase64: json.swapTransaction,
      raw: json
    };
  }

  private async tryFetchJson<T>(primaryUrl: string, fallbackUrl: string): Promise<T> {
    const primary = await fetch(primaryUrl);
    if (primary.ok) {
      return (await primary.json()) as T;
    }

    const fallback = await fetch(fallbackUrl);
    if (!fallback.ok) {
      const primaryBody = await primary.text();
      const fallbackBody = await fallback.text();
      throw new ExecutionError(
        `Jupiter quote failed. primary=${primary.status}:${primaryBody}; fallback=${fallback.status}:${fallbackBody}`
      );
    }

    return (await fallback.json()) as T;
  }
}
