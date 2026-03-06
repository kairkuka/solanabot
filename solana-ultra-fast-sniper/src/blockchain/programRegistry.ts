import { PublicKey } from "@solana/web3.js";
import type { AppConfig } from "../config/schema.js";

export interface WatchedProgram {
  label: string;
  programId: PublicKey;
  parserId: string;
}

export function buildProgramRegistry(config: AppConfig): WatchedProgram[] {
  return config.watchedPrograms
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry, index) => {
      const [programIdRaw, parserIdRaw] = entry.split(":");
      const programId = programIdRaw?.trim();
      if (!programId) {
        throw new Error(`Invalid WATCHED_PROGRAMS entry at index ${index}: ${entry}`);
      }

      const parserId = parserIdRaw?.trim() || "generic_v1";

      return {
        label: `program_${index + 1}`,
        programId: new PublicKey(programId),
        parserId
      };
    });
}
