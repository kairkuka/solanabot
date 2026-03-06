import { AppRuntime } from "../app/runtime.js";
import { runDecisionAnalyticsCli } from "./decisionCli.js";

async function main(): Promise<void> {
  const runtime = await AppRuntime.create();

  try {
    const result = await runDecisionAnalyticsCli(runtime, process.argv.slice(2));
    // eslint-disable-next-line no-console
    console.log(result.output);
    if (!result.ok) {
      process.exitCode = 1;
    }
  } finally {
    await runtime.stop();
  }
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});
