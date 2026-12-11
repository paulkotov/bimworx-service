import * as apsOAuth from './apsOAuth.js';

const { VIEWER_SCOPES, toSessionTokens } = apsOAuth;

// Autodesk calls, replaceable in tests (see setApsOAuthForTests).
let oauth = {
  refreshAccessToken: apsOAuth.refreshAccessToken,
  getUserProfile: apsOAuth.getUserProfile,
};

const REFRESH_SKEW_MS = 60_000;
// A settled refresh stays shareable this long: a request that loaded the
// session before the rotated tokens were saved still carries the old refresh
// token and must reuse the result instead of spending the dead token.
const SETTLED_GRACE_MS = 30_000;

/** In-flight and recently settled refreshes, keyed by the refresh token spent. */
const refreshes = new Map();

const isStale = (aps) => {
  const expiresAt = Math.min(
    aps.expiresAt ?? 0,
    aps.viewerToken ? aps.viewerExpiresAt ?? 0 : Infinity,
  );
  return expiresAt - Date.now() < REFRESH_SKEW_MS;
};

/**
 * Adds a browser-safe Viewer token (`viewables:read` only) to a token set by
 * spending its refresh token on a narrowed refresh. A failure leaves the
 * viewer token empty rather than falling back to the full-scope token.
 */
export const withViewerToken = async (tokens) => {
  if (!tokens.refreshToken) {
    return { ...tokens, viewerToken: null, viewerExpiresAt: null };
  }
  try {
    const viewer = await oauth.refreshAccessToken(tokens.refreshToken, VIEWER_SCOPES);
    return {
      ...tokens,
      refreshToken: viewer.refresh_token ?? tokens.refreshToken,
      viewerToken: viewer.access_token,
      viewerExpiresAt: Date.now() + Number(viewer.expires_in ?? 3600) * 1000,
    };
  } catch (err) {
    console.warn('[aps-session] failed to mint a viewer-scoped token:', err.message);
    return { ...tokens, viewerToken: null, viewerExpiresAt: null };
  }
};

const rotateTokens = async (refreshToken) => {
  const token = await oauth.refreshAccessToken(refreshToken);
  return withViewerToken({
    ...toSessionTokens(token),
    refreshToken: token.refresh_token ?? refreshToken,
  });
};

/**
 * Single-flight refresh: APS refresh tokens are single-use, so concurrent
 * requests of one session must share one refresh call instead of racing and
 * invalidating each other's token.
 */
const refreshOnce = (refreshToken) => {
  let pending = refreshes.get(refreshToken);
  if (pending) return pending;

  pending = rotateTokens(refreshToken);
  refreshes.set(refreshToken, pending);
  pending.then(
    () => setTimeout(() => refreshes.delete(refreshToken), SETTLED_GRACE_MS).unref?.(),
    () => refreshes.delete(refreshToken),
  );
  return pending;
};

const reloadSession = (req) =>
  new Promise((resolve) => {
    if (typeof req.session?.reload !== 'function') {
      resolve(false);
      return;
    }
    req.session.reload((err) => resolve(!err));
  });

/**
 * Builds the session state for a fresh sign-in: tokens, the viewer-scoped
 * token, and the Autodesk user id that owns this session's resources.
 */
export const establishApsSession = async (req, token) => {
  const tokens = await withViewerToken(toSessionTokens(token));
  const user = await oauth.getUserProfile(tokens.accessToken);
  req.session.aps = tokens;
  req.session.apsUser = user;
};

/**
 * Ensures a usable APS access token on the session, refreshing it when it is
 * missing or about to expire. This is the single source of truth for "is the
 * user authenticated and what is their token" — consumed by both the API guard
 * (requireApsAuth) and the page guard (requireApsPage).
 *
 * @param {import('express').Request} req
 * @returns {Promise<string|null>} access token, or null if signed out / refresh failed
 */
export const ensureApsAccessToken = async (req) => {
  const aps = req.session?.aps;
  if (!aps?.accessToken) {
    return null;
  }

  if (!isStale(aps)) {
    return aps.accessToken;
  }

  if (!aps.refreshToken) {
    delete req.session.aps;
    return null;
  }

  try {
    req.session.aps = await refreshOnce(aps.refreshToken);
    return req.session.aps.accessToken;
  } catch {
    // Another instance may have rotated the token first: adopt its result
    // from the shared session store instead of signing the user out.
    if (await reloadSession(req)) {
      const latest = req.session?.aps;
      if (
        latest?.accessToken &&
        latest.refreshToken !== aps.refreshToken &&
        !isStale(latest)
      ) {
        return latest.accessToken;
      }
    }
    if (req.session) delete req.session.aps;
    return null;
  }
};

/**
 * Returns the browser-safe Viewer token (`viewables:read` only) with its
 * remaining lifetime, minting one for sessions that do not carry it yet.
 * Call after ensureApsAccessToken succeeded.
 * @returns {Promise<{ accessToken: string, expiresIn: number } | null>}
 */
export const ensureApsViewerToken = async (req) => {
  let aps = req.session?.aps;
  if (!aps) return null;
  if (!aps.viewerToken || isStale(aps)) {
    if (!aps.refreshToken) return null;
    try {
      aps = await refreshOnce(aps.refreshToken);
      req.session.aps = aps;
    } catch {
      return null;
    }
  }
  if (!aps.viewerToken) return null;
  return {
    accessToken: aps.viewerToken,
    expiresIn: Math.max(0, Math.floor((aps.viewerExpiresAt - Date.now()) / 1000)),
  };
};

/**
 * Returns the signed-in Autodesk user ({ id, name }), reading the profile once
 * for sessions created before the id was stored at sign-in.
 */
export const ensureApsUser = async (req, accessToken) => {
  if (req.session.apsUser?.id) return req.session.apsUser;
  req.session.apsUser = await oauth.getUserProfile(accessToken);
  return req.session.apsUser;
};

/** Test hook: stubs the Autodesk calls and forgets cached refreshes. */
export const setApsOAuthForTests = (overrides) => {
  oauth = { ...oauth, ...overrides };
  refreshes.clear();
};
