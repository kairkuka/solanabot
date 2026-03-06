import type { Logger } from "pino";
import { ExecutionError } from "../core/errors.js";
import type {
  ExecutionRequest,
  ExecutionResult,
  QuoteData,
  SwapBuildResult,
  TradeMode
} from "../core/types.js";
import type { Broadcaster } from "./broadcaster.js";
import type { JupiterAdapter } from "./jupiterAdapter.js";
import type { Signer } from "./signer.js";
import { computeEffectiveSlippageBps } from "./txBuilder.js";

export interface ExecutorOptions {
  minQuoteOutAmount: number;
  priorityFeeMicroLamports: number;
}

export class TradeExecutor {
  constructor(
    private readonly adapter: JupiterAdapter,
    private readonly logger: Logger,
    private readonly options: ExecutorOptions,
    private readonly signer?: Signer,
    private readonly broadcaster?: Broadcaster
  ) {}

  async execute(request: ExecutionRequest, preFetchedQuote?: QuoteData): Promise<ExecutionResult> {
    const startedAt = Date.now();
    let attempts = 0;
    let lastError: string | undefined;

    while (attempts <= request.maxRetries) {
      attempts += 1;
      try {
        const quote =
          attempts === 1 && preFetchedQuote
            ? preFetchedQuote
            : await this.adapter.fetchQuote({
                inputMint: request.intent.inputMint,
                outputMint: request.intent.outputMint,
                amountLamports: request.intent.amountInLamports,
                slippageBps: request.intent.slippageBps
              });

        if (quote.outAmountAtomic < BigInt(this.options.minQuoteOutAmount)) {
          throw new ExecutionError(
            `Quote outAmount ${quote.outAmountAtomic.toString()} below minimum ${this.options.minQuoteOutAmount}`
          );
        }

        if (request.mode === "paper") {
          return this.buildSuccessResult(request, quote, undefined, attempts, startedAt, true);
        }

        const txId = await this.executeLive(request.mode, quote);
        return this.buildSuccessResult(request, quote, txId, attempts, startedAt, false);
      } catch (error) {
        lastError = (error as Error).message;
        this.logger.warn(
          {
            requestId: request.requestId,
            attempts,
            maxRetries: request.maxRetries,
            err: error
          },
          "Execution attempt failed"
        );

        if (attempts > request.maxRetries) {
          break;
        }
      }
    }

    return {
      requestId: request.requestId,
      candidateId: request.intent.candidateId,
      success: false,
      mode: request.mode,
      simulated: request.mode === "paper",
      inAmountLamports: request.intent.amountInLamports,
      outAmountAtomic: 0n,
      error: lastError ?? "Unknown execution error",
      latencyMs: Date.now() - startedAt,
      attempts,
      occurredAt: Date.now()
    };
  }

  private async executeLive(mode: TradeMode, quote: QuoteData): Promise<string> {
    if (mode !== "live") {
      throw new ExecutionError("executeLive called with non-live mode");
    }

    if (!this.signer || !this.broadcaster) {
      throw new ExecutionError("Live execution requires signer and broadcaster");
    }

    const swap: SwapBuildResult = await this.adapter.buildSwapTransaction({
      quoteRaw: quote.raw,
      userPublicKey: this.signer.publicKey(),
      priorityFeeMicroLamports: this.options.priorityFeeMicroLamports
    });

    const signed = this.signer.signSerializedTransaction(swap.serializedTransactionBase64);
    return this.broadcaster.broadcast(signed);
  }

  private buildSuccessResult(
    request: ExecutionRequest,
    quote: QuoteData,
    txId: string | undefined,
    attempts: number,
    startedAt: number,
    simulated: boolean
  ): ExecutionResult {
    const effectiveSlippageBps = computeEffectiveSlippageBps(quote.outAmountAtomic, quote.outAmountAtomic);

    return {
      requestId: request.requestId,
      candidateId: request.intent.candidateId,
      success: true,
      mode: request.mode,
      simulated,
      txId,
      inAmountLamports: quote.inAmountLamports,
      outAmountAtomic: quote.outAmountAtomic,
      priceImpactBps: quote.priceImpactBps,
      effectiveSlippageBps,
      latencyMs: Date.now() - startedAt,
      attempts,
      occurredAt: Date.now()
    };
  }
}
