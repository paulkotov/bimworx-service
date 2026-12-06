import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app/createApp.js';
import { publicErrorMessage, createHttpError } from '../src/utils/httpError.js';

let server;
let base;

before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
});

describe('security headers', () => {
  it('sends a CSP with a per-response script nonce', async () => {
    const first = (await fetch(`${base}/login`)).headers.get('content-security-policy');
    const second = (await fetch(`${base}/login`)).headers.get('content-security-policy');
    assert.match(first, /script-src 'self' 'nonce-[^']+' https:\/\/developer\.api\.autodesk\.com/);
    // The Viewer's property worker importScripts() executeUserFunction code.
    assert.match(first, /script-src [^;]*blob:/);
    assert.match(first, /frame-ancestors 'none'/);
    assert.notEqual(first, second);
  });

  it('does not advertise Express', async () => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });
});

describe('CSRF guard', () => {
  const logout = (headers) =>
    fetch(`${base}/api/auth/aps/logout`, { method: 'POST', headers, redirect: 'manual' });

  it('rejects a cross-site POST', async () => {
    assert.equal((await logout({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await logout({ 'Sec-Fetch-Site': 'same-site' })).status, 403);
  });

  it('rejects a POST from a foreign Origin', async () => {
    assert.equal((await logout({ Origin: 'https://evil.example' })).status, 403);
  });

  it('accepts a same-origin POST', async () => {
    assert.equal((await logout({ 'Sec-Fetch-Site': 'same-origin', Accept: 'application/json' })).status, 204);
    const host = new URL(base).host;
    assert.equal((await logout({ Origin: `http://${host}`, Accept: 'application/json' })).status, 204);
  });

  it('does not log out on GET', async () => {
    assert.equal((await fetch(`${base}/api/auth/aps/logout`)).status, 404);
  });

  it('redirects a logout form post to the login page', async () => {
    const res = await logout({ 'Sec-Fetch-Site': 'same-origin', Accept: 'text/html' });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/login');
  });
});

describe('rate limits', () => {
  it('answers 429 once the login budget is spent', async () => {
    let last;
    for (let i = 0; i < 31; i += 1) {
      last = await fetch(`${base}/api/auth/aps/login`, { redirect: 'manual' });
    }
    assert.equal(last.status, 429);
    assert.match((await last.json()).error, /Too many requests/);
  });
});

describe('publicErrorMessage', () => {
  it('returns the public message of an HTTP error', () => {
    assert.equal(publicErrorMessage(createHttpError(404, 'Not here.', 'internal detail'), 'x'), 'Not here.');
  });

  it('never returns the internal message of an unexpected error', () => {
    const original = console.error;
    console.error = () => {};
    try {
      assert.equal(publicErrorMessage(new Error('axios: GET https://… 500'), 'Failed.'), 'Failed.');
    } finally {
      console.error = original;
    }
  });
});
