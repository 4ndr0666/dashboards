import { assert, clone, fnv1a, stableId, stableStringify } from './util.mjs';

export function createCampaign(workspace, { title = 'Untitled Campaign', arc = 'confidence', notes = '' } = {}) {
  const next = clone(workspace);
  const campaign = {
    id: stableId('campaign'), title: String(title).trim() || 'Untitled Campaign', arc,
    notes, shotIds: [], compositeIds: [], status: 'draft', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  next.production.campaigns.push(campaign);
  next.revision++;
  next.updatedAt = campaign.updatedAt;
  return { workspace: next, campaign };
}

export function createShot(workspace, { campaignId = null, title, prompt = '', notes = '', duration = null } = {}) {
  if (campaignId) assert(workspace.production.campaigns.some(c => c.id === campaignId), `Unknown campaign ${campaignId}.`);
  const shot = {
    id: stableId('shot'), title: title || `Shot ${workspace.production.shotQueue.length + 1}`,
    prompt, notes, duration, status: 'draft', order: workspace.production.shotQueue.length,
    campaignId, compositionSnapshot: null, frozenAt: null, snapshotHash: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  const next = clone(workspace);
  next.production.shotQueue.push(shot);
  if (campaignId) {
    const campaign = next.production.campaigns.find(c => c.id === campaignId);
    campaign.shotIds.push(shot.id);
    campaign.updatedAt = new Date().toISOString();
  }
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return { workspace: next, shot };
}

export function editShot(workspace, shotId, patch) {
  const next = clone(workspace);
  const shot = next.production.shotQueue.find(item => item.id === shotId);
  assert(shot, `Unknown shot ${shotId}.`);
  assert(shot.status !== 'frozen', 'Frozen shot snapshots are immutable. Duplicate or restore this shot to make changes.');
  const allowed = ['title', 'prompt', 'notes', 'duration', 'order'];
  for (const key of Object.keys(patch)) assert(allowed.includes(key), `Unsupported shot field: ${key}`);
  Object.assign(shot, clone(patch), { updatedAt: new Date().toISOString() });
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return next;
}

export function reorderShot(workspace, shotId, newIndex) {
  const next = clone(workspace);
  const index = next.production.shotQueue.findIndex(item => item.id === shotId);
  assert(index >= 0, `Unknown shot ${shotId}.`);
  const [shot] = next.production.shotQueue.splice(index, 1);
  const target = Math.max(0, Math.min(next.production.shotQueue.length, Number(newIndex) || 0));
  next.production.shotQueue.splice(target, 0, shot);
  next.production.shotQueue.forEach((item, i) => { item.order = i; });
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return next;
}

export function freezeShot(workspace, shotId, compiledPrompt) {
  const next = clone(workspace);
  const shot = next.production.shotQueue.find(item => item.id === shotId);
  assert(shot, `Unknown shot ${shotId}.`);
  if (shot.status === 'frozen') return { workspace: next, shot };
  const snapshot = {
    project: clone(next.project), profileId: next.activeProfileId,
    composition: clone(next.composition), prompt: String(compiledPrompt ?? shot.prompt ?? ''),
    format: next.output.format
  };
  shot.compositionSnapshot = snapshot;
  shot.snapshotHash = fnv1a(stableStringify(snapshot));
  shot.prompt = snapshot.prompt;
  shot.status = 'frozen';
  shot.frozenAt = new Date().toISOString();
  shot.updatedAt = shot.frozenAt;
  next.revision++;
  next.updatedAt = shot.frozenAt;
  return { workspace: next, shot };
}

export function thawToDraft(workspace, shotId) {
  const next = clone(workspace);
  const shot = next.production.shotQueue.find(item => item.id === shotId);
  assert(shot?.status === 'frozen', 'Only a frozen shot can be duplicated into a new editable draft.');
  const duplicate = {
    ...clone(shot), id: stableId('shot'), title: `${shot.title} — revision`, status: 'draft', order: next.production.shotQueue.length,
    frozenAt: null, snapshotHash: null, compositionSnapshot: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  next.production.shotQueue.push(duplicate);
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return { workspace: next, shot: duplicate };
}

export function restoreFrozenShot(workspace, shotId) {
  const shot = workspace.production.shotQueue.find(item => item.id === shotId);
  assert(shot?.status === 'frozen' && shot.compositionSnapshot, 'Shot does not have a frozen snapshot.');
  const next = clone(workspace);
  next.project = clone(shot.compositionSnapshot.project);
  next.activeProfileId = shot.compositionSnapshot.profileId;
  next.composition = clone(shot.compositionSnapshot.composition);
  next.output.format = shot.compositionSnapshot.format;
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return next;
}

export function removeShot(workspace, shotId) {
  const next = clone(workspace);
  const target = next.production.shotQueue.find(item => item.id === shotId);
  assert(target, `Unknown shot ${shotId}.`);
  assert(target.status !== 'frozen', 'Frozen shots cannot be removed. Archive them explicitly instead.');
  next.production.shotQueue = next.production.shotQueue.filter(item => item.id !== shotId);
  for (const campaign of next.production.campaigns) campaign.shotIds = campaign.shotIds.filter(id => id !== shotId);
  next.production.shotQueue.forEach((item, i) => { item.order = i; });
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return next;
}

export function createComposite(workspace, store, { layout = 'single', title = 'Untitled Composite', panels = [] } = {}) {
  const shape = store.refract.layouts?.[layout];
  assert(shape, `Unknown composite layout: ${layout}`);
  const panelCount = Number(shape[0]);
  const columns = Math.max(1, Number(shape[1]) || 1);
  const rows = Math.ceil(panelCount / columns);
  const requested = panels.length ? clone(panels) : Array.from({ length: panelCount }, (_, i) => ({
    id: stableId('panel'), title: `Panel ${i + 1}`, view: '', instruction: '', prompt: '', camera: '', notes: ''
  }));
  assert(requested.length === panelCount, `${layout} requires ${panelCount} panels, received ${requested.length}.`);
  const composite = {
    id: stableId('composite'), title, layout, layoutLabel: layout.toUpperCase(), rows, columns,
    panels: requested.map((panel, index) => ({ id: panel.id || stableId('panel'), title: panel.title || `Panel ${index + 1}`, view: panel.view || '', instruction: panel.instruction || '', prompt: panel.prompt || '', camera: panel.camera || '', notes: panel.notes || '' })),
    status: 'draft', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  const next = clone(workspace);
  next.production.composites.push(composite);
  next.production.activeCompositeId = composite.id;
  next.revision++;
  next.updatedAt = new Date().toISOString();
  return { workspace: next, composite };
}

export function editCompositePanel(workspace, compositeId, panelId, patch) {
  const next = clone(workspace);
  const composite = next.production.composites.find(item => item.id === compositeId);
  assert(composite, `Unknown composite ${compositeId}.`);
  assert(composite.status !== 'frozen', 'Frozen composite snapshot is immutable.');
  const panel = composite.panels.find(item => item.id === panelId);
  assert(panel, `Unknown panel ${panelId}.`);
  const allowed = ['title', 'view', 'instruction', 'prompt', 'camera', 'notes'];
  for (const key of Object.keys(patch)) assert(allowed.includes(key), `Unsupported panel property ${key}.`);
  Object.assign(panel, clone(patch));
  composite.updatedAt = new Date().toISOString();
  next.updatedAt = composite.updatedAt;
  next.revision++;
  return next;
}

export function freezeComposite(workspace, compositeId) {
  const next = clone(workspace);
  const composite = next.production.composites.find(item => item.id === compositeId);
  assert(composite, `Unknown composite ${compositeId}.`);
  if (composite.status === 'frozen') return next;
  composite.snapshot = { layout: composite.layout, panels: clone(composite.panels) };
  composite.snapshotHash = fnv1a(stableStringify(composite.snapshot));
  composite.status = 'frozen';
  composite.frozenAt = new Date().toISOString();
  composite.updatedAt = composite.frozenAt;
  next.revision++;
  next.updatedAt = composite.frozenAt;
  return next;
}

export function validateProduction(workspace, store) {
  const errors = [];
  const shotIds = new Set();
  for (const shot of workspace.production.shotQueue) {
    if (shotIds.has(shot.id)) errors.push(`Duplicate shot ID ${shot.id}.`);
    shotIds.add(shot.id);
    if (shot.status === 'frozen' && (!shot.compositionSnapshot || !shot.snapshotHash)) errors.push(`Frozen shot ${shot.id} is missing its snapshot.`);
  }
  for (const composite of workspace.production.composites) {
    if (!store.refract.layouts?.[composite.layout]) errors.push(`Composite ${composite.id} uses unknown layout ${composite.layout}.`);
    else if (composite.panels.length !== store.refract.layouts[composite.layout][0]) errors.push(`Composite ${composite.id} has an incorrect panel count.`);
    if (composite.status === 'frozen' && (!composite.snapshot || !composite.snapshotHash)) errors.push(`Frozen composite ${composite.id} is missing its snapshot.`);
  }
  return { valid: errors.length === 0, errors };
}
