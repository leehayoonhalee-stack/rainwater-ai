// 판정 워커: 화면이 멈추지 않도록 모델 실행을 별도 스레드에서 한다.
import { createEngine } from './engine.js';

let enginePromise = null, jobs = 0;
let chain = Promise.resolve(); // 모델은 한 번에 하나씩만 돌린다
const inTurn = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

self.onmessage = async (ev) => {
  const m = ev.data || {};
  if (m.type === 'init') {
    if (!enginePromise) {
      enginePromise = createEngine({ onProgress: (p) => self.postMessage({ type: 'progress', ...p }) });
    }
    try {
      const e = await enginePromise;
      self.postMessage({ type: 'ready', info: e.info });
    } catch (err) {
      enginePromise = null;
      self.postMessage({ type: 'init-error', message: String((err && err.message) || err) });
    }
  } else if (m.type === 'judge') {
    jobs++;
    try {
      const e = await enginePromise;
      const result = await inTurn(() => e.judgeSource(m.bitmap, m.opts || {}));
      self.postMessage({ type: 'result', id: m.id, result });
    } catch (err) {
      self.postMessage({ type: 'error', id: m.id, message: String((err && err.message) || err) });
    } finally {
      jobs--;
      try { if (m.bitmap && m.bitmap.close) m.bitmap.close(); } catch { /* 이미 닫힘 */ }
    }
  }
};

self.postMessage({ type: 'hello', offscreen: typeof OffscreenCanvas !== 'undefined' });
