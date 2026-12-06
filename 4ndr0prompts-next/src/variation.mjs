import { clone, fnv1a, stableStringify } from './util.mjs';
import { AXIS_GROUPS } from './store.mjs';
import { resolveProfile } from './model.mjs';

function rng(seed) {
  let state = Number.parseInt(fnv1a(seed), 16) >>> 0;
  if (!state) state = 0x6d2b79f5;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weightedPick(pool, weights, random) {
  const prepared = pool.map(item => {
    const configured = Number(weights?.[item.id]);
    const metadata = Number(item.weight ?? item.rating ?? 1);
    const weight = Number.isFinite(configured) ? configured : Number.isFinite(metadata) && metadata > 0 ? metadata : 1;
    return { item, weight: Math.max(0, weight) };
  }).filter(row => row.weight > 0);
  const total = prepared.reduce((sum, row) => sum + row.weight, 0);
  if (!prepared.length || total <= 0) return null;
  let pick = random() * total;
  for (const row of prepared) {
    pick -= row.weight;
    if (pick <= 0) return row.item;
  }
  return prepared[prepared.length - 1].item;
}

function lockedAxis(workspace, axis) {
  if (workspace.composition.locks?.[axis]) return true;
  const group = Object.keys(AXIS_GROUPS).find(key => AXIS_GROUPS[key].includes(axis));
  if (group && workspace.composition.groupLocks?.[group]) return true;
  if (workspace.profiles?.length && workspace.activeProfileId) {
    const inherited = resolveProfile(workspace.profiles, workspace.activeProfileId).locks || {};
    if (inherited[axis] || (group && inherited[group]) || inherited.composition?.[axis] || (group && inherited.composition?.[group])) return true;
  }
  return false;
}

function constraintsPass(parts, constraints = []) {
  for (const rule of constraints) {
    if (!rule || rule.enabled === false) continue;
    if (rule.kind === 'requires') {
      if (parts[rule.whenAxis] === rule.whenId && parts[rule.requireAxis] !== rule.requireId) return false;
    } else if (rule.kind === 'excludes-pair') {
      if (parts[rule.axisA] === rule.idA && parts[rule.axisB] === rule.idB) return false;
    } else if (rule.kind === 'same-family') {
      const a = rule.familyById?.[parts[rule.axisA]];
      const b = rule.familyById?.[parts[rule.axisB]];
      if (a && b && a !== b) return false;
    } else if (rule.kind === 'ratio-allowlist') {
      if (rule.allowed?.length && !rule.allowed.includes(rule.ratio)) return false;
    } else if (rule.kind === 'negative') {
      continue;
    } else {
      return false;
    }
  }
  return true;
}

function targetAxes(store, selection) {
  if (!selection || selection === 'all') return store.getAllAxes();
  if (Array.isArray(selection)) return [...new Set(selection)].filter(axis => store.getAllAxes().includes(axis));
  if (AXIS_GROUPS[selection]) return AXIS_GROUPS[selection];
  return [];
}

function validateConstraintRules(rules, store) {
  if (!Array.isArray(rules)) return ['Compatibility rules must be an array.'];
  const axes = new Set(store.getAllAxes());
  const errors = [];
  for (const [index, rule] of rules.entries()) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) { errors.push(`Rule ${index + 1}: expected an object.`); continue; }
    if (rule.enabled === false || rule.kind === 'negative') continue;
    if (rule.kind === 'requires') {
      if (!axes.has(rule.whenAxis) || !axes.has(rule.requireAxis) || !rule.whenId || !rule.requireId) errors.push(`Rule ${index + 1}: requires needs valid axes and record IDs.`);
    } else if (rule.kind === 'excludes-pair') {
      if (!axes.has(rule.axisA) || !axes.has(rule.axisB) || !rule.idA || !rule.idB) errors.push(`Rule ${index + 1}: excludes-pair needs valid axes and record IDs.`);
    } else if (rule.kind === 'same-family') {
      if (!axes.has(rule.axisA) || !axes.has(rule.axisB)) errors.push(`Rule ${index + 1}: same-family needs valid axes.`);
    } else if (rule.kind === 'ratio-allowlist') {
      if (!Array.isArray(rule.allowed) || !rule.allowed.length || !rule.allowed.every(item => typeof item === 'string' && item)) errors.push(`Rule ${index + 1}: ratio-allowlist needs at least one allowed ratio.`);
    } else errors.push(`Rule ${index + 1}: unsupported compatibility rule kind ${String(rule.kind)}.`);
  }
  return errors;
}

export class VariationEngine {
  constructor(store) { this.store = store; }

