import { AppRuntime } from "../app/runtime.js";

async function main(): Promise<void> {
  const replayFile = process.argv[2];

  const runtime = await AppRuntime.create();
  const result = await runtime.runReplay(replayFile);

  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify(
      {
        replay: result.replay,
        counters: result.counters
      },
      null,
      2
    )
  );

  await runtime.stop();
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});
