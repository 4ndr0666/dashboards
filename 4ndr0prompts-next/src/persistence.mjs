import { clone, assert } from './util.mjs';
import { validateWorkspace } from './model.mjs';
import { migrateLegacyPayload, LEGACY_LOCAL_KEYS, detectLegacyFormat } from './migration.mjs';

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed.'));
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted.'));
  });
}

export class PersistenceAdapter {
  constructor({ databaseName = '4ndr0prompts_workspace', storeName = 'documents', localPrefix = '4ndr0prompts.workspace.' } = {}) {
    this.databaseName = databaseName;
    this.storeName = storeName;
    this.localPrefix = localPrefix;
    this.dbPromise = null;
  }

  async open() {
    if (!globalThis.indexedDB) throw new Error('IndexedDB is unavailable in this runtime.');
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(this.databaseName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(this.storeName)) db.createObjectStore(this.storeName, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open workspace database.'));
      request.onblocked = () => reject(new Error('Workspace database upgrade is blocked by another open tab.'));
    });
    return this.dbPromise;
  }

  async save(workspace) {
    assert(workspace?.id, 'Cannot persist a workspace without an ID.');
    const record = { ...clone(workspace), persistenceUpdatedAt: new Date().toISOString() };
    try {
      const db = await this.open();
      const tx = db.transaction(this.storeName, 'readwrite');
      const completion = transactionDone(tx);
      tx.objectStore(this.storeName).put(record);
      await completion;
      return { saved: true, backend: 'indexedDB', id: record.id };
    } catch (idbError) {
      try {
        assert(globalThis.localStorage, 'localStorage is unavailable.');
        localStorage.setItem(this.localPrefix + record.id, JSON.stringify(record));
        return { saved: true, backend: 'localStorage', id: record.id, fallbackReason: idbError.message };
      } catch (localError) {
        const error = new Error(`Workspace persistence failed in IndexedDB and localStorage: ${idbError.message}; ${localError.message}`);
        error.idbError = idbError; error.localError = localError;
        throw error;
      }
    }
  }

  async load(id) {
    try {
      const db = await this.open();
      const tx = db.transaction(this.storeName, 'readonly');
      const value = await requestToPromise(tx.objectStore(this.storeName).get(id));
      if (value) return { workspace: value, backend: 'indexedDB' };
    } catch { /* local fallback below */ }
    try {
      const raw = localStorage.getItem(this.localPrefix + id);
      return raw ? { workspace: JSON.parse(raw), backend: 'localStorage' } : { workspace: null, backend: null };
    } catch (error) {
      throw new Error(`Workspace load failed: ${error.message}`);
    }
  }

  async list() {
    try {
      const db = await this.open();
      const tx = db.transaction(this.storeName, 'readonly');
      const values = await requestToPromise(tx.objectStore(this.storeName).getAll());
      return { records: values, backend: 'indexedDB' };
    } catch {
      const records = [];
      if (globalThis.localStorage) {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key?.startsWith(this.localPrefix)) {
            try { records.push(JSON.parse(localStorage.getItem(key))); } catch { /* malformed item remains untouched */ }
          }
        }
      }
      return { records, backend: 'localStorage' };
    }
  }

  async remove(id) {
    try {
      const db = await this.open();
      const tx = db.transaction(this.storeName, 'readwrite');
      const completion = transactionDone(tx);
      tx.objectStore(this.storeName).delete(id);
      await completion;
    } catch { /* fallback only removes this application's explicit key */ }
    try { localStorage.removeItem(this.localPrefix + id); } catch { /* nothing else to remove */ }
  }

  close() {
    if (this.dbPromise) this.dbPromise.then(db => db.close()).catch(() => {});
    this.dbPromise = null;
  }
}

export async function scanLegacyBrowserStorage() {
  const found = [];
  if (globalThis.localStorage) {
    for (const key of LEGACY_LOCAL_KEYS) {
      try {
        const raw = localStorage.getItem(key);
        if (raw !== null) found.push({ backend: 'localStorage', key, format: detectLegacyFormat(raw, key), raw });
      } catch (error) {
        found.push({ backend: 'localStorage', key, status: 'UNREADABLE', error: error.message });
      }
    }
  }
  if (globalThis.indexedDB) {
    let databases = [];
    try { databases = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []; }
    catch (error) { found.push({ backend: 'IndexedDB', status: 'UNVERIFIED', error: error.message }); }
    const known = new Set(['4ndr0prompts_studio_db', '4ndr0prompts_workspace', '4ndr0prompts_studio']);
    for (const info of databases) {
      if (!info.name || (!known.has(info.name) && !info.name.toLowerCase().includes('cyanlens'))) continue;
      try {
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open(info.name);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error || new Error('IndexedDB open failed.'));
        });
        for (const storeName of [...db.objectStoreNames]) {
          const records = await new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error || new Error('IndexedDB read failed.'));
          });
          found.push({ backend: 'IndexedDB', database: info.name, storeName, format: 'legacy-idb-records', records });
        }
        db.close();
      } catch (error) {
        found.push({ backend: 'IndexedDB', database: info.name, status: 'UNREADABLE', error: error.message });
      }
    }
    if (typeof indexedDB.databases !== 'function') found.push({ backend: 'IndexedDB', status: 'UNVERIFIED', reason: 'This browser does not expose indexedDB.databases(); known database names were not enumerable.' });
  }
  return found;
}

export function exportWorkspacePackage(workspace, store, additional = {}) {
  const validation = validateWorkspace(workspace, store);
  assert(validation.valid, `Cannot export invalid workspace: ${validation.errors.join('; ')}`);
  return {
    format: '4ndr0prompts.workspace-package', version: 1,
    exportedAt: new Date().toISOString(),
    sourceSchema: workspace.schema,
    canonicalSchema: store.base.schema,
    workspace: clone(workspace),
    additional: clone(additional),
    checksum: null
  };
}

export function importWorkspacePackage(store, payload) {
  const value = typeof payload === 'string' ? JSON.parse(payload) : clone(payload);
  if (value?.format === '4ndr0prompts.workspace-package' && value.version === 1) {
    const validation = validateWorkspace(value.workspace, store);
    assert(validation.valid, `Workspace package failed validation: ${validation.errors.join('; ')}`);
    return { workspace: clone(value.workspace), additional: clone(value.additional || {}), format: value.format };
  }
  return migrateLegacyPayload(store, value, { sourceKey: 'portable-import', sourceFormat: detectLegacyFormat(value) });
}

export async function backupAll(adapter) {
  const { records } = await adapter.list();
  return {
    format: '4ndr0prompts.workspace-archive', version: 1,
    exportedAt: new Date().toISOString(),
    records: clone(records)
  };
}
