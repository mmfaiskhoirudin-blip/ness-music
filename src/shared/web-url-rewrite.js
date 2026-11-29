'use strict';

/**
 * Pure URL rewriting helpers used by both the Express web proxy (Node.js)
 * and the browser web-shim so Riff's loopback API URLs resolve cleanly
 * through the web app's origin (port 3000 / Cloud Run HTTPS preview).
 */

const LOCAL_LOOPBACK_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::(\d+))?(\/.*)?$/i;

function rewriteLocalApiUrl(rawUrl, origin = '') {
  if (typeof rawUrl !== 'string' || !rawUrl) return rawUrl;
  const match = rawUrl.match(LOCAL_LOOPBACK_RE);
  if (!match) return rawUrl;
  const pathnameAndQuery = match[2] || '/';
  if (!pathnameAndQuery.startsWith('/api/') && !pathnameAndQuery.startsWith('/web-api/') && pathnameAndQuery !== '/api') {
    return rawUrl;
  }
  const base = typeof origin === 'string' ? origin.replace(/\/+$/, '') : '';
  return base + pathnameAndQuery;
}

function rewriteJsonLocalUrls(jsonText, internalPort) {
  if (typeof jsonText !== 'string' || !jsonText) return jsonText;
  const port = Number(internalPort);
  if (!Number.isFinite(port) || port <= 0) return jsonText;
  const escaped = String(port);
  const re = new RegExp(`https?:\\\\?/\\\\?/(?:127\\.0\\.0\\.1|localhost):${escaped}(?=\\\\?/api)`, 'gi');
  return jsonText.replace(re, '');
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { rewriteLocalApiUrl, rewriteJsonLocalUrls };
}
