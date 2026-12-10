/**
 * FieldNotes Main Application Controller
 * Zero-build offline-first PWA coordinating:
 * - Today (Categorized), Running Log, Project Notes, and Snow Storm / Driving Mode
 * - Global Search across ALL dates & Project Notes
 * - Voice Capture + Custom Triggers + Silence Countdown + Gemini 2.5 Flash Cleanup
 * - Exact 12 Columbus Point-in-Polygon GPS Geofencing + Pin Here + GeoJSON Paste
 * - On-Device Photo Compression + Photo Lightbox
 * - 1-Tap Rich HTML OneNote Copy + JSON Backup + Optional Supabase Cloud Sync
 * - URL Deep-Links (?action=record, ?action=snow, ?intake=TEXT)
 */
(function () {
  'use strict';

  const Data = window.FieldNotesData;
  const Geo = window.FieldNotesGeo;
  const DB = window.FieldNotesDB;
  const OneNote = window.FieldNotesOneNote;
  const Voice = window.FieldNotesVoice;

  /* ---------- Utilities ---------- */
  const $ = (id) => document.getElementById(id);

  function toLocalDateKey(d = new Date()) {
    const dt = d instanceof Date ? d : new Date(d);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function shiftDateKey(dateKey, deltaDays) {
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(y, m - 1, d + deltaDays);
    return toLocalDateKey(dt);
  }

  function formatDateHuman(dateKey) {
    const today = toLocalDateKey();
    const yesterday = shiftDateKey(today, -1);
    const tomorrow = shiftDateKey(today, 1);
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const short = dt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    if (dateKey === today) return `Today · ${short}`;
    if (dateKey === yesterday) return `Yesterday · ${short}`;
    if (dateKey === tomorrow) return `Tomorrow · ${short}`;
    return dt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  }

  function formatExactTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, duration = 2600) {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, duration);
  }

  /* ---------- Application State ---------- */
  const state = {
    view: 'today', // 'today' | 'log' | 'projects'
    snowOpen: false,
    selectedDate: toLocalDateKey(),
    searchQuery: '',
    logCategoryFilter: 'all',
    logPropertyFilter: 'all',
    logNewestFirst: true,
    projStatusFilter: 'all',
    projPropertyFilter: 'all',

    settings: { ...Data.DEFAULT_SETTINGS },
    properties: [],
    notes: [],
    projectNotes: [],
    photosMap: new Map(), // photoId -> photoObj

    pendingPhotos: [], // compressed photoObjs waiting on Quick Note bar
    attachTargetNoteId: null,
    editingNoteId: null,
    highlightNoteId: null,
    geojsonTargetPropId: null,
    importMode: 'merge',
    lightboxState: null, // { noteId, photoId }

    gps: {
      lat: null,
      lng: null,
      accuracy: null,
      updatedAt: null,
      match: null,
      status: 'searching' // 'searching' | 'locked' | 'off' | 'error'
    },

    voiceState: {
      mode: 'idle',
      standbyEnabled: false,
      lockedTimestamp: null,
      transcript: ''
    },

    wakeLockActive: false
  };

  let gpsWatchId = null;
  let snowClockInterval = null;
  let autoSyncTimer = null;

  /* ---------- Voice & Wake Lock Instances ---------- */
  const wakeLock = new Voice.WakeLockManager((active) => {
    state.wakeLockActive = active;
    updateWakeBadge();
  });

  const voice = new Voice.VoiceController({
    onStateChange(vs) {
      state.voiceState = vs;
      renderVoiceUI();
      if (vs.standbyEnabled || vs.mode === 'recording' || state.snowOpen) {
        wakeLock.acquire();
      } else if (!state.snowOpen) {
        wakeLock.release();
      }
    },
    onSilenceTick({ remainingSec, pct }) {
      const mainFill = $('mainSilenceFill');
      const mainLabel = $('mainSilenceLabel');
      const snowFill = $('snowSilenceFill');
      const snowText = $('snowSilenceText');
      if (mainFill) mainFill.style.width = `${pct}%`;
      if (mainLabel && state.voiceState.mode === 'recording') {
        mainLabel.textContent = `Auto-save in ${remainingSec.toFixed(1)}s`;
      }
      if (snowFill) snowFill.style.width = `${pct}%`;
      if (snowText && state.voiceState.mode === 'recording') {
        snowText.textContent = `Auto-save in ${remainingSec.toFixed(1)}s`;
      }
    },
    async onNoteCaptured({ rawText, strippedText, timestamp, reason, audioBlob }) {
      await handleCapturedVoiceNote({ rawText, strippedText, timestamp, reason, audioBlob });
    },
    onEmptyCancel(reason) {
      showToast(reason === 'timeout' ? 'Timed out with no speech — note cancelled' : 'No speech detected');
    },
    onError(msg) {
      showToast(msg, 3600);
    }
  });

  voice.setSettingsProvider(() => state.settings);

  /* ---------- Theme Handling ---------- */
  function applyTheme() {
    const mode = state.settings.theme || 'auto';
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = mode === 'dark' || (mode === 'auto' && prefersDark);
    document.documentElement.classList.toggle('dark', isDark);
  }

  /* ---------- GPS Boundary Watcher ---------- */
  function startGpsWatch() {
    stopGpsWatch();
    if (!state.settings.gpsEnabled) {
      state.gps.status = 'off';
      state.gps.match = null;
      renderGpsStatus();
      return;
    }
    if (!('geolocation' in navigator)) {
      state.gps.status = 'error';
      renderGpsStatus();
      return;
    }
    state.gps.status = 'searching';
    renderGpsStatus();

    const onPos = async (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      state.gps.lat = latitude;
      state.gps.lng = longitude;
      state.gps.accuracy = Math.round(accuracy || 0);
      state.gps.updatedAt = new Date().toISOString();
      state.gps.match = Geo.matchGpsToProperty(latitude, longitude, state.properties);
      state.gps.status = 'locked';
      renderGpsStatus();

      // Backfill freshly-imported ?intake= notes that had no spoken property name
      if (state.pendingGpsBackfillIds && state.pendingGpsBackfillIds.length && state.gps.match?.property) {
        const ids = state.pendingGpsBackfillIds.splice(0);
        const prop = state.gps.match.property;
        const src = state.gps.match.method === 'polygon' ? 'gps-polygon' : 'gps-pin';
        let updated = 0;
        for (const id of ids) {
          const note = state.notes.find((n) => n.id === id);
          if (note && !note.propertyId) {
            note.propertyId = prop.id;
            note.propertyName = prop.name;
            note.propertySource = src;
            note.gps = { lat: latitude, lng: longitude, accuracy: state.gps.accuracy };
            await DB.saveNote(note);
            updated++;
          }
        }
        if (updated > 0) {
          renderAllViews();
          scheduleAutoSync();
        }
      }
    };

    const onErr = () => {
      if (state.gps.lat === null) {
        state.gps.status = 'error';
      }
      renderGpsStatus();
    };

    navigator.geolocation.getCurrentPosition(onPos, onErr, {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 15000
    });

    gpsWatchId = navigator.geolocation.watchPosition(onPos, onErr, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 10000
    });
  }

  function stopGpsWatch() {
    if (gpsWatchId !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(gpsWatchId);
      gpsWatchId = null;
    }
  }

  function refreshGpsMatchOnly() {
    if (state.gps.lat !== null && state.gps.lng !== null) {
      state.gps.match = Geo.matchGpsToProperty(state.gps.lat, state.gps.lng, state.properties);
    }
    renderGpsStatus();
  }

  function renderGpsStatus() {
    const headerBtn = $('headerGpsBtn');
    const headerText = $('headerGpsText');
    const snowSite = $('snowGpsSite');
    const snowDetail = $('snowGpsDetail');

    headerBtn.classList.remove('locked', 'searching');

    if (!state.settings.gpsEnabled) {
      headerText.textContent = 'GPS Off';
      if (snowSite) snowSite.textContent = 'GPS Disabled in Settings';
      if (snowDetail) snowDetail.textContent = 'Spoken site names & manual dropdown still active';
      return;
    }

    if (state.gps.status === 'searching') {
      headerBtn.classList.add('searching');
      headerText.textContent = 'GPS locating…';
      if (snowSite) snowSite.textContent = 'Locating Columbus boundary…';
      if (snowDetail) snowDetail.textContent = 'Acquiring high-accuracy GPS fix';
      return;
    }

    if (state.gps.status === 'error') {
      headerText.textContent = 'GPS unavailable (tap retry)';
      if (snowSite) snowSite.textContent = 'GPS Signal Unavailable';
      if (snowDetail) snowDetail.textContent = 'Allow Location Services or speak site name in note';
      return;
    }

    headerBtn.classList.add('locked');
    const m = state.gps.match;
    const acc = state.gps.accuracy ? `±${state.gps.accuracy}m` : '';
    if (m && m.property) {
      const tag = m.method === 'polygon' ? 'Polygon' : `Pin ${m.distanceM}m`;
      headerText.textContent = `${m.property.name} · ${tag}`;
      if (snowSite) snowSite.textContent = `INSIDE: ${m.property.name}`;
      if (snowDetail) {
        const extra = m.method === 'polygon' ? `Exact boundary polygon · GPS ${acc}` : `Within ${m.distanceM}m pin radius · GPS ${acc}`;
        snowDetail.textContent = extra;
      }
    } else if (m && m.nearest && m.nearest.property) {
      const distStr = m.nearest.distanceM >= 1000
        ? `${(m.nearest.distanceM / 1000).toFixed(1)} km`
        : `${m.nearest.distanceM}m`;
      headerText.textContent = `Outside · ${m.nearest.property.name} (${distStr})`;
      if (snowSite) snowSite.textContent = 'Outside Client Boundaries';
      if (snowDetail) snowDetail.textContent = `Nearest: ${m.nearest.property.name} (${distStr}) · GPS ${acc}`;
    } else {
      headerText.textContent = `GPS locked ${acc}`;
      if (snowSite) snowSite.textContent = 'GPS Active';
      if (snowDetail) snowDetail.textContent = `Accuracy ${acc}`;
    }
  }

  /* ---------- Core Note Creation & Cleanup Pipeline ---------- */
  async function createAndSaveNote({
    rawText,
    categoryOverride = 'auto',
    manualPropertyId = 'auto',
    timestamp = new Date(),
    dateKeyOverride = null,
    photoObjs = [],
    source = 'typed',
    skipClean = false
  }) {
    const cleaned = skipClean
      ? String(rawText || '').trim()
      : Geo.cleanNoteText(rawText, {
          startTrigger: state.settings.startTrigger,
          stopTrigger: state.settings.stopTrigger,
          stripFillers: state.settings.stripFillers,
          dictionary: state.settings.customDictionary
        });

    if (!cleaned) return null;

    const category = (categoryOverride && categoryOverride !== 'auto')
      ? categoryOverride
      : Geo.classifyCategory(cleaned);

    // Priority: Manual dropdown > Spoken site name > GPS polygon/pin match
    const resolvedProp = Geo.resolvePropertyTag({
      manualPropertyId,
      text: cleaned,
      gps: state.gps.lat !== null ? { lat: state.gps.lat, lng: state.gps.lng } : null,
      properties: state.properties
    });

    const photoIds = [];
    for (const ph of photoObjs) {
      await DB.savePhoto(ph);
      state.photosMap.set(ph.id, ph);
      photoIds.push(ph.id);
    }

    const ts = timestamp instanceof Date ? timestamp : new Date(timestamp);
    const note = {
      id: DB.generateId('note'),
      dateKey: dateKeyOverride || toLocalDateKey(ts),
      timestamp: ts.toISOString(),
      text: cleaned,
      rawText: String(rawText || ''),
      category,
      propertyId: resolvedProp.propertyId,
      propertyName: resolvedProp.propertyName,
      propertySource: resolvedProp.propertySource,
      gps: state.gps.lat !== null
        ? { lat: state.gps.lat, lng: state.gps.lng, accuracy: state.gps.accuracy }
        : null,
      photoIds,
      done: false,
      source,
      updatedAt: new Date().toISOString()
    };

    const saved = await DB.saveNote(note);
    state.notes.unshift(saved);
    state.notes.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    scheduleAutoSync();
    return saved;
  }

  async function handleCapturedVoiceNote({ rawText, strippedText, timestamp, reason, audioBlob }) {
    let textToUse = strippedText;
    let usedGemini = false;

    // Optional Google Gemini 2.5 Flash noisy-cab audio/transcript cleanup
    if (state.settings.geminiApiKey && state.settings.geminiCleanupEnabled && navigator.onLine) {
      try {
        showToast('Cleaning cab audio with Gemini 2.5 Flash…', 1800);
        const aiText = await Voice.cleanupWithGemini({
          apiKey: state.settings.geminiApiKey,
          rawTranscript: strippedText,
          audioBlob,
          properties: state.properties,
          dictionary: state.settings.customDictionary
        });
        if (aiText) {
          textToUse = aiText;
          usedGemini = true;
        }
      } catch (err) {
        console.warn('Gemini cleanup fallback to local:', err);
      }
    }

    // Use quick-bar selections only when not in Snow Mode
    const catOverride = state.snowOpen ? 'auto' : $('quickCategorySelect').value;
    const propOverride = state.snowOpen ? 'auto' : $('quickPropertySelect').value;

    const saved = await createAndSaveNote({
      rawText: textToUse,
      categoryOverride: catOverride,
      manualPropertyId: propOverride,
      timestamp,
      dateKeyOverride: state.snowOpen ? toLocalDateKey(timestamp) : state.selectedDate,
      source: usedGemini ? 'voice-gemini' : 'voice'
    });

    if (saved) {
      state.highlightNoteId = saved.id;
      setTimeout(() => {
        if (state.highlightNoteId === saved.id) {
          state.highlightNoteId = null;
          renderAllViews();
        }
      }, 2400);

      renderAllViews();
      const siteSuffix = saved.propertyName ? ` · ${saved.propertyName}` : '';
      const catLabel = Data.CATEGORIES[saved.category]?.label || saved.category;
      showToast(`Saved to ${catLabel}${siteSuffix}${usedGemini ? ' (Gemini)' : ''}`);
    }
  }

  /* ---------- Auto-Sync (Optional Supabase) ---------- */
  function scheduleAutoSync() {
    if (!state.settings.supabaseAutoSync || !state.settings.supabaseUrl || !state.settings.supabaseAnonKey) {
      return;
    }
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(async () => {
      if (!navigator.onLine) return;
      try {
        const res = await DB.syncWithSupabase(state.settings);
        state.settings.lastSyncAt = res.syncedAt;
        if (res.pulledCount > 0) {
          await reloadAllDataFromDB();
          renderAllViews();
        }
      } catch (err) {
        console.warn('Auto-sync failed:', err);
      }
    }, 1800);
  }

  async function reloadAllDataFromDB() {
    const [settings, properties, notes, projectNotes, photosMap] = await Promise.all([
      DB.loadSettings(),
      DB.loadProperties(),
      DB.loadAllNotes(),
      DB.loadAllProjectNotes(),
      DB.loadAllPhotosMap()
    ]);
    state.settings = settings;
    state.properties = properties;
    state.notes = notes;
    state.projectNotes = projectNotes;
    state.photosMap = photosMap;
    populatePropertySelects();
    refreshGpsMatchOnly();
  }

  /* ---------- Populate Property Dropdowns ---------- */
  function populatePropertySelects() {
    const quickSel = $('quickPropertySelect');
    const prevQuick = quickSel.value;
    quickSel.innerHTML = `<option value="auto">Auto Site (Spoken / GPS)</option>` +
      state.properties.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('') +
      `<option value="__none__">No Property Tag</option>`;
    if ([...quickSel.options].some((o) => o.value === prevQuick)) {
      quickSel.value = prevQuick;
    }

    const filterHtml = `<option value="all">All Sites</option>` +
      state.properties.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('') +
      `<option value="__untagged__">Untagged</option>`;

    const logSel = $('logPropertyFilter');
    const prevLog = logSel.value;
    logSel.innerHTML = filterHtml;
    if ([...logSel.options].some((o) => o.value === prevLog)) logSel.value = prevLog;

    const projSel = $('projPropertyFilter');
    const prevProj = projSel.value;
    projSel.innerHTML = filterHtml;
    if ([...projSel.options].some((o) => o.value === prevProj)) projSel.value = prevProj;
  }

  /* ---------- Render Voice & Snow Mode Controls ---------- */
  function updateWakeBadge() {
    const badge = $('snowWakeBadge');
    if (!badge) return;
    badge.textContent = state.wakeLockActive ? 'Screen Awake ✓' : 'Wake Lock Off';
    badge.style.opacity = state.wakeLockActive ? '1' : '0.65';
  }

  function renderVoiceUI() {
    const { mode, standbyEnabled, lockedTimestamp, transcript } = state.voiceState;
    const s = state.settings;

    $('hintStartTrigger').textContent = s.startTrigger || 'Bravo Note';
    $('hintStopTrigger').textContent = s.stopTrigger || 'Roger Done';
    $('hintTimeoutSec').textContent = `${s.silenceTimeoutSec || 8}s`;

    // Main Standby Toggle
    const stBtn = $('standbyToggleBtn');
    stBtn.classList.toggle('active', standbyEnabled);
    stBtn.setAttribute('aria-pressed', String(standbyEnabled));
    $('standbyToggleLabel').textContent = standbyEnabled ? 'Voice Standby: ON' : 'Voice Standby: OFF';

    // Main Record Pad
    const pad = $('mainRecordBtn');
    const title = $('mainRecordTitle');
    const sub = $('mainRecordSub');
    const lockedEl = $('mainLockedTime');
    const liveBox = $('mainLiveBox');
    const liveText = $('mainLiveText');

    pad.classList.remove('recording', 'standby');

    if (mode === 'recording') {
      pad.classList.add('recording');
      title.textContent = 'Recording — Tap or Say Stop Trigger';
      sub.textContent = `Say “${s.stopTrigger}” to save cleanly · auto-saves after ${s.silenceTimeoutSec}s silence`;
      lockedEl.textContent = `LOCKED TIME: ${formatExactTime(lockedTimestamp || new Date())}`;
      lockedEl.classList.remove('hidden');
      liveBox.classList.remove('hidden');
      liveText.textContent = transcript || 'Listening… speak your field note now';
    } else if (mode === 'standby') {
      pad.classList.add('standby');
      title.textContent = `Standby Armed — Say “${s.startTrigger}”`;
      sub.textContent = 'Hands-free listening active · or tap here to record immediately';
      lockedEl.classList.add('hidden');
      liveBox.classList.add('hidden');
    } else {
      title.textContent = 'Tap to Record Note';
      sub.textContent = `Say “${s.stopTrigger}” or tap again to save`;
      lockedEl.classList.add('hidden');
      liveBox.classList.add('hidden');
    }

    // Snow Mode Pad
    const snowPad = $('snowRecordPad');
    const snowTitle = $('snowPadTitle');
    const snowSub = $('snowPadSub');
    const snowLocked = $('snowLockedTime');
    const snowTx = $('snowTranscriptBox');
    const snowSil = $('snowSilenceWrap');
    const snowStBtn = $('snowStandbyBtn');
    const snowRecRow = $('snowRecControls');

    snowPad.classList.remove('recording', 'standby');
    snowStBtn.classList.toggle('active', standbyEnabled);
    snowStBtn.textContent = standbyEnabled ? 'Voice Standby: ON' : 'Voice Standby: OFF';

    if (mode === 'recording') {
      snowPad.classList.add('recording');
      snowTitle.textContent = 'RECORDING NOTE';
      snowSub.textContent = `Say “${s.stopTrigger}” or tap pad to save`;
      snowLocked.textContent = `LOCKED: ${formatExactTime(lockedTimestamp || new Date())}`;
      snowLocked.classList.remove('hidden');
      snowTx.classList.remove('hidden');
      snowTx.textContent = transcript || 'Listening in cab…';
      snowSil.classList.remove('hidden');
      snowRecRow.classList.remove('hidden');
    } else if (mode === 'standby') {
      snowPad.classList.add('standby');
      snowTitle.textContent = `SAY “${(s.startTrigger || 'Bravo Note').toUpperCase()}”`;
      snowSub.textContent = 'Hands-free standby active · tap pad anytime';
      snowLocked.classList.add('hidden');
      snowTx.classList.add('hidden');
      snowSil.classList.add('hidden');
      snowRecRow.classList.add('hidden');
    } else {
      snowTitle.textContent = 'TAP TO RECORD';
      snowSub.textContent = `Turn on Standby to say “${s.startTrigger}” → “${s.stopTrigger}”`;
      snowLocked.classList.add('hidden');
      snowTx.classList.add('hidden');
      snowSil.classList.add('hidden');
      snowRecRow.classList.add('hidden');
    }
  }

  /* ---------- Shared Note Card Renderer (Today, Running Log, Search) ---------- */
  function renderNoteCardHtml(note, { showDateBadge = false, showJumpDate = false } = {}) {
    const isEditing = state.editingNoteId === note.id;
    const isHighlight = state.highlightNoteId === note.id;

    const sourceBadgeMap = {
      'gps-polygon': 'GPS',
      'gps-pin': 'Pin',
      spoken: 'Spoken',
      manual: 'Manual'
    };
    const propSrc = sourceBadgeMap[note.propertySource] || '';

    const propOptionsHtml = `<option value="__none__">No Property</option>` +
      state.properties.map((p) =>
        `<option value="${esc(p.id)}" ${p.id === note.propertyId ? 'selected' : ''}>${esc(p.name)}</option>`
      ).join('');

    const photosHtml = (note.photoIds && note.photoIds.length)
      ? `<div class="note-photos-row">${note.photoIds.map((pid) => {
          const ph = state.photosMap.get(pid);
          if (!ph) return '';
          return `<img src="${ph.dataUrl}" class="note-photo-thumb" data-action="open-lightbox" data-note-id="${esc(note.id)}" data-photo-id="${esc(pid)}" alt="Site photo">`;
        }).join('')}</div>`
      : '';

    const bodyHtml = isEditing
      ? `<textarea class="textarea-input note-inline-editor" data-role="inline-editor" data-note-id="${esc(note.id)}">${esc(note.text)}</textarea>
         <div class="quick-controls-row" style="margin-top:6px;">
           <button type="button" class="btn btn-primary btn-sm" data-action="save-edit" data-note-id="${esc(note.id)}">Save</button>
           <button type="button" class="btn btn-secondary btn-sm" data-action="cancel-edit" data-note-id="${esc(note.id)}">Cancel</button>
         </div>`
      : `<div class="note-body-text" data-action="start-edit" data-note-id="${esc(note.id)}" title="Tap to edit note">${esc(note.text)}</div>`;

    return `
      <article class="note-item ${note.done ? 'done' : ''} ${isHighlight ? 'highlight' : ''}" data-note-id="${esc(note.id)}">
        <div class="note-top-line">
          <input type="checkbox" class="note-check" data-action="toggle-done" data-note-id="${esc(note.id)}" ${note.done ? 'checked' : ''} aria-label="Mark done">
          <div class="note-content">
            <div class="note-meta-row">
              <span class="note-time mono">${esc(formatExactTime(note.timestamp))}</span>
              ${showDateBadge ? `<span class="note-date-badge">${esc(note.dateKey)}</span>` : ''}
              <select class="prop-chip ${note.propertyName ? '' : 'untagged'}" data-action="change-prop" data-note-id="${esc(note.id)}" aria-label="Property tag">
                ${propOptionsHtml}
              </select>
              ${propSrc && note.propertyName ? `<span class="prop-source-tag">${esc(propSrc)}</span>` : ''}
            </div>
            ${bodyHtml}
            ${photosHtml}
          </div>
        </div>
        <div class="note-actions-row">
          <div class="resort-pills" role="group" aria-label="Re-sort category">
            <button type="button" class="resort-pill ${note.category === 'maintenance' ? 'active-maintenance' : ''}" data-action="set-cat" data-cat="maintenance" data-note-id="${esc(note.id)}">Maint</button>
            <button type="button" class="resort-pill ${note.category === 'office' ? 'active-office' : ''}" data-action="set-cat" data-cat="office" data-note-id="${esc(note.id)}">Office</button>
            <button type="button" class="resort-pill ${note.category === 'personal' ? 'active-personal' : ''}" data-action="set-cat" data-cat="personal" data-note-id="${esc(note.id)}">Personal</button>
          </div>
          <div class="note-mini-actions">
            ${showJumpDate ? `<button type="button" class="mini-btn" data-action="jump-date" data-date="${esc(note.dateKey)}">Open Day</button>` : ''}
            <button type="button" class="mini-btn" data-action="attach-photo" data-note-id="${esc(note.id)}" title="Add photo">+ Photo</button>
            <button type="button" class="mini-btn" data-action="copy-note" data-note-id="${esc(note.id)}" title="Copy for OneNote">OneNote</button>
            <button type="button" class="mini-btn danger" data-action="delete-note" data-note-id="${esc(note.id)}" title="Delete note">Del</button>
          </div>
        </div>
      </article>
    `;
  }

  /* ---------- Render View 1: Today ---------- */
  function renderTodayView() {
    $('datePickerInput').value = state.selectedDate;
    $('dateHumanLabel').textContent = formatDateHuman(state.selectedDate);
    $('jumpTodayBtn').classList.toggle('hidden', state.selectedDate === toLocalDateKey());

    const dayNotes = state.notes
      .filter((n) => n.dateKey === state.selectedDate)
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    const groups = {
      maintenance: dayNotes.filter((n) => n.category === 'maintenance'),
      office: dayNotes.filter((n) => n.category === 'office'),
      personal: dayNotes.filter((n) => n.category === 'personal')
    };

    $('countMaintenance').textContent = groups.maintenance.length;
    $('countOffice').textContent = groups.office.length;
    $('countPersonal').textContent = groups.personal.length;

    const renderList = (elId, arr, emptyText) => {
      const el = $(elId);
      if (!arr.length) {
        el.innerHTML = `<div class="empty-cat">${emptyText}</div>`;
      } else {
        el.innerHTML = arr.map((n) => renderNoteCardHtml(n)).join('');
      }
    };

    renderList('listMaintenance', groups.maintenance, 'No maintenance notes for this day.');
    renderList('listOffice', groups.office, 'No office or follow-up notes for this day.');
    renderList('listPersonal', groups.personal, 'No personal notes for this day.');
  }

  /* ---------- Render View 2: Running Log ---------- */
  function getFilteredRunningLogNotes() {
    return state.notes.filter((n) => {
      if (state.logCategoryFilter !== 'all' && n.category !== state.logCategoryFilter) return false;
      if (state.logPropertyFilter === '__untagged__' && n.propertyId) return false;
      if (state.logPropertyFilter !== 'all' && state.logPropertyFilter !== '__untagged__' && n.propertyId !== state.logPropertyFilter) return false;
      return true;
    });
  }

  function renderRunningLogView() {
    const container = $('runningLogContainer');
    const filtered = getFilteredRunningLogNotes();
    $('logSortToggleBtn').textContent = state.logNewestFirst ? 'Newest First' : 'Oldest First';

    if (!filtered.length) {
      container.innerHTML = `<div class="card empty-cat">No notes match the selected Running Log filters.</div>`;
      return;
    }

    const byDate = new Map();
    for (const n of filtered) {
      if (!byDate.has(n.dateKey)) byDate.set(n.dateKey, []);
      byDate.get(n.dateKey).push(n);
    }

    const dates = [...byDate.keys()].sort((a, b) =>
      state.logNewestFirst ? b.localeCompare(a) : a.localeCompare(b)
    );

    container.innerHTML = dates.map((dk) => {
      const items = byDate.get(dk).sort((a, b) =>
        state.logNewestFirst
          ? new Date(b.timestamp) - new Date(a.timestamp)
          : new Date(a.timestamp) - new Date(b.timestamp)
      );
      return `
        <div class="day-group-card">
          <div class="day-group-header">
            <span>${esc(formatDateHuman(dk))} (${items.length})</span>
            <button type="button" class="btn btn-secondary btn-sm" data-action="copy-day-key" data-date="${esc(dk)}">Copy Day</button>
          </div>
          <div class="notes-list">
            ${items.map((n) => renderNoteCardHtml(n)).join('')}
          </div>
        </div>
      `;
    }).join('');
  }

  /* ---------- Render View 3: Project Notes ---------- */
  function renderProjectNotesView() {
    const container = $('projectNotesContainer');
    const filtered = state.projectNotes.filter((p) => {
      if (state.projStatusFilter !== 'all' && p.status !== state.projStatusFilter) return false;
      if (state.projPropertyFilter === '__untagged__' && p.propertyId) return false;
      if (state.projPropertyFilter !== 'all' && state.projPropertyFilter !== '__untagged__' && p.propertyId !== state.projPropertyFilter) return false;
      return true;
    });

    if (!filtered.length) {
      container.innerHTML = `<div class="card empty-cat">No Project Notes yet. Tap <strong>+ New Project Note</strong> for multi-line bids, enhancements, or long site walks.</div>`;
      return;
    }

    container.innerHTML = filtered.map((p) => {
      const propOptions = `<option value="">No Site Tag</option>` +
        state.properties.map((pr) => `<option value="${esc(pr.id)}" ${pr.id === p.propertyId ? 'selected' : ''}>${esc(pr.name)}</option>`).join('');
      const statusOptions = Data.PROJECT_STATUSES.map((st) =>
        `<option value="${esc(st.id)}" ${st.id === p.status ? 'selected' : ''}>${esc(st.label)}</option>`
      ).join('');
      const updatedStr = new Date(p.updatedAt || p.createdAt).toLocaleString([], {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
      });

      return `
        <article class="project-card" data-proj-id="${esc(p.id)}">
          <div class="project-header">
            <input type="text" class="project-title-input" value="${esc(p.title)}" data-proj-field="title" data-proj-id="${esc(p.id)}" placeholder="Project title (e.g., Easton Oval Fall Enhancement Bid)">
            <div class="filter-group">
              <select class="status-pill status-${esc(p.status)}" data-proj-field="status" data-proj-id="${esc(p.id)}" aria-label="Status">
                ${statusOptions}
              </select>
              <select class="select-input" style="padding:4px 8px;font-size:12px;" data-proj-field="propertyId" data-proj-id="${esc(p.id)}" aria-label="Property">
                ${propOptions}
              </select>
            </div>
          </div>
          <textarea class="textarea-input project-body-textarea" data-proj-field="body" data-proj-id="${esc(p.id)}" placeholder="Multi-line scratchpad: specs, plant counts, bid notes, follow-ups…&#10;- Tip: Lines starting with '- ' become ☐ checkboxes in OneNote!">${esc(p.body)}</textarea>
          <div class="quick-controls-row" style="justify-content:space-between;">
            <span class="field-help">Updated ${esc(updatedStr)}</span>
            <div class="note-mini-actions">
              <button type="button" class="btn btn-onenote btn-sm" data-proj-action="copy" data-proj-id="${esc(p.id)}">Copy for OneNote</button>
              <button type="button" class="btn btn-danger btn-sm" data-proj-action="delete" data-proj-id="${esc(p.id)}">Delete</button>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  /* ---------- Render View 4: Snow Storm / Driving Mode ---------- */
  function renderSnowRecentNotes() {
    const todayKey = toLocalDateKey();
    const todayNotes = state.notes.filter((n) => n.dateKey === todayKey);
    $('snowTodayCount').textContent = `${todayNotes.length} today`;

    const recent = state.notes.slice(0, 8);
    const list = $('snowRecentList');
    if (!recent.length) {
      list.innerHTML = `<div class="snow-note-card" style="text-align:center;color:#94a39b;">No notes yet. Tap the giant pad above or turn on Voice Standby.</div>`;
      return;
    }

    list.innerHTML = recent.map((n) => `
      <div class="snow-note-card" data-note-id="${esc(n.id)}">
        <div class="snow-note-meta">
          <span class="mono">${esc(formatExactTime(n.timestamp))} ${n.dateKey !== todayKey ? `· ${esc(n.dateKey)}` : ''}</span>
          <span class="snow-note-site">${esc(n.propertyName || 'Untagged Site')}</span>
        </div>
        <div class="snow-note-text">${esc(n.text)}</div>
        <div class="snow-cat-row">
          <button type="button" class="snow-cat-btn ${n.category === 'maintenance' ? 'active-maintenance' : ''}" data-action="set-cat" data-cat="maintenance" data-note-id="${esc(n.id)}">Maint</button>
          <button type="button" class="snow-cat-btn ${n.category === 'office' ? 'active-office' : ''}" data-action="set-cat" data-cat="office" data-note-id="${esc(n.id)}">Office</button>
          <button type="button" class="snow-cat-btn ${n.category === 'personal' ? 'active-personal' : ''}" data-action="set-cat" data-cat="personal" data-note-id="${esc(n.id)}">Personal</button>
        </div>
      </div>
    `).join('');
  }

  function openSnowMode() {
    state.snowOpen = true;
    $('snowOverlay').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    wakeLock.acquire();
    updateSnowClock();
    if (snowClockInterval) clearInterval(snowClockInterval);
    snowClockInterval = setInterval(updateSnowClock, 250);
    renderVoiceUI();
    renderGpsStatus();
    renderSnowRecentNotes();
  }

  function closeSnowMode() {
    state.snowOpen = false;
    $('snowOverlay').classList.add('hidden');
    document.body.style.overflow = '';
    if (snowClockInterval) {
      clearInterval(snowClockInterval);
      snowClockInterval = null;
    }
    if (!state.voiceState.standbyEnabled && state.voiceState.mode === 'idle') {
      wakeLock.release();
    }
    renderAllViews();
  }

  function updateSnowClock() {
    const now = new Date();
    $('snowClock').textContent = now.toLocaleTimeString([], {
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    $('snowDate').textContent = now.toLocaleDateString([], {
      weekday: 'long', month: 'short', day: 'numeric', year: 'numeric'
    });
  }

  /* ---------- Global Search Across ALL Dates & Project Notes ---------- */
  function renderGlobalSearch() {
    const q = state.searchQuery.trim().toLowerCase();
    const panel = $('searchResultsSection');
    const clearBtn = $('clearSearchBtn');
    clearBtn.classList.toggle('hidden', !q);

    if (!q) {
      panel.classList.add('hidden');
      $('viewToday').classList.toggle('hidden', state.view !== 'today');
      $('viewLog').classList.toggle('hidden', state.view !== 'log');
      $('viewProjects').classList.toggle('hidden', state.view !== 'projects');
      return;
    }

    // Hide main views while showing unified global search results
    $('viewToday').classList.add('hidden');
    $('viewLog').classList.add('hidden');
    $('viewProjects').classList.add('hidden');
    panel.classList.remove('hidden');

    const matchedNotes = state.notes.filter((n) =>
      `${n.text} ${n.propertyName} ${n.category} ${n.dateKey}`.toLowerCase().includes(q)
    );
    const matchedProjects = state.projectNotes.filter((p) =>
      `${p.title} ${p.body} ${p.propertyName} ${p.status}`.toLowerCase().includes(q)
    );

    const total = matchedNotes.length + matchedProjects.length;
    let html = `
      <div class="search-results-header">
        <span>Found ${total} match${total === 1 ? '' : 'es'} across all dates &amp; Project Notes</span>
        <button type="button" class="btn btn-secondary btn-sm" id="closeSearchInlineBtn">Back to View</button>
      </div>
    `;

    if (!total) {
      html += `<div class="card empty-cat">No field notes or project notes match “${esc(state.searchQuery)}”.</div>`;
    } else {
      if (matchedProjects.length) {
        html += `<div class="day-group-card">
          <div class="day-group-header"><span>Project Notes (${matchedProjects.length})</span></div>
          <div class="notes-list">
            ${matchedProjects.map((p) => `
              <div class="note-item">
                <div class="note-meta-row">
                  <span class="status-pill status-${esc(p.status)}">${esc(p.status)}</span>
                  ${p.propertyName ? `<span class="prop-chip">${esc(p.propertyName)}</span>` : ''}
                  <strong>${esc(p.title)}</strong>
                </div>
                <div class="note-body-text" style="white-space:pre-wrap;">${esc((p.body || '').slice(0, 240))}${(p.body || '').length > 240 ? '…' : ''}</div>
                <div class="note-mini-actions">
                  <button type="button" class="mini-btn" data-action="open-project-view">Open in Projects</button>
                  <button type="button" class="mini-btn" data-proj-action="copy" data-proj-id="${esc(p.id)}">Copy for OneNote</button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>`;
      }

      if (matchedNotes.length) {
        html += `<div class="day-group-card">
          <div class="day-group-header"><span>Field Notes Across All Dates (${matchedNotes.length})</span></div>
          <div class="notes-list">
            ${matchedNotes.map((n) => renderNoteCardHtml(n, { showDateBadge: true, showJumpDate: true })).join('')}
          </div>
        </div>`;
      }
    }

    panel.innerHTML = html;
    const inlineClose = $('closeSearchInlineBtn');
    if (inlineClose) {
      inlineClose.addEventListener('click', () => {
        state.searchQuery = '';
        $('globalSearchInput').value = '';
        renderGlobalSearch();
      });
    }
  }

  /* ---------- Switch Views ---------- */
  function setActiveView(viewName) {
    state.view = viewName;
    if (state.searchQuery) {
      state.searchQuery = '';
      $('globalSearchInput').value = '';
    }
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    renderGlobalSearch();
    renderAllViews();
  }

  function renderAllViews() {
    renderTodayView();
    renderRunningLogView();
    renderProjectNotesView();
    if (state.snowOpen) renderSnowRecentNotes();
    if (state.searchQuery.trim()) renderGlobalSearch();
    renderVoiceUI();
  }

  /* ---------- Pending Photos UI (Quick Note Bar) ---------- */
  function renderPendingPhotos() {
    const strip = $('pendingPhotosStrip');
    if (!state.pendingPhotos.length) {
      strip.classList.add('hidden');
      strip.innerHTML = '';
      return;
    }
    strip.classList.remove('hidden');
    strip.innerHTML = state.pendingPhotos.map((ph, idx) => `
      <div class="pending-photo-chip">
        <img src="${ph.dataUrl}" alt="Pending photo">
        <button type="button" class="pending-photo-remove" data-remove-pending="${idx}" aria-label="Remove photo">✕</button>
      </div>
    `).join('');
  }

  /* ---------- Photo Lightbox ---------- */
  function openPhotoLightbox(noteId, photoId) {
    const ph = state.photosMap.get(photoId);
    if (!ph) return;
    state.lightboxState = { noteId, photoId };
    $('lightboxImg').src = ph.dataUrl;
    const kb = Math.round((ph.sizeBytes || 0) / 1024);
    $('lightboxMeta').textContent = `${ph.width || '?'}×${ph.height || '?'} · ~${kb} KB compressed`;
    $('lightboxDownloadLink').href = ph.dataUrl;
    $('lightboxDownloadLink').download = `fieldnote-${photoId}.jpg`;
    $('photoLightbox').classList.remove('hidden');
  }

  function closePhotoLightbox() {
    state.lightboxState = null;
    $('photoLightbox').classList.add('hidden');
  }

  /* ---------- Eloquent Paste Modal ---------- */
  function parseEloquentChunks(text, mode) {
    const raw = String(text || '').trim();
    if (!raw) return [];
    if (mode === 'single') return [raw];
    if (mode === 'paragraph') {
      return raw.split(/\r?\n\s*\r?\n+/).map((s) => s.trim()).filter(Boolean);
    }
    return raw.split(/\r?\n/).map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim()).filter(Boolean);
  }

  function renderEloquentPreview() {
    const raw = $('eloquentInput').value;
    const mode = $('eloquentSplitMode').value;
    const chunks = parseEloquentChunks(raw, mode);
    $('eloquentCountBadge').textContent = `${chunks.length} note${chunks.length === 1 ? '' : 's'} ready`;

    const list = $('eloquentPreviewList');
    if (!chunks.length) {
      list.innerHTML = '';
      return;
    }

    list.innerHTML = chunks.slice(0, 25).map((chunk) => {
      const cleaned = Geo.cleanNoteText(chunk, {
        startTrigger: state.settings.startTrigger,
        stopTrigger: state.settings.stopTrigger,
        stripFillers: state.settings.stripFillers,
        dictionary: state.settings.customDictionary
      });
      const cat = Geo.classifyCategory(cleaned);
      const prop = Geo.resolvePropertyTag({
        manualPropertyId: 'auto',
        text: cleaned,
        gps: state.gps.lat !== null ? { lat: state.gps.lat, lng: state.gps.lng } : null,
        properties: state.properties
      });
      const catLabel = Data.CATEGORIES[cat]?.label || cat;
      return `
        <div class="eloquent-preview-item">
          <div class="note-meta-row" style="margin:0;">
            <span class="resort-pill active-${cat}">${esc(catLabel)}</span>
            ${prop.propertyName ? `<span class="prop-chip">${esc(prop.propertyName)}</span>` : ''}
          </div>
          <div>${esc(cleaned)}</div>
        </div>
      `;
    }).join('');
  }

  /* ---------- Settings Modal Rendering ---------- */
  function openSettingsModal() {
    const s = state.settings;
    $('setStartTrigger').value = s.startTrigger || 'Bravo Note';
    $('setStopTrigger').value = s.stopTrigger || 'Roger Done';
    $('setSilenceTimeout').value = s.silenceTimeoutSec || 8;
    $('setSilenceTimeoutVal').textContent = `${s.silenceTimeoutSec || 8} seconds`;
    $('setSoundEnabled').checked = s.soundEnabled !== false;
    $('setStripFillers').checked = s.stripFillers !== false;
    $('setGpsEnabled').checked = s.gpsEnabled !== false;

    $('setGeminiKey').value = s.geminiApiKey || '';
    $('setGeminiEnabled').checked = Boolean(s.geminiCleanupEnabled);

    $('setSupaUrl').value = s.supabaseUrl || '';
    $('setSupaKey').value = s.supabaseAnonKey || '';
    $('setSupaTable').value = s.supabaseTable || 'fieldnotes_sync';
    $('setSupaAuto').checked = Boolean(s.supabaseAutoSync);
    $('supaLastSyncLabel').textContent = s.lastSyncAt
      ? `Last synced ${new Date(s.lastSyncAt).toLocaleString()}`
      : 'Never synced';

    renderSettingsProperties();
    renderSettingsDictionary();
    renderDeepLinksGuide();
    $('settingsModal').classList.remove('hidden');
  }

  function renderSettingsProperties() {
    const list = $('settingsPropertiesList');
    const defaultIds = new Set(Data.DEFAULT_PROPERTIES.map((p) => p.id));

    list.innerHTML = state.properties.map((p) => {
      const polyCount = Array.isArray(p.polygons) ? p.polygons.length : 0;
      const vertCount = polyCount ? p.polygons.reduce((acc, r) => acc + (r?.length || 0), 0) : 0;
      const areaSqM = polyCount ? Math.round(Geo.ringAreaSqMeters(p.polygons[0])) : 0;
      const isDefault = defaultIds.has(p.id);

      return `
        <div class="prop-card" data-prop-card="${esc(p.id)}">
          <div class="prop-card-top">
            <div>
              <div class="prop-card-name">${esc(p.name)}</div>
              <div class="prop-card-meta mono">
                Pin: ${Number(p.lat).toFixed(5)}, ${Number(p.lng).toFixed(5)} (${p.radiusMeters || 200}m) ·
                ${polyCount ? `${polyCount} poly (${vertCount} pts · ${(areaSqM / 4046.86).toFixed(1)} ac)` : 'No polygon'}
              </div>
            </div>
            <div class="header-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-prop-action="pin-here" data-prop-id="${esc(p.id)}" title="Set pin to current GPS location">Pin Here</button>
              <button type="button" class="btn btn-secondary btn-sm" data-prop-action="geojson" data-prop-id="${esc(p.id)}" title="Paste GeoJSON boundary">GeoJSON</button>
              ${!isDefault ? `<button type="button" class="btn btn-danger btn-sm" data-prop-action="delete-prop" data-prop-id="${esc(p.id)}">Del</button>` : ''}
            </div>
          </div>
          <div class="field-group">
            <label class="field-help">Spoken aliases (comma-separated, longest-first matching)</label>
            <input type="text" class="text-input" style="padding:6px 9px;font-size:12.5px;" data-prop-aliases="${esc(p.id)}" value="${esc((p.aliases || []).join(', '))}">
          </div>
        </div>
      `;
    }).join('');
  }

  function renderSettingsDictionary() {
    const list = $('settingsDictList');
    const dict = state.settings.customDictionary || [];
    list.innerHTML = dict.map((entry, idx) => `
      <div class="dict-row">
        <span class="mono">${esc(entry.from)}</span>
        <span style="color:var(--text-muted);">→</span>
        <strong>${esc(entry.to)}</strong>
        <button type="button" class="mini-btn danger" data-dict-del="${idx}" aria-label="Remove">✕</button>
      </div>
    `).join('');
  }

  function renderDeepLinksGuide() {
    const base = `${window.location.origin}${window.location.pathname}`;
    const links = [
      { label: 'Instant Voice Record', url: `${base}?action=record` },
      { label: 'Snow Storm / Driving Mode', url: `${base}?action=snow` },
      { label: 'Multi-Line Queue Intake (Auto-Dedupes)', url: `${base}?intake=` },
      { label: 'Auto-Cleared File Intake (No Dedupe)', url: `${base}?dedupe=0&intake=` }
    ];
    const historyCount = Array.isArray(state.settings.importedIntakeHistory)
      ? state.settings.importedIntakeHistory.length
      : 0;
    $('deepLinksBox').innerHTML = links.map((l) => `
      <div class="toggle-row" style="padding:8px 10px;">
        <div style="min-width:0;overflow:hidden;">
          <div style="font-weight:700;font-size:12.5px;">${esc(l.label)}</div>
          <div class="mono field-help" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(l.url)}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-copy-text="${esc(l.url)}">Copy</button>
      </div>
    `).join('') + `
      <div class="toggle-row" style="padding:8px 10px;">
        <div>
          <div style="font-weight:700;font-size:12.5px;">Queue Deduplication Memory</div>
          <div class="field-help">${historyCount} previously imported queue line${historyCount === 1 ? '' : 's'} remembered (14-day window)</div>
        </div>
        <button type="button" id="resetIntakeHistoryBtn" class="btn btn-secondary btn-sm">Clear Memory</button>
      </div>
    `;
    const resetBtn = $('resetIntakeHistoryBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', async () => {
        state.settings.importedIntakeHistory = [];
        await DB.saveSetting('importedIntakeHistory', []);
        renderDeepLinksGuide();
        showToast('Cleared queue deduplication memory');
      });
    }
  }

  /* ---------- URL Deep-Links (?action=record, ?action=snow, ?intake=TEXT) ---------- */
  const QUEUE_TITLE_IGNORELIST = new Set([
    'fieldnotes queue',
    'fieldnotesqueue',
    'field notes queue',
    'truck notes',
    'daily notes',
    'dailynotes'
  ]);

  function splitIntakeLines(rawIntake) {
    return String(rawIntake || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^[\s\-*•☐☑✓]+/, '').trim())
      .filter((line) => {
        if (!line) return false;
        const norm = Geo.normalizeForMatch(line);
        if (!norm || QUEUE_TITLE_IGNORELIST.has(norm)) return false;
        return true;
      });
  }

  async function handleUrlDeepLinks() {
    const params = new URLSearchParams(window.location.search);
    const action = (params.get('action') || '').toLowerCase();
    const intake = params.get('intake');
    const dedupeEnabled = params.get('dedupe') !== '0';

    if (intake && intake.trim()) {
      const lines = splitIntakeLines(intake);
      const nowMs = Date.now();
      const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

      // Load & prune rolling 14-day queue import history for occurrence-aware deduplication
      let history = Array.isArray(state.settings.importedIntakeHistory)
        ? state.settings.importedIntakeHistory.filter((item) => item && item.key && (nowMs - Number(item.at || 0)) < FOURTEEN_DAYS_MS)
        : [];

      const priorCounts = new Map();
      for (const item of history) {
        priorCounts.set(item.key, (priorCounts.get(item.key) || 0) + 1);
      }

      const batchSeen = new Map();
      const newlySaved = [];
      let skippedCount = 0;

      for (let i = 0; i < lines.length; i++) {
        const rawLine = lines[i];
        const cleaned = Geo.cleanNoteText(rawLine, {
          startTrigger: state.settings.startTrigger,
          stopTrigger: state.settings.stopTrigger,
          stripFillers: state.settings.stripFillers,
          dictionary: state.settings.customDictionary
        });
        if (!cleaned) continue;

        const key = Geo.normalizeForMatch(cleaned);
        const occNum = (batchSeen.get(key) || 0) + 1;
        batchSeen.set(key, occNum);

        if (dedupeEnabled && occNum <= (priorCounts.get(key) || 0)) {
          skippedCount++;
          continue;
        }

        const saved = await createAndSaveNote({
          rawText: cleaned,
          timestamp: new Date(nowMs + newlySaved.length * 1000),
          source: 'intake',
          skipClean: true
        });
        if (saved) {
          newlySaved.push(saved);
          if (dedupeEnabled && key) {
            history.push({ key, at: nowMs });
          }
        }
      }

      if (dedupeEnabled) {
        if (history.length > 500) history = history.slice(-500);
        state.settings.importedIntakeHistory = history;
        await DB.saveSetting('importedIntakeHistory', history);
      }

      if (newlySaved.length) {
        const latest = newlySaved[newlySaved.length - 1];
        state.selectedDate = latest.dateKey;
        state.highlightNoteId = latest.id;

        // Allow GPS to backfill untagged notes for 8s on cold launch
        const untaggedIds = newlySaved.filter((n) => !n.propertyId).map((n) => n.id);
        if (untaggedIds.length && state.gps.lat === null && state.settings.gpsEnabled) {
          state.pendingGpsBackfillIds = untaggedIds;
          setTimeout(() => { state.pendingGpsBackfillIds = []; }, 8000);
        }

        renderAllViews();
        if (newlySaved.length === 1 && skippedCount === 0) {
          showToast(`Intake saved to ${Data.CATEGORIES[latest.category]?.label}${latest.propertyName ? ` · ${latest.propertyName}` : ''}`, 3400);
        } else {
          const skipMsg = skippedCount ? ` (skipped ${skippedCount} already imported)` : '';
          showToast(`Imported ${newlySaved.length} new note${newlySaved.length === 1 ? '' : 's'}${skipMsg}`, 3800);
        }
      } else if (skippedCount > 0) {
        showToast(`All ${skippedCount} queued note${skippedCount === 1 ? '' : 's'} were already imported`, 3400);
      }

      // Clean URL so refresh doesn't re-import
      window.history.replaceState({}, document.title, window.location.pathname);
      return;
    }

    if (action === 'snow') {
      openSnowMode();
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (action === 'record') {
      setActiveView('today');
      const started = voice.startRecording();
      if (!started) {
        showToast('Tap the big green Record button to allow microphone access', 3400);
      }
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }

  /* ---------- Event Listeners ---------- */
  function bindEvents() {
    // View navigation (desktop + mobile)
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => setActiveView(btn.dataset.view));
    });

    // Snow Mode open/close
    $('openSnowBtn').addEventListener('click', openSnowMode);
    $('mobileSnowTabBtn').addEventListener('click', openSnowMode);
    $('exitSnowBtn').addEventListener('click', closeSnowMode);

    // Header GPS refresh
    $('headerGpsBtn').addEventListener('click', () => {
      startGpsWatch();
      showToast('Refreshing GPS boundary fix…', 1500);
    });
    $('snowGpsRefreshBtn').addEventListener('click', () => {
      startGpsWatch();
      showToast('Refreshing GPS…', 1400);
    });

    // Theme toggle
    $('themeToggleBtn').addEventListener('click', async () => {
      const currentlyDark = document.documentElement.classList.contains('dark');
      state.settings.theme = currentlyDark ? 'light' : 'dark';
      await DB.saveSetting('theme', state.settings.theme);
      applyTheme();
      showToast(currentlyDark ? 'Light daylight theme' : 'Dark cab theme', 1400);
    });

    // Global Search
    $('globalSearchInput').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderGlobalSearch();
    });
    $('clearSearchBtn').addEventListener('click', () => {
      state.searchQuery = '';
      $('globalSearchInput').value = '';
      renderGlobalSearch();
    });

    // Date Navigation
    $('prevDayBtn').addEventListener('click', () => {
      state.selectedDate = shiftDateKey(state.selectedDate, -1);
      renderTodayView();
    });
    $('nextDayBtn').addEventListener('click', () => {
      state.selectedDate = shiftDateKey(state.selectedDate, 1);
      renderTodayView();
    });
    $('datePickerInput').addEventListener('change', (e) => {
      if (e.target.value) {
        state.selectedDate = e.target.value;
        renderTodayView();
      }
    });
    $('jumpTodayBtn').addEventListener('click', () => {
      state.selectedDate = toLocalDateKey();
      renderTodayView();
    });

    // Voice Controls (Today + Snow Mode)
    $('mainRecordBtn').addEventListener('click', () => voice.toggleRecord());
    $('mainCancelRecBtn').addEventListener('click', () => voice.cancelRecording());
    $('mainSaveRecBtn').addEventListener('click', () => voice.commitRecording('manual'));
    $('standbyToggleBtn').addEventListener('click', () => {
      voice.setStandby(!state.voiceState.standbyEnabled);
    });

    $('snowRecordPad').addEventListener('click', () => voice.toggleRecord());
    $('snowStandbyBtn').addEventListener('click', () => {
      voice.setStandby(!state.voiceState.standbyEnabled);
    });
    $('snowCancelBtn').addEventListener('click', () => voice.cancelRecording());
    $('snowForceSaveBtn').addEventListener('click', () => voice.commitRecording('manual'));
    $('snowSecondaryActionBtn').addEventListener('click', async () => {
      const todayKey = toLocalDateKey();
      const dayNotes = state.notes.filter((n) => n.dateKey === todayKey);
      if (!dayNotes.length) return showToast('No notes logged today yet');
      await OneNote.copyRichPayload(OneNote.buildDay(todayKey, dayNotes));
      showToast('Copied today’s notes for OneNote!');
    });

    // Quick Note Typing Form
    $('quickNoteForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('quickNoteInput');
      const raw = input.value.trim();
      if (!raw && !state.pendingPhotos.length) return;

      const textToSave = raw || 'Site photo attached';
      const saved = await createAndSaveNote({
        rawText: textToSave,
        categoryOverride: $('quickCategorySelect').value,
        manualPropertyId: $('quickPropertySelect').value,
        timestamp: new Date(),
        dateKeyOverride: state.selectedDate,
        photoObjs: state.pendingPhotos,
        source: 'typed'
      });

      input.value = '';
      state.pendingPhotos = [];
      renderPendingPhotos();
      if (saved) {
        renderAllViews();
        showToast(`Added to ${Data.CATEGORIES[saved.category]?.label}${saved.propertyName ? ` · ${saved.propertyName}` : ''}`);
      }
    });

    // Quick Photo Attachment (On-device Canvas Compression)
    $('quickPhotoBtn').addEventListener('click', () => $('quickPhotoInput').click());
    $('quickPhotoInput').addEventListener('change', async (e) => {
      const files = [...(e.target.files || [])];
      e.target.value = '';
      for (const f of files) {
        try {
          const compressed = await DB.compressImageFile(f);
          state.pendingPhotos.push(compressed);
        } catch (err) {
          showToast('Could not process photo');
        }
      }
      renderPendingPhotos();
      if (files.length) showToast(`Compressed ${files.length} photo${files.length > 1 ? 's' : ''} ready to attach`);
    });

    $('pendingPhotosStrip').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-pending]');
      if (!btn) return;
      state.pendingPhotos.splice(Number(btn.dataset.removePending), 1);
      renderPendingPhotos();
    });

    // Attach Photo to Existing Note
    $('attachNotePhotoInput').addEventListener('change', async (e) => {
      const files = [...(e.target.files || [])];
      e.target.value = '';
      const noteId = state.attachTargetNoteId;
      state.attachTargetNoteId = null;
      if (!noteId || !files.length) return;

      const note = state.notes.find((n) => n.id === noteId);
      if (!note) return;

      note.photoIds = Array.isArray(note.photoIds) ? note.photoIds : [];
      for (const f of files) {
        try {
          const compressed = await DB.compressImageFile(f);
          await DB.savePhoto(compressed);
          state.photosMap.set(compressed.id, compressed);
          note.photoIds.push(compressed.id);
        } catch (_) {}
      }
      await DB.saveNote(note);
      scheduleAutoSync();
      renderAllViews();
      showToast(`Attached ${files.length} compressed photo${files.length > 1 ? 's' : ''}`);
    });

    // "+ Long Project Note" button from Today Quick Bar
    $('quickNewProjectBtn').addEventListener('click', async () => {
      await createNewProjectNote();
      setActiveView('projects');
    });
    $('newProjectBtn').addEventListener('click', createNewProjectNote);

    // OneNote Copy Day & Category buttons
    $('copyDayOneNoteBtn').addEventListener('click', async () => {
      const dayNotes = state.notes.filter((n) => n.dateKey === state.selectedDate);
      if (!dayNotes.length) return showToast('No notes on this date to copy');
      await OneNote.copyRichPayload(OneNote.buildDay(state.selectedDate, dayNotes));
      showToast('Day copied with rich OneNote formatting!');
    });

    document.querySelectorAll('.copy-cat-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cat = btn.dataset.cat;
        const group = state.notes.filter((n) => n.dateKey === state.selectedDate && n.category === cat);
        if (!group.length) return showToast(`No ${Data.CATEGORIES[cat].label} notes to copy`);
        await OneNote.copyRichPayload(OneNote.buildCategorySection(state.selectedDate, cat, group));
        showToast(`${Data.CATEGORIES[cat].label} copied for OneNote!`);
      });
    });

    // Running Log Filters & Copy
    $('logCategoryFilter').addEventListener('change', (e) => {
      state.logCategoryFilter = e.target.value;
      renderRunningLogView();
    });
    $('logPropertyFilter').addEventListener('change', (e) => {
      state.logPropertyFilter = e.target.value;
      renderRunningLogView();
    });
    $('logSortToggleBtn').addEventListener('click', () => {
      state.logNewestFirst = !state.logNewestFirst;
      renderRunningLogView();
    });
    $('copyRunningLogBtn').addEventListener('click', async () => {
      const filtered = getFilteredRunningLogNotes();
      if (!filtered.length) return showToast('No notes in current log filter');
      const parts = [];
      if (state.logCategoryFilter !== 'all') parts.push(Data.CATEGORIES[state.logCategoryFilter]?.label);
      if (state.logPropertyFilter !== 'all') {
        const pr = state.properties.find((p) => p.id === state.logPropertyFilter);
        parts.push(pr ? pr.name : 'Untagged');
      }
      await OneNote.copyRichPayload(OneNote.buildRunningLog(filtered, parts.join(' · ')));
      showToast(`Copied ${filtered.length} Running Log notes for OneNote!`);
    });

    // Project Notes Filters
    $('projStatusFilter').addEventListener('change', (e) => {
      state.projStatusFilter = e.target.value;
      renderProjectNotesView();
    });
    $('projPropertyFilter').addEventListener('change', (e) => {
      state.projPropertyFilter = e.target.value;
      renderProjectNotesView();
    });

    // Delegated Actions across Notes (Today, Running Log, Search, Snow Mode)
    document.addEventListener('click', async (e) => {
      const actionEl = e.target.closest('[data-action]');
      if (actionEl) {
        const action = actionEl.dataset.action;
        const noteId = actionEl.dataset.noteId;
        const note = noteId ? state.notes.find((n) => n.id === noteId) : null;

        if (action === 'set-cat' && note) {
          note.category = actionEl.dataset.cat;
          await DB.saveNote(note);
          scheduleAutoSync();
          renderAllViews();
          showToast(`Moved to ${Data.CATEGORIES[note.category].label}`, 1300);
          return;
        }
        if (action === 'start-edit' && note) {
          state.editingNoteId = note.id;
          renderAllViews();
          const ta = document.querySelector(`textarea[data-role="inline-editor"][data-note-id="${note.id}"]`);
          if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
          return;
        }
        if (action === 'save-edit' && note) {
          const ta = document.querySelector(`textarea[data-role="inline-editor"][data-note-id="${note.id}"]`);
          if (ta && ta.value.trim()) {
            note.text = ta.value.trim();
            await DB.saveNote(note);
            scheduleAutoSync();
          }
          state.editingNoteId = null;
          renderAllViews();
          showToast('Note updated', 1200);
          return;
        }
        if (action === 'cancel-edit') {
          state.editingNoteId = null;
          renderAllViews();
          return;
        }
        if (action === 'copy-note' && note) {
          await OneNote.copyRichPayload(OneNote.buildSingleNote(note));
          showToast('Note copied for OneNote!');
          return;
        }
        if (action === 'attach-photo' && note) {
          state.attachTargetNoteId = note.id;
          $('attachNotePhotoInput').click();
          return;
        }
        if (action === 'open-lightbox' && note) {
          openPhotoLightbox(note.id, actionEl.dataset.photoId);
          return;
        }
        if (action === 'delete-note' && note) {
          if (!confirm('Delete this note?')) return;
          await DB.deleteNote(note.id);
          state.notes = state.notes.filter((n) => n.id !== note.id);
          renderAllViews();
          showToast('Note deleted', 1300);
          return;
        }
        if (action === 'copy-day-key') {
          const dk = actionEl.dataset.date;
          const dayNotes = state.notes.filter((n) => n.dateKey === dk);
          await OneNote.copyRichPayload(OneNote.buildDay(dk, dayNotes));
          showToast(`Copied ${dk} for OneNote!`);
          return;
        }
        if (action === 'jump-date') {
          state.selectedDate = actionEl.dataset.date;
          setActiveView('today');
          return;
        }
        if (action === 'open-project-view') {
          setActiveView('projects');
          return;
        }
      }

      // Project Note buttons
      const projAct = e.target.closest('[data-proj-action]');
      if (projAct) {
        const pid = projAct.dataset.projId;
        const pNote = state.projectNotes.find((p) => p.id === pid);
        if (!pNote) return;
        if (projAct.dataset.projAction === 'copy') {
          await OneNote.copyRichPayload(OneNote.buildProjectNote(pNote));
          showToast('Project Note copied for OneNote!');
        } else if (projAct.dataset.projAction === 'delete') {
          if (!confirm(`Delete Project Note "${pNote.title}"?`)) return;
          await DB.deleteProjectNote(pid);
          state.projectNotes = state.projectNotes.filter((p) => p.id !== pid);
          renderAllViews();
          showToast('Project Note deleted');
        }
        return;
      }

      // Close Modals
      const closeBtn = e.target.closest('[data-close]');
      if (closeBtn) {
        $(closeBtn.dataset.close).classList.add('hidden');
        return;
      }

      // Copy text buttons (deep links)
      const copyTxt = e.target.closest('[data-copy-text]');
      if (copyTxt) {
        await OneNote.copyRichPayload({ html: copyTxt.dataset.copyText, text: copyTxt.dataset.copyText });
        showToast('Copied link to clipboard!');
        return;
      }
    });

    // Delegated Change Events (Checkboxes, Inline Property Select, Project Note fields)
    document.addEventListener('change', async (e) => {
      const target = e.target;
      if (target.dataset.action === 'toggle-done') {
        const note = state.notes.find((n) => n.id === target.dataset.noteId);
        if (!note) return;
        note.done = target.checked;
        await DB.saveNote(note);
        scheduleAutoSync();
        renderAllViews();
        return;
      }

      if (target.dataset.action === 'change-prop') {
        const note = state.notes.find((n) => n.id === target.dataset.noteId);
        if (!note) return;
        const val = target.value;
        if (val === '__none__') {
          note.propertyId = null;
          note.propertyName = '';
          note.propertySource = 'manual';
        } else {
          const prop = state.properties.find((p) => p.id === val);
          if (prop) {
            note.propertyId = prop.id;
            note.propertyName = prop.name;
            note.propertySource = 'manual';
          }
        }
        await DB.saveNote(note);
        scheduleAutoSync();
        renderAllViews();
        return;
      }

      if (target.dataset.projField) {
        await handleProjectFieldUpdate(target);
      }
    });

    // Auto-save Project Note typing on blur / debounced input
    let projSaveTimer = null;
    document.addEventListener('input', (e) => {
      if (e.target.dataset.projField === 'title' || e.target.dataset.projField === 'body') {
        const el = e.target;
        clearTimeout(projSaveTimer);
        projSaveTimer = setTimeout(() => handleProjectFieldUpdate(el, false), 450);
      }
    });

    // Inline editor keyboard shortcuts (Ctrl/Cmd+Enter saves, Escape cancels)
    document.addEventListener('keydown', async (e) => {
      if (e.target.dataset.role === 'inline-editor') {
        if (e.key === 'Escape') {
          state.editingNoteId = null;
          renderAllViews();
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
          e.preventDefault();
          const note = state.notes.find((n) => n.id === e.target.dataset.noteId);
          if (note && e.target.value.trim()) {
            note.text = e.target.value.trim();
            await DB.saveNote(note);
            scheduleAutoSync();
          }
          state.editingNoteId = null;
          renderAllViews();
        }
      }
    });

    // Lightbox controls
    $('lightboxCloseBtn').addEventListener('click', closePhotoLightbox);
    $('photoLightbox').addEventListener('click', (e) => {
      if (e.target === $('photoLightbox')) closePhotoLightbox();
    });
    $('lightboxDeleteBtn').addEventListener('click', async () => {
      if (!state.lightboxState) return;
      if (!confirm('Remove this photo from the note?')) return;
      const { noteId, photoId } = state.lightboxState;
      const note = state.notes.find((n) => n.id === noteId);
      if (note && Array.isArray(note.photoIds)) {
        note.photoIds = note.photoIds.filter((id) => id !== photoId);
        await DB.saveNote(note);
      }
      await DB.deletePhoto(photoId);
      state.photosMap.delete(photoId);
      closePhotoLightbox();
      renderAllViews();
      showToast('Photo removed');
    });

    // Eloquent Paste Modal
    $('openEloquentBtn').addEventListener('click', () => {
      $('eloquentInput').value = '';
      renderEloquentPreview();
      $('eloquentModal').classList.remove('hidden');
      setTimeout(() => $('eloquentInput').focus(), 80);
    });
    $('eloquentInput').addEventListener('input', renderEloquentPreview);
    $('eloquentSplitMode').addEventListener('change', renderEloquentPreview);
    $('eloquentImportBtn').addEventListener('click', async () => {
      const chunks = parseEloquentChunks($('eloquentInput').value, $('eloquentSplitMode').value);
      if (!chunks.length) return showToast('Paste some dictated text first');
      let count = 0;
      const now = Date.now();
      for (let i = 0; i < chunks.length; i++) {
        const saved = await createAndSaveNote({
          rawText: chunks[i],
          timestamp: new Date(now + i * 1000),
          dateKeyOverride: state.selectedDate,
          source: 'eloquent'
        });
        if (saved) count++;
      }
      $('eloquentModal').classList.add('hidden');
      renderAllViews();
      showToast(`Imported ${count} auto-sorted note${count === 1 ? '' : 's'}!`);
    });

    // Settings Modal & Tabs
    $('openSettingsBtn').addEventListener('click', openSettingsModal);
    document.querySelectorAll('.settings-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.settings-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        document.querySelectorAll('.stab-panel').forEach((p) => p.classList.add('hidden'));
        $(`stab-${tab.dataset.stab}`).classList.remove('hidden');
      });
    });

    // Voice settings bindings
    const saveVoiceSetting = async (key, value) => {
      state.settings[key] = value;
      await DB.saveSetting(key, value);
      renderVoiceUI();
    };
    $('setStartTrigger').addEventListener('change', (e) => saveVoiceSetting('startTrigger', e.target.value.trim() || 'Bravo Note'));
    $('setStopTrigger').addEventListener('change', (e) => saveVoiceSetting('stopTrigger', e.target.value.trim() || 'Roger Done'));
    $('setSilenceTimeout').addEventListener('input', (e) => {
      const val = Number(e.target.value);
      $('setSilenceTimeoutVal').textContent = `${val} seconds`;
      saveVoiceSetting('silenceTimeoutSec', val);
    });
    $('setSoundEnabled').addEventListener('change', (e) => saveVoiceSetting('soundEnabled', e.target.checked));
    $('setStripFillers').addEventListener('change', (e) => saveVoiceSetting('stripFillers', e.target.checked));
    $('setGpsEnabled').addEventListener('change', async (e) => {
      await saveVoiceSetting('gpsEnabled', e.target.checked);
      startGpsWatch();
    });
    $('testStartChimeBtn').addEventListener('click', () => Voice.Chimes.start());
    $('testSaveChimeBtn').addEventListener('click', () => Voice.Chimes.save());

    // Sites Tab: Pin Here, GeoJSON, Aliases, Add Site, Reset 12 Defaults
    $('settingsPropertiesList').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-prop-action]');
      if (!btn) return;
      const pid = btn.dataset.propId;
      const prop = state.properties.find((p) => p.id === pid);
      if (!prop) return;

      if (btn.dataset.propAction === 'pin-here') {
        if (!('geolocation' in navigator)) return showToast('Geolocation not supported');
        btn.disabled = true;
        btn.textContent = 'Pinning…';
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            prop.lat = Number(pos.coords.latitude.toFixed(6));
            prop.lng = Number(pos.coords.longitude.toFixed(6));
            await DB.saveProperty(prop);
            refreshGpsMatchOnly();
            renderSettingsProperties();
            scheduleAutoSync();
            showToast(`Pinned ${prop.name} to current GPS!`);
          },
          () => {
            btn.disabled = false;
            btn.textContent = 'Pin Here';
            showToast('Could not read GPS location');
          },
          { enableHighAccuracy: true, timeout: 10000 }
        );
      } else if (btn.dataset.propAction === 'geojson') {
        state.geojsonTargetPropId = prop.id;
        $('geojsonModalTitle').textContent = `GeoJSON Boundary — ${prop.name}`;
        $('geojsonTextarea').value = prop.polygons && prop.polygons.length
          ? JSON.stringify({ type: 'Polygon', coordinates: prop.polygons }, null, 2)
          : '';
        $('geojsonStatusMsg').textContent = 'Paste a FeatureCollection, Feature, Polygon, MultiPolygon, or [[lng, lat], ...] array.';
        $('geojsonModal').classList.remove('hidden');
      } else if (btn.dataset.propAction === 'delete-prop') {
        if (!confirm(`Delete custom site "${prop.name}"?`)) return;
        await DB.deleteProperty(prop.id);
        state.properties = state.properties.filter((p) => p.id !== prop.id);
        populatePropertySelects();
        refreshGpsMatchOnly();
        renderSettingsProperties();
      }
    });

    $('settingsPropertiesList').addEventListener('change', async (e) => {
      const pid = e.target.dataset.propAliases;
      if (!pid) return;
      const prop = state.properties.find((p) => p.id === pid);
      if (!prop) return;
      prop.aliases = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
      await DB.saveProperty(prop);
      scheduleAutoSync();
      showToast(`Saved aliases for ${prop.name}`, 1300);
    });

    $('addPropertyBtn').addEventListener('click', async () => {
      const name = prompt('Enter new client property name:');
      if (!name || !name.trim()) return;
      const newProp = {
        id: DB.generateId('prop'),
        name: name.trim(),
        aliases: [],
        lat: state.gps.lat ?? 40.0502,
        lng: state.gps.lng ?? -82.9115,
        radiusMeters: 250,
        polygons: []
      };
      await DB.saveProperty(newProp);
      state.properties.push(newProp);
      populatePropertySelects();
      renderSettingsProperties();
      scheduleAutoSync();
      showToast(`Added ${newProp.name} — tap Pin Here or GeoJSON to calibrate`);
    });

    $('resetDefaultPropsBtn').addEventListener('click', async () => {
      if (!confirm('Reset all properties back to the 12 verified Columbus, OH site boundaries?')) return;
      await DB.resetPropertiesToDefaults();
      state.properties = await DB.loadProperties();
      populatePropertySelects();
      refreshGpsMatchOnly();
      renderSettingsProperties();
      showToast('Restored all 12 Columbus boundaries!');
    });

    // Save GeoJSON Boundary Modal
    $('saveGeojsonBtn').addEventListener('click', async () => {
      const prop = state.properties.find((p) => p.id === state.geojsonTargetPropId);
      if (!prop) return;
      try {
        const rings = Geo.parseGeoJsonBoundaries($('geojsonTextarea').value);
        prop.polygons = rings;
        if ($('geojsonUpdateCentroid').checked && rings[0]) {
          const c = Geo.ringCentroid(rings[0]);
          if (c) { prop.lat = c.lat; prop.lng = c.lng; }
        }
        await DB.saveProperty(prop);
        refreshGpsMatchOnly();
        renderSettingsProperties();
        scheduleAutoSync();
        $('geojsonModal').classList.add('hidden');
        showToast(`Saved ${rings.length} GeoJSON polygon${rings.length > 1 ? 's' : ''} for ${prop.name}!`);
      } catch (err) {
        $('geojsonStatusMsg').textContent = err.message;
        showToast(err.message, 3200);
      }
    });

    // Dictionary Tab
    $('addDictEntryBtn').addEventListener('click', async () => {
      const from = $('dictFromInput').value.trim();
      const to = $('dictToInput').value.trim();
      if (!from || !to) return;
      state.settings.customDictionary.unshift({ from, to });
      await DB.saveSetting('customDictionary', state.settings.customDictionary);
      $('dictFromInput').value = '';
      $('dictToInput').value = '';
      renderSettingsDictionary();
      showToast(`Added "${from}" → "${to}"`);
    });
    $('settingsDictList').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-dict-del]');
      if (!btn) return;
      state.settings.customDictionary.splice(Number(btn.dataset.dictDel), 1);
      await DB.saveSetting('customDictionary', state.settings.customDictionary);
      renderSettingsDictionary();
    });

    // Gemini & Supabase Cloud Settings
    $('setGeminiKey').addEventListener('change', (e) => saveVoiceSetting('geminiApiKey', e.target.value.trim()));
    $('setGeminiEnabled').addEventListener('change', (e) => saveVoiceSetting('geminiCleanupEnabled', e.target.checked));
    $('setSupaUrl').addEventListener('change', (e) => saveVoiceSetting('supabaseUrl', e.target.value.trim()));
    $('setSupaKey').addEventListener('change', (e) => saveVoiceSetting('supabaseAnonKey', e.target.value.trim()));
    $('setSupaTable').addEventListener('change', (e) => saveVoiceSetting('supabaseTable', e.target.value.trim() || 'fieldnotes_sync'));
    $('setSupaAuto').addEventListener('change', (e) => saveVoiceSetting('supabaseAutoSync', e.target.checked));

    $('copySupaSqlBtn').addEventListener('click', async () => {
      const sql = $('supaSqlSnippet').textContent;
      await OneNote.copyRichPayload({ html: `<pre>${esc(sql)}</pre>`, text: sql });
      showToast('Supabase SQL copied!');
    });

    $('supaSyncNowBtn').addEventListener('click', async () => {
      const btn = $('supaSyncNowBtn');
      btn.disabled = true;
      btn.textContent = 'Syncing…';
      try {
        const res = await DB.syncWithSupabase(state.settings);
        state.settings.lastSyncAt = res.syncedAt;
        $('supaLastSyncLabel').textContent = `Last synced ${new Date(res.syncedAt).toLocaleString()}`;
        await reloadAllDataFromDB();
        renderAllViews();
        showToast(`Synced! Pulled ${res.pulledCount}, pushed ${res.pushedCount}`);
      } catch (err) {
        showToast(err.message, 4000);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sync Now';
      }
    });

    // Backup Export & Import
    $('exportJsonBtn').addEventListener('click', async () => {
      const includePhotos = $('exportIncludePhotos').checked;
      const backup = await DB.exportBackupJson(includePhotos);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fieldnotes-backup-${toLocalDateKey()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`Exported ${backup.counts.notes} notes & ${backup.counts.projectNotes} projects`);
    });

    $('importJsonMergeBtn').addEventListener('click', () => {
      state.importMode = 'merge';
      $('importJsonInput').click();
    });
    $('importJsonReplaceBtn').addEventListener('click', () => {
      if (!confirm('Replace ALL local notes, project notes, and settings with the backup file?')) return;
      state.importMode = 'replace';
      $('importJsonInput').click();
    });
    $('importJsonInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const res = await DB.importBackupJson(parsed, state.importMode);
        await reloadAllDataFromDB();
        applyTheme();
        renderAllViews();
        openSettingsModal();
        showToast(`Imported ${res.importedNotes} notes, ${res.importedProjects} projects, ${res.importedPhotos} photos!`);
      } catch (err) {
        showToast(`Import failed: ${err.message}`, 3600);
      }
    });
  }

  async function createNewProjectNote() {
    const matchedProp = state.gps.match?.property || null;
    const item = await DB.saveProjectNote({
      title: 'New Project Note',
      body: '',
      status: 'open',
      propertyId: matchedProp ? matchedProp.id : null,
      propertyName: matchedProp ? matchedProp.name : ''
    });
    state.projectNotes.unshift(item);
    scheduleAutoSync();
    renderProjectNotesView();
    showToast('Created new Project Note');
    setTimeout(() => {
      const titleInput = document.querySelector(`input[data-proj-field="title"][data-proj-id="${item.id}"]`);
      if (titleInput) { titleInput.focus(); titleInput.select(); }
    }, 60);
  }

  async function handleProjectFieldUpdate(el, rerender = true) {
    const pid = el.dataset.projId;
    const field = el.dataset.projField;
    const pNote = state.projectNotes.find((p) => p.id === pid);
    if (!pNote) return;

    if (field === 'propertyId') {
      const prop = state.properties.find((p) => p.id === el.value);
      pNote.propertyId = prop ? prop.id : null;
      pNote.propertyName = prop ? prop.name : '';
    } else {
      pNote[field] = el.value;
    }
    const saved = await DB.saveProjectNote(pNote);
    Object.assign(pNote, saved);
    scheduleAutoSync();
    if (rerender) renderProjectNotesView();
  }

  /* ---------- Service Worker Registration ---------- */
  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
          console.warn('SW registration skipped:', err);
        });
      });
    }
  }

  /* ---------- Bootstrap ---------- */
  async function init() {
    await DB.openDB();
    await reloadAllDataFromDB();
    applyTheme();
    bindEvents();
    renderAllViews();
    startGpsWatch();
    registerServiceWorker();
    await handleUrlDeepLinks();
  }

  init().catch((err) => {
    console.error('FieldNotes init error:', err);
    showToast('Initialization error — check browser storage permissions', 4000);
  });
})();
