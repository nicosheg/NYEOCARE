// lib/homeBootstrapCache.js
// A small, user-scoped last-known-good Home snapshot for cold starts and weak networks.
// This is display-only cache: server mutations and permissions still require live API calls.

const VERSION = 1;
const MAX_SERIALIZED_LENGTH = 220_000;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const PREFIX = 'nyeocare:home-bootstrap:persisted:v1:';
const ACTIVE_USER_KEY = 'nyeocare:home-bootstrap:active-user:v1';

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function cacheKey(userId) {
  return PREFIX + encodeURIComponent(String(userId || ''));
}

export function setActiveHomeBootstrapUser(userId) {
  const store = storage();
  if (!store || !userId) return false;
  try {
    store.setItem(ACTIVE_USER_KEY, String(userId));
    return true;
  } catch {
    return false;
  }
}

export function clearHomeBootstrapCache(userId) {
  const store = storage();
  if (!store || !userId) return false;
  try {
    store.removeItem(cacheKey(userId));
    return true;
  } catch {
    return false;
  }
}

export function clearActiveHomeBootstrapUser() {
  const store = storage();
  if (!store) return false;
  try {
    store.removeItem(ACTIVE_USER_KEY);
    return true;
  } catch {
    return false;
  }
}

export function readHomeBootstrapCache(userId) {
  const store = storage();
  if (!store || !userId) return null;
  try {
    const raw = store.getItem(cacheKey(userId));
    if (!raw || raw.length > MAX_SERIALIZED_LENGTH) return null;
    const saved = JSON.parse(raw);
    const cachedAt = Number(saved?.cachedAt || 0);
    if (
      saved?.version !== VERSION ||
      String(saved?.userId || '') !== String(userId) ||
      !saved?.data ||
      typeof saved.data !== 'object' ||
      !cachedAt ||
      Date.now() - cachedAt > MAX_AGE_MS
    ) {
      store.removeItem(cacheKey(userId));
      return null;
    }
    return { data: saved.data, cachedAt };
  } catch {
    return null;
  }
}

export function writeHomeBootstrapCache(userId, data) {
  const store = storage();
  if (!store || !userId || !data || typeof data !== 'object') return false;
  try {
    const cachedAt = Date.now();
    const serialized = JSON.stringify({
      version: VERSION,
      userId: String(userId),
      cachedAt,
      data
    });
    if (serialized.length > MAX_SERIALIZED_LENGTH) return false;
    store.setItem(cacheKey(userId), serialized);
    setActiveHomeBootstrapUser(userId);
    return true;
  } catch {
    // Storage can be disabled, full, or evicted. The network app must still work.
    return false;
  }
}
