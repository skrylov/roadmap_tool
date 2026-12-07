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

The browser delegates Drive retrieval to the server-side function in `functions/api/drive.ts`. Preserve the existing validation, response limits, timeout, caching and redirect behaviour. Failed retrieval or invalid data must not fall back to the local workspace.

The existing API-key-based retrieval path and origin checks do not authenticate individual viewers or establish their Google account permissions.

The Vite development server can load a separate mock sharing UI and service from `src/driveSharing/`. The owner flow keeps its association and published snapshot in page memory. Preset scenarios simulate reopening with an existing association. The recipient flow tries retrieval before offering per-file selection, and validates returned snapshots through the existing backup reader. Mock links opened on a new page resolve to a synthetic fixture. The workspace storage and Pages Function are independent of these simulations.

## Deployment

The application is hosted on Cloudflare Pages with a Pages Function for Drive retrieval. Vite produces the static build. Repository-side routing and response-header configuration are in `public/_routes.json` and `public/_headers`.

The hosting platform is established project context. Live deployment settings are not independently established by these files. Do not infer production configuration from the source alone.
