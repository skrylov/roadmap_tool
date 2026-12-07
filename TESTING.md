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
- `tests/drivePublishing.test.mjs`: Increment 2 AC-01–AC-08 with synthetic GIS, Drive and storage responses covering scope, identity, same-file updates, restore, autosave around cross-tab restore, stale editors and uncertain writes.
- `tests/driveSharing.test.mjs`: mock owner and recipient transitions, duplicate-submission guards, same-file updates, publication recovery, Picker and retrieval error classification.

## Verification scope

These tests primarily exercise data and retrieval logic. They do not constitute full browser-level verification of the React interface.

For changes affecting interactions, verify the affected behaviour in a browser using representative data and viewport sizes. Include relevant regression checks for Board, Timeline, editors and persistence. Use synthetic data for sharing checks; live hosting and external-service behaviour require separate verification.

Add or extend automated regression tests for changed behaviour where practical. Report the commands executed, results and any relevant verification that remains outstanding.

## Drive sharing development mock

Start with `npm run dev -- --host localhost --port 5173 --strictPort`. On Windows PowerShell, use `npm.cmd` if script execution is disabled. Go to `http://localhost:5173/?drive-sharing=scenarios` to choose an owner or recipient scenario. The regular editor URL starts with sharing disabled by default. The owner scenario opens the editor with **Share** in **More options**. The recipient scenario opens a synthetic shared link. To use the default flow directly, open `http://localhost:5173/?drive-sharing=mock`.

- For the owner flow, connect, check that publication still requires a separate click, publish, copy the link, and update. Check for update confirmation, the same link, and a refreshed publication time. The **restored** scenario opens with publication details and no active mock authorization. Use **reconnect-cancelled** to simulate cancelling authorization during Update and check that all original publication details remain. **long-details** exercises layout, keyboard focus and the clipboard with a long URL and email.
- For recipient selection, use **per-file**, continue with Google, open the development mock Picker, cancel, then reopen and select. Check that the resulting Board and Timeline are read-only and the editable roadmap retains its contents.
- Use **initial-network** and **network** to verify that **Try again** retries retrieval without requesting authorization before or after a mock sign-in. After cancelling the mock Picker with Escape, check that focus returns to **Select roadmap**.
- Run `npm run build` and serve the output with `npx vite preview`. Verify that neither query flag activates mocks or the scenario selector, and that `dist/assets` contains no sharing mock chunk.

## Founder-assisted verification of Drive owner publishing

From the implementation checkout, run `npm ci`. Create a gitignored `.env.local` using this template and supply the test project's public client values locally.

```dotenv
VITE_GOOGLE_CLIENT_ID=YOUR_TEST_GOOGLE_CLIENT_ID
VITE_GOOGLE_PICKER_API_KEY=YOUR_TEST_GOOGLE_PICKER_API_KEY
VITE_GOOGLE_PROJECT_NUMBER=YOUR_TEST_GOOGLE_PROJECT_NUMBER
VITE_DRIVE_SHARING_ENABLED=false
```

Set `VITE_DRIVE_SHARING_ENABLED=true` locally for the check and run `npm run dev -- --host localhost --port 5173 --strictPort`. On Windows PowerShell, use `npm.cmd` if needed. Open `http://localhost:5173` in a dedicated browser profile and use a synthetic roadmap and test account.

1. In **More options → Share**, connect to Google Drive. Verify cancellation leaves the roadmap unconnected, then connect and confirm the displayed email. Verify Drive contains no new file before **Publish roadmap**. (AC-01–AC-03)
2. Publish and inspect the resulting file through **Manage access in Google Drive**. Check it is a private versioned JSON snapshot. Copy the full read-only link and verify temporary checkmark feedback. Edit the local roadmap, confirm Drive stays unchanged, then explicitly update and compare the file ID, link, timestamp and JSON. (AC-03–AC-04, AC-08)
3. Reload and verify the link and publication details remain visible and copy works without authorization. Cancel an update reconnect, try a different test account, and confirm the original file and metadata stay intact. Reconnect as the original account to update. With a disposable file, check that trashing it blocks an update. (AC-02, AC-06–AC-07)
4. Export a backup and inspect the JSON for the absence of publication metadata. Try an invalid import, then restore a valid synthetic backup and check that the published state is cleared locally. Check Board, Timeline and editing. Verify public viewing with a separately prepared public synthetic file if available. (AC-05, AC-10)
5. Restart with the flag false or a required value missing and check that the editor has no Share action and fetches no GIS script. The default production build omits owner code and development scenarios. An enabled production build includes owner code and excludes the development mocks. (AC-09–AC-10)

Stop the local server and reset or remove the test `.env.local` when finished. Clean up the synthetic files and dedicated profile. The same-tab shared URL fragment can still show the previous roadmap until reload. It remains an Increment 3 release blocker.
