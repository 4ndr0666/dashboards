import { assert, clone, deepMerge, isRecord, stableId } from './util.mjs';
import { AXIS_GROUPS } from './store.mjs';

export class LockedFieldConflict extends Error {
  constructor(fields) { super(`Cannot apply configuration: locked values would change (${fields.join(', ')}).`); this.name = 'LockedFieldConflict'; this.fields = fields; }
}

export class ProfileCycleError extends Error {
  constructor(profileId) { super(`Configuration inheritance cycle detected at ${profileId}.`); this.name = 'ProfileCycleError'; }
}

export function createWorkspace(store, options = {}) {
  const now = options.now || new Date().toISOString();
  const id = options.id || stableId('project');
  const selections = Object.fromEntries(store.getAllAxes().map(axis => [axis, { recordId: null }]));
  return {
    schema: '4ndr0prompts.workspace',
    schemaVersion: 1,
    id,
    revision: 0,
    createdAt: now,
    updatedAt: now,
    project: {
      id: stableId('project-context'), name: options.name || 'Untitled Project',
      subjectAnchor: '', wardrobeAnchor: '', subjectDescription: '', subjectType: 'person', aspectRatio: '16:9',
      continuityLocks: { subject: false, wardrobe: false, ratio: false, identity: false }
    },
    activeProfileId: 'profile-default',
    profiles: [{
      id: 'profile-default', name: 'Default Production', parentId: null, values: {}, overrides: {}, locks: {}, metadata: { source: 'system-default' }
    }],
    composition: {
      selections, overrides: {}, locks: {}, groupLocks: {}, modifiers: [], modifierText: '',
      conditions: [], constraints: [], refract: { archetypeKey: '', masterPromptKey: '', movementKey: '', includeVideo: false },
      technical: {
        photometry: clone(store.base.hdlDefault['!EXEC_PHOTOMETRY']),
        materialPhysics: clone(store.base.hdlDefault['!EXEC_MATERIAL_PHYSICS']),
        spatial: clone(store.base.hdlDefault['!EXEC_ENVIRONMENT']),
        compositionMatrix: clone(store.registries.MATRIX_PRESETS?.[Object.keys(store.registries.MATRIX_PRESETS || {})[0]] || {}),
        textRecon: clone(store.registries.TEXT_RECON_PRESETS?.[Object.keys(store.registries.TEXT_RECON_PRESETS || {})[0]] || {})
      }
    },
    output: { format: 'natural', target: 'image', options: {} },
    production: { campaigns: [], shotQueue: [], composites: [] },
    vault: { savedCompositions: [], savedProfiles: [], favorites: [], remixHistory: [] },
    provenance: { activePreset: null, imports: [], sourceRecords: [] },
    ui: { activeView: 'compose', selectedLibraryRecord: null, searchQuery: '' }
  };
}

export function getProfile(profiles, profileId) {
  const profile = profiles.find(item => item.id === profileId);
  assert(profile, `Unknown profile: ${profileId}`);
  return profile;
}

export function resolveProfile(profiles, profileId, visiting = new Set()) {
  const profile = getProfile(profiles, profileId);
  if (visiting.has(profileId)) throw new ProfileCycleError(profileId);
  visiting.add(profileId);
  let resolved = { values: {}, overrides: {}, locks: {} };
  if (profile.parentId) resolved = resolveProfile(profiles, profile.parentId, visiting);
  visiting.delete(profileId);
  return {
    values: deepMerge(resolved.values, profile.values || {}),
    overrides: deepMerge(resolved.overrides, profile.overrides || {}),
    locks: deepMerge(resolved.locks, profile.locks || {}),
    lineage: [...(resolved.lineage || (profile.parentId ? [profile.parentId] : [])), profile.id]
  };
}

function profileLockSet(workspace) {
  return workspace.profiles?.length && workspace.activeProfileId
    ? (resolveProfile(workspace.profiles, workspace.activeProfileId).locks || {})
    : {};
}

export function inheritedLock(workspace, key, scope = null) {
  const locks = profileLockSet(workspace);
  const aliases = { subject:'subjectAnchor', wardrobe:'wardrobeAnchor', ratio:'aspectRatio', identity:'subjectDescription' };
  return Boolean(locks[key] || (scope && (locks[scope]?.[key] || locks[scope]?.[aliases[key]])));
}

export function isAxisLocked(workspace, axis) {
  const group = Object.keys(AXIS_GROUPS).find(name => AXIS_GROUPS[name].includes(axis));
  return Boolean(workspace.composition.locks?.[axis] || workspace.composition.groupLocks?.[group] || inheritedLock(workspace, axis, 'composition') || inheritedLock(workspace, group, 'composition'));
}

