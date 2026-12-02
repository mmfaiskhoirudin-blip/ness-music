'use strict';

/**
 * Shared server dependency context passed into extracted domain route modules.
 * Live mutable state (ACTIVE_PORT, downloadsIndex) is exposed through getter/action
 * methods rather than copied primitives so updates in server.js stay visible everywhere.
 */
function createServerContext(deps = {}) {
  const ctx = Object.assign({}, deps);
  if (typeof ctx.getActivePort !== 'function') {
    const fallbackPort = Number(ctx.PORT) || 38479;
    ctx.getActivePort = () => fallbackPort;
  }
  if (typeof ctx.getServerToken !== 'function') {
    const token = String(ctx.SERVER_TOKEN || '');
    ctx.getServerToken = () => token;
  }
  if (typeof ctx.invalidateDownloadsIndex !== 'function') {
    ctx.invalidateDownloadsIndex = () => {};
  }
  return ctx;
}

module.exports = { createServerContext };
