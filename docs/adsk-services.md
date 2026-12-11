# Autodesk services — architecture notes

> Status: design notes for the planned pipeline. The server scaffolding exists
> (`src/`), but the integrations below are not implemented yet. See the
> [README roadmap](../README.md#roadmap).

## Overview

bimworx-service turns a user's Revit file (from their ACC / BIM 360 project or
an uploaded composite ZIP) into an interactive, analyzable 3D model in the
browser. Two external systems are involved:

1. **Autodesk Platform Services (APS)** — authenticates the user (3-legged
   OAuth), stores, translates, and exposes the model for analysis and viewing.
2. **Autodesk Viewer (client-side)** — renders the translated SVF2 model.

## 1. Autodesk Platform Services pipeline

The classic APS translation flow:

1. **Authentication** (`@aps_sdk/authentication`) — 2-legged token.
   * `data:read data:write data:create bucket:create bucket:read` for the
     pipeline; `viewables:read` for the client-side viewer token.
2. **OSS** (`@aps_sdk/oss`) — ensure a bucket exists, upload the `.rvt`,
   obtain an `objectId` (URN).
3. **Model Derivative** (`@aps_sdk/model-derivative`) — request an SVF2
   translation, poll (or receive a webhook) until `complete`, then extract
   metadata/properties for analysis.

```
ACC file / ZIP ──upload──▶ OSS object ──translate──▶ SVF2 derivatives
                                                        │
                                              metadata / properties
                                                        │
                                                  analysis results
```

* **Config:** `APS_CLIENT_ID`, `APS_CLIENT_SECRET`, `APS_REGION`.

### 1.1 Composite Revit models (linked `.rvt` ZIP)

A host Revit file plus its linked `.rvt` files can be translated together by
uploading them as a **single flat ZIP** (no nested folders) and naming the host
file at translation time. The user assembles the ZIP on their own machine; the
archive is streamed **directly from the browser to Autodesk storage** via signed
S3 URLs, so the service never buffers the bytes.

Flow (page: `/translate`):

1. `POST /api/translate/uploads` — the service ensures the app's persistent OSS
   bucket exists and returns signed S3 part URLs for a new object (init). The
   object is recorded as owned by the signed-in Autodesk user; the upload key
   and size stay server-side.
2. The browser `PUT`s each part straight to S3 (≥ 5 MiB per part, ≤ 10,000
   parts) and collects each part's `ETag`.
3. `POST /api/translate/uploads/complete` (`{ objectKey, eTags }`) — only the
   user who started the upload can finish it. The service finalizes the S3 object
   and calls Model Derivative `startJob` with
   `input: { urn, compressedUrn: true, rootFilename: "Host.rvt" }` and an SVF2
   output. `rootFilename` must match the host file name inside the ZIP exactly.
4. `GET /api/translate/status?urn=…` — poll until `success` / `failed` /
   `timeout`. Status, reports and the viewer page answer 404 for a URN that
   belongs to another user.

Requirements and gotchas:

* **Flat archive**: links must sit next to the host at the ZIP root, and each
  link's file name must match what the host references.
* **Region consistency**: the OSS bucket region and the translation region must
  match (`APS_REGION`, default `US`).
* **S3 CORS**: the signed-URL S3 endpoint must allow cross-origin `PUT` and
  expose the `ETag` response header, otherwise the upload cannot complete.
* **Tokens**: translation uses a server-side 2-legged **write** token
  (`data:*`, `bucket:*`) that never reaches the browser — the browser only
  receives short-lived S3 signed URLs.

* **Config:** `APS_BUCKET_KEY` (in addition to the pipeline vars above).

## 2. Client-side viewer

* Autodesk Viewer 7 (loaded from the APS CDN in `views/index.ejs`).
* Translated composite models: a 2-legged `viewables:read` token from
  `GET /api/auth/token` (sign-in required).
* ACC / BIM 360 models: `GET /api/auth/aps/token` returns a token minted from
  the user's refresh token with `viewables:read` only; the full sign-in token
  (`data:write`, `data:create`) never reaches the browser.

## Progress

The translate page polls `GET /api/translate/status` every 3 s. Realtime push
(e.g. Server-Sent Events) is planned for long-running analysis.
