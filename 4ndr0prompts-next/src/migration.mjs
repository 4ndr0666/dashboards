import { clone, isRecord, stableId } from './util.mjs';
import { createWorkspace, validateWorkspace } from './model.mjs';

export const LEGACY_LOCAL_KEYS = Object.freeze([
  '4ndr0prompts-studio-v5', 'cyanlens-studio-v4', 'cyanlens-vault-v2',
  '4ndr0prompts-orchestrator-v1', '4ndr0prompts-composer-v2', '4ndr0prompts-user-snippets-v1',
  'refract-session-v4', 'refraction-v3', 'hdl_forge_v1'
]);

const AXIS_ALIASES = Object.freeze({
  setting: ['setting', 'environment', 'scene'], lighting: ['lighting', 'light'], camera: ['camera', 'optics'],
  shotScale: ['shotScale', 'shot_scale', 'scale', 'framing'], composition: ['composition', 'layout'],
  direction: ['direction', 'pose', 'action'], material: ['material', 'wardrobe', 'textile'], palette: ['palette', 'color'],
  gear: ['gear', 'equipment'], finish: ['finish', 'grade', 'filmStock']
});

function parseMaybeJson(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!(trimmed.startsWith('{') || trimmed.startsWith('['))) return value;
  try { return JSON.parse(trimmed); } catch { return value; }
}

function pickFirst(record, keys) {
  for (const key of keys) if (Object.hasOwn(record || {}, key) && record[key] !== undefined) return record[key];
  return undefined;
}

function flattenLegacy(record) {
  if (!isRecord(record)) return {};
  const candidates = [record, record.workspace, record.state, record.ir, record.draft, record.recipe].filter(isRecord);
  return Object.assign({}, ...candidates);
}

function mapLegacyParts(store, parts) {
  const selections = {};
  const unmapped = {};
  if (!isRecord(parts)) return { selections, unmapped };
  for (const [axis, aliases] of Object.entries(AXIS_ALIASES)) {
    const value = pickFirst(parts, aliases);
    if (value === undefined) continue;
    const recordId = typeof value === 'string' ? value : value?.recordId || value?.id || null;
    if (recordId && store.getItem(axis, recordId)) selections[axis] = { recordId };
    else if (recordId) unmapped[axis] = clone(value);
  }
  for (const [key, value] of Object.entries(parts)) {
    if (!Object.values(AXIS_ALIASES).some(aliases => aliases.includes(key))) unmapped[key] = clone(value);
  }
  return { selections, unmapped };
}

