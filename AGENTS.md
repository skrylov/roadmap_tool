# Project guide

lastrm is a React and TypeScript roadmap editor with a browser-local workspace and a read-only shared-roadmap viewer.

## Start here

- [ARCHITECTURE.md](ARCHITECTURE.md) — application structure, data and technical boundaries.
- [TESTING.md](TESTING.md) — development verification commands and test scope.

Read the sections relevant to the assignment. Follow the approved requirements for the change; report discrepancies between requirements and implementation rather than resolving them implicitly.

## Development

- Install locked dependencies with `npm ci`.
- Start the development server with `npm run dev`.
- Type-check and build with `npm run build`.
- Run the existing automated tests with `node --test`.

See TESTING.md for the scope of these checks.

## Project conventions

- Preserve compatibility with supported roadmap and backup formats in `src/persistence.ts`.
- Use the existing validation path for imported and shared roadmap data.
- Keep shared-roadmap viewing read-only and isolated from the editable workspace and its browser storage.
- Preserve existing request validation, bounded retrieval and failure handling when modifying Drive retrieval.
- Keep local-first editing available without an account.
- Update relevant documentation and tests when changing behaviour. Do not treat a successful build alone as functional verification.
