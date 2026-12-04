import { getViewerToken } from '../services/apsAuth.js';
import { ensureApsViewerToken } from '../services/apsSession.js';
import { createHttpError } from '../utils/httpError.js';

/**
 * GET /api/auth/token
 * Returns a 2-legged viewer-scoped (`viewables:read`) APS token.
 * Used by the viewer for translated models in the app bucket (requires sign-in);
 * ACC / BIM 360 models use getApsUserToken instead.
 */
export const getToken = async (_req, res, next) => {
  try {
    const { access_token, expires_in } = await getViewerToken();
    res.json({ access_token, expires_in });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/auth/aps/token
 * Returns a token for the Autodesk Viewer when loading ACC / BIM 360 models.
 * It is minted from the user's refresh token with `viewables:read` only: the
 * full sign-in token (data:write / data:create) never reaches the browser.
 * Requires requireApsAuth.
 */
export const getApsUserToken = async (req, res, next) => {
  try {
    const viewer = await ensureApsViewerToken(req);
    if (!viewer) {
      throw createHttpError(
        503,
        'Viewer access token is temporarily unavailable. Sign in again.',
        'viewer-scoped token could not be minted',
      );
    }
    res.json({ access_token: viewer.accessToken, expires_in: viewer.expiresIn });
  } catch (err) {
    next(err);
  }
};
