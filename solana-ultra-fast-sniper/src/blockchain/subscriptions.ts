import type { Logger } from "pino";
import { PublicKey, type Connection, type Logs } from "@solana/web3.js";
import type { CandidateToken } from "../core/types.js";
import { resolveLaunchCandidate } from "./adapterResolver.js";
import { buildRawEventRef, type RawLaunchEvent } from "./adapterTypes.js";
import type { FallbackLaunchParser } from "./candidateParser.js";
import { collectWatchedProgramIds, type LaunchSourceRegistry } from "./programRegistry.js";

export type CandidateSink = (candidate: CandidateToken) => Promise<void>;

interface SubscribedProgram {
  id: string;
  key: PublicKey;
}

export class SubscriptionService {
  private readonly listeners: number[] = [];

  constructor(
    private readonly connection: Connection,
    private readonly registry: LaunchSourceRegistry,
    private readonly fallbackParser: FallbackLaunchParser,
    private readonly sink: CandidateSink,
    private readonly logger: Logger
  ) {}

  async start(): Promise<void> {
    const programs = this.resolvePrograms();

    if (programs.length === 0) {
      this.logger.warn("No source adapters configured. Websocket detection is idle.");
      return;
    }

    for (const program of programs) {
      const subscriptionId = this.connection.onLogs(
        program.key,
        async (logInfo: Logs, context) => {
          const receivedAt = Date.now();
          const rawEvent: RawLaunchEvent = {
            programId: program.id,
            signature: logInfo.signature,
            slot: context.slot,
            err: logInfo.err,
            logs: logInfo.logs,
            receivedAt,
            rawEventRef: buildRawEventRef({
              programId: program.id,
              signature: logInfo.signature,
              slot: context.slot,
              err: logInfo.err,
              logs: logInfo.logs
            })
          };

          this.logger.debug(
            {
              signature: rawEvent.signature,
              slot: rawEvent.slot,
              programId: rawEvent.programId
            },
            "Incoming subscription event"
          );

          try {
            const resolved = await resolveLaunchCandidate({
              rawEvent,
              registry: this.registry,
              fallbackParser: this.fallbackParser
            });

            const logPayload = {
              signature: resolved.trace.signature,
              slot: resolved.trace.slot,
              programId: resolved.trace.programId,
              matchedAdapterIds: resolved.trace.matchedAdapterIds,
              attemptedAdapterIds: resolved.trace.attemptedAdapterIds,
              selectedAdapterId: resolved.trace.selectedAdapterId,
              fallbackUsed: resolved.trace.fallbackUsed,
              extractedMint: resolved.candidate.mint,
              extractedCreator: resolved.candidate.creator,
              extractedLiquiditySol: resolved.candidate.initialLiquiditySol,
              extractedMigrationState: resolved.candidate.migrationState,
              warnings: resolved.trace.warnings,
              parseFailures: resolved.trace.failures
            };

            if (resolved.trace.fallbackUsed || resolved.trace.failures.length > 0) {
              this.logger.warn(logPayload, "Event parsed with fallback or adapter failures");
            } else {
              this.logger.info(logPayload, "Event parsed by source adapter");
            }

            await this.sink(resolved.candidate);
          } catch (error) {
            this.logger.error(
              {
                err: error,
                signature: rawEvent.signature,
                slot: rawEvent.slot,
                programId: rawEvent.programId
              },
              "Failed to resolve candidate from subscription event"
            );
          }
        },
        "processed"
      );

      this.listeners.push(subscriptionId);
      this.logger.info(
        {
          programId: program.id,
          subscriptionId,
          adapters: this.registry
            .getAdaptersForProgram(program.id)
            .map((adapter) => adapter.sourceId)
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

  private resolvePrograms(): SubscribedProgram[] {
    const programIds = collectWatchedProgramIds(this.registry);
    const programs: SubscribedProgram[] = [];

    for (const programId of programIds) {
      try {
        programs.push({
          id: programId,
          key: new PublicKey(programId)
        });
      } catch (error) {
        this.logger.error(
          {
            err: error,
            programId
          },
          "Invalid program id in source registry"
        );
      }
    }

    return programs;
  }
}
