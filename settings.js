const storagePrefix = 'fontologo-settings:' + new URL('.', import.meta.url).pathname;
const storeName = 'settings';

export function readPreference(key) {
  try {
    return JSON.parse(localStorage.getItem(storagePrefix + ':' + key));
  } catch {
    return null;
  }
}

export function writePreference(key, value) {
  try {
    localStorage.setItem(storagePrefix + ':' + key, JSON.stringify(value));
  } catch (error) {
    console.warn('Could not save preference', error);
  }
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function openAssets() {
  const request = indexedDB.open(storagePrefix, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'key' });
  const database = await result(request);
  database.onversionchange = () => database.close();

  const rows = await result(database.transaction(storeName).objectStore(storeName).getAll());
  return {
    saved: Object.fromEntries(rows.map(({ key, value }) => [key, value])),
    write(changes) {
      return new Promise((resolve, reject) => {
        const transaction = database.transaction(storeName, 'readwrite');
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
        const store = transaction.objectStore(storeName);
        for (const [key, value] of Object.entries(changes)) store.put({ key, value });
        transaction.commit?.();
      });
    },
  };
}