  generate(workspace, options = {}) {
    const requested = Math.max(1, Math.min(50, Number(options.count) || 1));
    const seed = String(options.seed ?? '4ndr0-default-seed');
    const axes = targetAxes(this.store, options.axes || 'all');
    const diagnostics = [];
    const ruleErrors = validateConstraintRules([...(workspace.composition.constraints || []).filter(rule => rule?.kind !== 'negative'), ...(options.constraints || [])], this.store);
    if (ruleErrors.length) return { status: 'BLOCKED', candidates: [], diagnostics: ruleErrors, requested, generated: 0, seed };
    const selectedInputAxes = Array.isArray(options.axes) ? options.axes : (typeof options.axes === 'string' && options.axes !== 'all' && !AXIS_GROUPS[options.axes] ? [options.axes] : []);
    const invalidAxes = selectedInputAxes.filter(axis => !this.store.getAllAxes().includes(axis));
    if (invalidAxes.length) return { status: 'BLOCKED', candidates: [], diagnostics: [`Unknown composition domain(s): ${invalidAxes.join(', ')}`], requested, generated: 0, seed };
    if (!axes.length) return { status: 'BLOCKED', candidates: [], diagnostics: ['No valid composition domains were selected.'], requested, generated: 0, seed };
    const pools = {};
    const fixed = {};
    for (const axis of axes) {
      const current = workspace.composition.selections?.[axis]?.recordId || null;
      if (lockedAxis(workspace, axis)) { fixed[axis] = current; continue; }
      const source = this.store.getCatalog(axis);
      const include = options.include?.[axis];
      const exclude = new Set(options.exclude?.[axis] || []);
      let pool = source.filter(item => {
        if (include?.length && !include.includes(item.id)) return false;
        if (exclude.has(item.id)) return false;
        return true;
      });
      if (!pool.length) {
        diagnostics.push(`${axis}: include/exclude constraints leave no eligible records; the original catalog was not used as a fallback.`);
        return { status: 'BLOCKED', candidates: [], diagnostics, requested, generated: 0, seed };
      }
      pools[axis] = pool;
    }

    const everyTargetLocked = axes.every(axis => lockedAxis(workspace, axis));
    if (everyTargetLocked) {
      return {
        status: 'STABLE_ALL_LOCKED', seed, requested, generated: 1, diagnostics: ['All selected domains are locked; the existing composition is unchanged.'],
        candidates: [{ id: `candidate_${fnv1a(seed + stableStringify(fixed))}`, seed, workspaceRevision: workspace.revision, parts: Object.fromEntries(this.store.getAllAxes().map(axis => [axis, workspace.composition.selections?.[axis]?.recordId || null])), workspace: clone(workspace), score: 1, explanation: 'All targeted domains are locked.' }]
      };
    }

    const random = rng(seed);
    const candidates = [];
    const signatures = new Set();
    const maxAttempts = requested * 20;
    let attempts = 0;
    while (candidates.length < requested && attempts < maxAttempts) {
      attempts++;
      const nextParts = Object.fromEntries(this.store.getAllAxes().map(axis => [axis, workspace.composition.selections?.[axis]?.recordId || null]));
      for (const [axis, id] of Object.entries(fixed)) nextParts[axis] = id;
      for (const axis of Object.keys(pools)) {
        const chosen = weightedPick(pools[axis], options.weights?.[axis], random);
        if (!chosen) {
          diagnostics.push(`${axis}: all eligible candidates have zero or invalid weight.`);
          return { status: 'BLOCKED', candidates: [], diagnostics, requested, generated: 0, seed };
        }
        nextParts[axis] = chosen.id;
      }
      if (!constraintsPass(nextParts, [...(workspace.composition.constraints || []), ...(options.constraints || [])])) continue;
      const signature = stableStringify(nextParts);
      if (signatures.has(signature)) continue;
      signatures.add(signature);
      const candidateWorkspace = clone(workspace);
      for (const axis of axes) candidateWorkspace.composition.selections[axis] = { recordId: nextParts[axis] };
      candidateWorkspace.updatedAt = new Date().toISOString();
      candidateWorkspace.revision = workspace.revision;
      const changed = axes.filter(axis => nextParts[axis] !== (workspace.composition.selections?.[axis]?.recordId || null));
      candidates.push({
        id: `candidate_${fnv1a(`${seed}:${signature}`)}`,
        seed, workspaceRevision: workspace.revision, parts: nextParts, workspace: candidateWorkspace,
        score: changed.length / Math.max(1, axes.length), changedAxes: changed,
        explanation: `${changed.length} of ${axes.length} unlocked target domains varied.`
      });
    }
    if (candidates.length < requested) diagnostics.push(`Generated ${candidates.length} unique compatible candidates from ${attempts} attempts; requested ${requested}. No constraint was bypassed.`);
    return { status: candidates.length ? candidates.length === requested ? 'READY' : 'PARTIAL' : 'BLOCKED', seed, requested, generated: candidates.length, attempts, diagnostics, candidates };
  }

  apply(workspace, candidate) {
    if (candidate.workspaceRevision !== workspace.revision) throw new Error('Variation candidate is stale; regenerate against the current workspace revision.');
    const next = clone(candidate.workspace);
    for (const [axis, id] of Object.entries(candidate.parts)) {
      if (lockedAxis(workspace, axis) && workspace.composition.selections?.[axis]?.recordId !== id) throw new Error(`Candidate attempts to change locked domain ${axis}.`);
    }
    next.revision = workspace.revision + 1;
    next.updatedAt = new Date().toISOString();
    next.provenance.lastVariation = { candidateId: candidate.id, seed: candidate.seed, appliedAt: next.updatedAt, changedAxes: candidate.changedAxes || [] };
    return next;
  }
}

export class HistoryStack {
  constructor(limit = 100) { this.limit = Math.max(1, limit); this.undoStack = []; this.redoStack = []; }
  checkpoint(state, label = 'Edit') {
    this.undoStack.push({ label, state: clone(state), createdAt: new Date().toISOString() });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  undo(current) {
    const previous = this.undoStack.pop();
    if (!previous) return { state: clone(current), changed: false, label: null };
    this.redoStack.push({ label: previous.label, state: clone(current), createdAt: new Date().toISOString() });
    return { state: clone(previous.state), changed: true, label: previous.label };
  }
  redo(current) {
    const next = this.redoStack.pop();
    if (!next) return { state: clone(current), changed: false, label: null };
    this.undoStack.push({ label: next.label, state: clone(current), createdAt: new Date().toISOString() });
    return { state: clone(next.state), changed: true, label: next.label };
  }
  clear() { this.undoStack.length = 0; this.redoStack.length = 0; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
}