export function effectiveConfiguration(workspace) {
  const profile = resolveProfile(workspace.profiles, workspace.activeProfileId);
  const layer = deepMerge(profile.values || {}, profile.overrides || {});
  const project = deepMerge(workspace.project, layer.project || {});
  const composition = deepMerge(workspace.composition, layer.composition || {});
  const output = deepMerge(workspace.output, layer.output || {});
  const locks = profile.locks || {};
  const projectLockMap = { subjectAnchor: 'subject', wardrobeAnchor: 'wardrobe', aspectRatio: 'ratio', subjectDescription: 'identity', subjectType: 'identity' };
  for (const [field, lockKey] of Object.entries(projectLockMap)) {
    if (inheritedLock(workspace, lockKey, 'project')) project.continuityLocks[lockKey] = true;
  }
  for (const axis of Object.keys(composition.selections || {})) {
    if (inheritedLock(workspace, axis, 'composition')) composition.locks[axis] = true;
  }
  for (const group of Object.keys(AXIS_GROUPS)) {
    if (inheritedLock(workspace, group, 'composition')) composition.groupLocks[group] = true;
  }
  return { project, composition, output, locks, lineage: profile.lineage };
}

export function effectiveWorkspace(workspace) {
  const resolved = effectiveConfiguration(workspace);
  const next = clone(workspace);
  next.project = resolved.project;
  next.composition = resolved.composition;
  next.output = resolved.output;
  return next;
}

export function createChildProfile(workspace, { name, parentId = workspace.activeProfileId, values = {}, overrides = {}, locks = {} }) {
  assert(name && String(name).trim(), 'A profile name is required.');
  if (parentId) getProfile(workspace.profiles, parentId);
  const profile = { id: stableId('profile'), name: String(name).trim(), parentId, values: clone(values), overrides: clone(overrides), locks: clone(locks), metadata: { createdAt: new Date().toISOString() } };
  const next = clone(workspace);
  next.profiles.push(profile);
  next.updatedAt = new Date().toISOString();
  next.revision++;
  resolveProfile(next.profiles, profile.id);
  return { workspace: next, profile };
}

export function switchProfile(workspace, profileId) {
  const next = clone(workspace);
  resolveProfile(next.profiles, profileId);
  next.activeProfileId = profileId;
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return next;
}

export function resolveSelection(store, workspace, axis) {
  const current = workspace.composition.selections[axis];
  if (!current?.recordId) return { id: null, item: null, text: workspace.composition.overrides[axis] || '' };
  const item = store.getItem(axis, current.recordId);
  return { id: current.recordId, item, text: workspace.composition.overrides[axis] || item?.text || item?.label || '' };
}

export function setSelection(store, workspace, axis, recordId) {
  assert(store.getAllAxes().includes(axis), `Unknown composition domain: ${axis}`);
  assert(recordId === null || store.getItem(axis, recordId), `Unknown ${axis} record: ${recordId}`);
  const next = clone(workspace);
  const group = Object.keys(AXIS_GROUPS).find(g => AXIS_GROUPS[g].includes(axis));
  const lock = isAxisLocked(next, axis);
  if (lock && next.composition.selections[axis]?.recordId !== recordId) throw new LockedFieldConflict([axis]);
  next.composition.selections[axis] = { ...(next.composition.selections[axis] || {}), recordId };
  next.updatedAt = new Date().toISOString();
  next.revision++;
  return next;
}

export function setOverride(workspace, key, value) {
  if (isAxisLocked(workspace, key)) throw new LockedFieldConflict([key]);
  const next = clone(workspace);
  next.composition.overrides[key] = String(value ?? '');
  next.updatedAt = new Date().toISOString();
  next.revision++;
  return next;
}

export function setLock(workspace, key, locked, group = false) {
  const next = clone(workspace);
  if (group) next.composition.groupLocks[key] = Boolean(locked);
  else next.composition.locks[key] = Boolean(locked);
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return next;
}

