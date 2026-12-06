import { CanonicalStore, loadCanonicalStore, AXIS_GROUPS } from './store.mjs';
import { createWorkspace, effectiveWorkspace, setSelection, setOverride, setProjectInvariant, setLock, applyPreset, createChildProfile, switchProfile, resolveProfile, effectiveConfiguration, inheritedLock, isAxisLocked, validateWorkspace } from './model.mjs';
import { PromptCompiler, assertHdlV8, parseHdlText, parseHdlAst, pruneHdlDocument, formatHdlJson, cursorAtHdlAst } from './hdl.mjs';
import { VariationEngine, HistoryStack } from './variation.mjs';
import { createCampaign, createShot, editShot, reorderShot, freezeShot, thawToDraft, restoreFrozenShot, createComposite, editCompositePanel, freezeComposite, validateProduction } from './production.mjs';
import { PersistenceAdapter, exportWorkspacePackage, importWorkspacePackage, scanLegacyBrowserStorage } from './persistence.mjs';
import { migrateLegacyPayload } from './migration.mjs';
import { clone, deepMerge, escapeHtml, compactError, stableStringify, fnv1a } from './util.mjs';
import { mergeWorkspaceSnapshot, hasUnionMergeChanges, compareLamport, nextLamport } from './sync.mjs';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const GROUP_LABELS = { environment: 'Environment & staging', optics: 'Optics & framing', illumination: 'Illumination & palette', surface: 'Surface & equipment' };
const AXIS_LABELS = { setting: 'Setting / environment', direction: 'Action / direction', camera: 'Camera system', shotScale: 'Shot scale', composition: 'Composition', lighting: 'Lighting', palette: 'Palette', material: 'Material', gear: 'Production gear', finish: 'Finish / grade' };

let store, compiler, variation, workspace, persistence, history, pendingCandidateSet = null, selectedRecord = null, saveTimer = null;
let persistenceBackend = 'uninitialized';
let legacyStorage = [];
let variationWorker = null, variationWorkerReady = null, variationRequestId = 0;
const variationPending = new Map();
let syncChannel = null, lastPersistedRevision = null;
let lamportClock = Date.now();
let activeEditSnapshot = null;
let activeEditLabel = 'Edit';

function showMessage(title, message, kicker = 'SYSTEM MESSAGE') {
  $('#dialog-kicker').textContent = kicker;
  $('#dialog-title').textContent = title;
  $('#dialog-message').textContent = message;
  const dialog = $('#message-dialog');
  if (typeof dialog.showModal === 'function') dialog.showModal(); else window.alert(`${title}\n\n${message}`);
}
function announce(message) { $('#live-region').textContent = message; }
function markStatus(message, status = 'ok') {
  const node = $('#storage-status');
  node.textContent = message.toUpperCase();
  node.style.color = status === 'error' ? 'var(--threeglass-danger)' : status === 'warn' ? 'var(--threeglass-warning)' : 'var(--threeglass-success)';
}
function activeView(view) {
  if (!$('#view-' + view)) return;
  $$('.view').forEach(section => section.classList.toggle('active', section.id === `view-${view}`));
  $$('.nav-button').forEach(button => {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  });
  workspace.ui.activeView = view;
  renderView(view);
}
function commit(next, label = 'Edit') {
  const valid = validateWorkspace(next, store);
  if (!valid.valid) throw new Error(`Workspace invariant failed: ${valid.errors.join('; ')}`);
  history.checkpoint(workspace, label);
  workspace = next;
  renderAll();
  scheduleSave();
}
function commitWithoutHistory(next, label = 'Edit') {
  const valid = validateWorkspace(next, store);
  if (!valid.valid) throw new Error(`Workspace invariant failed: ${valid.errors.join('; ')}`);
  workspace = next;
  renderAll();
  scheduleSave();
  announce(label);
}
function initializeVariationWorker() {
  if (typeof Worker === 'undefined') return;
  try {
    variationWorker = new Worker(new URL('./variation-worker.mjs', import.meta.url), { type: 'module', name: '4ndr0prompts-variation' });
    variationWorkerReady = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Variation worker initialization timed out.')), 10000);
      variationWorker.addEventListener('message', event => {
        const message = event.data || {};
        if (message.type === 'ready') { clearTimeout(timeout); resolve(true); return; }
        if (message.type === 'result') { const pending = variationPending.get(message.id); if (pending) { variationPending.delete(message.id); pending.resolve(message.result); } return; }
        if (message.type === 'worker-error') { const pending = variationPending.get(message.id); if (pending) { variationPending.delete(message.id); pending.reject(new Error(message.error)); } else if (message.id === undefined) reject(new Error(message.error)); }
      });
      variationWorker.addEventListener('error', event => {
        clearTimeout(timeout);
        reject(new Error(event.message || 'Variation worker failed.'));
        for (const pending of variationPending.values()) pending.reject(new Error(event.message || 'Variation worker failed.'));
        variationPending.clear();
        variationWorker?.terminate(); variationWorker = null;
      });
    });
    variationWorker.postMessage({ type: 'initialize', bundle: store.bundle });
  } catch (error) {
    variationWorker = null; variationWorkerReady = Promise.reject(error); variationWorkerReady.catch(() => {});
  }
}

async function generateVariationsInWorker(options) {
  if (!variationWorker || !variationWorkerReady) return variation.generate(effectiveWorkspace(workspace), options);
  try {
    await variationWorkerReady;
    const id = ++variationRequestId;
    const result = await new Promise((resolve, reject) => {
      variationPending.set(id, { resolve, reject });
      variationWorker.postMessage({ type: 'generate', id, workspace:effectiveWorkspace(workspace), options });
    });
    return result;
  } catch (error) {
    console.warn('Variation worker unavailable; falling back to local deterministic execution:', error);
    variationWorker?.terminate(); variationWorker = null;
    return variation.generate(effectiveWorkspace(workspace), options);
  }
}

function initializeLocalSync() {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    syncChannel = new BroadcastChannel('4ndr0prompts.workspace.sync.v1');
    syncChannel.addEventListener('message', async event => {
      const message = event.data || {};
      if (message.type !== 'workspace-saved' || message.workspaceId !== workspace.id || message.source === tabInstanceId) return;
      const incomingStamp = { clock:Number(message.clock) || 0, actor:String(message.source || '') };
      const localStamp = { clock:lamportClock, actor:tabInstanceId };
      if (compareLamport(incomingStamp, localStamp) <= 0) return;
      lamportClock = nextLamport(lamportClock, incomingStamp.clock);
      try {
        if (lastPersistedRevision !== workspace.revision || activeEditSnapshot) {
          markStatus('SYNC CONFLICT · LOCAL EDITS PRESERVED', 'warn');
          announce('Another tab saved a newer workspace. Local edits were preserved; export or reload deliberately to reconcile.');
          return;
        }
        const loaded = await persistence.load(workspace.id);
        const remote = loaded.workspace;
        if (!remote || Number(remote.revision) < Number(message.revision)) return;
        const validation = validateWorkspace(remote, store);
        if (!validation.valid) { markStatus('REMOTE WORKSPACE REJECTED', 'error'); return; }
        const unionChanged = hasUnionMergeChanges(workspace, remote);
        const merged = unionChanged ? mergeWorkspaceSnapshot(workspace, remote) : clone(remote);
        const mergedValidation = validateWorkspace(merged, store);
        if (!mergedValidation.valid) { markStatus('SYNC MERGE REJECTED', 'error'); return; }
        workspace = merged;
        history.clear();
        if (unionChanged) {
          const saved = await persistence.save(workspace);
          persistenceBackend = saved.backend;
        }
        lastPersistedRevision = workspace.revision;
        renderAll();
        if (unionChanged) {
          lamportClock = nextLamport(lamportClock, incomingStamp.clock);
          syncChannel?.postMessage({ type:'workspace-saved', workspaceId:workspace.id, revision:workspace.revision, updatedAt:workspace.updatedAt, source:tabInstanceId, clock:lamportClock });
        }
        markStatus(unionChanged ? 'SYNCHRONIZED · SETS MERGED' : 'SYNCHRONIZED · REMOTE SNAPSHOT');
        announce(unionChanged ? 'A newer workspace snapshot was applied. Saved artifacts and favorites were union-merged.' : 'A newer last-writer-wins workspace snapshot was synchronized.');
      } catch (error) { markStatus(`SYNC FAILED · ${error.message}`, 'warn'); }
    });
  } catch (error) { console.warn('BroadcastChannel unavailable:', error); syncChannel = null; }
}

