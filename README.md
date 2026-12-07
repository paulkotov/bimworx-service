# bimworx-service

A cloud service for viewing and analyzing Revit/CAD models. Users sign in
with their Autodesk account, browse Revit files in their ACC / BIM 360
projects or upload a composite ZIP, and the service translates them with
Autodesk Platform Services (APS) to SVF2 and builds model reports.

The frontend is a server-rendered shell (EJS) that today boots a small
vanilla-JS client and is being migrated to a React app.

> **Status:** APS 3-legged login, hubs/projects/folders browsing, file upload,
> composite-ZIP translation and model reports are implemented. Realtime
> progress remains planned — see [Roadmap](#roadmap).

## Architecture

```
Browser ──GET /──▶  EJS shell (Autodesk Viewer 7)
                   │
                   │ Autodesk sign-in ──▶ session (Redis)
                   ▼
                Express
                   │
   ACC files / composite ZIP ──upload──▶ APS OSS ─translate─▶ Model Derivative
                   │                                                    │
                   │              ◀──────────── analysis finished ──────┘
                   ▼
              status polling ──▶ Browser ──▶ Viewer loads URN
```

Architecture deep-dive: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and
[`docs/adsk-services.md`](docs/adsk-services.md).

## Tech stack

* **Node.js 22.9+**, ES modules (`npm run dev` / `npm start` load `.env` with
  `--env-file-if-exists`).
* **Express 5** with **EJS** views (React app to be mounted into the shell).
* **helmet** (CSP and security headers) and **express-rate-limit**.
* **Redis** for sessions (`connect-redis`), upload state and translation
  ownership.
* `@aps_sdk/authentication`, `@aps_sdk/data-management`, `@aps_sdk/oss`,
  `@aps_sdk/model-derivative`.

## Getting started

1. Create an APS app at <https://aps.autodesk.com/myapps> with the
   **Data Management API** and **Model Derivative API** enabled.
2. Configure and run:
   ```bash
   cp .env.example .env
   # Fill in: SESSION_SECRET,
   #          APS_CLIENT_ID, APS_CLIENT_SECRET, APS_CALLBACK_URL,
   #          APS_BUCKET_KEY, REDIS_URL (optional in development)
   npm install
   npm run dev
   ```
   Without `REDIS_URL` development keeps sessions and upload state in memory
   (lost on restart). Production refuses to start without Redis;
   `docker compose up` starts the service together with a Redis container.
3. Open <http://localhost:2504>.

### Autodesk Construction Cloud (ACC)

To list hubs and projects via the Data Management API:

1. On your APS app at <https://aps.autodesk.com/myapps>, register the callback
   `http://localhost:2504/api/auth/aps/callback` and enable the **Data
   Management API** (Model Derivative is still required for translation).
   Autodesk 3-legged login requests OAuth scopes `data:read`, `data:write`,
   `data:create`, `viewables:read`, `openid`, and `user-profile:read` (must be
   allowed for the APS app / user consent). The browser only ever receives a
   `viewables:read` token.
2. In ACC **Account Admin**, provision the same APS app as a **Custom
   Integration** on the account that owns the hubs you expect to see.
3. Set `SESSION_SECRET`, `APS_CLIENT_ID`, `APS_CLIENT_SECRET`, and
   `APS_CALLBACK_URL` in `.env` (see `.env.example`).
4. Sign in with APS: open <http://localhost:2504/api/auth/aps/login>, complete
   Autodesk login, then call `GET /api/hubs` (browser or API client with the
   session cookie).

If `/api/hubs` returns an empty list after a successful login, the usual cause
is a missing **Custom Integration** on the ACC account—not an application bug.

## Pages

Server-rendered (EJS). Every page except `/login` requires an Autodesk
sign-in and redirects to `/login` without one.

| Path | Purpose |
|---|---|
| `/login` | Sign-in page. |
| `/` | Redirects to `/hubs`. |
| `/hubs` | ACC / BIM 360 hubs and projects. |
| `/hubs/:hubId/projects/:projectId` | Project: top folders. |
| `/hubs/:hubId/projects/:projectId/folders/:folderId` | Folder contents, file upload and delete. |
| `/hubs/:hubId/projects/:projectId/items/:itemId/view` | Autodesk Viewer for an ACC file. |
| `/hubs/:hubId/projects/:projectId/items/:itemId/details` | Model report for an ACC file. |
| `/translate` | Upload a composite ZIP for translation. |
| `/translate/reports` | Model report for an uploaded ZIP (owner only). |
| `/translate/reports/view` | Autodesk Viewer for an uploaded ZIP (owner only). |

## API endpoints

All `/api/hubs` and `/api/translate` endpoints require an Autodesk sign-in
(`401` without one).

| Method | Path | Purpose | Status |
|---|---|---|---|
| `GET`  | `/api/health` | Liveness probe. | ✅ implemented |
| `GET`  | `/api/auth/token` | Viewer token for translated models (2-legged, `viewables:read`; sign-in required). | ✅ implemented |
| `GET`  | `/api/auth/aps/token` | Viewer token for ACC models (3-legged, `viewables:read` only). | ✅ implemented |
| `GET`  | `/api/auth/aps/login` | Start APS 3-legged OAuth (ACC / BIM 360). | ✅ implemented |
| `GET`  | `/api/auth/aps/callback` | APS OAuth callback → session. | ✅ implemented |
| `POST` | `/api/auth/aps/logout` | Clear APS session (same-origin only). | ✅ implemented |
| `GET`  | `/api/auth/me` | Current session / APS auth status. | ✅ implemented |
| `GET`  | `/api/hubs` | List ACC hubs for the signed-in user. | ✅ implemented |
| `GET`  | `/api/hubs/:hubId/projects` | List projects in a hub. | ✅ implemented |
| `GET`  | `/api/hubs/:hubId/projects/:projectId` | Project with its top folders and their contents. | ✅ implemented |
| `GET`  | `/api/hubs/:hubId/projects/:projectId/folders/:folderId` | Folder contents. | ✅ implemented |
| `GET`  | `/api/hubs/:hubId/projects/:projectId/items/:itemId/details` | Model report for an ACC file. | ✅ implemented |
| `GET`  | `/api/hubs/:hubId/projects/:projectId/items/:itemId/download` | Download the file's latest version (redirect to a signed S3 URL). | ✅ implemented |
| `POST` | `/api/hubs/:hubId/projects/:projectId/folders/:folderId/upload` | Start a multipart upload into a folder (owned by the user). | ✅ implemented |
| `PUT`  | `/api/hubs/:hubId/projects/:projectId/folders/:folderId/upload/part` | Upload one part (proxied to S3, up to 12 MB). | ✅ implemented |
| `POST` | `/api/hubs/:hubId/projects/:projectId/folders/:folderId/upload/complete` | Finish the upload and create the item / version. | ✅ implemented |
| `DELETE` | `/api/hubs/:hubId/projects/:projectId/items/:itemId` | Delete a file. | ✅ implemented |
| `POST` | `/api/translate/uploads` | Start a composite-ZIP upload (owned by the user). | ✅ implemented |
| `POST` | `/api/translate/uploads/complete` | Finish the user's upload and start translation. | ✅ implemented |
| `GET`  | `/api/translate/status` | Translation status (owner only). | ✅ implemented |
| `GET`  | `/api/translate/reports` | Model report for a translation (owner only). | ✅ implemented |

## Security

* **Headers:** `helmet` with a Content Security Policy fitted to the Autodesk
  Viewer (APS CDN, `*.autodesk.com` streaming, S3 uploads). Inline page-config
  scripts carry a per-response nonce. `CSP_REPORT_ONLY=true` switches the
  policy to report-only, e.g. to try a new Viewer version.
* **CSRF:** a browser POST/PUT/PATCH/DELETE must be same-origin
  (`Sec-Fetch-Site`, or `Origin` when that header is absent); requests that
  carry neither header (curl, server-side clients) pass. Logout is POST-only.
* **Sessions:** the session id is regenerated after Autodesk sign-in.
* **Ownership:** each composite-ZIP translation and each folder upload is bound
  to the Autodesk user who started it. Another user's translation answers
  `404`, as if it did not exist.
* **Rate limits** (per Autodesk user, or per IP before sign-in; shared through
  Redis): sign-in, viewer tokens, model reports, uploads, upload parts,
  translation status. A spent budget answers `429`.

## Running in Docker

`docker compose up` starts the service and Redis. The container runs
`node src/index.js` directly so `SIGTERM` reaches the app: it stops accepting
connections, lets in-flight requests finish (up to 10 s), closes Redis and
exits. A `HEALTHCHECK` probes `GET /api/health`.

## Scripts

| Script | Description |
|---|---|
| `npm run dev` | Start with `node --watch`. |
| `npm start`   | Production start. |
| `npm test`    | Run the tests (`node --test`). |

## Roadmap

* Background model analysis with cached results per version, exposed as
  `GET /api/model` (current snapshot) and `POST /api/model/sync` (re-analysis).
* Realtime progress for long-running analysis.
* React app mounted into the EJS shell.

## License

UNLICENSED — internal project.
