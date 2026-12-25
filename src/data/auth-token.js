let csrfToken = null;
let sessionVersion = 0;

export function getCsrfToken() {
  return csrfToken;
}

export function currentSessionVersion() {
  return sessionVersion;
}

export function isCurrentSessionVersion(version) {
  return version === sessionVersion;
}

export function beginSessionChange() {
  sessionVersion += 1;
  csrfToken = null;
  return sessionVersion;
}

export function endSession() {
  sessionVersion += 1;
  csrfToken = null;
}

export function setCsrfTokenIfCurrent(token, version) {
  if (version !== sessionVersion) return false;
  csrfToken = token;
  return true;
}

export function clearCsrfTokenIfCurrent(version) {
  if (version === sessionVersion) csrfToken = null;
}
