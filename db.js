// Storage layer: IndexedDB in the browser (holds thousands of recipes, unlike localStorage).
// The rest of the app only talks to these functions, so swapping this file for a hosted
// database (Firebase, Cloudflare D1, ...) later won't touch the UI code.

const DB_NAME = 'recipe-box';
const STORE = 'recipes';
const VERSION = 1;

let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = tx.onabort = () => reject(tx.error);
  }));
}

export const getAll = () => run('readonly', s => s.getAll());
export const put = recipe => run('readwrite', s => s.put(recipe));
export const remove = id => run('readwrite', s => s.delete(id));
export const clear = () => run('readwrite', s => s.clear());
export const putMany = list => run('readwrite', s => { list.forEach(r => s.put(r)); });
export const removeMany = ids => run('readwrite', s => { ids.forEach(id => s.delete(id)); });
