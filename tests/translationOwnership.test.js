import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../src/config/env.js';
import { setJson } from '../src/services/kvStore.js';
import {
  assertTranslationOwner,
  encodeUrn,
  getTranslationStatus,
} from '../src/services/apsTranslation.js';

const BUCKET = 'owner_test_bucket';
const urnFor = (objectKey) => encodeUrn(`urn:adsk.objects:os.object:${BUCKET}/${objectKey}`);

describe('translation ownership', () => {
  let previousBucket;
  before(async () => {
    previousBucket = env.aps.bucketKey;
    env.aps.bucketKey = BUCKET;
    await setJson('bimworx:translation:mine.zip', {
      userId: 'alice',
      status: 'started',
      rootFilename: 'Tower.rvt',
    });
    await setJson('bimworx:translation:pending.zip', {
      userId: 'alice',
      status: 'uploading',
      uploadKey: 'k',
      size: 10,
      rootFilename: 'Tower.rvt',
    });
  });
  after(() => {
    env.aps.bucketKey = previousBucket;
  });

  it('accepts the owner of a started translation', async () => {
    const result = await assertTranslationOwner(urnFor('mine.zip'), 'alice');
    assert.equal(result.objectKey, 'mine.zip');
    assert.equal(result.rootFilename, 'Tower.rvt');
  });

  it('answers 404 to another user', async () => {
    await assert.rejects(
      () => assertTranslationOwner(urnFor('mine.zip'), 'mallory'),
      (e) => e.status === 404,
    );
  });

  it('answers 404 for an unknown object and an unfinished upload', async () => {
    for (const key of ['unknown.zip', 'pending.zip']) {
      await assert.rejects(
        () => assertTranslationOwner(urnFor(key), 'alice'),
        (e) => e.status === 404,
      );
    }
  });

  it('answers 400 for a URN outside the app bucket', async () => {
    const foreign = encodeUrn('urn:adsk.objects:os.object:other_bucket/mine.zip');
    await assert.rejects(
      () => assertTranslationOwner(foreign, 'alice'),
      (e) => e.status === 400,
    );
  });

  it('checks ownership before reading the status', async () => {
    await assert.rejects(
      () => getTranslationStatus(urnFor('mine.zip'), 'mallory'),
      (e) => e.status === 404,
    );
  });
});
