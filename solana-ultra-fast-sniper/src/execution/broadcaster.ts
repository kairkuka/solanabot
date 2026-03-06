import type { Connection } from "@solana/web3.js";

export interface Broadcaster {
  broadcast(serializedTransaction: Uint8Array): Promise<string>;
}

export class RpcBroadcaster implements Broadcaster {
  constructor(private readonly connection: Connection) {}

  async broadcast(serializedTransaction: Uint8Array): Promise<string> {
    return this.connection.sendRawTransaction(serializedTransaction, {
      skipPreflight: true,
      maxRetries: 0
    });
  }
}