const tabInstanceId = `tab_${Math.random().toString(36).slice(2)}`;

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const result = await persistence.save(workspace);
      persistenceBackend = result.backend;
      lastPersistedRevision = workspace.revision;
      lamportClock = nextLamport(lamportClock);
      syncChannel?.postMessage({ type:'workspace-saved', workspaceId:workspace.id, revision:workspace.revision, updatedAt:workspace.updatedAt, source:tabInstanceId, clock:lamportClock });
      markStatus(`SAVED · ${result.backend}`);
    } catch (error) { markStatus('SAVE FAILED', 'error'); console.error(error); }
  }, 350);
}
function compileOutput() {
  const format = effectiveConfiguration(workspace).output.format || workspace.output.format;
  $('#output-format').value = format;
  try {
    const result = compiler.compile(workspace, format);
    $('#compiled-output').textContent = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
    $('#output-status').textContent = format === 'hdl-json' || format === 'hdl-text' ? 'CANONICAL HDL V8 · VALIDATED' : 'COMPILED FROM WORKSPACE IR';
    $('#output-status').className = '';
    $('#output-length').textContent = `${$('#compiled-output').textContent.length.toLocaleString()} characters`;
  } catch (error) {
    $('#compiled-output').textContent = `Compilation failed\n${compactError(error)}`;
    $('#output-status').textContent = 'COMPILATION DEFECT';
    $('#output-status').className = 'status-error';
    $('#output-length').textContent = '0 characters';
  }
}
function patchActiveProfile(next, scope, patch) {
  const profile = next.profiles.find(item => item.id === next.activeProfileId);
  if (!profile) throw new Error('Active profile no longer exists.');
  profile.overrides = profile.overrides || {};
  profile.overrides[scope] = deepMerge(profile.overrides[scope] || {}, patch);
  profile.metadata = { ...(profile.metadata || {}), updatedAt:new Date().toISOString() };
}
function effectiveProject() { return effectiveConfiguration(workspace).project; }
function effectiveComposition() { return effectiveConfiguration(workspace).composition; }
function persistEffectiveProject(next, project) { patchActiveProfile(next, 'project', project); }
function persistEffectiveComposition(next, composition) { patchActiveProfile(next, 'composition', composition); }

function renderProject() {
  const activeProject = effectiveProject();
  const fields = { 'project-name': 'name', 'subject-anchor': 'subjectAnchor', 'subject-description': 'subjectDescription', 'subject-type': 'subjectType', 'aspect-ratio': 'aspectRatio', 'wardrobe-anchor': 'wardrobeAnchor' };
  for (const [id, key] of Object.entries(fields)) {
    const input = $('#' + id);
    if (input && input.value !== String(activeProject[key] ?? '')) input.value = activeProject[key] ?? '';
  }
  $$('[data-invariant-lock]').forEach(input => { input.checked = Boolean(activeProject.continuityLocks[input.dataset.invariantLock]); input.disabled = inheritedLock(workspace, input.dataset.invariantLock, 'project'); });
  const projectLockFor = { 'subject-anchor':'subject', 'subject-description':'identity', 'subject-type':'identity', 'aspect-ratio':'ratio', 'wardrobe-anchor':'wardrobe' };
  for (const [id, lockKey] of Object.entries(projectLockFor)) { const input = $('#' + id); if (input) input.disabled = Boolean(effectiveConfiguration(workspace).project.continuityLocks?.[lockKey]); }
  $('#rail-project-name').textContent = activeProject.name;
  $('#rail-profile-name').textContent = store ? (workspace.profiles.find(p => p.id === workspace.activeProfileId)?.name || 'Unknown profile') : '';
  $('#revision-value').textContent = String(workspace.revision).padStart(3, '0');
  const select = $('#profile-select');
  select.innerHTML = workspace.profiles.map(profile => `<option value="${escapeHtml(profile.id)}">${escapeHtml(profile.name)}</option>`).join('');
  select.value = workspace.activeProfileId;
  const profile = workspace.profiles.find(p => p.id === workspace.activeProfileId);
  const editor = $('#profile-overrides');
  if (editor && document.activeElement !== editor) editor.value = JSON.stringify({ ...(profile?.overrides || {}), locks:profile?.locks || {} }, null, 2);
}
function renderComposition() {
  const root = $('#composition-groups');
  const activeComposition = effectiveComposition();
  root.innerHTML = Object.entries(AXIS_GROUPS).map(([group, axes]) => {
    const selected = axes.filter(axis => activeComposition.selections[axis]?.recordId).length;
    return `<details class="domain-group" ${selected ? 'open' : ''}><summary><span>${escapeHtml(GROUP_LABELS[group])}</span><span class="domain-count">${selected}/${axes.length} ACTIVE</span></summary><div class="domain-content"><label class="checkline"><input type="checkbox" data-group-lock="${group}" ${activeComposition.groupLocks[group] ? 'checked' : ''} ${inheritedLock(workspace, group, 'composition') ? 'disabled' : ''}> Lock entire group</label>${axes.map(axis => {
      const rows = store.getCatalog(axis);
      const currentId = activeComposition.selections[axis]?.recordId || '';
      const value = store.getItem(axis, currentId);
      const locked = isAxisLocked(workspace, axis);
      return `<div class="field"><label for="axis-${axis}">${escapeHtml(AXIS_LABELS[axis])} ${locked ? '· LOCKED' : ''}</label><select id="axis-${axis}" data-select-axis="${axis}" ${locked ? 'disabled' : ''}><option value="">— Not selected —</option>${rows.map(item => `<option value="${escapeHtml(item.id)}" ${item.id === currentId ? 'selected' : ''}>${escapeHtml(item.label || item.name || item.id)}</option>`).join('')}</select><label class="checkline"><input type="checkbox" data-axis-lock="${axis}" ${activeComposition.locks[axis] ? 'checked' : ''} ${inheritedLock(workspace, axis, 'composition') ? 'disabled' : ''}> Pin this component</label><textarea data-axis-override="${axis}" rows="2" ${locked ? 'disabled' : ''} placeholder="Optional project-specific override">${escapeHtml(activeComposition.overrides[axis] || '')}</textarea>${value ? `<small class="muted-line">${escapeHtml(value.family || value.category || axis)} · ${escapeHtml(value.id)}</small>` : ''}</div>`;
    }).join('')}</div></details>`;
  }).join('');
  $('#modifier-text').value = activeComposition.modifierText || '';
  const technicalEditor = $('#technical-json');
  if (technicalEditor && document.activeElement !== technicalEditor) technicalEditor.value = JSON.stringify(activeComposition.technical, null, 2);
}
function renderProfiles() { renderProject(); }
function renderView(view) {
  if (view === 'compose') { renderProject(); renderComposition(); compileOutput(); }
  if (view === 'discover') renderLibrary();
  if (view === 'variation') renderVariationLocks();
  if (view === 'production') renderProduction();
  if (view === 'vault') renderVault();
}
function renderAll() {
  renderProject(); renderComposition(); compileOutput();
  $('#undo-button').disabled = !history.canUndo;
  $('#redo-button').disabled = !history.canRedo;
  $('#queue-count').textContent = `${workspace.production.shotQueue.length} SHOTS`;
  renderView(workspace.ui.activeView || 'compose');
}
function renderLibrary() {
  const query = $('#library-search').value.trim();
  const kind = $('#library-kind').value;
  const results = store.search(query, { limit: 120, kinds: kind === 'all' ? undefined : [kind] });
  $('#library-count').textContent = store.searchCorpus.length.toLocaleString();
  $('#library-results').innerHTML = results.length ? results.map((entry, index) => `<button class="library-row ${selectedRecord?.id === entry.id && selectedRecord?.kind === entry.kind ? 'selected' : ''}" data-inspect-index="${index}"><span><strong>${escapeHtml(entry.label)}</strong><small>${escapeHtml(entry.kind)}${entry.axis ? ` · ${escapeHtml(entry.axis)}` : ''} · ${escapeHtml(entry.id || '')}</small></span><span class="record-kind">${entry.kind === 'preset' ? 'APPLY' : 'INSPECT'}</span></button>`).join('') : '<div class="empty-state">No matching canonical resources.</div>';
  $('#library-results').dataset.entries = JSON.stringify(results.map(entry => ({ kind: entry.kind, id: entry.id, axis: entry.axis })));
  if (!selectedRecord) { $('#inspect-title').textContent = 'Select a resource'; $('#inspect-detail').textContent = 'Metadata, relationships, provenance and composition actions appear here.'; }
}
function inspectEntry(entry) {
  selectedRecord = entry;
  $('#inspect-title').textContent = entry.label || entry.id;
  const record = entry.record;
  const detail = {
    kind: entry.kind, id: entry.id, axis: entry.axis || null, source: entry.source || null,
    record
  };
  $('#inspect-detail').textContent = JSON.stringify(detail, null, 2);
  const actions = [];
  if (entry.kind === 'preset') actions.push(`<button class="primary-button" data-action="apply-preset" data-preset-id="${escapeHtml(entry.id)}">APPLY PRESET</button>`);
  if (entry.kind === 'catalog') actions.push(`<button class="secondary-button" data-action="select-record" data-record-axis="${escapeHtml(entry.axis)}" data-record-id="${escapeHtml(entry.id)}">USE IN COMPOSITION</button>`);
  if (entry.kind === 'snippet') actions.push(`<button class="secondary-button" data-action="append-snippet" data-snippet-id="${escapeHtml(entry.id)}">ADD AS NOTE</button>`);
  if (['preset','catalog','refract-recipe'].includes(entry.kind)) { const fav = workspace.vault.favorites.some(x => x.kind === entry.kind && x.id === entry.id); actions.push(`<button class="secondary-button" data-action="toggle-favorite" data-favorite-kind="${escapeHtml(entry.kind)}" data-favorite-id="${escapeHtml(entry.id)}">${fav ? 'REMOVE FAVORITE' : 'ADD FAVORITE'}</button>`); }
  const old = $('#inspect-detail').nextElementSibling;
  if (old?.classList.contains('inspect-actions')) old.remove();
  if (actions.length) $('#inspect-detail').insertAdjacentHTML('afterend', `<div class="inspect-actions">${actions.join('')}</div>`);
}
function renderVariationLocks() {
  const composition = effectiveComposition();
  $('#variation-locks').innerHTML = Object.entries(AXIS_GROUPS).map(([group]) => `<label class="lock-option"><input type="checkbox" data-variation-group-lock="${group}" ${Boolean(composition.groupLocks[group]) ? 'checked' : ''} ${inheritedLock(workspace, group, 'composition') ? 'disabled' : ''}>${escapeHtml(GROUP_LABELS[group])}</label>`).join('') + store.getAllAxes().map(axis => `<label class="lock-option"><input type="checkbox" data-variation-lock="${axis}" ${Boolean(composition.locks[axis]) ? 'checked' : ''} ${inheritedLock(workspace, axis, 'composition') ? 'disabled' : ''}>${escapeHtml(AXIS_LABELS[axis] || axis)}</label>`).join('');
}

