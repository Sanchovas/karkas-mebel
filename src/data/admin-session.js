let handler = null;

export function setAdminUnauthorizedHandler(next) {
  handler = typeof next === 'function' ? next : null;
}

export function notifyAdminUnauthorized() {
  handler?.();
}
