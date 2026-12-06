import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const { ensureApsAccessToken, ensureApsViewerToken, setApsOAuthForTests } = await import(
  '../src/services/apsSession.js'
);

// Count refresh calls without touching Autodesk.
let refreshCalls = [];
let failRefresh = false;
const stubOAuth = () =>
  setApsOAuthForTests({
    refreshAccessToken: async (refreshToken, scopes) => {
      refreshCalls.push({ refreshToken, scopes });
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (failRefresh) throw new Error('invalid_grant');
      const n = refreshCalls.length;
      const viewer = Array.isArray(scopes) && scopes.length === 1;
      return {
        access_token: viewer ? `viewer-${n}` : `full-${n}`,
        refresh_token: `r-${n}`,
        expires_in: 3600,
      };
    },
    getUserProfile: async () => ({ id: 'alice', name: 'Alice' }),
  });

const expiredSession = () => ({
  aps: { accessToken: 'old', refreshToken: 'r-0', expiresAt: Date.now() - 1000 },
});

describe('ensureApsAccessToken single-flight', () => {
  beforeEach(() => {
    refreshCalls = [];
    failRefresh = false;
    stubOAuth();
  });

  it('shares one refresh between concurrent requests of a session', async () => {
    // Each request loaded its own copy of the session from the store.
    const requests = [1, 2, 3].map(() => ({ session: expiredSession() }));
    const tokens = await Promise.all(requests.map((req) => ensureApsAccessToken(req)));

    const fullRefreshes = refreshCalls.filter((call) => call.refreshToken === 'r-0');
    assert.equal(fullRefreshes.length, 1);
    assert.deepEqual(new Set(tokens).size, 1);
    for (const req of requests) {
      assert.equal(req.session.aps.accessToken, tokens[0]);
      assert.ok(req.session.aps.viewerToken.startsWith('viewer-'));
    }
  });

  it('reuses a settled refresh for a late request with the old token', async () => {
    const first = { session: expiredSession() };
    await ensureApsAccessToken(first);
    const late = { session: expiredSession() };
    const token = await ensureApsAccessToken(late);
    assert.equal(token, first.session.aps.accessToken);
    assert.equal(refreshCalls.filter((call) => call.refreshToken === 'r-0').length, 1);
  });

  it('signs out when the refresh fails', async () => {
    failRefresh = true;
    const req = { session: expiredSession() };
    assert.equal(await ensureApsAccessToken(req), null);
    assert.equal(req.session.aps, undefined);
  });
});

describe('ensureApsViewerToken', () => {
  beforeEach(() => {
    refreshCalls = [];
    failRefresh = false;
    stubOAuth();
  });

  it('never hands out the full sign-in token', async () => {
    const req = {
      session: {
        aps: { accessToken: 'full-scope', refreshToken: 'r-legacy', expiresAt: Date.now() + 3_600_000 },
      },
    };
    const viewer = await ensureApsViewerToken(req);
    assert.ok(viewer.accessToken.startsWith('viewer-'));
    assert.notEqual(viewer.accessToken, req.session.aps.accessToken);
    const viewerCall = refreshCalls.find((call) => call.scopes?.length === 1);
    assert.deepEqual(viewerCall.scopes, ['viewables:read']);
  });
});

describe('userIdFromAccessToken', () => {
  it('reads the userid claim of an APS v2 JWT', async () => {
    const { userIdFromAccessToken } = await import('../src/services/apsOAuth.js');
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const jwt = `${encode({ alg: 'RS256' })}.${encode({ userid: 'ABC123', scope: ['data:read'] })}.sig`;
    assert.equal(userIdFromAccessToken(jwt), 'ABC123');
  });

  it('returns null for an opaque token', async () => {
    const { userIdFromAccessToken } = await import('../src/services/apsOAuth.js');
    assert.equal(userIdFromAccessToken('opaque-token'), null);
    assert.equal(userIdFromAccessToken(undefined), null);
  });
});
