import { PublicKey } from "@solana/web3.js";
import type { LiquidityPoolSnapshot, ReaderResultStatus } from "../types.js";
import type {
  LiquidityDecoderDependencies,
  SourceLiquidityDecoder,
  TokenAccountBalanceObservation
} from "./types.js";

const PUBLIC_KEY_PATTERN = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;

const POOL_LABELS = ["pool", "pool_account", "amm_pool", "bonding_curve"];
const BASE_VAULT_LABELS = ["base_vault", "token_vault", "coin_vault"];
const QUOTE_VAULT_LABELS = ["quote_vault", "sol_vault", "wsol_vault"];
const DIRECT_LIQUIDITY_LABELS = ["initial_liquidity_sol", "liquidity_sol", "pump_liq_sol"];
const BASE_RESERVE_LABELS = ["base_reserve", "token_reserve", "real_token_reserves"];
const QUOTE_RESERVE_SOL_LABELS = ["quote_reserve_sol", "sol_reserve", "real_sol_reserves"];

function normalize(line: string): string {
  return line.replace(/^Program log:\s*/i, "").trim();
}

function readLabeledValue(line: string, labels: string[]): string | undefined {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(?:^|\\b)${escaped}\\s*[:=]\\s*([^,\\s]+)`, "i");
    const match = line.match(pattern);
    if (match?.[1]) {
      return match[1].trim();
    }
  }

  return undefined;
}

function parsePublicKey(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  const candidates = value.match(PUBLIC_KEY_PATTERN) ?? [];
  for (const candidate of candidates) {
    try {
      return new PublicKey(candidate).toBase58();
    } catch {
      continue;
    }
  }

  return undefined;
}

function parseNumber(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }

  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return undefined;
  }
  return numeric;
}

function extractPublicKey(logs: string[] | undefined, labels: string[]): string | undefined {
  if (!logs) {
    return undefined;
  }

  for (const raw of logs) {
    const line = normalize(raw);
    const labeledValue = readLabeledValue(line, labels);
    if (!labeledValue) {
      continue;
    }

    const key = parsePublicKey(labeledValue);
    if (key) {
      return key;
    }
  }

  return undefined;
}

function extractNumber(logs: string[] | undefined, labels: string[]): number | undefined {
  if (!logs) {
    return undefined;
  }

  for (const raw of logs) {
    const line = normalize(raw);
    const labeledValue = readLabeledValue(line, labels);
    const parsed = parseNumber(labeledValue);
    if (parsed !== undefined) {
      return parsed;
    }
  }

  return undefined;
}

function detectPumpFamily(input: {
  sourceId?: string | undefined;
  tags?: string[] | undefined;
  logs?: string[] | undefined;
}): boolean {
  if (input.sourceId?.startsWith("pump_style")) {
    return true;
  }

  if (input.tags?.some((tag) => tag === "pump_style" || tag.startsWith("source:pump_style"))) {
    return true;
  }

  return (input.logs ?? [])
    .map((line) => normalize(line).toLowerCase())
    .some((line) => line.includes("pump") || line.includes("bonding curve"));
}

function toReserveFromBalance(
  account: string | undefined,
  balance: TokenAccountBalanceObservation | undefined,
  source: "chain" | "source_logs"
): LiquidityPoolSnapshot["quoteReserve"] {
  if (!account || !balance) {
    return undefined;
  }

  return {
    account,
    amountAtomic: balance.amountAtomic,
    amountSol: Number(balance.amountAtomic) / 10 ** balance.decimals,
    source,
    unit: "atomic"
  };
}

function toMetadataStatus(input: {
  liquiditySol: number | undefined;
  recognizedPool: boolean;
  hasReserveData: boolean;
}): ReaderResultStatus {
  if (!input.recognizedPool && !input.hasReserveData && input.liquiditySol === undefined) {
    return "unavailable";
  }

  if (input.liquiditySol !== undefined && input.hasReserveData) {
    return "complete";
  }

  return "partial";
}

function detectLaunchMechanism(logs: string[] | undefined): LiquidityPoolSnapshot["launchMechanismHint"] {
  const lines = (logs ?? []).map((line) => normalize(line).toLowerCase());
  if (lines.some((line) => line.includes("raydium") || line.includes("amm"))) {
    return "amm_pool";
  }

  if (lines.some((line) => line.includes("bonding curve") || line.includes("pump"))) {
    return "bonding_curve";
  }

  return "unknown";
}

function detectPoolMechanism(logs: string[] | undefined): LiquidityPoolSnapshot["poolMechanismHint"] {
  const lines = (logs ?? []).map((line) => normalize(line).toLowerCase());
  if (lines.some((line) => line.includes("raydium") || line.includes("amm"))) {
    return "amm_pool";
  }
  if (lines.some((line) => line.includes("bonding curve") || line.includes("pump"))) {
    return "bonding_curve_pool";
  }
  return "unknown";
}

export function createPumpStyleLiquidityDecoder(): SourceLiquidityDecoder {
  return {
    sourceFamily: "pump_style",
    supports(input): boolean {
      return detectPumpFamily({
        sourceId: input.sourceId,
        tags: input.tags,
        logs: input.rawLogs
      });
    },
    async decode(input, deps): Promise<LiquidityPoolSnapshot> {
      const poolAddress = extractPublicKey(input.rawLogs, POOL_LABELS);
      const baseVault = extractPublicKey(input.rawLogs, BASE_VAULT_LABELS);
      const quoteVault = extractPublicKey(input.rawLogs, QUOTE_VAULT_LABELS);

      const directLiquiditySol = extractNumber(input.rawLogs, DIRECT_LIQUIDITY_LABELS);
      const baseReserveFromLogs = extractNumber(input.rawLogs, BASE_RESERVE_LABELS);
      const quoteReserveSolFromLogs = extractNumber(input.rawLogs, QUOTE_RESERVE_SOL_LABELS);

      const [baseVaultBalance, quoteVaultBalance] = await Promise.all([
        baseVault ? deps.readTokenAccountBalance(baseVault) : Promise.resolve(undefined),
        quoteVault ? deps.readTokenAccountBalance(quoteVault) : Promise.resolve(undefined)
      ]);

      const baseReserve = baseVaultBalance
        ? {
            account: baseVault,
            amountAtomic: baseVaultBalance.amountAtomic,
            source: "chain" as const,
            unit: "atomic" as const
          }
        : baseReserveFromLogs !== undefined
          ? {
              amountAtomic: BigInt(Math.max(0, Math.floor(baseReserveFromLogs))),
              source: "source_logs" as const,
              unit: "atomic" as const
            }
          : undefined;

      const quoteReserveFromChain = toReserveFromBalance(quoteVault, quoteVaultBalance, "chain");
      const quoteReserveFromLogs =
        quoteReserveSolFromLogs !== undefined
          ? {
              amountSol: quoteReserveSolFromLogs,
              source: "source_logs" as const,
              unit: "sol" as const
            }
          : undefined;
      const quoteReserve = quoteReserveFromChain ?? quoteReserveFromLogs;

      const liquiditySol =
        directLiquiditySol ??
        quoteReserveFromChain?.amountSol ??
        quoteReserveFromLogs?.amountSol;
      const observedReserveLiquiditySol =
        quoteReserveFromChain?.amountSol ?? quoteReserveFromLogs?.amountSol;

      const recognizedPool = Boolean(poolAddress || baseVault || quoteVault);
      const hasReserveData = Boolean(baseReserve || quoteReserve);
      const status = toMetadataStatus({
        liquiditySol,
        recognizedPool,
        hasReserveData
      });

      const warnings: string[] = [];
      if (!recognizedPool) {
        warnings.push("pool_account_not_recognized");
      }
      if (!hasReserveData) {
        warnings.push("reserve_observations_missing");
      }
      if (liquiditySol === undefined) {
        warnings.push("liquidity_signal_unavailable");
      }

      return {
        mint: input.mint,
        sourceId: input.sourceId,
        sourceProgram: input.sourceProgram,
        recognizedPool,
        poolAddress,
        liquiditySol,
        declaredLaunchLiquiditySol: directLiquiditySol,
        observedReserveLiquiditySol,
        launchMechanismHint: detectLaunchMechanism(input.rawLogs),
        poolMechanismHint: detectPoolMechanism(input.rawLogs),
        baseReserve,
        quoteReserve,
        metadata: {
          source:
            quoteReserveFromChain || baseVaultBalance
              ? "chain"
              : liquiditySol !== undefined || hasReserveData
                ? "source_logs"
                : "unavailable",
          status,
          cached: false,
          complete: status === "complete",
          observedAt: Date.now(),
          warnings: [...new Set(warnings)]
        }
      };
    }
  };
}