function renderCandidates(result) {
  pendingCandidateSet = result;
  $('#candidate-state').textContent = result.status;
  $('#candidate-list').innerHTML = result.candidates.length ? result.candidates.map((candidate, index) => {
    const chosen = candidate.changedAxes.map(axis => `${axis}: ${candidate.parts[axis] || '∅'}`).join('\n');
    return `<article class="candidate-card"><div class="panel-heading"><h4>CANDIDATE ${String(index + 1).padStart(2, '0')}</h4><span class="micro-state">${Math.round(candidate.score * 100)}% VARIATION</span></div><p>${escapeHtml(candidate.explanation)} · seed ${escapeHtml(candidate.seed)}</p><pre>${escapeHtml(chosen || 'No changed domains; locked workspace returned.')}</pre><div class="row-actions"><button class="primary-button" data-action="apply-candidate" data-candidate-index="${index}" ${candidate.changedAxes.length ? '' : 'disabled'}>APPLY TO WORKSPACE</button><button class="secondary-button" data-action="compare-candidate" data-candidate-index="${index}">INSPECT OUTPUT</button></div></article>`;
  }).join('') : `<div class="empty-state">${escapeHtml(result.diagnostics.join('\n') || 'No compatible candidate could be generated.')}</div>`;
}
function parseAxisRecordLines(text, label) {
  const result = {};
  for (const [index, line] of String(text || '').split(/\r?\n/).entries()) {
    const value = line.trim();
    if (!value) continue;
    const separator = value.indexOf(':');
    if (separator <= 0 || separator === value.length - 1) throw new Error(`${label}, line ${index + 1}: expected axis:record-id.`);
    const axis = value.slice(0, separator).trim();
    const id = value.slice(separator + 1).trim();
    if (!store.getAllAxes().includes(axis)) throw new Error(`${label}, line ${index + 1}: unknown axis ${axis}.`);
    (result[axis] ||= []).push(id);
  }
  return result;
}
function parseJsonControl(selector, fallback, label) {
  const raw = $(selector).value.trim();
  if (!raw) return fallback;
  let value;
  try { value = JSON.parse(raw); } catch (error) { throw new Error(`${label} JSON is invalid: ${error.message}`); }
  if (value === null || typeof value !== 'object') throw new Error(`${label} must be an object or array.`);
  return value;
}
function variationOptions() {
  const scope = $('#variation-scope').value;
  const axes = scope === 'all' ? 'all' : scope;
  const count = Number($('#variation-count').value);
  if (!Number.isInteger(count) || count < 1 || count > 50) throw new Error('Candidate count must be an integer from 1 to 50.');
  const include = parseAxisRecordLines($('#variation-include').value, 'Required record IDs');
  const exclude = parseAxisRecordLines($('#variation-exclude').value, 'Excluded record IDs');
  const weights = parseJsonControl('#variation-weights', {}, 'Weights');
  const constraints = parseJsonControl('#variation-constraints', [], 'Compatibility rules');
  if (!Array.isArray(constraints)) throw new Error('Compatibility rules must be a JSON array.');
  return { count, seed: $('#variation-seed').value, axes, include, exclude, weights, constraints };
}
function renderProduction() {
  $('#campaign-list').innerHTML = workspace.production.campaigns.length ? workspace.production.campaigns.map(campaign => `<article class="stack-item"><h4>${escapeHtml(campaign.title)}</h4><p>${escapeHtml(campaign.arc)} · ${campaign.shotIds.length} shots</p><div class="muted-line">${escapeHtml(campaign.notes || 'No production notes')}</div></article>`).join('') : '<div class="empty-state">No campaigns created.</div>';
  $('#shot-queue').innerHTML = workspace.production.shotQueue.length ? workspace.production.shotQueue.map(shot => `<article class="stack-item"><div class="panel-heading"><h4>${escapeHtml(shot.title)}</h4><span class="micro-state">${shot.status.toUpperCase()}</span></div><textarea data-shot-prompt="${escapeHtml(shot.id)}" ${shot.status === 'frozen' ? 'disabled' : ''} rows="3" aria-label="Shot prompt">${escapeHtml(shot.prompt)}</textarea><div class="muted-line">${escapeHtml(shot.notes || 'No notes')} · order ${shot.order + 1}</div><div class="row-actions">${shot.status === 'draft' ? `<button class="secondary-button" data-action="freeze-shot" data-shot-id="${escapeHtml(shot.id)}">FREEZE</button><button class="secondary-button" data-action="move-shot-up" data-shot-id="${escapeHtml(shot.id)}">MOVE UP</button><button class="secondary-button" data-action="remove-shot" data-shot-id="${escapeHtml(shot.id)}">REMOVE</button>` : `<button class="secondary-button" data-action="restore-shot" data-shot-id="${escapeHtml(shot.id)}">RESTORE SNAPSHOT</button><button class="secondary-button" data-action="duplicate-shot" data-shot-id="${escapeHtml(shot.id)}">DUPLICATE DRAFT</button>`}</div></article>`).join('') : '<div class="empty-state">Your shot queue is empty. Add a shot to begin a production sequence.</div>';
  $('#composite-list').innerHTML = workspace.production.composites.length ? workspace.production.composites.map(composite => `<article class="composite-card"><div class="panel-heading"><h4>${escapeHtml(composite.title)} · ${escapeHtml(composite.layout)}</h4><span class="micro-state">${composite.status.toUpperCase()}</span></div><div class="muted-line">${composite.rows} rows × ${composite.columns} columns · ${composite.panels.length} panels</div><div class="panel-grid">${composite.panels.map((panel, index) => `<div class="panel-edit"><label for="panel-${escapeHtml(panel.id)}">PANEL ${index + 1} / ${escapeHtml(panel.title)}</label><textarea id="panel-${escapeHtml(panel.id)}" data-panel-instruction="${escapeHtml(composite.id)}:${escapeHtml(panel.id)}" rows="2" ${composite.status === 'frozen' ? 'disabled' : ''}>${escapeHtml(panel.instruction || panel.prompt)}</textarea></div>`).join('')}</div><div class="row-actions">${composite.status === 'draft' ? `<button class="secondary-button" data-action="freeze-composite" data-composite-id="${escapeHtml(composite.id)}">FREEZE LAYOUT</button>` : ''}<button class="secondary-button" data-action="set-active-composite" data-composite-id="${escapeHtml(composite.id)}">USE IN OUTPUT</button></div></article>`).join('') : '<div class="empty-state">No composite layouts. Create a single frame, diptych, triptych, quad, six-panel or nine-panel composition.</div>';
  $('#queue-count').textContent = `${workspace.production.shotQueue.length} SHOTS`;
}
function renderVault() {
  $('#saved-list').innerHTML = workspace.vault.savedCompositions.length ? workspace.vault.savedCompositions.map(item => `<article class="stack-item"><h4>${escapeHtml(item.name)}</h4><p>${new Date(item.savedAt).toLocaleString()}</p><div class="row-actions"><button class="secondary-button" data-action="load-saved" data-saved-id="${escapeHtml(item.id)}">LOAD</button><button class="secondary-button" data-action="delete-saved" data-saved-id="${escapeHtml(item.id)}">DELETE</button></div></article>`).join('') : '<div class="empty-state">No saved compositions yet.</div>';
  const stats = store.stats();
  $('#data-stats').innerHTML = [['Catalog records', stats.catalogs], ['Presets', stats.presets], ['Modifiers', stats.modifiers], ['Snippets', stats.snippets], ['Prompt tags', stats.tags], ['Collections', stats.collections], ['Optics domains', stats.opticsDomains], ['Enriched pools', stats.enrichedDomains], ['Flat indices', stats.enrichedFlatIndices], ['Global pools', stats.globalPromptlibPools], ['Arc completions', stats.arcCompletions], ['REFRACT layouts', stats.refractLayouts]].map(([label, value]) => `<div class="stat-cell"><strong>${Number(value).toLocaleString()}</strong><small>${escapeHtml(label)}</small></div>`).join('');
  const lineage = store.bundle.provenance?.sources || store.bundle.provenance?.sourceMap || store.bundle.provenance || {};
  const rows = Object.entries(lineage).filter(([key, value]) => typeof value !== 'object' || value?.path || value?.sha256).slice(0, 16);
  $('#lineage-summary').innerHTML = rows.length ? rows.map(([key, value]) => `<div class="lineage-row"><strong>${escapeHtml(key)}</strong><span>${escapeHtml(typeof value === 'string' ? value : JSON.stringify(value))}</span></div>`).join('') : '<div class="lineage-row"><strong>Bundle provenance</strong><span>See reports/source-fingerprints.json and reports/repository-discovery.json.</span></div>';
  renderLegacyStorage();
}
function renderLegacyStorage() {
  const select = $('#legacy-storage-select');
  if (!select) return;
  const previous = select.value;
  select.innerHTML = '<option value="">No source selected</option>' + legacyStorage.map((entry, index) => {
    const label = `${entry.backend}${entry.database ? ` / ${entry.database}` : ''}${entry.storeName ? ` / ${entry.storeName}` : ''}${entry.key ? ` / ${entry.key}` : ''} · ${entry.format || entry.status || 'unknown'}`;
    return `<option value="${index}" ${String(index) === previous ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  }).join('');
  const readable = legacyStorage.filter(item => item.status !== 'UNREADABLE' && item.status !== 'UNVERIFIED').length;
  $('#legacy-storage-status').textContent = `${legacyStorage.length} storage source(s) inspected; ${readable} readable. Discovery does not overwrite original storage. Select a source to migrate it into the active workspace.`;
  const archives = [
    ...(workspace.vault.legacySaved || []).map((item, index) => ({ label: `Legacy saved item ${index + 1}`, detail: item?.title || item?.name || item?.id || 'Retained source payload' })),
    ...(workspace.vault.remixHistory || []).map((item, index) => ({ label: `Remix history ${index + 1}`, detail: item?.title || item?.name || item?.id || 'Retained source payload' })),
    ...(workspace.provenance.imports || []).map(item => ({ label: `${item.sourceFormat || 'Legacy import'} · ${item.sourceKey}`, detail: `${(item.mappedPaths || []).length} mapped path(s), ${(item.unmappedPaths || []).length} unmapped path(s); original payload preserved` }))
  ];
  $('#legacy-vault').innerHTML = archives.length ? archives.slice(0, 100).map(item => `<article class="stack-item"><strong>${escapeHtml(item.label)}</strong><p>${escapeHtml(String(item.detail))}</p></article>`).join('') : '<div class="empty-state">No legacy user-generated entries have been imported. Historical source files remain in the audit package.</div>';
}

async function scanLegacyStorageUI() {
  legacyStorage = await scanLegacyBrowserStorage();
  renderLegacyStorage();
  const unreadable = legacyStorage.filter(item => item.status === 'UNREADABLE' || item.status === 'UNVERIFIED').length;
  announce(`Legacy storage scan complete: ${legacyStorage.length} sources found, ${unreadable} require review.`);
}

async function migrateSelectedLegacyStorage() {
  const selected = $('#legacy-storage-select').value;
  if (selected === '') throw new Error('Select a readable legacy storage source first.');
  const source = legacyStorage[Number(selected)];
  if (!source || source.status === 'UNREADABLE' || source.status === 'UNVERIFIED') throw new Error('The selected source is not verified as readable.');
  const sourceKey = source.key || `${source.database || 'IndexedDB'}:${source.storeName || 'records'}`;
  const raw = source.raw !== undefined ? source.raw : source.records;
  const result = migrateLegacyPayload(store, raw, { sourceKey, sourceFormat: source.format || 'auto' });
  if (!result.workspace) throw new Error('Legacy migration did not produce a workspace.');
  if (typeof window.confirm === 'function' && !window.confirm(`Import ${sourceKey} into the active workspace? The original browser storage will remain untouched.`)) return;
  const next = result.workspace;
  next.provenance.legacyStorageSource = { backend: source.backend, key: source.key || null, database: source.database || null, storeName: source.storeName || null, migratedAt: new Date().toISOString(), mapped: result.mapped, unmapped: result.unmapped };
  commit(next, 'Migrate legacy workspace');
  $('#legacy-storage-status').textContent = `Imported ${sourceKey}. ${result.mapped.length} mapped path(s); ${Object.keys(result.unmapped || {}).length} unmapped source field(s). Original payload and provenance retained.`;
  renderLegacyStorage();
  showMessage('Legacy migration complete', `Source: ${sourceKey}\nMapped: ${result.mapped.length}\nUnmapped: ${Object.keys(result.unmapped || {}).length}\nOriginal source storage was not modified.`, 'MIGRATION REPORT');
}

function applyHistory(direction) {
  const result = history[direction](workspace);
  if (!result.changed) return;
  workspace = result.state;
  renderAll(); scheduleSave(); announce(`${direction} complete: ${result.label}`);
}
function copyText(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea'); area.value = text; document.body.append(area); area.select();
  const ok = document.execCommand('copy'); area.remove();
  if (!ok) throw new Error('Clipboard access is unavailable; select the output and copy manually.');
  return Promise.resolve();
}
function makeExport() {
  const pkg = exportWorkspacePackage(workspace, store, { bundleFingerprint: store.bundle.provenance?.bundleSha256 || null });
  const text = JSON.stringify(pkg, null, 2);
  const checksum = fnv1a(text);
  return { ...pkg, checksum };
}
function downloadJson(name, value) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function handleImport() {
  const file = $('#workspace-import').files?.[0];
  if (!file) throw new Error('Choose a JSON file first.');
  const parsed = JSON.parse(await file.text());
  const result = importWorkspacePackage(store, parsed);
  const next = result.workspace || result;
  commit(next, 'Import workspace');
  showMessage('Import complete', `Status: ${result.status || 'CURRENT PACKAGE'}\nMapped: ${(result.mapped || []).length}\nUnmapped source fields: ${Object.keys(result.unmapped || {}).length}\nOriginal payload retained with provenance.`);
}

function renderHdlAst(ast) {
  const root = $('#hdl-ast-tree');
  if (!root) return;
  root.innerHTML = (ast.blocks || []).map(block => `<section class="hdl-ast-block"><button class="hdl-ast-node" data-action="jump-hdl-span" data-hdl-offset="${block.startOffset}" data-hdl-length="${Math.max(1, block.endOffset - block.startOffset)}"><strong>${escapeHtml(block.name)}</strong><span>${block.parameters?.length || 0} PARAMETERS · LINE ${block.line}</span></button>${(block.parameters || []).map(parameter => `<button class="hdl-ast-parameter" data-action="jump-hdl-span" data-hdl-offset="${parameter.startOffset}" data-hdl-length="${Math.max(1, parameter.endOffset - parameter.startOffset)}"><span>${escapeHtml(parameter.key)}</span><small>L${parameter.line}:C${parameter.column}</small></button>`).join('')}</section>`).join('') || '<div class="empty-state">No block nodes detected. Parse a canonical seven-block document.</div>';
}
function refreshHdlAst({validate = false} = {}) {
  const ast = parseHdlAst($('#hdl-editor').value);
  const result = validate ? assertHdlV8(ast.document, store) : null;
  renderHdlAst(ast);
  updateHdlCursorTelemetry(ast);
  return { ast, result };
}
function updateHdlCursorTelemetry(ast = null) {
  const telemetry = $('#hdl-cursor-telemetry');
  if (!telemetry) return;
  try {
    const current = ast || parseHdlAst($('#hdl-editor').value);
    const cursor = cursorAtHdlAst(current, $('#hdl-editor').selectionStart || 0);
    telemetry.textContent = `AST MICRO-LEXER · LINE ${cursor.line}, COL ${cursor.column} · ACTIVE NODE ${cursor.block} · ${cursor.tokenCount} TOKENS`;
  } catch (error) {
    telemetry.textContent = `AST MICRO-LEXER · SOURCE INCOMPLETE · ${compactError(error)}`;
  }
}

async function action(button) {
  const type = button.dataset.action;
  switch (type) {
    case 'close-dialog': $('#message-dialog').close(); break;
    case 'undo': applyHistory('undo'); break;
    case 'redo': applyHistory('redo'); break;
    case 'export': {
      const pkg = makeExport();
      downloadJson(`${effectiveProject().name.replace(/[^a-z0-9-_]+/gi, '_') || 'workspace'}.4ndr0workspace.json`, pkg);
      announce('Workspace package exported.'); break;
    }
    case 'copy-output': await copyText($('#compiled-output').textContent); showMessage('Copied', 'Compiled output copied to clipboard.'); break;
    case 'scan-legacy-storage': await scanLegacyStorageUI(); break;
    case 'migrate-legacy-storage': await migrateSelectedLegacyStorage(); break;
    case 'clear-search': $('#library-search').value = ''; $('#library-kind').value = 'all'; renderLibrary(); break;
    case 'create-profile': {
      const name = $('#profile-name').value.trim();
      const result = createChildProfile(workspace, { name, parentId: workspace.activeProfileId });
      const next = switchProfile(result.workspace, result.profile.id);
      $('#profile-name').value = '';
      commit(next, 'Create child profile'); break;
    }
    case 'save-profile-config': {
      const parsed = JSON.parse($('#profile-overrides').value || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Profile overrides must be a JSON object.');
      const allowedRoots = ['project','composition','output','locks'];
      const unknownRoots = Object.keys(parsed).filter(key => !allowedRoots.includes(key));
      if (unknownRoots.length) throw new Error(`Unsupported profile override groups: ${unknownRoots.join(', ')}`);
      const allowed = { project:['name','subjectAnchor','wardrobeAnchor','subjectDescription','subjectType','aspectRatio','continuityLocks'], composition:['selections','overrides','locks','groupLocks','modifiers','modifierText','technical','refract','constraints'], output:['format','target','options'] };
      for (const [group, values] of Object.entries(parsed)) {
        if (group === 'locks') continue;
        if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error(`Profile ${group} overrides must be an object.`);
        const bad = Object.keys(values).filter(key => !allowed[group].includes(key));
        if (bad.length) throw new Error(`Unsupported ${group} fields: ${bad.join(', ')}`);
      }
      const lockAxes = new Set([...store.getAllAxes(), ...Object.keys(AXIS_GROUPS), 'subject','wardrobe','ratio','identity']);
      const lockObject = parsed.locks || {};
      for (const [scope, values] of Object.entries(lockObject)) {
        if (['project','composition'].includes(scope)) {
          if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error(`Profile lock scope ${scope} must be an object.`);
          const bad = Object.keys(values).filter(key => !lockAxes.has(key));
          if (bad.length) throw new Error(`Unknown ${scope} lock keys: ${bad.join(', ')}`);
        } else if (!lockAxes.has(scope) && !['subjectAnchor','wardrobeAnchor','aspectRatio','subjectDescription'].includes(scope)) throw new Error(`Unknown profile lock: ${scope}`);
      }
      const next = clone(workspace); const profile = next.profiles.find(p => p.id === next.activeProfileId);
      profile.overrides = Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== 'locks'));
      profile.locks = clone(lockObject); profile.metadata = { ...(profile.metadata || {}), updatedAt:new Date().toISOString() };
      resolveProfile(next.profiles, profile.id); next.revision++; commit(next, 'Save profile overrides'); break;
    }
    case 'save-technical': {
      const parsed = JSON.parse($('#technical-json').value || '{}');
      const allowed = ['photometry','spatial','materialPhysics','compositionMatrix','textRecon'];
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Technical metadata must be a JSON object.');
      const bad = Object.keys(parsed).filter(key => !allowed.includes(key));
      if (bad.length) throw new Error(`Unknown technical domains: ${bad.join(', ')}`);
      for (const [key, value] of Object.entries(parsed)) if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${key} must be an object.`);
      const next = clone(workspace); const current = effectiveConfiguration(workspace).composition;
      persistEffectiveComposition(next, { technical:{ ...current.technical, ...parsed } }); next.revision++;
      commit(next, 'Update technical metadata'); break;
    }
    case 'load-hdl-output': {
      const hdl = compiler.compile(workspace, 'hdl-text'); $('#hdl-editor').value = hdl; const { result } = refreshHdlAst({validate:true}); $('#hdl-validation-status').textContent = `Canonical HDL source loaded · ${result.blocks} schema-valid blocks.`; break;
    }
    case 'validate-hdl-source': {
      const parsed = parseHdlText($('#hdl-editor').value); const result = assertHdlV8(parsed.document, store);
      refreshHdlAst();
      $('#hdl-validation-status').textContent = `VALID · ${result.blocks} canonical blocks · ${result.schemaId}`; $('#hdl-validation-status').className = 'small-note';
      workspace.provenance.authoredHdl = { document:clone(parsed.document), raw:parsed.raw, validatedAt:new Date().toISOString(), schemaId:result.schemaId };
      workspace.revision++; scheduleSave(); break;
    }
    case 'inspect-hdl-ast': {
      const { ast } = refreshHdlAst();
      $('#hdl-validation-status').textContent = `AST READY · ${ast.blocks.length} blocks · ${ast.tokens.length} source tokens · ${ast.sourceFormat}`;
      break;
    }
    case 'format-hdl-json': {
      const { ast } = refreshHdlAst({validate:true});
      $('#hdl-editor').value = formatHdlJson(ast.document);
      refreshHdlAst({validate:true});
      $('#hdl-validation-status').textContent = 'VALID · AST serialized as strict JSON.';
      break;
    }
    case 'prune-hdl-empty': {
      const { ast } = refreshHdlAst();
      const clean = pruneHdlDocument(ast.document);
      assertHdlV8(clean, store);
      $('#hdl-editor').value = formatHdlJson(clean);
      refreshHdlAst({validate:true});
      $('#hdl-validation-status').textContent = 'VALID · Optional empty fields pruned; required schema fields retained.';
      break;
    }
    case 'jump-hdl-span': {
      const editor = $('#hdl-editor');
      const start = Math.max(0, Number(button.dataset.hdlOffset) || 0);
      const end = Math.min(editor.value.length, start + Math.max(1, Number(button.dataset.hdlLength) || 1));
      editor.focus(); editor.setSelectionRange(start, end); updateHdlCursorTelemetry();
      break;
    }
    case 'apply-hdl-source': {
      const parsed = parseHdlText($('#hdl-editor').value); assertHdlV8(parsed.document, store);
      const active = effectiveWorkspace(workspace); const doc = parsed.document;
      const project = active.project, selections = active.composition.selections, overrides = active.composition.overrides;
      const put = (axis, value) => {
        if (typeof value === 'string' && value.trim()) {
          if (isAxisLocked(workspace, axis) && active.composition.overrides[axis] !== value && store.getItem(axis, selections[axis]?.recordId)?.text !== value) throw new Error(`Cannot apply HDL value to locked domain ${axis}.`);
          overrides[axis] = value; selections[axis] = { recordId:null };
        }
      };
      const ref = doc['!INIT_MEM_LOCK'];
      if (active.project.continuityLocks.subject && ref.SYSTEM_REFERENCE_INPUT !== project.subjectAnchor) throw new Error('Cannot change the locked subject anchor from HDL.');
      project.subjectAnchor = ref.SYSTEM_REFERENCE_INPUT || project.subjectAnchor;
      const photo = doc['!EXEC_PHOTOMETRY'];
      if (active.project.continuityLocks.ratio && photo['ASPECT-RATIO'] !== project.aspectRatio) throw new Error('Cannot change the locked aspect ratio from HDL.');
      project.aspectRatio = photo['ASPECT-RATIO'] || project.aspectRatio;
      put('camera', photo.CAMERA_PERSPECTIVE); put('lighting', photo.KEY_LIGHT_CHARACTER); put('finish', Array.isArray(photo.STYLE_OF) ? photo.STYLE_OF.join(', ') : photo.STYLE_OF);
      const env = doc['!EXEC_ENVIRONMENT']; put('setting', env.LOCATION); put('palette', env.COLOR_PALETTE);
      const bio = doc['!EXEC_BIO_DERMAL_MAPPING']; put('direction', bio.POSE_AND_ACTION_DIRECTION); project.subjectDescription = bio.SUBJECT_DESCRIPTION || project.subjectDescription;
      const material = doc['!EXEC_MATERIAL_PHYSICS']; project.wardrobeAnchor = material.WARDROBE_SPECIFICATION || project.wardrobeAnchor; put('material', material.TEXTILE_SURFACE_SHEEN); put('gear', material.PRODUCTION_GEAR);
      const technical = active.composition.technical;
      if (photo.PRESET_PHOTOMETRY_PROFILE) technical.photometry = clone(photo.PRESET_PHOTOMETRY_PROFILE);
      if (env.PRESET_SPATIAL_PROFILE) technical.spatial = clone(env.PRESET_SPATIAL_PROFILE);
      if (material.PRESET_MATERIAL_PHYSICS) technical.materialPhysics = clone(material.PRESET_MATERIAL_PHYSICS);
      if (doc['!EXEC_COMPOSITION_MATRIX'].PRESET_COMPOSITION_MATRIX) technical.compositionMatrix = clone(doc['!EXEC_COMPOSITION_MATRIX'].PRESET_COMPOSITION_MATRIX);
      if (bio.PRESET_TEXT_RECON) technical.textRecon = clone(bio.PRESET_TEXT_RECON);
      const next = clone(workspace); persistEffectiveProject(next, project); persistEffectiveComposition(next, active.composition);
      next.provenance.authoredHdl = { document:clone(doc), raw:parsed.raw, validatedAt:new Date().toISOString(), appliedAt:new Date().toISOString(), schemaId:store.registries.HDL_V8_JSON_SCHEMA.$id };
      next.revision++; commit(next, 'Apply canonical HDL source'); activeView('compose'); break;
    }
    case 'toggle-favorite': {
      const key = { kind:button.dataset.favoriteKind, id:button.dataset.favoriteId };
      const next = clone(workspace); const exists = next.vault.favorites.some(x => x.kind === key.kind && x.id === key.id);
      next.vault.favorites = exists ? next.vault.favorites.filter(x => !(x.kind === key.kind && x.id === key.id)) : [...next.vault.favorites, { ...key, savedAt:new Date().toISOString() }];
      next.revision++; commit(next, exists ? 'Remove favorite' : 'Add favorite'); if (selectedRecord) inspectEntry(selectedRecord); break;
    }
    case 'generate-variations': {
      const result = await generateVariationsInWorker(variationOptions());
      renderCandidates(result);
      if (result.status === 'BLOCKED') showMessage('Candidate generation blocked', result.diagnostics.join('\n'), 'CONSTRAINT VALIDATION');
      break;
    }
    case 'apply-candidate': {
      const candidate = pendingCandidateSet?.candidates?.[Number(button.dataset.candidateIndex)];
      if (!candidate) throw new Error('Candidate no longer exists. Generate a fresh candidate set.');
      const effective = variation.apply(effectiveWorkspace(workspace), candidate);
      const next = clone(workspace); persistEffectiveComposition(next, { selections:effective.composition.selections }); next.revision++;
      commit(next, 'Apply variation candidate'); pendingCandidateSet = null; $('#candidate-state').textContent = 'APPLIED'; break;
    }
    case 'compare-candidate': {
      const candidate = pendingCandidateSet?.candidates?.[Number(button.dataset.candidateIndex)];
      if (!candidate) throw new Error('Candidate no longer exists.');
      const preview = compiler.compile(candidate.workspace, 'natural');
      showMessage('Candidate preview', preview, `SEED ${candidate.seed}`); break;
    }
    case 'create-campaign': {
      const title = $('#campaign-title').value.trim() || 'Untitled Campaign';
      const { workspace: next } = createCampaign(workspace, { title, arc: $('#campaign-arc').value });
      $('#campaign-title').value = ''; commit(next, 'Create campaign'); break;
    }
    case 'add-shot': {
      const campaignId = workspace.production.campaigns.at(-1)?.id || null;
      const compiled = compiler.compile(workspace, 'natural');
      const { workspace: next } = createShot(workspace, { campaignId, prompt: compiled });
      commit(next, 'Add shot'); break;
    }
    case 'freeze-shot': {
      const { workspace: next } = freezeShot(workspace, button.dataset.shotId, compiler.compile(workspace, 'natural'));
      commit(next, 'Freeze shot'); break;
    }
    case 'remove-shot': {
      const { removeShot } = await import('./production.mjs');
      commit(removeShot(workspace, button.dataset.shotId), 'Remove shot'); break;
    }
    case 'move-shot-up': {
      const shot = workspace.production.shotQueue.find(x => x.id === button.dataset.shotId);
      commit(reorderShot(workspace, shot.id, Math.max(0, shot.order - 1)), 'Reorder shot'); break;
    }
    case 'restore-shot': commit(restoreFrozenShot(workspace, button.dataset.shotId), 'Restore frozen shot'); break;
    case 'duplicate-shot': { const { workspace: next } = thawToDraft(workspace, button.dataset.shotId); commit(next, 'Duplicate frozen shot'); break; }
    case 'create-composite': {
      const result = createComposite(workspace, store, { layout: $('#composite-layout').value, title: `${$('#composite-layout').selectedOptions[0].text} composite` });
      commit(result.workspace, 'Create composite'); break;
    }
    case 'freeze-composite': commit(freezeComposite(workspace, button.dataset.compositeId), 'Freeze composite'); break;
    case 'set-active-composite': {
      const next = clone(workspace); next.production.activeCompositeId = button.dataset.compositeId; next.revision++; commitWithoutHistory(next, 'Active composite changed'); break;
    }
    case 'save-composition': {
      const next = clone(workspace);
      const active = effectiveConfiguration(workspace);
      next.vault.savedCompositions.push({ id: `saved_${fnv1a(`${Date.now()}:${stableStringify(active.composition)}`)}`, name: active.project.name || 'Saved composition', savedAt: new Date().toISOString(), project: clone(active.project), composition: clone(active.composition), output: clone(active.output), profileId: workspace.activeProfileId, provenance: clone(workspace.provenance) });
      next.revision++; commit(next, 'Save composition'); break;
    }
    case 'load-saved': {
      const saved = workspace.vault.savedCompositions.find(x => x.id === button.dataset.savedId);
      if (!saved) throw new Error('Saved composition not found.');
      const next = clone(workspace);
      const profileId = next.profiles.some(profile => profile.id === saved.profileId) ? saved.profileId : next.activeProfileId;
      next.activeProfileId = profileId;
      const profile = next.profiles.find(item => item.id === profileId);
      profile.overrides = { ...(profile.overrides || {}), project:clone(saved.project), composition:clone(saved.composition), output:clone(saved.output) };
      next.revision++; commit(next, 'Load saved composition'); break;
    }
    case 'delete-saved': {
      const next = clone(workspace); next.vault.savedCompositions = next.vault.savedCompositions.filter(x => x.id !== button.dataset.savedId); next.revision++; commit(next, 'Delete saved composition'); break;
    }
    case 'import': await handleImport(); break;
    case 'apply-preset': {
      const preset = store.getPreset(button.dataset.presetId);
      const effective = effectiveWorkspace(workspace); const applied = applyPreset(store, effective, preset);
      const next = clone(workspace);
      persistEffectiveProject(next, applied.project); persistEffectiveComposition(next, applied.composition);
      next.provenance.activePreset = applied.provenance.activePreset; next.revision++;
      commit(next, `Apply preset ${preset.title}`); activeView('compose'); break;
    }
    case 'select-record': {
      const active = effectiveWorkspace(workspace); const updated = setSelection(store, active, button.dataset.recordAxis, button.dataset.recordId);
      const next = clone(workspace); persistEffectiveComposition(next, { selections:updated.composition.selections }); next.revision++; commit(next, `Select ${button.dataset.recordAxis}`);
      activeView('compose'); break;
    }
    case 'append-snippet': {
      const snippet = store.getSnippet(button.dataset.snippetId);
      const current = effectiveComposition(); const next = clone(workspace);
      persistEffectiveComposition(next, { modifierText:[current.modifierText, snippet?.text || snippet?.prompt || JSON.stringify(snippet)].filter(Boolean).join('\n') }); next.revision++;
      commit(next, 'Append snippet'); activeView('compose'); break;
    }
    default: throw new Error(`Unknown action: ${type}`);
  }
}

