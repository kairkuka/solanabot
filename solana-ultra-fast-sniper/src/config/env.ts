import { buildConfig, type AppConfig } from "./schema.js";

let cachedConfig: AppConfig | undefined;

export function loadConfig(forceReload = false): AppConfig {
  if (!cachedConfig || forceReload) {
    cachedConfig = buildConfig(process.env);
  }
  return cachedConfig;
}
