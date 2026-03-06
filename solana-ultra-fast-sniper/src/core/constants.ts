import { LAMPORTS_PER_SOL } from "@solana/web3.js";

export { LAMPORTS_PER_SOL };

export const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export const DEFAULT_COUNTER_KEYS = [
  "candidates_seen",
  "candidates_rejected_hard",
  "candidates_rejected_risk",
  "execution_attempts",
  "execution_success",
  "execution_failures",
  "paper_trades",
  "live_trades",
  "positions_opened",
  "positions_closed"
] as const;
