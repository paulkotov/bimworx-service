import {
  AuthenticationClient,
  ResponseType,
  Scopes,
} from '@aps_sdk/authentication';
import { randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { createHttpError, sanitizeApsError } from '../utils/httpError.js';

const authClient = new AuthenticationClient();

const THREE_LEGGED_SCOPES = [
  Scopes.DataRead,
  // Required to create storage, items and versions when uploading files.
  Scopes.DataWrite,
  Scopes.DataCreate,
  // Required for the Autodesk Viewer when loading ACC / BIM 360 models.
  Scopes.ViewablesRead,
  Scopes.OpenId,
  Scopes.UserProfileRead,
];

/**
 * The only scope the browser-side Autodesk Viewer needs. The token handed to
 * the browser is minted with this scope alone (see apsSession.js), so an XSS
 * cannot use it to write to the user's ACC projects.
 */
export const VIEWER_SCOPES = [Scopes.ViewablesRead];

export const createOAuthState = () => randomBytes(24).toString('hex');

export const assertApsCredentials = () => {
  const { clientId, clientSecret } = env.aps;
  if (!clientId || !clientSecret) {
    throw createHttpError(
      503,
      'Autodesk authentication is not configured.',
      'APS credentials are not configured',
    );
  }
};

export const buildAuthorizeUrl = (state) => {
  assertApsCredentials();
  return authClient.authorize(
    env.aps.clientId,
    ResponseType.Code,
    env.aps.callbackUrl,
    THREE_LEGGED_SCOPES,
    { state },
  );
};

export const exchangeCode = async (code) => {
  assertApsCredentials();
  try {
    return await authClient.getThreeLeggedToken(
      env.aps.clientId,
      code,
      env.aps.callbackUrl,
      { clientSecret: env.aps.clientSecret },
    );
  } catch (cause) {
    throw sanitizeApsError(cause, 'Failed to complete Autodesk sign-in.');
  }
};

/**
 * Exchanges a refresh token for a new access token. `scopes` may narrow the
 * access token to a subset of the sign-in scopes; the rotated refresh token
 * keeps the original grant (RFC 6749 §6), so it can mint full tokens again.
 * APS refresh tokens are single-use: callers must store the returned one.
 */
export const refreshAccessToken = async (refreshToken, scopes = THREE_LEGGED_SCOPES) => {
  assertApsCredentials();
  try {
    return await authClient.refreshToken(refreshToken, env.aps.clientId, {
      clientSecret: env.aps.clientSecret,
      scopes,
    });
  } catch (cause) {
    throw sanitizeApsError(cause, 'Failed to refresh Autodesk session.');
  }
};

const PROFILE_URL = 'https://developer.api.autodesk.com/userprofile/v1/users/@me';
const PROFILE_TIMEOUT_MS = 10_000;

/**
 * APS v2 access tokens are JWTs whose `userid` claim is the Autodesk user id.
 * The token comes straight from Autodesk over TLS, so the claim is read
 * without verifying the signature. Returns null for an opaque token.
 */
export const userIdFromAccessToken = (accessToken) => {
  try {
    const payload = String(accessToken).split('.')[1];
    if (!payload) return null;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof claims?.userid === 'string' && claims.userid ? claims.userid : null;
  } catch {
    return null;
  }
};

const fetchUserProfile = async (accessToken) => {
  let response;
  try {
    response = await fetch(PROFILE_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(PROFILE_TIMEOUT_MS),
    });
  } catch (cause) {
    throw createHttpError(502, 'Failed to read the Autodesk user profile.', `profile request failed: ${cause?.name ?? 'error'}`);
  }
  if (!response.ok) {
    throw createHttpError(502, 'Failed to read the Autodesk user profile.', `profile request answered ${response.status}`);
  }
  const profile = await response.json().catch(() => null);
  if (!profile?.userId) {
    throw createHttpError(502, 'Failed to read the Autodesk user profile.', 'profile has no userId');
  }
  const name = [profile.firstName, profile.lastName].filter(Boolean).join(' ');
  return { id: String(profile.userId), name: name || null };
};

/**
 * Identifies the signed-in Autodesk user. The id owns translations and upload
 * sessions. It is read from the access token itself; only an opaque token
 * falls back to the user profile API on developer.api.autodesk.com (the
 * OIDC userinfo host, api.userprofile.autodesk.com, is not reachable from
 * every network).
 * @returns {Promise<{ id: string, name: string | null }>}
 */
export const getUserProfile = async (accessToken) => {
  const id = userIdFromAccessToken(accessToken);
  if (id) return { id, name: null };
  return fetchUserProfile(accessToken);
};

export const toSessionTokens = (token) => ({
  accessToken: token.access_token,
  refreshToken: token.refresh_token ?? null,
  expiresAt: Date.now() + Number(token.expires_in ?? 3600) * 1000,
});
