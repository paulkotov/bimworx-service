import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createUploadSession,
  finalizeTranslation,
  getTranslationStatus,
} from '../src/services/apsTranslation.js';

describe('createUploadSession validation', () => {
  it('rejects a non-.rvt rootFilename before any SDK call', async () => {
    await assert.rejects(
      () => createUploadSession({ rootFilename: 'model.zip', size: 1024 }),
      (e) => e.status === 400,
    );
  });
  it('rejects a non-positive size before any SDK call', async () => {
    await assert.rejects(
      () => createUploadSession({ rootFilename: 'Tower.rvt', size: 0 }),
      (e) => e.status === 400,
    );
  });
});

describe('finalizeTranslation validation', () => {
  it('rejects a missing objectKey', async () => {
    await assert.rejects(
      () => finalizeTranslation({ objectKey: '', eTags: ['e'], userId: 'u1' }),
      (e) => e.status === 400,
    );
  });
  it('rejects empty eTags', async () => {
    await assert.rejects(
      () => finalizeTranslation({ objectKey: 'x.zip', eTags: [], userId: 'u1' }),
      (e) => e.status === 400,
    );
  });
  it('answers 404 for an upload the user did not start', async () => {
    await assert.rejects(
      () => finalizeTranslation({ objectKey: 'someone-else.zip', eTags: ['e'], userId: 'u1' }),
      (e) => e.status === 404,
    );
  });
});

describe('createUploadSession ownership', () => {
  it('requires a user id before any SDK call', async () => {
    await assert.rejects(
      () => createUploadSession({ rootFilename: 'Tower.rvt', size: 1024 }),
      (e) => e.status === 401,
    );
  });
});

describe('getTranslationStatus validation', () => {
  it('rejects a missing urn', async () => {
    await assert.rejects(() => getTranslationStatus(''), (e) => e.status === 400);
  });
});
