import { PublicKey, type Connection } from "@solana/web3.js";

export interface TokenMarketSnapshot {
  mint: string;
  supply?: bigint | undefined;
  holderCount?: number | undefined;
  top10HolderPct?: number | undefined;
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
    const [supply, top10HolderPct] = await Promise.all([
      this.getTokenSupply(mint),
      this.getTop10HolderConcentrationPct(mint)
    ]);

    return {
      mint,
      supply,
      top10HolderPct
    };
  }

  async getTop10HolderConcentrationPct(mint: string): Promise<number | undefined> {
    try {
      const key = new PublicKey(mint);
      const [supplyResponse, largestAccounts] = await Promise.all([
        this.connection.getTokenSupply(key, "processed"),
        this.connection.getTokenLargestAccounts(key, "processed")
      ]);

      const supply = BigInt(supplyResponse.value.amount);
      if (supply <= 0n) {
        return undefined;
      }

      let top10Total = 0n;
      for (const account of largestAccounts.value.slice(0, 10)) {
        top10Total += BigInt(account.amount);
      }

      const bps = Number((top10Total * 10_000n) / supply);
      if (!Number.isFinite(bps)) {
        return undefined;
      }

      return Math.max(0, Math.min(100, bps / 100));
    } catch {
      return undefined;
    }
  }
}
