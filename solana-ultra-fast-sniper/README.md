# solana-ultra-fast-sniper

Production-oriented MVP for early Solana token detection and ultra-fast conditional execution with strict safety controls.

## What this is

`solana-ultra-fast-sniper` is a research/trading automation platform with a strict, inspectable pipeline:

1. Websocket detection from configured Solana programs.
2. Parser normalization into `CandidateToken`.
3. Deterministic hard filters.
4. Transparent weighted scoring (rule-based, no ML dependency).
5. Risk engine with hard overrides.
6. Execution queue and paper/live executor.
7. Position monitoring with deterministic exits.
8. Persistent audit trail for every decision.

Default mode is safe: `PAPER_TRADE=true` and `ENABLE_LIVE_TRADING=false`.

## Architecture

- `src/config`: env schema and validated config loading.
- `src/core`: shared types, constants, logger, ids, errors.
- `src/blockchain`: Solana connection, websocket subscriptions, program registry, parser contracts.
- `src/strategy`: hard filters, scoring, risk, creator reputation, sellability.
- `src/execution`: Jupiter adapter, slippage utilities, signer, broadcaster, executor.
- `src/portfolio`: position store, monitor, exits, pnl helpers.
- `src/storage`: storage abstraction + `jsonl` and `sqlite` backends + repositories.
- `src/telemetry`: counters, latency samples, health snapshot.
- `src/replay`: normalized event recording and accelerated replay.
- `src/telegram`: auth-guarded control plane commands.
- `src/app`: pipeline orchestration and runtime composition.
- `src/scripts`: dev/replay/status entrypoints.

## Safety model

- Paper mode is default.
- Live mode requires explicit env gate:
  - `ENABLE_LIVE_TRADING=true`
  - `LIVE_TRADING_CONFIRMATION=YES_I_ACCEPT_RISK`
  - `PRIVATE_KEY_BASE58=<value>`
- Hard filters cannot be bypassed by scoring.
- Risk engine enforces portfolio and trade caps.
- Every rejection and execution attempt is persisted.

## Environment

Copy `.env.example` to `.env` and set values.

Required base values:

- `RPC_HTTP_URL`
- `RPC_WS_URL`
- `JUPITER_BASE_URL`

Optional but recommended:

- `WATCHED_PROGRAMS` as comma-separated source declarations:
  - `sourceId@programId`
  - `sourceId@programId1|programId2`
  - legacy: `programId:sourceId`
  - supported `sourceId`: `pump_style_v1`, `example_launchpad_v1`, `example_bonding_curve_v1`
- `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALLOWED_CHAT_IDS`
- `STORAGE_BACKEND=jsonl|sqlite`

## Install

```bash
npm install
```

## Run

Service mode:

```bash
npm run dev
```

Replay mode:

```bash
npm run replay -- ./data/replay/sample_events.jsonl
```

Status snapshot:

```bash
npm run status
```

Tests:

```bash
npm test
```

## Telegram commands

- `/start`
- `/status`
- `/mode`
- `/paper_on`
- `/paper_off`
- `/live_on`
- `/live_off`
- `/positions`
- `/pnl`
- `/last_candidates`
- `/health`
- `/config_safe`

All commands are restricted to `TELEGRAM_ALLOWED_CHAT_IDS`.

## Replay workflow

- Enable recording with `RECORD_EVENTS=true`.
- Recorded normalized candidates are written to storage replay stream.
- Use `npm run replay -- <file>` to run exact pipeline logic offline.
- Replay emits counts and counters for inspectable strategy behavior.

## Current parser/execution scope

Implemented now:

- Generic parser contract (`LaunchEventParser`) and one example parser (`generic_v1`) that extracts key metrics from log key/value patterns.
- Jupiter quote + swap build adapter.
- Paper executor fully implemented.
- Live executor wired behind strict flags and signer/broadcaster interfaces.

Intentionally left source-specific for future extension:

- Program-specific launch parsers for concrete ecosystems.
- Specialized account-derived tokenomics readers per source.
- Multi-route low-latency broadcasting strategies.

## Notes

- No profitability claims are made.
- No hidden strategy logic exists outside explicit modules.
- This is an MVP skeleton intended for team extension, observability, and safe operation.
