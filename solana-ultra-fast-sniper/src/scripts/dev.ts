import { AppRuntime } from "../app/runtime.js";

async function main(): Promise<void> {
  const runtime = await AppRuntime.create();
  await runtime.start();

  const shutdown = async () => {
    await runtime.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });

  process.on("SIGTERM", () => {
    void shutdown();
  });

  // Keep process alive in service mode.
  await new Promise(() => {
    // Intentionally unresolved.
  });
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});
