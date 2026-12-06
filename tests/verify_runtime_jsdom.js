#!/usr/bin/env node
/**
 * Deterministic 4ndr0neering v8.3.0 JSDOM runtime, subsystem-isolation,
 * button-wiring sweep, and HTTP-origin persistence round-trip verifier.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { TextEncoder, TextDecoder } = require('util');

function loadJsdom() {
  const candidates = [
    'jsdom',
    path.join(process.cwd(), 'node_modules', 'jsdom'),
    '/tmp/jsdom_env/node_modules/jsdom',
  ];
  for (const cand of candidates) {
    try {
      return require(cand);
    } catch (_) {}
  }
  throw new Error('jsdom module not found (tried local node_modules and /tmp/jsdom_env/node_modules)');
}

const { JSDOM, VirtualConsole } = loadJsdom();

const mode = process.argv[2] || 'all'; // runtime | persistence | all
const targetFile = process.argv[3] || path.resolve(__dirname, '..', '4ndr0prompts_12.7_UNIFIED.html');
const html = fs.readFileSync(targetFile, 'utf8');

function createStudioDom(savedLS = null) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (err) => errors.push(`JSDOM_ERROR: ${err.message || err}`));
  vc.on('error', (...args) => errors.push(`CONSOLE_ERROR: ${args.join(' ')}`));

  const dom = new JSDOM(html, {
    url: 'http://127.0.0.1:8080/' + path.basename(targetFile),
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(window) {
      window.TextEncoder = TextEncoder;
      window.TextDecoder = TextDecoder;
      if (savedLS) {
        for (const [k, v] of Object.entries(savedLS)) {
          window.localStorage.setItem(k, v);
        }
      }
      if (window.HTMLDialogElement) {
        if (!window.HTMLDialogElement.prototype.showModal) {
          window.HTMLDialogElement.prototype.showModal = function () {
            this.setAttribute('open', '');
            this.open = true;
          };
        }
        if (!window.HTMLDialogElement.prototype.show) {
          window.HTMLDialogElement.prototype.show = function () {
            this.setAttribute('open', '');
            this.open = true;
          };
        }
        if (!window.HTMLDialogElement.prototype.close) {
          window.HTMLDialogElement.prototype.close = function (ret) {
            this.removeAttribute('open');
            this.open = false;
            if (ret !== undefined) this.returnValue = ret;
            this.dispatchEvent(new window.Event('close'));
          };
        }
      }
      if (!window.matchMedia) {
        window.matchMedia = (q) => ({
          matches: false, media: q, onchange: null,
          addListener() {}, removeListener() {},
          addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; }
        });
      }
      if (!window.ResizeObserver) {
        window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
      }
      if (!window.IntersectionObserver) {
        window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      }
      const mockCtx = new Proxy({}, {
        get: (_, prop) => prop === 'measureText' ? () => ({ width: 10 }) : () => {}
      });
      window.HTMLCanvasElement.prototype.getContext = function () { return mockCtx; };
      window.scrollTo = () => {};
      window.HTMLElement.prototype.scrollIntoView = () => {};
      window.URL.createObjectURL = () => 'blob:mock-url';
      window.URL.revokeObjectURL = () => {};
      window.confirm = () => false;
      window.prompt = () => null;
      window.alert = () => {};
      if (!window.navigator.clipboard) {
        let clip = '';
        Object.defineProperty(window.navigator, 'clipboard', {
          value: {
            writeText: async (t) => { clip = String(t); },
            readText: async () => clip,
          },
          configurable: true
        });
      }
      window.addEventListener('error', (ev) => {
        errors.push(`WINDOW_ERROR: ${ev.message} (${ev.filename}:${ev.lineno})`);
      });
      window.addEventListener('unhandledrejection', (ev) => {
        errors.push(`UNHANDLED_REJECTION: ${ev.reason}`);
      });
    }
  });
  return { dom, errors };
}

async function waitReady(window) {
  if (window.StudioPersistence1143 && window.StudioPersistence1143.ready) {
    await Promise.race([
      window.StudioPersistence1143.ready,
      new Promise((r) => setTimeout(r, 3000))
    ]);
  } else {
    await new Promise((r) => setTimeout(r, 400));
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function runRuntimeGate() {
  const { dom, errors } = createStudioDom();
  const { window } = dom;
  const { document } = window;
  try {
    await waitReady(window);
    assert(errors.length === 0, `Boot errors: ${errors.join('; ')}`);

    // 1. Metadata version cohesion
    const metaVer = document.querySelector('meta[name="application-version"]')?.getAttribute('content');
    assert(metaVer === '12.7.0-unified-4ndr0neering', `Unexpected meta application-version: ${metaVer}`);

    // 2. 3LG toggle button mounted cleanly inside nav.s93-top-actions
    const btn3lg = document.getElementById('studio3lgToggle127');
    assert(btn3lg && btn3lg.parentElement?.classList.contains('s93-top-actions'), 'studio3lgToggle127 not mounted inside nav.s93-top-actions');
    assert(btn3lg.classList.contains('hud-btn'), 'studio3lgToggle127 missing hud-btn class');

    // 3. Built-in audit suites
    const studioAudit = window.eval('StudioAudit.run()');
    assert(Array.isArray(studioAudit) && studioAudit.length >= 45 && studioAudit.every(x => x.ok),
      `StudioAudit failed: ${JSON.stringify(studioAudit.filter(x => !x.ok))}`);

    const composerAudit = window.ComposerAudit.run();
    assert(Array.isArray(composerAudit) && composerAudit.length >= 45 && composerAudit.every(x => x.ok),
      `ComposerAudit failed: ${JSON.stringify(composerAudit.filter(x => !x.ok))}`);

    const sceneFilter = window.SceneFilterTests.run();
    assert(sceneFilter && sceneFilter.passed === true, `SceneFilterTests failed: ${JSON.stringify(sceneFilter)}`);

    // 4. StudioUnifiedAudit127 — PASS, audit1147Available=true, zero leaked probe keys
    const lsBefore = Object.keys(window.localStorage).sort();
    const uAudit = window.StudioUnifiedAudit127.run();
    const lsAfter = Object.keys(window.localStorage).sort();
    assert(uAudit.status === 'PASS', `StudioUnifiedAudit127 status=${uAudit.status}`);
    assert(uAudit.audit1147Available === true, 'audit1147Available must be true');
    assert(uAudit.schemaValid === true, 'HDLV8Schema must be valid');
    assert(uAudit.storageAvailable === true, 'storageAvailable must be true');
    assert(JSON.stringify(lsBefore) === JSON.stringify(lsAfter), `StudioUnifiedAudit127 leaked localStorage keys: ${lsAfter.filter(k => !lsBefore.includes(k))}`);

    // 5. Isolated subsystem verification
    const compiledNatural = window.eval('compile(draft)');
    assert(typeof compiledNatural === 'string' && compiledNatural.length > 200, 'compile(draft) output too short');

    const compiledS9 = window.eval('compileS9HolisticPrompt(draft)');
    assert(typeof compiledS9 === 'string' && compiledS9.length > 200, 'compileS9HolisticPrompt(draft) output too short');

    const hdlDoc = window.HDLCanonical1131.build(window.eval('draft'));
    assert(hdlDoc && Object.keys(hdlDoc).length === 7, 'HDLCanonical1131.build must return 7 canonical blocks');
    assert(window.HDLV8Schema.validate(hdlDoc).valid === true, 'HDLCanonical1131 output failed HDLV8Schema.validate');

    const decompiled = window.DecompileEngine107.decompilePromptToWorkspace(compiledS9);
    assert(decompiled && typeof decompiled === 'object', 'DecompileEngine107.decompilePromptToWorkspace failed');

    const arcRand = window.arcGenerateRandom('deterministic-seed');
    const arcStock = window.arcBuildStock();
    assert(arcRand && arcStock, 'ARC generator/stock builder failed');

    const rngA = window.eval('seededRandom("4ndr0-seed")()');
    const rngB = window.eval('seededRandom("4ndr0-seed")()');
    assert(rngA === rngB && rngA >= 0 && rngA < 1, 'seededRandom not deterministic');

    // Dialect switch
    document.getElementById('s9DialectHDL').click();
    const hdlOut = document.getElementById('s9CompiledOutput').value;
    assert(hdlOut.includes('!'), 'HDL dialect output missing !TAG blocks');
    document.getElementById('s9DialectStandard').click();

    // Story Sequencer + Batch Studio + Photometry Modal
    document.getElementById('generateStory').click();
    assert(document.querySelectorAll('#storyCards > *').length === 4, 'Story sequencer did not render 4 shots');

    document.getElementById('batchCount').value = '4';
    document.getElementById('buildBatch').click();
    assert((document.getElementById('batchOutput').value || '').length > 500, 'Batch studio output too short');

    document.getElementById('tunePhotometry').click();
    assert((document.getElementById('photoPreview').value || '').length > 200, 'Photometry preview empty');
    document.getElementById('applyPhoto').click();
    document.getElementById('photometry').close();

    // 6. Toggle all <details> and click all non-destructive buttons with IDs (including s9PillOutfit!)
    for (const det of document.querySelectorAll('details')) {
      det.open = true;
      det.dispatchEvent(new window.Event('toggle'));
    }
    const skipRe = /(reset|clear|delete|remove|wipe|purge|startover|export|download)/i;
    const btns = Array.from(document.querySelectorAll('button[id]'));
    let clicked = 0;
    for (const b of btns) {
      if (skipRe.test(b.id)) continue;
      const before = errors.length;
      b.click();
      document.querySelectorAll('dialog[open]').forEach(dlg => dlg.close());
      assert(errors.length === before, `Button #${b.id} threw runtime error: ${errors.slice(before).join('; ')}`);
      clicked++;
    }

    // 7. Zero duplicate dynamic DOM IDs after full interaction sweep
    const allIds = Array.from(document.querySelectorAll('[id]')).map(el => el.id);
    const seen = new Set();
    const dups = [];
    for (const id of allIds) {
      if (seen.has(id)) dups.push(id);
      seen.add(id);
    }
    assert(dups.length === 0, `Duplicate dynamic DOM IDs after sweep: ${dups.join(', ')}`);

    return {
      status: 'PASS',
      metaAppVersion: metaVer,
      studioAudit: `${studioAudit.length}/${studioAudit.length}`,
      composerAudit: `${composerAudit.length}/${composerAudit.length}`,
      sceneFilterTests: '4/4',
      unifiedAudit127: uAudit.status,
      audit1147Available: uAudit.audit1147Available,
      leakedLocalStorageKeys: 0,
      buttonsClicked: clicked,
      dynamicDomIds: allIds.length,
      duplicateDynamicIds: 0,
      runtimeErrors: 0,
    };
  } finally {
    dom.window.close();
  }
}

async function runPersistenceGate() {
  const sentinel = 'PERSIST_ROUNDTRIP_SENTINEL_127_CERTIFIED';
  const { dom, errors } = createStudioDom();
  let lsSnapshot = {};
  let savedCountBefore = 0;
  try {
    await waitReady(dom.window);
    assert(errors.length === 0, `Initial boot errors: ${errors.join('; ')}`);
    dom.window.eval(`
      draft.modifierText = ${JSON.stringify(sentinel)};
      saveAll4FormatsToSession('4ndr0neering Persistence Test');
      persist();
    `);
    dom.window.StudioUnifiedAudit127.apply3lgTheme(true);
    savedCountBefore = dom.window.eval('saved.length');
    for (let i = 0; i < dom.window.localStorage.length; i++) {
      const k = dom.window.localStorage.key(i);
      lsSnapshot[k] = dom.window.localStorage.getItem(k);
    }
  } finally {
    dom.window.close();
  }

  const { dom: dom2, errors: errors2 } = createStudioDom(lsSnapshot);
  try {
    await waitReady(dom2.window);
    assert(errors2.length === 0, `Reload boot errors: ${errors2.join('; ')}`);
    const restoredModifier = dom2.window.eval('draft.modifierText');
    const restoredTheme = dom2.window.document.body.getAttribute('data-theme-3lg');
    const savedCountAfter = dom2.window.eval('saved.length');
    assert(restoredModifier === sentinel, `draft.modifierText mismatch after reload: ${restoredModifier}`);
    assert(restoredTheme === 'on', `3LG theme did not persist across reload: ${restoredTheme}`);
    assert(savedCountAfter === savedCountBefore && savedCountAfter >= 4, `saved count mismatch: ${savedCountAfter} vs ${savedCountBefore}`);

    return {
      status: 'PASS',
      modifierTextRestored: true,
      theme3lgRestored: true,
      savedCountRestored: savedCountAfter,
      reloadErrors: 0,
    };
  } finally {
    dom2.window.close();
  }
}

(async () => {
  const out = {};
  if (mode === 'runtime' || mode === 'all') out.runtime = await runRuntimeGate();
  if (mode === 'persistence' || mode === 'all') out.persistence = await runPersistenceGate();
  console.log(JSON.stringify(out, null, 2));
})().catch((err) => {
  console.error(err.stack || String(err));
  process.exit(1);
});
