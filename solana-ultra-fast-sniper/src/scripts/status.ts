import { AppRuntime } from "../app/runtime.js";

async function main(): Promise<void> {
  const runtime = await AppRuntime.create();
  const status = await runtime.getStatusText();
  const health = await runtime.getHealthSnapshot();

  // eslint-disable-next-line no-console
  console.log(status);
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(health, null, 2));

  await runtime.stop();
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});
