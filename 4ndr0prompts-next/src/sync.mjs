import { clone, stableStringify } from './util.mjs';

function rowKey(item, identity = item => item?.id) {
  const id = identity(item);
  return id !== undefined && id !== null && id !== '' ? String(id) : `anonymous:${stableStringify(item)}`;
}

function unionById(local = [], remote = [], identity = item => item?.id) {
  const merged = new Map();
  for (const item of Array.isArray(local) ? local : []) merged.set(rowKey(item, identity), clone(item));
  for (const item of Array.isArray(remote) ? remote : []) merged.set(rowKey(item, identity), clone(item));
  return [...merged.values()];
}

function favoriteKey(item) {
  if (!item || typeof item !== 'object' || !item.kind || !item.id) return null;
  return `${item.kind}\u0000${item.id}`;
}

/**
 * Merge a newer Lamport-ordered workspace snapshot using the historical
 * application semantics: the remote snapshot wins for mutable draft/project/
 * production state, while saved artifacts and favorites are set-unioned.
 * Incoming entries replace same-ID local entries (last writer wins).
 */
export function hasUnionMergeChanges(local, remote) {
  const left = local?.vault || {}, right = remote?.vault || {};
  const listHas = (a = [], b = []) => {
    const keys = new Set((Array.isArray(b) ? b : []).map(item => rowKey(item)));
    return (Array.isArray(a) ? a : []).some(item => !keys.has(rowKey(item)));
  };
  const favoriteKeys = new Set((Array.isArray(right.favorites) ? right.favorites : []).map(favoriteKey).filter(Boolean));
  const hasLocalFavorite = (Array.isArray(left.favorites) ? left.favorites : []).some(item => {
    const key = favoriteKey(item);
    return key && !favoriteKeys.has(key);
  });
  const productionHas = ['campaigns','shotQueue','composites'].some(key => listHas(local?.production?.[key], remote?.production?.[key]));
  return hasLocalFavorite || productionHas || ['savedCompositions','savedProfiles','legacySaved','remixHistory'].some(key => listHas(left[key], right[key]));
}

export function mergeWorkspaceSnapshot(local, remote) {
  if (!local || !remote || local.id !== remote.id) throw new Error('Cannot synchronize different workspace identities.');
  const localVault = local.vault || {};
  const remoteVault = remote.vault || {};
  const favorites = new Map();
  for (const item of Array.isArray(localVault.favorites) ? localVault.favorites : []) {
    const key = favoriteKey(item);
    if (key) favorites.set(key, clone(item));
  }
  for (const item of Array.isArray(remoteVault.favorites) ? remoteVault.favorites : []) {
    const key = favoriteKey(item);
    if (key) favorites.set(key, clone(item));
  }
  const merged = clone(remote);
  merged.vault = {
    ...clone(remoteVault),
    savedCompositions: unionById(localVault.savedCompositions, remoteVault.savedCompositions),
    savedProfiles: unionById(localVault.savedProfiles, remoteVault.savedProfiles),
    legacySaved: unionById(localVault.legacySaved, remoteVault.legacySaved),
    remixHistory: unionById(localVault.remixHistory, remoteVault.remixHistory),
    favorites: [...favorites.values()]
  };
  merged.production = {
    ...clone(remote.production || {}),
    campaigns: unionById(local.production?.campaigns, remote.production?.campaigns),
    shotQueue: unionById(local.production?.shotQueue, remote.production?.shotQueue),
    composites: unionById(local.production?.composites, remote.production?.composites)
  };
  merged.revision = Math.max(Number(local.revision) || 0, Number(remote.revision) || 0) + 1;
  merged.updatedAt = remote.updatedAt || new Date().toISOString();
  return merged;
}

export function compareLamport(left, right) {
  const a = { clock: Number(left?.clock) || 0, actor: String(left?.actor || '') };
  const b = { clock: Number(right?.clock) || 0, actor: String(right?.actor || '') };
  if (a.clock !== b.clock) return a.clock < b.clock ? -1 : 1;
  return a.actor === b.actor ? 0 : a.actor < b.actor ? -1 : 1;
}

export function nextLamport(currentClock, receivedClock = 0, now = Date.now()) {
  return Math.max(Number(currentClock) || 0, Number(receivedClock) || 0, Number(now) || 0) + 1;
}