export function presetChanges(store, workspace, preset) {
  const changes = { selections: {}, project: {}, technical: {}, provenance: null };
  for (const [axis, id] of Object.entries(preset.parts || {})) {
    if (store.getItem(axis, id)) changes.selections[axis] = id;
  }
  for (const key of ['anchor', 'wardrobe', 'subject', 'subjectType', 'ratio']) {
    if (preset[key] !== undefined) {
      const dest = key === 'anchor' ? 'subjectAnchor' : key === 'wardrobe' ? 'wardrobeAnchor' : key === 'subject' ? 'subjectDescription' : key === 'ratio' ? 'aspectRatio' : 'subjectType';
      changes.project[dest] = clone(preset[key]);
    }
  }
  for (const key of ['photometry', 'spatial', 'materialPhysics', 'compositionMatrix', 'textRecon']) {
    if (preset[key] !== undefined) changes.technical[key] = clone(preset[key]);
  }
  changes.provenance = {
    presetId: preset.id, title: preset.title, source: preset.source || null,
    legacyCollectionId: preset.legacyCollectionId || null,
    collectionId: preset.collectionId || null,
    appliedAt: new Date().toISOString(), snapshot: clone(preset)
  };
  return changes;
}

export function applyPreset(store, workspace, presetOrId) {
  const preset = typeof presetOrId === 'string' ? store.getPreset(presetOrId) : presetOrId;
  assert(preset && preset.id, 'Preset not found or malformed.');
  const changes = presetChanges(store, workspace, preset);
  const conflicts = [];
  for (const [axis, id] of Object.entries(changes.selections)) {
    const group = Object.keys(AXIS_GROUPS).find(key => AXIS_GROUPS[key].includes(axis));
    if ((workspace.composition.locks[axis] || workspace.composition.groupLocks[group] || inheritedLock(workspace, axis, 'composition') || inheritedLock(workspace, group, 'composition')) && workspace.composition.selections[axis]?.recordId !== id) conflicts.push(axis);
  }
  const invariantLock = { subjectAnchor: 'subject', wardrobeAnchor: 'wardrobe', aspectRatio: 'ratio', subjectDescription: 'identity', subjectType: 'identity' };
  for (const key of Object.keys(changes.project)) {
    const lockKey = invariantLock[key];
    if (lockKey && (workspace.project.continuityLocks?.[lockKey] || inheritedLock(workspace, lockKey, 'project')) && workspace.project[key] !== changes.project[key]) conflicts.push(`project.${key}`);
  }
  if (conflicts.length) throw new LockedFieldConflict(conflicts);
  const next = clone(workspace);
  for (const [axis, recordId] of Object.entries(changes.selections)) next.composition.selections[axis] = { recordId };
  Object.assign(next.project, changes.project);
  Object.assign(next.composition.technical, changes.technical);
  next.provenance.activePreset = changes.provenance;
  next.updatedAt = new Date().toISOString();
  next.revision++;
  return next;
}

export function setProjectInvariant(workspace, key, value, locked = undefined) {
  const allowed = ['subjectAnchor', 'wardrobeAnchor', 'subjectDescription', 'subjectType', 'aspectRatio'];
  assert(allowed.includes(key), `Unsupported project invariant: ${key}`);
  const lockKey = ({ subjectAnchor: 'subject', wardrobeAnchor: 'wardrobe', aspectRatio: 'ratio', subjectDescription: 'identity', subjectType: 'identity' })[key];
  const effectiveLock = locked === undefined ? (workspace.project.continuityLocks?.[lockKey] || inheritedLock(workspace, lockKey, 'project')) : Boolean(locked) || inheritedLock(workspace, lockKey, 'project');
  if (effectiveLock && workspace.project[key] !== value) throw new LockedFieldConflict([`project.${key}`]);
  const next = clone(workspace);
  next.project[key] = value;
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return next;
}

export function validateWorkspace(workspace, store) {
  const errors = [];
  if (workspace?.schema !== '4ndr0prompts.workspace' || workspace.schemaVersion !== 1) errors.push('Unsupported workspace schema.');
  if (!workspace?.project?.id) errors.push('Project identity is missing.');
  if (!Array.isArray(workspace?.profiles)) errors.push('Profiles must be an array.');
  if (!workspace?.composition?.selections) errors.push('Composition selections are missing.');
  if (workspace?.composition?.selections) {
    for (const [axis, selection] of Object.entries(workspace.composition.selections)) {
      if (!store.getAllAxes().includes(axis)) errors.push(`Unknown composition axis: ${axis}`);
      else if (selection?.recordId && !store.getItem(axis, selection.recordId)) errors.push(`Unknown catalog reference: ${axis}/${selection.recordId}`);
    }
  }
  if (workspace?.profiles?.length) {
    try { resolveProfile(workspace.profiles, workspace.activeProfileId); }
    catch (error) { errors.push(error.message); }
  }
  return { valid: errors.length === 0, errors };
}
