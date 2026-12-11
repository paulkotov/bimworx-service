import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const makeNext = () => {
  const calls = [];
  const next = (err) => calls.push(err);
  return { next, calls };
};
const res = { json() {}, status() { return this; } };
const params = { projectId: 'b.project', folderId: 'b.folder' };
const owner = { id: 'alice' };

describe('createFolderUpload', () => {
  it('forwards a 400 when the file name is missing', async () => {
    const { createFolderUpload } = await import('../src/controllers/hubs.controller.js');
    const { next, calls } = makeNext();
    await createFolderUpload(
      { params, body: { size: 1024 }, apsUser: owner, apsAccessToken: 't' },
      res,
      next,
    );
    assert.equal(calls[0].status, 400);
  });

  it('forwards a 400 when size is not a positive integer', async () => {
    const { createFolderUpload } = await import('../src/controllers/hubs.controller.js');
    const { next, calls } = makeNext();
    await createFolderUpload(
      { params, body: { name: 'Tower.rvt', size: 0 }, apsUser: owner, apsAccessToken: 't' },
      res,
      next,
    );
    assert.equal(calls[0].status, 400);
  });
});

const UPLOAD_ID = '00000000-0000-4000-8000-000000000001';

const seedUpload = async (uploadId = UPLOAD_ID) => {
  const { saveFolderUpload } = await import('../src/services/uploadStore.js');
  await saveFolderUpload(uploadId, {
    ownerId: owner.id,
    projectId: 'b.project',
    folderId: 'b.folder',
    fileName: 'Tower.rvt',
    storageId: 's',
    uploadKey: 'k',
    size: 20,
    urls: ['https://s3/a', 'https://s3/b'],
  });
};

describe('uploadFolderPart', () => {
  it('rejects an unknown upload session with 409', async () => {
    const { uploadFolderPart } = await import('../src/controllers/hubs.controller.js');
    const { next, calls } = makeNext();
    await uploadFolderPart(
      { query: { uploadId: 'nope', index: '0' }, apsUser: owner, body: Buffer.from('x') },
      res,
      next,
    );
    assert.equal(calls[0].status, 409);
  });

  it("rejects another user's upload session with 409", async () => {
    await seedUpload();
    const { uploadFolderPart } = await import('../src/controllers/hubs.controller.js');
    const { next, calls } = makeNext();
    await uploadFolderPart(
      { query: { uploadId: UPLOAD_ID, index: '0' }, apsUser: { id: 'mallory' }, body: Buffer.from('x') },
      res,
      next,
    );
    assert.equal(calls[0].status, 409);
  });

  it('rejects a part index outside the session with 400', async () => {
    await seedUpload();
    const { uploadFolderPart } = await import('../src/controllers/hubs.controller.js');
    const { next, calls } = makeNext();
    await uploadFolderPart(
      { query: { uploadId: UPLOAD_ID, index: '5' }, apsUser: owner, body: Buffer.from('x') },
      res,
      next,
    );
    assert.equal(calls[0].status, 400);
  });
});

describe('finishFolderUpload', () => {
  it('forwards a 409 when the upload session is unknown', async () => {
    const { finishFolderUpload } = await import('../src/controllers/hubs.controller.js');
    const { next, calls } = makeNext();
    await finishFolderUpload(
      { body: { uploadId: 'gone' }, apsUser: owner, apsAccessToken: 't' },
      res,
      next,
    );
    assert.equal(calls[0].status, 409);
  });

  it('forwards a 409 when a part was never uploaded', async () => {
    const uploadId = '00000000-0000-4000-8000-000000000002';
    await seedUpload(uploadId);
    const { recordPartETag } = await import('../src/services/uploadStore.js');
    await recordPartETag(uploadId, 0, 'etag-0');
    const { finishFolderUpload } = await import('../src/controllers/hubs.controller.js');
    const { next, calls } = makeNext();
    await finishFolderUpload(
      { body: { uploadId }, apsUser: owner, apsAccessToken: 't' },
      res,
      next,
    );
    assert.equal(calls[0].status, 409);
  });
});

describe('uploadStore', () => {
  it('keeps eTags of parts recorded concurrently', async () => {
    const uploadId = '00000000-0000-4000-8000-000000000003';
    await seedUpload(uploadId);
    const { recordPartETag, getPartETags } = await import('../src/services/uploadStore.js');
    await Promise.all([recordPartETag(uploadId, 1, 'b'), recordPartETag(uploadId, 0, 'a')]);
    assert.deepEqual(await getPartETags(uploadId, 2), ['a', 'b']);
  });
});
