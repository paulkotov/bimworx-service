import { getJson, kv, setJson } from './kvStore.js';

/**
 * Server-side state of proxied folder uploads, keyed by uploadId and owned by
 * one Autodesk user. Kept out of the cookie session: the signed part URLs
 * (up to 10,000) would otherwise be re-serialized with every part, and
 * concurrent part requests would overwrite each other's eTags.
 *
 * Layout (all keys expire together):
 *   <key>        JSON metadata (owner, target folder, storage, size, parts)
 *   <key>:urls   hash  part index → signed S3 URL
 *   <key>:etags  hash  part index → eTag (one field per part, so parallel
 *                parts never clobber each other)
 */

// Signed part URLs live 60 minutes; keep the record a little longer so a slow
// final part can still complete, then let abandoned uploads expire.
export const UPLOAD_TTL_SECONDS = 2 * 60 * 60;

const recordKey = (uploadId) => `bimworx:upload:${uploadId}`;
const urlsKey = (uploadId) => `${recordKey(uploadId)}:urls`;
const eTagsKey = (uploadId) => `${recordKey(uploadId)}:etags`;

export const saveFolderUpload = async (uploadId, { urls, ...meta }) => {
  const store = kv();
  await store.hSet(
    urlsKey(uploadId),
    Object.fromEntries(urls.map((url, index) => [String(index), url])),
  );
  await store.expire(urlsKey(uploadId), UPLOAD_TTL_SECONDS);
  await setJson(recordKey(uploadId), { ...meta, parts: urls.length }, UPLOAD_TTL_SECONDS);
};

/** Returns the upload record when it exists and belongs to ownerId, else null. */
export const getFolderUpload = async (uploadId, ownerId) => {
  if (!uploadId || !ownerId) return null;
  const record = await getJson(recordKey(uploadId));
  if (!record || record.ownerId !== ownerId) return null;
  return record;
};

export const getPartUrl = (uploadId, index) => kv().hGet(urlsKey(uploadId), String(index));

export const recordPartETag = async (uploadId, index, eTag) => {
  const store = kv();
  await store.hSet(eTagsKey(uploadId), { [String(index)]: eTag });
  await store.expire(eTagsKey(uploadId), UPLOAD_TTL_SECONDS);
};

/** eTags in part order; a missing part is null. */
export const getPartETags = async (uploadId, parts) => {
  const stored = await kv().hGetAll(eTagsKey(uploadId));
  return Array.from({ length: parts }, (_, index) => stored?.[String(index)] ?? null);
};

export const deleteFolderUpload = (uploadId) =>
  kv().del([recordKey(uploadId), urlsKey(uploadId), eTagsKey(uploadId)]);
