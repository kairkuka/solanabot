import { Connection } from "@solana/web3.js";
import type { AppConfig } from "../config/schema.js";

export interface SolanaConnections {
  primary: Connection;
}

export function createSolanaConnections(config: AppConfig): SolanaConnections {
  const primary = new Connection(config.rpcHttpUrl, {
    commitment: "processed",
    wsEndpoint: config.rpcWsUrl,
    confirmTransactionInitialTimeout: 20_000
  });

  return { primary };
}
