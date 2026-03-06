export class AppError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = "AppError";
  }
}

export class ConfigError extends AppError {
  constructor(message: string) {
    super(message, "CONFIG_ERROR");
    this.name = "ConfigError";
  }
}

export class ParseError extends AppError {
  constructor(message: string) {
    super(message, "PARSE_ERROR");
    this.name = "ParseError";
  }
}

export class ExecutionError extends AppError {
  constructor(message: string) {
    super(message, "EXECUTION_ERROR");
    this.name = "ExecutionError";
  }
}
