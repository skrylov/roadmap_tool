# Architecture

## Application structure

lastrm is a local-first roadmap editor. Board and Timeline are two presentations of the same roadmap data. The shared viewer renders a separate read-only roadmap.

The application uses React 19, TypeScript and Vite. Timeline interactions use `vis-timeline` and `vis-data`; board drag-and-drop uses `@dnd-kit/core`.

| Area | Source |
|---|---|
| Application shell and state | `src/main.tsx` |
| Board and Timeline | `src/Board.tsx`, `src/RoadmapTimeline.tsx`, `src/TimelineMarkers.tsx` |
| Roadmap model and scheduling | `src/prototypeItems.ts`, `src/calendar.ts`, `src/calendarViews.ts`, `src/reorder.ts` |
| Item and marker editing | `src/ItemEditor.tsx`, `src/itemDraft.ts`, `src/MarkerEditor.tsx` |
| Persistence and backups | `src/persistence.ts`, `src/backup.ts`, `src/RestoreBackupDialog.tsx` |
| Shared viewer | `src/roadmapAccess.ts`, `src/roadmapStartup.ts`, `src/sharedRoadmap.ts` |
| Drive retrieval | `src/driveProvider.ts`, `src/driveReference.ts`, `functions/api/drive.ts` |

Item category and ordering are independent of scheduled dates. Size determines initial scheduling duration, not subsequent manual duration. Calendar arithmetic is centralised in `src/calendar.ts`.

## State and persistence

The editable app stores a single roadmap in browser localStorage. The versioned JSON format includes the roadmap name, items, markers, weekend setting, board mode and selected view. Calendar dates are serialised as YYYY-MM-DD. Record validation and serialisation are defined in `src/persistence.ts`.

A fresh workspace receives example data. If loading saved data fails, the app displays a warning and avoids automatically overwriting the unreadable data.

JSON backup and restore use the same schema. Restore validates the input before replacing the workspace and offers an opportunity to export the current roadmap first.

## Shared viewer

The shared viewer loads a separate roadmap snapshot, validates it using the backup validation path and renders it in read-only mode. It must not load or persist the local editor's workspace. Each new Drive-backed viewer load requests a fresh snapshot.

For public links, the browser delegates Drive retrieval to the server-side function in `functions/api/drive.ts`. Preserve the existing validation, response limits, timeout, caching and redirect behaviour. Failed retrieval or invalid data must not fall back to the local workspace.

The existing API-key-based retrieval path and origin checks do not authenticate individual viewers or establish their Google account permissions.

The Vite development server can load a separate mock sharing UI and service from `src/driveSharing/`. The mock owner flow keeps its association and published snapshot in page memory. Preset scenarios simulate reopening with an existing association. The recipient flow tries retrieval before offering per-file selection, and validates returned snapshots through the existing backup reader. Mock links opened on a new page resolve to a synthetic fixture. The workspace storage and Pages Function are independent of these simulations.

## Restricted Drive viewing

Only a recognized access failure from the public endpoint can enter the opt-in recipient flow. After explicit sign-in, the browser sends a read-only request for the linked file directly to Drive with the access token and any supplied resource key. It bounds the response and validates it through the backup reader. An ambiguous Drive 404 or missing application grant can offer Picker with one exact-ID view. A Picker result must contain that single ID before the browser retries. Drive decides whether the account and app can read the file on every request.

A shared navigation aborts the previous request, discards in-memory authorization and closes its Picker. Responses scoped to the old URL cannot render. The shared viewer never loads the editor's roadmap or publication store.

## Drive owner publishing

When `VITE_DRIVE_SHARING_ENABLED=true` and all browser Google configuration is complete, the editable workspace can load the owner publishing module. It uses Google Identity Services with `drive.file` and reads the publisher email and stable Drive permission ID through `about.get`. OAuth popups start from an explicit action. Access tokens stay in the page session. Recipient authorization uses the same OAuth scope and Google configuration. It does not need the owner identity lookup or publication state.

The publication record uses the separate `little-roadmap-drive-publication` localStorage key. It is bound to the workspace revision, browser origin, OAuth client ID and project number. The Picker key is required configuration, but changing it alone does not affect owner authorization. A successful restore changes the workspace revision in the same storage write as the roadmap, making any previous association or attempt unusable. The portable roadmap serializer carries neither the revision nor the publication record.

The editor and publication controller use the workspace revision read at startup. A browser lock serializes ordinary saves, restores and publication writes across tabs. Saving checks the editor's expected revision inside the lock. A stale tab keeps its in-memory changes available for export and cannot modify the restored workspace. Browsers without Web Locks use an IndexedDB transaction for local saves and restores. Before sending a write, the app records its target and a unique operation identifier. An uncertain create is checked by its preallocated Drive ID and can only retry with that ID. A matching remote operation marker allows recovery after a lost response or failed local confirmation. For an uncertain update, subsequent actions check that marker before proceeding. If Drive cannot confirm it, the app preserves the last confirmed state and blocks another upload to avoid overwriting an unresolved write.

Disconnect uses the same browser lock as publishing and requires the stored association to match the one shown to the user. It refuses to clear an unresolved write attempt. A single local write replaces the association with a disconnect identifier, which subsequent publication writes retain. Controllers loaded before that disconnect cannot publish or update from stale state, even if they originally saw no association. Disconnect never contacts Drive or modifies the editable roadmap. The active owner session remains usable until it expires.

## Deployment

The public Privacy Policy and Terms of Service are standalone HTML entries in the Vite build. Cloudflare Pages serves the generated `privacy.html` and `terms.html` at `/privacy` and `/terms` via its extensionless HTML routing. They share the app stylesheet and render without starting the editor or shared viewer.

The application is hosted on Cloudflare Pages with a Pages Function for Drive retrieval. Vite produces the static build. Repository-side routing and response-header configuration are in `public/_routes.json` and `public/_headers`.

The hosting platform is established project context. Live deployment settings are not independently established by these files. Do not infer production configuration from the source alone.
