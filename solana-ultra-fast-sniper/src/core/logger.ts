import pino, { type Logger, type LoggerOptions } from "pino";

export function createLogger(level: string = process.env.LOG_LEVEL ?? "info"): Logger {
  const options: LoggerOptions = {
    level,
    base: null,
    timestamp: pino.stdTimeFunctions.isoTime
  };

  return pino(options);
}