export function migrateLegacyPayload(store, input, { sourceKey = 'manual-import', sourceFormat = 'auto' } = {}) {
  const raw = clone(parseMaybeJson(input));
  const base = createWorkspace(store);
  if (base.schema === raw?.schema && raw?.schemaVersion === base.schemaVersion) {
    const validation = validateWorkspace(raw, store);
    if (validation.valid) return { status: 'ALREADY_CURRENT', workspace: clone(raw), mapped: [], unmapped: {}, sourceKey };
  }
  const flat = flattenLegacy(raw);
  const mapped = [];
  const unmapped = {};
  const next = base;
  const project = flat.profile || flat.project || flat;
  const anchor = pickFirst(project, ['anchor', 'subjectAnchor', 'identityAnchor', 'referenceAnchor']);
  const wardrobe = pickFirst(project, ['wardrobe', 'wardrobeAnchor', 'outfit', 'outfitAnchor']);
  const ratio = pickFirst(project, ['ratio', 'aspectRatio', 'aspect_ratio']);
  const subject = pickFirst(project, ['subject', 'subjectDescription', 'subjectText']);
  const subjectType = pickFirst(project, ['subjectType', 'subject_type']);
  if (typeof anchor === 'string') { next.project.subjectAnchor = anchor; mapped.push('project.subjectAnchor'); }
  if (typeof wardrobe === 'string') { next.project.wardrobeAnchor = wardrobe; mapped.push('project.wardrobeAnchor'); }
  if (typeof ratio === 'string') { next.project.aspectRatio = ratio; mapped.push('project.aspectRatio'); }
  if (typeof subject === 'string') { next.project.subjectDescription = subject; mapped.push('project.subjectDescription'); }
  if (['person', 'product'].includes(subjectType)) { next.project.subjectType = subjectType; mapped.push('project.subjectType'); }

  const sourceParts = pickFirst(flat, ['parts', 'selections', 'axes', 'components', 'fields']);
  const partResult = mapLegacyParts(store, sourceParts);
  Object.assign(next.composition.selections, partResult.selections);
  Object.assign(unmapped, partResult.unmapped);
  if (Object.keys(partResult.selections).length) mapped.push('composition.selections');

  const overrides = pickFirst(flat, ['overrides', 'customOverrides', 'customText']);
  if (isRecord(overrides)) { next.composition.overrides = clone(overrides); mapped.push('composition.overrides'); }
  const locks = pickFirst(flat, ['locks', 'pinned', 'pins']);
  if (isRecord(locks)) { next.composition.locks = clone(locks); mapped.push('composition.locks'); }
  const modifierText = pickFirst(flat, ['modifierText', 'notes', 'productionNotes']);
  if (typeof modifierText === 'string') { next.composition.modifierText = modifierText; mapped.push('composition.modifierText'); }
  const technical = pickFirst(flat, ['technical', 'technicalSettings']);
  if (isRecord(technical)) { next.composition.technical = { ...next.composition.technical, ...clone(technical) }; mapped.push('composition.technical'); }
  for (const field of ['photometry', 'spatial', 'materialPhysics', 'compositionMatrix', 'textRecon']) {
    if (isRecord(flat[field])) { next.composition.technical[field] = clone(flat[field]); mapped.push(`composition.technical.${field}`); }
  }
  const refract = pickFirst(flat, ['refract', 'framework', 'creative']);
  if (isRecord(refract)) { next.composition.refract = { ...next.composition.refract, ...clone(refract) }; mapped.push('composition.refract'); }
  else if (sourceKey.toLowerCase().includes('refract') || flat.beats || flat.panels || flat.take) {
    next.composition.refract = { ...next.composition.refract, legacySession: clone(raw), legacyProfile: flat.profile || null, legacyBeats: clone(flat.beats || []), legacyPanels: clone(flat.panels || []), legacyTake: clone(flat.take || null) };
    mapped.push('composition.refract.legacySession');
  }
  const outputFormat = pickFirst(flat, ['outputFormat', 'format']);
  if (['natural', 'flow', 'hdl-json', 'hdl-text', 'refract', 'markdown', 'workspace-json'].includes(outputFormat)) { next.output.format = outputFormat; mapped.push('output.format'); }

  // User-managed collections and unknown fields are preserved as raw source rather than dropped.
  const saved = pickFirst(flat, ['savedRemixes', 'remixes', 'saved', 'vault', 'favorites', 'favourites']);
  if (saved !== undefined) { next.vault.legacySaved = clone(saved); mapped.push('vault.legacySaved'); }
  const queue = pickFirst(flat, ['queue', 'shotQueue', 'shots']);
  if (queue !== undefined) { next.production.legacyQueue = clone(queue); mapped.push('production.legacyQueue'); }
  const campaigns = pickFirst(flat, ['campaigns', 'stories', 'storyboards']);
  if (campaigns !== undefined) { next.production.legacyCampaigns = clone(campaigns); mapped.push('production.legacyCampaigns'); }

  const sourceType = sourceFormat !== 'auto' ? sourceFormat : raw?.format || raw?.schema || (sourceKey.includes('refract') ? 'REFRACT' : typeof raw === 'string' ? 'text-or-hdl' : 'legacy-object');
  const importRecord = {
    id: stableId('import'), sourceKey, sourceFormat: sourceType,
    importedAt: new Date().toISOString(), mappedPaths: mapped,
    unmappedPaths: Object.keys(unmapped), rawPayload: raw,
    unmappedPayload: clone(unmapped), reversible: true
  };
  next.provenance.imports.push(importRecord);
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return { status: 'MIGRATED_WITH_PROVENANCE', workspace: next, mapped, unmapped, importRecord, sourceKey };
}

export function detectLegacyFormat(value, sourceKey = '') {
  const parsed = parseMaybeJson(value);
  if (isRecord(parsed) && parsed.schema === '4ndr0prompts.workspace') return 'workspace-v1';
  if (sourceKey.includes('refract') || parsed?.profile && (parsed?.beats || parsed?.panels)) return 'refract-session';
  if (sourceKey.includes('cyanlens-vault') || parsed?.savedRemixes || parsed?.remixes) return 'cyanlens-vault';
  if (sourceKey.includes('cyanlens-studio') || parsed?.parts || parsed?.draft) return 'cyanlens-studio';
  if (sourceKey.includes('hdl') || (typeof parsed === 'string' && parsed.includes('!INIT_'))) return 'hdl-legacy';
  if (isRecord(parsed)) return 'json-workspace-or-legacy';
  return 'unknown';
}
