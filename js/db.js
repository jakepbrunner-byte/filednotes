/**
 * FieldNotes IndexedDB Storage, On-Device Photo Compression,
 * JSON Backup Export/Import, and Optional Supabase Cloud Sync.
 */
(function (root) {
  'use strict';

  const DB_NAME = 'fieldnotes_pwa_db';
  const DB_VERSION = 1;
  const STORES = ['notes', 'projectNotes', 'photos', 'properties', 'settings'];

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('notes')) {
          const store = db.createObjectStore('notes', { keyPath: 'id' });
          store.createIndex('by_date', 'dateKey', { unique: false });
          store.createIndex('by_timestamp', 'timestamp', { unique: false });
        }
        if (!db.objectStoreNames.contains('projectNotes')) {
          const store = db.createObjectStore('projectNotes', { keyPath: 'id' });
          store.createIndex('by_updated', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('photos')) {
          db.createObjectStore('photos', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('properties')) {
          db.createObjectStore('properties', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function txStore(storeName, mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result;
      try {
        result = fn(store);
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
  }

  async function getAll(storeName) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function getOne(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function putOne(storeName, value) {
    return txStore(storeName, 'readwrite', (store) => store.put(value));
  }

  async function deleteOne(storeName, key) {
    return txStore(storeName, 'readwrite', (store) => store.delete(key));
  }

  async function clearStore(storeName) {
    return txStore(storeName, 'readwrite', (store) => store.clear());
  }

  function generateId(prefix) {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return `${prefix}-${crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  /* ---------- Settings ---------- */
  async function loadSettings() {
    const rows = await getAll('settings');
    const merged = {
      ...root.FieldNotesData.DEFAULT_SETTINGS,
      customDictionary: root.FieldNotesData.DEFAULT_DICTIONARY.map((d) => ({ ...d }))
    };
    for (const row of rows) {
      if (row && row.key) {
        merged[row.key] = row.value;
      }
    }
    return merged;
  }

  async function saveSetting(key, value) {
    await putOne('settings', { key, value });
  }

  async function saveSettings(obj) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('settings', 'readwrite');
      const store = tx.objectStore('settings');
      for (const [key, value] of Object.entries(obj)) {
        store.put({ key, value });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /* ---------- Properties (12 Verified Columbus Boundaries) ---------- */
  async function loadProperties() {
    let props = await getAll('properties');
    if (!props.length) {
      await resetPropertiesToDefaults();
      props = await getAll('properties');
    } else {
      // Ensure any missing default Columbus properties are present without overwriting user edits
      const existingIds = new Set(props.map((p) => p.id));
      const missing = root.FieldNotesData.DEFAULT_PROPERTIES.filter((p) => !existingIds.has(p.id));
      if (missing.length) {
        for (const m of missing) {
          await putOne('properties', structuredClone(m));
        }
        props = await getAll('properties');
      }
    }
    // Preserve clean logical order (defaults first in canonical order, then custom)
    const orderMap = new Map(root.FieldNotesData.DEFAULT_PROPERTIES.map((p, idx) => [p.id, idx]));
    props.sort((a, b) => {
      const oa = orderMap.has(a.id) ? orderMap.get(a.id) : 999;
      const ob = orderMap.has(b.id) ? orderMap.get(b.id) : 999;
      if (oa !== ob) return oa - ob;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    return props;
  }

  async function saveProperty(prop) {
    const clean = {
      ...prop,
      updatedAt: new Date().toISOString()
    };
    await putOne('properties', clean);
    return clean;
  }

  async function deleteProperty(id) {
    await deleteOne('properties', id);
  }

  async function resetPropertiesToDefaults() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('properties', 'readwrite');
      const store = tx.objectStore('properties');
      store.clear();
      for (const prop of root.FieldNotesData.DEFAULT_PROPERTIES) {
        store.put(JSON.parse(JSON.stringify(prop)));
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /* ---------- Notes ---------- */
  async function loadAllNotes() {
    const notes = await getAll('notes');
    notes.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    return notes;
  }

  async function saveNote(note) {
    const item = {
      ...note,
      updatedAt: new Date().toISOString()
    };
    await putOne('notes', item);
    return item;
  }

  async function deleteNote(id) {
    const note = await getOne('notes', id);
    if (note && Array.isArray(note.photoIds)) {
      for (const pid of note.photoIds) {
        await deleteOne('photos', pid);
      }
    }
    await deleteOne('notes', id);
  }

  /* ---------- Project Notes ---------- */
  async function loadAllProjectNotes() {
    const list = await getAll('projectNotes');
    list.sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
    return list;
  }

  async function saveProjectNote(pNote) {
    const now = new Date().toISOString();
    const item = {
      id: pNote.id || generateId('proj'),
      title: pNote.title || 'Untitled Project Note',
      body: pNote.body || '',
      status: pNote.status || 'open',
      propertyId: pNote.propertyId || null,
      propertyName: pNote.propertyName || '',
      createdAt: pNote.createdAt || now,
      updatedAt: now
    };
    await putOne('projectNotes', item);
    return item;
  }

  async function deleteProjectNote(id) {
    await deleteOne('projectNotes', id);
  }

  /* ---------- On-Device Photo Compression & Storage ---------- */
  function compressImageFile(file, maxDimension = 1400, quality = 0.78) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDimension || height > maxDimension) {
            if (width >= height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const approxBytes = Math.round((dataUrl.length * 3) / 4);
          resolve({
            id: generateId('photo'),
            dataUrl,
            width,
            height,
            sizeBytes: approxBytes,
            createdAt: new Date().toISOString()
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function savePhoto(photoObj) {
    await putOne('photos', photoObj);
    return photoObj;
  }

  async function getPhoto(id) {
    return getOne('photos', id);
  }

  async function loadAllPhotosMap() {
    const list = await getAll('photos');
    const map = new Map();
    for (const p of list) map.set(p.id, p);
    return map;
  }

  async function deletePhoto(id) {
    await deleteOne('photos', id);
  }

  /* ---------- JSON Backup Export / Import ---------- */
  async function exportBackupJson(includePhotos = true) {
    const [notes, projectNotes, properties, settings, photos] = await Promise.all([
      getAll('notes'),
      getAll('projectNotes'),
      getAll('properties'),
      loadSettings(),
      includePhotos ? getAll('photos') : Promise.resolve([])
    ]);

    // Redact API keys only if user didn't want them? Keep settings intact for true backup,
    // except let's keep everything cleanly structured.
    return {
      app: 'FieldNotes',
      version: 1,
      exportedAt: new Date().toISOString(),
      counts: {
        notes: notes.length,
        projectNotes: projectNotes.length,
        properties: properties.length,
        photos: photos.length
      },
      data: {
        notes,
        projectNotes,
        properties,
        photos,
        settings
      }
    };
  }

  async function importBackupJson(jsonObj, mode = 'merge') {
    if (!jsonObj || !jsonObj.data) {
      throw new Error('Invalid FieldNotes backup JSON file.');
    }
    const { notes = [], projectNotes = [], properties = [], photos = [], settings = null } = jsonObj.data;

    if (mode === 'replace') {
      await Promise.all(STORES.map((s) => clearStore(s)));
    }

    let importedNotes = 0;
    let importedProjects = 0;
    let importedPhotos = 0;

    for (const ph of photos) {
      if (ph && ph.id && ph.dataUrl) {
        await putOne('photos', ph);
        importedPhotos++;
      }
    }
    for (const prop of properties) {
      if (prop && prop.id && prop.name) {
        await putOne('properties', prop);
      }
    }
    for (const n of notes) {
      if (n && n.id) {
        await putOne('notes', n);
        importedNotes++;
      }
    }
    for (const pn of projectNotes) {
      if (pn && pn.id) {
        await putOne('projectNotes', pn);
        importedProjects++;
      }
    }
    if (settings && typeof settings === 'object') {
      await saveSettings(settings);
    }

    return { importedNotes, importedProjects, importedPhotos };
  }

  /* ---------- Optional Free Supabase Cloud Sync (REST API, Zero-Build) ---------- */
  async function syncWithSupabase(settings) {
    const url = String(settings.supabaseUrl || '').trim().replace(/\/+$/, '');
    const key = String(settings.supabaseAnonKey || '').trim();
    const table = String(settings.supabaseTable || 'fieldnotes_sync').trim() || 'fieldnotes_sync';

    if (!url || !key) {
      throw new Error('Enter your Supabase Project URL and Anon Key in Settings first.');
    }

    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json'
    };

    // 1. Pull remote rows
    const pullRes = await fetch(`${url}/rest/v1/${encodeURIComponent(table)}?select=id,kind,payload,updated_at`, {
      method: 'GET',
      headers
    });
    if (!pullRes.ok) {
      const errText = await pullRes.text().catch(() => '');
      throw new Error(`Supabase pull failed (${pullRes.status}): ${errText.slice(0, 140)}`);
    }
    const remoteRows = await pullRes.json();

    const [localNotes, localProjects, localProps] = await Promise.all([
      getAll('notes'),
      getAll('projectNotes'),
      getAll('properties')
    ]);

    const localMap = new Map();
    for (const n of localNotes) localMap.set(`note:${n.id}`, { kind: 'note', payload: n, updated_at: n.updatedAt || n.timestamp });
    for (const p of localProjects) localMap.set(`project:${p.id}`, { kind: 'project', payload: p, updated_at: p.updatedAt || p.createdAt });
    for (const pr of localProps) localMap.set(`property:${pr.id}`, { kind: 'property', payload: pr, updated_at: pr.updatedAt || '2026-01-01T00:00:00.000Z' });

    const remoteMap = new Map();
    let pulledCount = 0;

    for (const row of remoteRows) {
      if (!row || !row.id || !row.payload) continue;
      remoteMap.set(row.id, row);
      const local = localMap.get(row.id);
      const remoteTime = new Date(row.updated_at || 0).getTime();
      const localTime = local ? new Date(local.updated_at || 0).getTime() : -1;

      if (!local || remoteTime > localTime) {
        if (row.kind === 'note') {
          await putOne('notes', row.payload);
          pulledCount++;
        } else if (row.kind === 'project') {
          await putOne('projectNotes', row.payload);
          pulledCount++;
        } else if (row.kind === 'property') {
          await putOne('properties', row.payload);
          pulledCount++;
        }
      }
    }

    // 2. Push newer local records
    const toPush = [];
    for (const [keyId, local] of localMap.entries()) {
      const remote = remoteMap.get(keyId);
      const localTime = new Date(local.updated_at || 0).getTime();
      const remoteTime = remote ? new Date(remote.updated_at || 0).getTime() : -1;
      if (!remote || localTime > remoteTime) {
        toPush.push({
          id: keyId,
          kind: local.kind,
          payload: local.payload,
          updated_at: local.updated_at || new Date().toISOString()
        });
      }
    }

    let pushedCount = 0;
    if (toPush.length) {
      const pushRes = await fetch(`${url}/rest/v1/${encodeURIComponent(table)}`, {
        method: 'POST',
        headers: {
          ...headers,
          Prefer: 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify(toPush)
      });
      if (!pushRes.ok) {
        const errText = await pushRes.text().catch(() => '');
        throw new Error(`Supabase push failed (${pushRes.status}): ${errText.slice(0, 140)}`);
      }
      pushedCount = toPush.length;
    }

    const syncedAt = new Date().toISOString();
    await saveSetting('lastSyncAt', syncedAt);

    return { pulledCount, pushedCount, syncedAt };
  }

  root.FieldNotesDB = {
    openDB,
    generateId,
    loadSettings,
    saveSetting,
    saveSettings,
    loadProperties,
    saveProperty,
    deleteProperty,
    resetPropertiesToDefaults,
    loadAllNotes,
    saveNote,
    deleteNote,
    loadAllProjectNotes,
    saveProjectNote,
    deleteProjectNote,
    compressImageFile,
    savePhoto,
    getPhoto,
    loadAllPhotosMap,
    deletePhoto,
    exportBackupJson,
    importBackupJson,
    syncWithSupabase
  };
})(window);
