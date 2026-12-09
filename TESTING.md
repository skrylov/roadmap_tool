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
- `tests/driveRecipient.test.mjs`: synthetic Drive and Picker coverage for restricted grants, exact file scoping, token expiry, cancellation and navigation races.
- `tests/driveSharing.test.mjs`: mock owner and recipient transitions, duplicate-submission guards, same-file updates, publication recovery, Picker and retrieval error classification.

## Verification scope

For legal-page changes (Increment 5 AC-01–AC-03), run `npm run build` and `npx vite preview`. Open `/privacy` and `/terms` directly and reload both in a browser without signing in. Compare the rendered copy, headings and link destinations to the approved documents. Check desktop and narrow layouts, including Tab and Enter navigation through the app footer links and the return link.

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

Stop the local server and reset or remove the test `.env.local` when finished. Clean up the synthetic files and dedicated profile.

## Founder-assisted verification of restricted recipients

Use the `lastrm-drive-increment3-implementation` worktree, the existing test Google Cloud project, synthetic roadmaps and separate test Google accounts. Install with `npm ci`. Use the owner `.env.local` settings above with the flag enabled, and add `GOOGLE_DRIVE_API_KEY` locally for public retrieval. The browser Picker key and server Drive key are separate. Vite reads the server key only when running the dev server, and uses the existing Pages request handler at `http://localhost:5173/api/drive`. Keep all test configuration local. Start with `npm run dev -- --host localhost --port 5173 --strictPort`. Do not enable a development scenario for these live checks.

1. Open a public synthetic roadmap. Check Board and Timeline, and verify in the browser's network panel that no GIS or Picker script loads.
2. Share a private synthetic roadmap with the recipient test account in Google Drive. Open the link in that account's profile, continue with Google and verify Picker shows only the linked file. Cancel and check focus returns to **Select roadmap**. Reopen, select and check the read-only viewer. Repeat with a narrow viewport and check the Picker fits and its controls work.
3. Reopen the link and connect again. The same account should retrieve directly without Picker. Update the linked file as owner and reopen to check the latest content. Try an unrelated account and a different private file ID with no app grant. Verify neither exposes content without the necessary permissions. The wrong-account Picker may show an empty view because Drive can mask an access denial as a 404.
4. Remove recipient access in Drive and verify a later request fails, even after a previous app grant. Restore access and verify retrieval when Drive and the app grant permit it. Separately revoke OAuth consent for the test application and exercise expiry by leaving a token pending in Picker or a retry state. Record Drive's actual responses and the prompts needed to recover.
5. In one tab, change the fragment among the public, restricted, inaccessible and malformed links. Repeat during authorization or Picker. Check that previous content clears even when the new request fails. Confirm the editor's local roadmap and publication association survive these checks.
6. Verify CSP and referrer behavior using the shared route response policy in `public/_headers` and browser network diagnostics. The Vite development server does not serve Pages headers automatically. Relevant Google references cover [GIS CSP](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid#content_security_policy), [Picker hosting and origins](https://developers.google.com/workspace/drive/picker/guides/web-picker), and the [exact-file view](https://developers.google.com/workspace/drive/picker/reference/picker.docsview.setfileids).

Keep live verification results separate from synthetic results. Stop Vite, reset or remove local test configuration, and clean up synthetic files, test sharing grants and test browser profiles when finished.

## Founder-assisted verification of disconnect

Use the existing test project and the local settings above. Run `npm ci`, set `VITE_DRIVE_SHARING_ENABLED=true` in the gitignored `.env.local`, and run `npm run dev -- --host localhost --port 5173 --strictPort`. Use a synthetic roadmap and disposable test files.

1. Publish, copy the link, and record the file ID, publisher, and timestamp. Confirm **Last published** follows the browser locale and timezone. Update the roadmap and check that the success message animates subtly and the copy button flashes its success colour without changing size. Repeat with reduced motion enabled.
2. Select **Disconnect published roadmap**. Cancel with the button and with Escape. Check focus returns to the disconnect action and the existing publication details remain. Repeat at a narrow viewport.
3. Keep a second tab open on the published roadmap. In the first tab, confirm disconnection. Verify the roadmap, settings, and active Google session remain available. Reload and verify the association is gone. Check the stale tab cannot update the old file, and confirm the old link and Drive permissions still work.
4. Explicitly publish again. Compare the new file ID and link to the original and confirm both Drive files remain independent. Stop Vite and clean up the test configuration, files, sharing grants and browser profiles.

Run `node --test tests/drivePublishing.test.mjs` for synthetic coverage of local persistence, independent republication, stale tabs, pending and uncertain writes, and storage failure. Use the **published** development mock to check the confirmation and feedback without Google configuration.