function handleInputEvent(event) {
  const target = event.target;
  let label = null;
  if (target.id === 'hdl-editor') { updateHdlCursorTelemetry(); $('#hdl-validation-status').textContent = 'SOURCE MODIFIED · VALIDATE BEFORE APPLYING'; return; }
  if (target.matches('[data-project]')) {
    const key = target.dataset.project;
    const next = clone(workspace); persistEffectiveProject(next, { [key]:target.value });
    next.revision++; workspace = next; label = `Project ${key} updated`;
    if (key === 'name') $('#rail-project-name').textContent = target.value;
  } else if (target.id === 'library-search') {
    renderLibrary();
    return;
  } else if (target.id === 'modifier-text') {
    const next = clone(workspace); persistEffectiveComposition(next, { modifierText:target.value }); next.revision++; workspace = next; label = 'Production notes updated';
  } else if (target.matches('[data-axis-override]')) {
    const key = target.dataset.axisOverride;
    if (isAxisLocked(workspace, key)) { target.value = effectiveComposition().overrides[key] || ''; announce(`${key} is locked by the active profile.`); return; }
    const current = effectiveComposition();
    const next = clone(workspace); persistEffectiveComposition(next, { overrides:{ ...current.overrides, [key]:target.value } }); next.revision++; workspace = next; label = 'Composition override updated';
  } else if (target.matches('[data-shot-prompt]')) {
    const shot = workspace.production.shotQueue.find(x => x.id === target.dataset.shotPrompt);
    if (shot && shot.status !== 'frozen') { shot.prompt = target.value; shot.updatedAt = new Date().toISOString(); label = 'Shot prompt updated'; }
  } else if (target.matches('[data-panel-instruction]')) {
    const [compositeId, panelId] = target.dataset.panelInstruction.split(':');
    const composite = workspace.production.composites.find(x => x.id === compositeId);
    const panel = composite?.panels.find(x => x.id === panelId);
    if (panel && composite.status !== 'frozen') { panel.instruction = target.value; composite.updatedAt = new Date().toISOString(); label = 'Composite panel updated'; }
  }
  if (label) {
    if (!target.matches('[data-project]') && target.id !== 'modifier-text' && !target.matches('[data-axis-override]')) workspace.revision++;
    workspace.updatedAt = new Date().toISOString();
    $('#revision-value').textContent = String(workspace.revision).padStart(3, '0');
    compileOutput(); scheduleSave();
  }
}
function handleChangeEvent(event) {
  const target = event.target;
  if (target.matches('[data-select-axis]')) {
    const active = effectiveWorkspace(workspace); const updated = setSelection(store, active, target.dataset.selectAxis, target.value || null);
    const next = clone(workspace); persistEffectiveComposition(next, { selections:updated.composition.selections }); next.revision++; commit(next, `Select ${target.dataset.selectAxis}`);
  } else if (target.matches('[data-invariant-lock]')) {
    const key = target.dataset.invariantLock; const active = effectiveWorkspace(workspace); const nextEffective = clone(active);
    nextEffective.project.continuityLocks[key] = target.checked;
    const next = clone(workspace); persistEffectiveProject(next, { continuityLocks:nextEffective.project.continuityLocks }); next.revision++; commit(next, 'Continuity lock changed');
  } else if (target.matches('[data-axis-lock]')) {
    const active = effectiveWorkspace(workspace); const updated = setLock(active, target.dataset.axisLock, target.checked);
    const next = clone(workspace); persistEffectiveComposition(next, { locks:updated.composition.locks }); next.revision++; commit(next, 'Component lock changed');
  } else if (target.matches('[data-variation-lock]')) {
    const active = effectiveWorkspace(workspace); const updated = setLock(active, target.dataset.variationLock, target.checked);
    const next = clone(workspace); persistEffectiveComposition(next, { locks:updated.composition.locks }); next.revision++; commit(next, 'Variation lock changed');
  } else if (target.matches('[data-group-lock]') || target.matches('[data-variation-group-lock]')) {
    const key = target.dataset.groupLock || target.dataset.variationGroupLock;
    const active = effectiveWorkspace(workspace); const updated = setLock(active, key, target.checked, true);
    const next = clone(workspace); persistEffectiveComposition(next, { groupLocks:updated.composition.groupLocks }); next.revision++; commit(next, 'Composition group lock changed');
  } else if (target.id === 'profile-select') commit(switchProfile(workspace, target.value), 'Switch profile');
  else if (target.id === 'output-format') { const next = clone(workspace); patchActiveProfile(next, 'output', { format:target.value }); next.revision++; commitWithoutHistory(next, 'Output format changed'); }
  else if (target.id === 'library-kind') renderLibrary();
}
function handleClickEvent(event) {
  const nav = event.target.closest('[data-view]');
  if (nav) { activeView(nav.dataset.view); return; }
  const row = event.target.closest('[data-inspect-index]');
  if (row) {
    const packed = JSON.parse($('#library-results').dataset.entries || '[]');
    const ref = packed[Number(row.dataset.inspectIndex)];
    const entry = store.getSearchEntry(ref);
    if (entry) inspectEntry(entry);
    else announce('The selected library result is no longer available. Refresh the search results and try again.');
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  action(button).catch(error => { console.error(error); showMessage('Action rejected', compactError(error), 'DETERMINISTIC VALIDATION'); });
}

async function initialize() {
  markStatus('LOADING CANONICAL DATA');
  store = await loadCanonicalStore();
  compiler = new PromptCompiler(store);
  variation = new VariationEngine(store);
  initializeVariationWorker();
  history = new HistoryStack(100);
  persistence = new PersistenceAdapter();
  let loaded = null;
  try {
    const records = await persistence.list();
    loaded = records.records?.sort((a, b) => (b.persistenceUpdatedAt || b.updatedAt || '').localeCompare(a.persistenceUpdatedAt || a.updatedAt || ''))[0] || null;
    persistenceBackend = records.backend;
  } catch (error) { console.warn('Existing workspace listing unavailable:', error); }
  workspace = loaded ? loaded : createWorkspace(store, { name: 'Untitled Project' });
  lastPersistedRevision = loaded ? workspace.revision : null;
  initializeLocalSync();
  const validation = validateWorkspace(workspace, store);
  if (!validation.valid) { console.warn('Stored workspace invalid; retaining source via migration package:', validation.errors); workspace = createWorkspace(store); }
  try { await scanLegacyStorageUI(); }
  catch (error) { workspace.provenance.legacyStorageScanStatus = `UNVERIFIED: ${error.message}`; console.warn('Legacy storage scan unavailable:', error); }
  document.addEventListener('click', handleClickEvent);
  $('#hdl-editor').addEventListener('keyup', () => updateHdlCursorTelemetry());
  $('#hdl-editor').addEventListener('click', () => updateHdlCursorTelemetry());
  $('#hdl-editor').addEventListener('select', () => updateHdlCursorTelemetry());
  document.addEventListener('focusin', event => {
    if (event.target.matches('[data-project],#modifier-text,[data-axis-override],[data-shot-prompt],[data-panel-instruction]')) {
      activeEditSnapshot = clone(workspace);
      activeEditLabel = event.target.dataset.project ? `Project ${event.target.dataset.project}` : event.target.matches('[data-shot-prompt]') ? 'Edit shot prompt' : event.target.matches('[data-panel-instruction]') ? 'Edit composite panel' : 'Edit composition text';
    }
  });
  document.addEventListener('focusout', () => {
    if (!activeEditSnapshot) return;
    if (stableStringify(activeEditSnapshot) !== stableStringify(workspace)) { history.checkpoint(activeEditSnapshot, activeEditLabel); $('#undo-button').disabled = !history.canUndo; $('#redo-button').disabled = !history.canRedo; }
    activeEditSnapshot = null;
  });
  document.addEventListener('input', handleInputEvent);
  document.addEventListener('change', handleChangeEvent);
  document.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); if (activeEditSnapshot) { if (stableStringify(activeEditSnapshot) !== stableStringify(workspace)) history.checkpoint(activeEditSnapshot, activeEditLabel); activeEditSnapshot = null; } applyHistory(event.shiftKey ? 'redo' : 'undo'); } });
  renderAll();
  markStatus(`READY · ${persistenceBackend}`);
  if (!loaded) scheduleSave();
  announce('Composition workbench initialized.');
}

window.addEventListener('pagehide', () => { variationWorker?.terminate(); syncChannel?.close(); persistence?.close(); });

initialize().catch(error => {
  console.error(error);
  markStatus('INITIALIZATION FAILED', 'error');
  $('#compiled-output').textContent = `Could not initialize workbench.\n${compactError(error)}`;
  $('#output-status').textContent = 'DATA OR RUNTIME FAILURE';
});
