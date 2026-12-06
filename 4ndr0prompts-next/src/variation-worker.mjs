import { CanonicalStore } from './store.mjs';
import { VariationEngine } from './variation.mjs';

let engine = null;
self.addEventListener('message', event => {
  const message = event.data || {};
  if (message.type === 'initialize') {
    try {
      engine = new VariationEngine(new CanonicalStore(message.bundle));
      self.postMessage({ type: 'ready' });
    } catch (error) {
      self.postMessage({ type: 'worker-error', id: message.id, error: error.message });
    }
    return;
  }
  if (message.type === 'generate') {
    if (!engine) {
      self.postMessage({ type: 'worker-error', id: message.id, error: 'Variation worker has not initialized.' });
      return;
    }
    try {
      const result = engine.generate(message.workspace, message.options);
      self.postMessage({ type: 'result', id: message.id, result });
    } catch (error) {
      self.postMessage({ type: 'worker-error', id: message.id, error: error.message });
    }
  }
});
