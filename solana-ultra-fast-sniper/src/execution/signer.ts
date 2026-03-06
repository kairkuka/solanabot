import bs58 from "bs58";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { ConfigError, ExecutionError } from "../core/errors.js";

export interface Signer {
  publicKey(): string;
  signSerializedTransaction(serializedTransactionBase64: string): Uint8Array;
}

export class SolanaKeypairSigner implements Signer {
  private readonly keypair: Keypair;

  constructor(privateKeyBase58: string | undefined) {
    if (!privateKeyBase58) {
      throw new ConfigError("PRIVATE_KEY_BASE58 must be provided for live mode signing");
    }

    try {
      const secret = bs58.decode(privateKeyBase58);
      this.keypair = Keypair.fromSecretKey(secret);
    } catch (error) {
      throw new ConfigError(`Failed to decode PRIVATE_KEY_BASE58: ${(error as Error).message}`);
    }
  }

  publicKey(): string {
    return this.keypair.publicKey.toBase58();
  }

  signSerializedTransaction(serializedTransactionBase64: string): Uint8Array {
    try {
      const txBuffer = Buffer.from(serializedTransactionBase64, "base64");
      const transaction = VersionedTransaction.deserialize(txBuffer);
      transaction.sign([this.keypair]);
      return transaction.serialize();
    } catch (error) {
      throw new ExecutionError(`Failed to sign serialized transaction: ${(error as Error).message}`);
    }
  }
}
