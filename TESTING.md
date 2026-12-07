# Testing

## Commands

Run from the repository root:

| Command | Purpose |
|---|---|
| `npm ci` | Install lockfile-pinned dependencies |
| `npm run build` | Run TypeScript checking and create the Vite production build |
| `node --test` | Execute the existing automated Node tests |
| `npm run dev` | Start Vite for local interactive verification |

The build does not execute the test suite. Run both the build and automated tests when verifying application changes.

## Existing automated tests

Tests use Node's built-in test runner and assertions, with Vite's `ssrLoadModule` to load TypeScript modules.

- `tests/persistence.test.mjs`: roadmap schema, startup behaviour, example data and backup handling.
- `tests/sharedRoadmap.test.mjs`: shared-route parsing, shared loading, local workspace isolation and failure handling.
- `tests/drive.test.mjs`: Drive provider and endpoint behaviour.
- `tests/driveSharing.test.mjs`: mock owner and recipient transitions, duplicate-submission guards, same-file updates, publication recovery, Picker and retrieval error classification.

## Verification scope

These tests primarily exercise data and retrieval logic. They do not constitute full browser-level verification of the React interface.

For changes affecting interactions, verify the affected behaviour in a browser using representative data and viewport sizes. Include relevant regression checks for Board, Timeline, editors and persistence. Use synthetic data for sharing checks; live hosting and external-service behaviour require separate verification.

Add or extend automated regression tests for changed behaviour where practical. Report the commands executed, results and any relevant verification that remains outstanding.

## Drive sharing development mock

Start with `npm run dev -- --host localhost --port 5173 --strictPort`. On Windows PowerShell, use `npm.cmd` if script execution is disabled. Go to `http://localhost:5173/?drive-sharing=scenarios` to choose an owner or recipient scenario. The regular editor URL starts with sharing disabled. The owner scenario opens the editor with **Share** in **More options**. The recipient scenario opens a synthetic shared link. To use the default flow directly, open `http://localhost:5173/?drive-sharing=mock`.

- For the owner flow, connect, check that publication still requires a separate click, publish, copy the link, and update. Check for update confirmation, the same link, and a refreshed publication time. The **restored** scenario opens with publication details and no active mock authorization. Use **reconnect-cancelled** to simulate cancelling authorization during Update and check that all original publication details remain. **long-details** exercises layout, keyboard focus and the clipboard with a long URL and email.
- For recipient selection, use **per-file**, continue with Google, open the development mock Picker, cancel, then reopen and select. Check that the resulting Board and Timeline are read-only and the editable roadmap retains its contents.
- Use **initial-network** and **network** to verify that **Try again** retries retrieval without requesting authorization before or after a mock sign-in. After cancelling the mock Picker with Escape, check that focus returns to **Select roadmap**.
- Run `npm run build` and serve the output with `npx vite preview`. Verify that neither query flag enables sharing or the scenario selector in the built app, and that `dist/assets` contains no mock sharing chunk.
