const DB = "vtoday-offline-v1";
let writeEpoch = 0,
  viewEpoch = 0;
function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("views");
      r.result.createObjectStore("meta");
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => r.result.close();
      resolve(r.result);
    };
    r.onerror = () => reject(r.error);
  });
}
export async function saveView(scope, key, value) {
  const epoch = viewEpoch;
  const db = await open();
  if (epoch !== viewEpoch) {
    db.close();
    return;
  }
  await new Promise((resolve, reject) => {
    const t = db.transaction(["views", "meta"], "readwrite");
    t.objectStore("views").put(value, scope + "|" + key);
    t.objectStore("meta").put(scope, "scope");
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
  db.close();
}
export async function getView(scope, key) {
  const db = await open();
  const value = await new Promise((resolve, reject) => {
    const r = db
      .transaction("views")
      .objectStore("views")
      .get(scope + "|" + key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  db.close();
  return value;
}
export async function offlineScope() {
  const db = await open();
  const value = await new Promise((resolve) => {
    const r = db.transaction("meta").objectStore("meta").get("scope");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(null);
  });
  db.close();
  return value;
}
// Use the existing scoped store; no IndexedDB migration or private SW cache.
export async function saveAttachmentBlob(scope, type, key, blob) {
  const epoch = viewEpoch;
  const budget = type === "thumb" ? 8_000_000 : 24_000_000;
  if (blob.size > budget) return;
  // ArrayBuffer avoids WebKit Blob persistence failures; decoding stays lazy.
  const bytes = await blob.arrayBuffer(),
    db = await open();
  if (epoch !== viewEpoch) {
    db.close();
    return;
  }
  const prefix = scope + "|attachment-" + type + ":";
  const max = type === "thumb" ? 200 : 12;
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("views", "readwrite"),
        store = tx.objectStore("views");
      store.put(
        { bytes, contentType: blob.type, at: Date.now(), size: blob.size },
        prefix + key,
      );
      const records = [];
      const cursor = store.openCursor(
        IDBKeyRange.bound(prefix, prefix + "\uffff"),
      );
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (row) {
          records.push({
            key: row.key,
            at: row.value.at,
            size: row.value.size || 0,
          });
          row.continue();
          return;
        }
        records.sort((a, b) => b.at - a.at);
        let size = 0;
        for (let i = 0; i < records.length; i++) {
          size += records[i].size;
          if (i >= max || size > budget) store.delete(records[i].key);
        }
      };
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function getAttachmentBlob(scope, type, key) {
  const value = await getView(scope, "attachment-" + type + ":" + key);
  const ttl = type === "thumb" ? 30 * 86400_000 : 86400_000;
  return (value?.bytes || value?.blob) &&
    Date.now() - value.at >= 0 &&
    Date.now() - value.at < ttl
    ? value.blob || new Blob([value.bytes], { type: value.contentType })
    : null;
}
export async function clearOffline() {
  writeEpoch++;
  viewEpoch++;
  const db = await open();
  await new Promise((resolve, reject) => {
    const t = db.transaction(["views", "meta"], "readwrite");
    t.objectStore("views").clear();
    t.objectStore("meta").clear();
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
  db.close();
}
export async function savePersonal(scope, state) {
  const epoch = writeEpoch;
  const db = await open();
  if (epoch !== writeEpoch) {
    db.close();
    return;
  }
  try {
    await new Promise((resolve, reject) => {
      const t = db.transaction("meta", "readwrite");
      t.objectStore("meta").put(state, "personal:" + scope);
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}
export async function getPersonal(scope) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const r = db
        .transaction("meta")
        .objectStore("meta")
        .get("personal:" + scope);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}
export async function saveCompletionQueue(scope, queue) {
  const epoch = writeEpoch,
    db = await open();
  try {
    if (epoch !== writeEpoch) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction("meta", "readwrite");
      tx.objectStore("meta").put(queue, "homework-queue:" + scope);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function getCompletionQueue(scope) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const r = db
        .transaction("meta")
        .objectStore("meta")
        .get("homework-queue:" + scope);
      r.onsuccess = () => resolve(r.result || {});
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}
async function savePreferenceRecord(key, value) {
  const epoch = writeEpoch;
  const db = await open();
  if (epoch !== writeEpoch) {
    db.close();
    return;
  }
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("meta", "readwrite");
      tx.objectStore("meta").put(value, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
async function readPreferenceRecord(key) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const r = db.transaction("meta").objectStore("meta").get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}

export function savePreferences(scope, value) {
  return savePreferenceRecord("preferences:" + scope, {
    showWeekends: value.showWeekends === true,
    markHomework: value.markHomework !== false,
    showNextHomework: value.showNextHomework !== false,
  });
}
export async function getPreferences(scope) {
  return (
    (await readPreferenceRecord("preferences:" + scope)) || {
      showWeekends: false,
    }
  );
}

// Never put a binding, endpoint or subscription keys into the display cache.
export function savePushPreferences(
  scope,
  { enabled, grades, homework, messages, timetable },
) {
  return savePreferenceRecord("push:" + scope, {
    enabled: !!enabled,
    categories: {
      grades: !!grades,
      homework: !!homework,
      messages: !!messages,
      timetable: !!timetable,
    },
  });
}
export function getPushPreferences(scope) {
  return readPreferenceRecord("push:" + scope);
}

// Navigation metadata shares the same account scope and logout transaction as
// the existing offline views. No identity or access token goes into localStorage.
export async function saveRoute(scope, route) {
  const epoch = writeEpoch;
  const db = await open();
  if (epoch !== writeEpoch) {
    db.close();
    return;
  }
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("meta", "readwrite");
      tx.objectStore("meta").put(route, "route:" + scope);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function getRoute(scope) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const r = db
        .transaction("meta")
        .objectStore("meta")
        .get("route:" + scope);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}

// Only disposable read models and downloaded files live in views.
// Keep meta (including offline writes) intact even across concurrent saves.
function viewRange(scope) {
  if (!scope) throw new Error("missing-cache-scope");
  const prefix = scope + "|";
  return IDBKeyRange.bound(prefix, prefix + "\uffff");
}
export async function clearCachedViews(scope) {
  const range = viewRange(scope);
  viewEpoch++;
  const db = await open();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("views", "readwrite");
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      tx.objectStore("views").delete(range);
    });
  } finally {
    db.close();
  }
}

export async function cacheSizes(scope) {
  const range = viewRange(scope);
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const sizes = { views: 0, thumb: 0, original: 0 };
      const tx = db.transaction("views", "readonly");
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(sizes);
      const cursor = tx.objectStore("views").openCursor(range);
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        const entry = row.value;
        const type = row.key
          .slice(scope.length + 1)
          .match(/^attachment-(thumb|original):/)?.[1];
        if (type)
          sizes[type] +=
            entry.bytes?.byteLength ?? entry.blob?.size ?? entry.size ?? 0;
        else sizes.views += new Blob([JSON.stringify(entry)]).size;
        row.continue();
      };
    });
  } finally {
    db.close();
  }
}
