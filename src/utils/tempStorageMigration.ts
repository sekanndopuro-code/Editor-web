function openExistingOrNew(
  name: string,
  storeName: string,
  keyPath?: string
): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(storeName)) {
          if (keyPath) {
            db.createObjectStore(storeName, { keyPath });
          } else {
            db.createObjectStore(storeName);
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function migrateSessionDB(): Promise<void> {
  const oldDb = await openExistingOrNew('malody_slide_editor_session', 'session');
  if (!oldDb) return;
  const oldEntries = await new Promise<{ chart: unknown; audio: unknown; bg: unknown } | null>((resolve) => {
    let settled = false;
    const finish = (val: { chart: unknown; audio: unknown; bg: unknown } | null) => {
      if (settled) return;
      settled = true;
      try {
        oldDb.close();
      } catch {}
      resolve(val);
    };
    try {
      const tx = oldDb.transaction('session', 'readonly');
      const store = tx.objectStore('session');
      const c = store.get('chart');
      const a = store.get('audio');
      const b = store.get('bg');
      tx.oncomplete = () => finish({ chart: c.result, audio: a.result, bg: b.result });
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });

  if (!oldEntries || (!oldEntries.chart && !oldEntries.audio && !oldEntries.bg)) return;

  const newDb = await openExistingOrNew('slide_chart_editor_session', 'session');
  if (!newDb) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        newDb.close();
      } catch {}
      resolve();
    };
    try {
      const tx = newDb.transaction('session', 'readwrite');
      const store = tx.objectStore('session');
      const checkReq = store.get('chart');
      checkReq.onsuccess = () => {
        if (!checkReq.result) {
          if (oldEntries.chart !== undefined) store.put(oldEntries.chart, 'chart');
          if (oldEntries.audio !== undefined) store.put(oldEntries.audio, 'audio');
          if (oldEntries.bg !== undefined) store.put(oldEntries.bg, 'bg');
        }
      };
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

async function migratePluginsDB(): Promise<void> {
  const oldDb = await openExistingOrNew('malody_slide_editor_plugins', 'files', 'path');
  if (!oldDb) return;
  const oldFiles = await new Promise<Array<{ path: string; folder: string; data: ArrayBuffer }>>((resolve) => {
    let settled = false;
    const finish = (val: Array<{ path: string; folder: string; data: ArrayBuffer }>) => {
      if (settled) return;
      settled = true;
      try {
        oldDb.close();
      } catch {}
      resolve(val);
    };
    try {
      const tx = oldDb.transaction('files', 'readonly');
      const req = tx.objectStore('files').getAll();
      tx.oncomplete = () => finish(Array.isArray(req.result) ? req.result : []);
      tx.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });

  if (oldFiles.length === 0) return;

  const newDb = await openExistingOrNew('slide_chart_editor_plugins', 'files', 'path');
  if (!newDb) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        newDb.close();
      } catch {}
      resolve();
    };
    try {
      const tx = newDb.transaction('files', 'readwrite');
      const store = tx.objectStore('files');
      const existingReq = store.getAllKeys();
      existingReq.onsuccess = () => {
        const existing = new Set(Array.isArray(existingReq.result) ? existingReq.result.map(String) : []);
        for (const f of oldFiles) {
          if (f && typeof f.path === 'string' && !existing.has(f.path)) {
            store.put(f);
          }
        }
      };
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

function migrateLocalStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const oldBackup = localStorage.getItem('malody_slide_editor_pending_chart_v1');
    if (oldBackup && !localStorage.getItem('slide_chart_editor_pending_chart_v1')) {
      localStorage.setItem('slide_chart_editor_pending_chart_v1', oldBackup);
    }
    const oldPrefix = 'malody_slide_editor.bpmDetect.v1.';
    const newPrefix = 'slide_chart_editor.bpmDetect.v1.';
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(oldPrefix)) keys.push(k);
    }
    for (const k of keys) {
      const nk = newPrefix + k.slice(oldPrefix.length);
      if (localStorage.getItem(nk) === null) {
        const v = localStorage.getItem(k);
        if (v !== null) localStorage.setItem(nk, v);
      }
    }
  } catch {}
}

export async function runTempStorageMigration(): Promise<void> {
  try {
    migrateLocalStorage();
    await Promise.race([
      Promise.all([migrateSessionDB(), migratePluginsDB()]),
      new Promise<void>((resolve) => setTimeout(resolve, 5000)),
    ]);
  } catch {}
}
