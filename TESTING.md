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

## Verification scope

These tests primarily exercise data and retrieval logic. They do not constitute full browser-level verification of the React interface.

For changes affecting interactions, verify the affected behaviour in a browser using representative data and viewport sizes. Include relevant regression checks for Board, Timeline, editors and persistence. Use synthetic data for sharing checks; live hosting and external-service behaviour require separate verification.

Add or extend automated regression tests for changed behaviour where practical. Report the commands executed, results and any relevant verification that remains outstanding.
