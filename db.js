// 이 기기에만 저장하는 판정 기록 (IndexedDB). 쓸 수 없는 환경(일부 사생활 보호 모드)에서는 메모리에만 둔다.
const DB_NAME = 'dalbit', STORE = 'items';
let dbp = null, mem = null, memSeq = 0;

function open() {
  if (mem) return Promise.resolve(null);
  if (!dbp) {
    dbp = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const os = req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
          os.createIndex('ts', 'ts');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { mem = []; resolve(null); };
        req.onblocked = () => { mem = []; resolve(null); };
      } catch { mem = []; resolve(null); }
    });
  }
  return dbp;
}

function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const persistent = async () => !!(await open());

export async function addItem(item) {
  const db = await open();
  if (!db) { const it = { ...item, id: ++memSeq }; mem.push(it); return it.id; }
  return tx(db, 'readwrite', (s) => s.add(item));
}
export async function allItems() {
  const db = await open();
  if (!db) return mem.slice();
  return (await tx(db, 'readonly', (s) => s.getAll())) || [];
}
/** 저장한 기록의 일부 칸만 바꾼다 (예: 판정 뒤에 위치를 고른 경우 · 판정 수정). 저장소 구조는 그대로라 버전을 올리지 않는다.
 *  반환: 바꿨으면 true, 그런 기록이 없으면 false (없는 기록을 새로 만들지 않는다). 쓰기 오류는 예외로 던진다. */
export async function updateItem(id, patch) {
  const db = await open();
  if (!db) { const it = mem.find((x) => x.id === id); if (!it) return false; Object.assign(it, patch); return true; }
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite');
    const s = t.objectStore(STORE);
    const g = s.get(id);
    let found = false;
    g.onsuccess = () => { if (g.result) { found = true; s.put({ ...g.result, ...patch }); } };
    t.oncomplete = () => resolve(found);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
/** 기록 한 건 (없으면 null) */
export async function getItem(id) {
  const db = await open();
  if (!db) return mem.find((x) => x.id === id) || null;
  return (await tx(db, 'readonly', (s) => s.get(id))) || null;
}
export async function deleteItem(id) {
  const db = await open();
  if (!db) { mem = mem.filter((x) => x.id !== id); return; }
  await tx(db, 'readwrite', (s) => s.delete(id));
}
export async function clearItems() {
  const db = await open();
  if (!db) { mem = []; return; }
  await tx(db, 'readwrite', (s) => s.clear());
}
