import { createHash } from 'node:crypto';

export function createLoginLimiter({
  now = () => Date.now(),
  windowMs = 15 * 60_000,
  maxByIp = 10,
  maxByEmail = 5,
  maxEntries = 10_000,
} = {}) {
  const byIp = new Map();
  const byEmail = new Map();
  const emailKey = (email) => createHash('sha256').update(email).digest('hex');

  function check(map, key, limit, at) {
    const entry = map.get(key);
    if (!entry) return 0;
    if (entry.resetAt <= at) {
      map.delete(key);
      return 0;
    }
    return entry.count >= limit ? entry.resetAt - at : 0;
  }

  function ensureCapacity(map, at) {
    if (map.size < maxEntries) return;
    for (const [key, entry] of map) {
      if (entry.resetAt <= at) map.delete(key);
    }
    while (map.size >= maxEntries) {
      let oldestKey = null;
      let oldestResetAt = Infinity;
      for (const [key, entry] of map) {
        if (entry.resetAt < oldestResetAt) {
          oldestResetAt = entry.resetAt;
          oldestKey = key;
        }
      }
      if (oldestKey === null) break;
      map.delete(oldestKey);
    }
  }

  function increment(map, key, at) {
    if (!map.has(key)) ensureCapacity(map, at);
    const entry = map.get(key);
    if (entry) entry.count += 1;
    else map.set(key, { count: 1, resetAt: at + windowMs });
  }

  return {
    reserve(ip, email) {
      const at = now();
      const ipKey = ip || 'unknown';
      const normalizedEmailKey = emailKey(email);
      const ipWait = check(byIp, ipKey, maxByIp, at);
      const emailWait = check(byEmail, normalizedEmailKey, maxByEmail, at);
      if (ipWait > 0 || emailWait > 0) {
        return { allowed: false, retryAfterMs: Math.max(ipWait, emailWait) };
      }
      increment(byIp, ipKey, at);
      increment(byEmail, normalizedEmailKey, at);
      return { allowed: true, retryAfterMs: 0 };
    },
    reset(ip, email) {
      byIp.delete(ip || 'unknown');
      byEmail.delete(emailKey(email));
    },
    sizes() {
      return { ip: byIp.size, email: byEmail.size };
    },
  };
}
