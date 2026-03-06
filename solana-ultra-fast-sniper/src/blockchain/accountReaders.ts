import { PublicKey, type Connection } from "@solana/web3.js";

export interface TokenMarketSnapshot {
  mint: string;
  supply?: bigint | undefined;
  holderCount?: number | undefined;
}

export class AccountReaders {
  constructor(private readonly connection: Connection) {}

  async getTokenSupply(mint: string): Promise<bigint | undefined> {
    try {
      const response = await this.connection.getTokenSupply(new PublicKey(mint), "processed");
      return BigInt(response.value.amount);
    } catch {
      return undefined;
    }
  }

  async getMarketSnapshot(mint: string): Promise<TokenMarketSnapshot> {
    const supply = await this.getTokenSupply(mint);
    return {
      mint,
      supply
    };
  }
}
