import crypto from 'crypto';

let activeSecret = process.env.PORTAL_SECRET;

if (!activeSecret || activeSecret === 'choose_a_random_string') {
  activeSecret = crypto.randomBytes(16).toString('hex');
  console.warn(`\n[SECURITY] WARNING: PORTAL_SECRET is not configured in your .env file!`);
  console.warn(`[SECURITY] A temporary portal secret was generated for this process.`);
  console.warn(`[SECURITY] Configure a persistent PORTAL_SECRET in .env before relying on the dashboard.\n`);
}

/**
 * Returns the currently active portal secret key.
 */
export function getPortalSecret() {
  return activeSecret;
}

/**
 * Constant-time comparison for shared-secret checks.
 */
export function isPortalSecretValid(candidate) {
  if (typeof candidate !== 'string' || candidate.length === 0) return false;
  const provided = Buffer.from(candidate, 'utf8');
  const expected = Buffer.from(activeSecret, 'utf8');
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

/**
 * Middleware to secure API endpoints with mandatory key verification.
 */
export const portalAuth = (req, res, next) => {
  const key = req.headers['x-portal-key'];
  if (!isPortalSecretValid(key)) {
    return res.status(401).json({ error: 'Unauthorized: Invalid or missing x-portal-key header' });
  }
  next();
};
