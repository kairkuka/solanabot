import type { Logger } from "pino";
import type { Connection, Logs } from "@solana/web3.js";
import type { CandidateToken } from "../core/types.js";
import type { WatchedProgram } from "./programRegistry.js";
import {
  type LaunchEventParser,
  type RawLaunchInput,
  buildFallbackCandidate
} from "./candidateParser.js";

export type CandidateSink = (candidate: CandidateToken) => Promise<void>;

export class SubscriptionService {
  private readonly listeners: number[] = [];

  constructor(
    private readonly connection: Connection,
    private readonly watchedPrograms: WatchedProgram[],
    private readonly parserRegistry: Map<string, LaunchEventParser>,
    private readonly sink: CandidateSink,
    private readonly logger: Logger
  ) {}

  async start(): Promise<void> {
    if (this.watchedPrograms.length === 0) {
      this.logger.warn("No WATCHED_PROGRAMS configured. Websocket detection is idle.");
      return;
    }

    for (const watched of this.watchedPrograms) {
      const parser = this.parserRegistry.get(watched.parserId);
      if (!parser) {
        this.logger.error({ parserId: watched.parserId }, "Missing parser for watched program");
        continue;
      }

      const subscriptionId = this.connection.onLogs(
        watched.programId,
        async (logInfo: Logs, context) => {
          const rawInput: RawLaunchInput = {
            programId: watched.programId.toBase58(),
            signature: logInfo.signature,
            slot: context.slot,
            logs: logInfo.logs,
            err: logInfo.err,
            receivedAt: Date.now()
          };

          try {
            const parsed = parser.parse(rawInput);
            const candidate = parsed.candidate ?? buildFallbackCandidate(rawInput, parsed);
            await this.sink(candidate);
          } catch (error) {
            this.logger.error(
              {
                err: error,
                signature: rawInput.signature,
                programId: rawInput.programId
              },
              "Failed to parse subscription event"
            );
          }
        },
        "processed"
      );

      this.listeners.push(subscriptionId);
      this.logger.info(
        {
          programId: watched.programId.toBase58(),
          parserId: watched.parserId,
          subscriptionId
        },
        "Subscribed to program logs"
      );
    }
  }

  async stop(): Promise<void> {
    await Promise.all(
      this.listeners.map(async (listenerId) => {
        try {
          await this.connection.removeOnLogsListener(listenerId);
        } catch (error) {
          this.logger.warn({ err: error, listenerId }, "Failed removing log listener");
        }
      })
    );
    this.listeners.length = 0;
  }
}
