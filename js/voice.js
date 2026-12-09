/**
 * FieldNotes Voice Engine, Web Audio Chimes, Screen Wake Lock,
 * Configurable Silence Countdown, Custom Start/Stop Triggers,
 * and Optional Google Gemini 2.5 Flash Noisy-Cab Audio Cleanup.
 */
(function (root) {
  'use strict';

  const SpeechRecognitionCtor =
    window.SpeechRecognition || window.webkitSpeechRecognition || null;

  /* ---------- Web Audio Synthesized Chimes (Offline, Zero Assets) ---------- */
  let audioCtx = null;

  function ensureAudioCtx() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, startOffset, duration, gainPeak = 0.14, type = 'sine') {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  const Chimes = {
    start() {
      playTone(587.33, 0, 0.11, 0.14, 'triangle');     // D5
      playTone(880.0, 0.09, 0.16, 0.16, 'triangle');   // A5
    },
    save() {
      playTone(659.25, 0, 0.09, 0.13, 'sine');         // E5
      playTone(987.77, 0.08, 0.11, 0.15, 'sine');      // B5
      playTone(1318.51, 0.17, 0.2, 0.14, 'sine');      // E6
    },
    standby() {
      playTone(523.25, 0, 0.1, 0.09, 'sine');          // C5
    },
    cancel() {
      playTone(392.0, 0, 0.1, 0.1, 'sine');            // G4
      playTone(293.66, 0.09, 0.14, 0.1, 'sine');       // D4
    }
  };

  /* ---------- Screen Wake Lock Manager ---------- */
  class WakeLockManager {
    constructor(onStatusChange) {
      this.sentinel = null;
      this.wanted = false;
      this.onStatusChange = onStatusChange || (() => {});
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.wanted && !this.sentinel) {
          this.acquire();
        }
      });
    }

    async acquire() {
      this.wanted = true;
      if (!('wakeLock' in navigator)) {
        this.onStatusChange(false, 'unsupported');
        return false;
      }
      try {
        this.sentinel = await navigator.wakeLock.request('screen');
        this.sentinel.addEventListener('release', () => {
          this.sentinel = null;
          this.onStatusChange(false, 'released');
        });
        this.onStatusChange(true, 'active');
        return true;
      } catch (err) {
        this.onStatusChange(false, 'error');
        return false;
      }
    }

    async release() {
      this.wanted = false;
      if (this.sentinel) {
        try {
          await this.sentinel.release();
        } catch (_) {}
        this.sentinel = null;
      }
      this.onStatusChange(false, 'off');
    }
  }

  /* ---------- Optional Google Gemini 2.5 Flash Noisy-Cab Cleanup ---------- */
  async function cleanupWithGemini({ apiKey, rawTranscript, audioBlob, properties, dictionary }) {
    if (!apiKey || !apiKey.trim()) return null;
    const siteNames = (properties || []).map((p) => p.name).join(', ');
    const dictHints = (dictionary || []).slice(0, 25).map((d) => `"${d.from}" -> "${d.to}"`).join('; ');

    const systemPrompt = [
      'You are cleaning up a short dictated landscape & snow-management field note recorded in a noisy truck cab.',
      `Known Columbus OH client properties: ${siteNames}.`,
      `Domain vocabulary hints: ${dictHints}.`,
      'Return ONLY the cleaned, concise, grammatically clear field note text with no markdown, no quotes, no preamble, and no start/stop trigger phrases ("Bravo Note", "Roger Done"). Preserve all site names, zone numbers, counts, and technical terms.'
    ].join(' ');

    const parts = [{ text: systemPrompt }];

    if (audioBlob && audioBlob.size > 500 && audioBlob.size < 4 * 1024 * 1024) {
      const base64Audio = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = String(reader.result || '');
          const idx = res.indexOf(',');
          resolve(idx >= 0 ? res.slice(idx + 1) : res);
        };
        reader.onerror = reject;
        reader.readAsDataURL(audioBlob);
      });
      parts.push({
        inline_data: {
          mime_type: audioBlob.type || 'audio/webm',
          data: base64Audio
        }
      });
      if (rawTranscript) {
        parts.push({ text: `Draft speech-to-text hint (may have cab noise errors): ${rawTranscript}` });
      }
    } else {
      parts.push({ text: `Clean up this raw dictated field note: ${rawTranscript}` });
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 220 }
      })
    });

    if (!res.ok) {
      throw new Error(`Gemini API HTTP ${res.status}`);
    }
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? text.trim() : null;
  }

  /* ---------- Voice Controller ---------- */
  class VoiceController {
    constructor(callbacks) {
      this.cb = callbacks || {};
      this.supported = Boolean(SpeechRecognitionCtor);
      this.recognition = null;
      this.mode = 'idle'; // 'idle' | 'standby' | 'recording'
      this.standbyEnabled = false;
      this.lockedTimestamp = null;

      this.finalBuffer = '';
      this.interimBuffer = '';
      this.sessionSeq = 0;

      // Silence auto-timeout state
      this.silenceTimerId = null;
      this.silenceDeadline = 0;
      this.silenceDurationMs = 8000;

      // Optional MediaRecorder for Gemini noisy-cab audio capture
      this.mediaRecorder = null;
      this.mediaStream = null;
      this.audioChunks = [];

      // Settings accessor
      this.getSettings = () => ({
        startTrigger: 'Bravo Note',
        stopTrigger: 'Roger Done',
        silenceTimeoutSec: 8,
        soundEnabled: true,
        geminiApiKey: '',
        geminiCleanupEnabled: false
      });

      this._isSaving = false;
      this._restartTimer = null;
    }

    setSettingsProvider(fn) {
      this.getSettings = fn;
    }

    _playChime(kind) {
      const s = this.getSettings();
      if (s.soundEnabled !== false && Chimes[kind]) {
        Chimes[kind]();
      }
    }

    _emitState() {
      if (this.cb.onStateChange) {
        this.cb.onStateChange({
          mode: this.mode,
          standbyEnabled: this.standbyEnabled,
          lockedTimestamp: this.lockedTimestamp,
          transcript: this.getCurrentTranscript()
        });
      }
    }

    getCurrentTranscript() {
      return `${this.finalBuffer} ${this.interimBuffer}`.replace(/\s+/g, ' ').trim();
    }

    /* ----- Silence Timeout Bar ----- */
    _startSilenceCountdown() {
      this._clearSilenceCountdown();
      const s = this.getSettings();
      const sec = Math.max(4, Math.min(30, Number(s.silenceTimeoutSec) || 8));
      this.silenceDurationMs = sec * 1000;
      this.silenceDeadline = Date.now() + this.silenceDurationMs;

      this.silenceTimerId = setInterval(() => {
        if (this.mode !== 'recording') {
          this._clearSilenceCountdown();
          return;
        }
        const remainingMs = Math.max(0, this.silenceDeadline - Date.now());
        const pct = Math.max(0, Math.min(100, (remainingMs / this.silenceDurationMs) * 100));
        if (this.cb.onSilenceTick) {
          this.cb.onSilenceTick({ remainingSec: remainingMs / 1000, pct, totalSec: sec });
        }
        if (remainingMs <= 0) {
          this._clearSilenceCountdown();
          this.commitRecording('timeout');
        }
      }, 100);
    }

    _resetSilenceCountdown() {
      if (this.mode === 'recording') {
        this._startSilenceCountdown();
      }
    }

    _clearSilenceCountdown() {
      if (this.silenceTimerId) {
        clearInterval(this.silenceTimerId);
        this.silenceTimerId = null;
      }
      if (this.cb.onSilenceTick) {
        this.cb.onSilenceTick({ remainingSec: 0, pct: 0, totalSec: 0 });
      }
    }

    /* ----- Optional Audio Capture for Gemini 2.5 Flash ----- */
    async _startAudioCaptureIfNeeded() {
      const s = this.getSettings();
      if (!s.geminiApiKey || !s.geminiCleanupEnabled) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') return;
      try {
        this.audioChunks = [];
        this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        this.mediaRecorder = new MediaRecorder(this.mediaStream);
        this.mediaRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) this.audioChunks.push(e.data);
        };
        this.mediaRecorder.start();
      } catch (_) {
        // Non-fatal: SpeechRecognition still runs normally
        this._stopAudioCapture(true);
      }
    }

    _stopAudioCapture(discard = false) {
      return new Promise((resolve) => {
        const cleanupStream = () => {
          if (this.mediaStream) {
            this.mediaStream.getTracks().forEach((t) => t.stop());
            this.mediaStream = null;
          }
          this.mediaRecorder = null;
        };

        if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
          cleanupStream();
          resolve(null);
          return;
        }

        const mr = this.mediaRecorder;
        mr.onstop = () => {
          const blob = !discard && this.audioChunks.length
            ? new Blob(this.audioChunks, { type: mr.mimeType || 'audio/webm' })
            : null;
          this.audioChunks = [];
          cleanupStream();
          resolve(blob);
        };
        try {
          mr.stop();
        } catch (_) {
          cleanupStream();
          resolve(null);
        }
      });
    }

    /* ----- Core SpeechRecognition Lifecycle ----- */
    _stopRecognitionInstance() {
      if (this._restartTimer) {
        clearTimeout(this._restartTimer);
        this._restartTimer = null;
      }
      if (this.recognition) {
        const rec = this.recognition;
        this.recognition = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.abort();
        } catch (_) {}
      }
    }

    _spawnRecognition() {
      if (!this.supported) {
        if (this.cb.onError) {
          this.cb.onError('Speech recognition is not supported in this browser. Use Safari on iOS or Chrome/Edge, or use Eloquent Paste / Quick Type.');
        }
        return false;
      }

      this._stopRecognitionInstance();
      const seq = ++this.sessionSeq;
      const rec = new SpeechRecognitionCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      this.recognition = rec;

      rec.onresult = (event) => {
        if (seq !== this.sessionSeq) return;
        const s = this.getSettings();
        const Geo = root.FieldNotesGeo;

        let newFinals = '';
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const chunk = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            newFinals += ' ' + chunk;
          } else {
            interim += ' ' + chunk;
          }
        }

        if (this.mode === 'standby') {
          // Listen for Start Trigger ("Bravo Note")
          const rolling = `${this.finalBuffer} ${newFinals} ${interim}`.replace(/\s+/g, ' ').trim();
          const startHit = Geo.findTrigger(rolling, s.startTrigger);
          if (startHit) {
            // Transition immediately into Recording mode!
            const afterStart = rolling.slice(startHit.endIndex).trim();
            this.mode = 'recording';
            this.lockedTimestamp = new Date();
            this.finalBuffer = afterStart;
            this.interimBuffer = '';
            this._playChime('start');
            this._startSilenceCountdown();
            this._startAudioCaptureIfNeeded();
            this._emitState();

            // Edge case: user spoke both start and stop trigger in a single breath
            if (Geo.findTrigger(afterStart, s.stopTrigger)) {
              this.commitRecording('trigger');
            }
          } else {
            // Keep rolling buffer bounded so standby stays lightweight
            this.finalBuffer = `${this.finalBuffer} ${newFinals}`.replace(/\s+/g, ' ').trim().slice(-140);
            this.interimBuffer = interim.trim();
            this._emitState();
          }
          return;
        }

        if (this.mode === 'recording') {
          if (newFinals.trim()) {
            this.finalBuffer = `${this.finalBuffer} ${newFinals}`.replace(/\s+/g, ' ').trim();
          }
          this.interimBuffer = interim.trim();
          this._resetSilenceCountdown();

          const combined = this.getCurrentTranscript();
          // Strip any stray start trigger from display
          const stopHit = Geo.findTrigger(combined, s.stopTrigger);
          if (stopHit) {
            this.finalBuffer = combined.slice(0, stopHit.index).trim();
            this.interimBuffer = '';
            this._emitState();
            this.commitRecording('trigger');
            return;
          }
          this._emitState();
        }
      };

      rec.onerror = (event) => {
        if (seq !== this.sessionSeq) return;
        const code = event.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          this.standbyEnabled = false;
          this.mode = 'idle';
          this._clearSilenceCountdown();
          this._stopAudioCapture(true);
          this._emitState();
          if (this.cb.onError) {
            this.cb.onError('Microphone permission denied. Allow microphone access in Safari/browser settings.');
          }
        } else if (code === 'aborted') {
          // Expected during intentional restarts
        } else if (code === 'no-speech') {
          // Normal in standby or silence; onend will restart cleanly
        }
      };

      rec.onend = () => {
        if (seq !== this.sessionSeq) return;
        if (this.mode === 'standby' || this.mode === 'recording') {
          // iOS Safari stops continuous recognition after pauses; auto-restart seamlessly
          this._restartTimer = setTimeout(() => {
            if (seq === this.sessionSeq && (this.mode === 'standby' || this.mode === 'recording')) {
              this._spawnRecognition();
            }
          }, 220);
        }
      };

      try {
        rec.start();
        return true;
      } catch (err) {
        if (this.cb.onError) {
          this.cb.onError('Tap the Record button to start microphone capture.');
        }
        return false;
      }
    }

    /* ----- Public Controls ----- */
    startRecording() {
      ensureAudioCtx();
      if (!this.supported) {
        if (this.cb.onError) {
          this.cb.onError('Voice recognition is unavailable in this browser. Try Quick Type or Eloquent Paste.');
        }
        return false;
      }
      this._isSaving = false;
      this.mode = 'recording';
      this.lockedTimestamp = new Date();
      this.finalBuffer = '';
      this.interimBuffer = '';
      this._playChime('start');
      this._startSilenceCountdown();
      this._startAudioCaptureIfNeeded();
      this._emitState();
      return this._spawnRecognition();
    }

    async commitRecording(reason = 'manual') {
      if (this._isSaving || this.mode !== 'recording') return;
      this._isSaving = true;
      this._clearSilenceCountdown();

      const rawCaptured = this.getCurrentTranscript();
      const lockedTs = this.lockedTimestamp || new Date();
      const audioBlob = await this._stopAudioCapture(false);

      this.finalBuffer = '';
      this.interimBuffer = '';
      this.lockedTimestamp = null;

      // Return to standby if standbyEnabled, otherwise idle
      if (this.standbyEnabled) {
        this.mode = 'standby';
        this._spawnRecognition();
      } else {
        this.mode = 'idle';
        this._stopRecognitionInstance();
      }
      this._emitState();

      const s = this.getSettings();
      const stripped = root.FieldNotesGeo.stripTriggers(rawCaptured, s.startTrigger, s.stopTrigger);

      if (stripped.length > 0) {
        this._playChime('save');
        if (this.cb.onNoteCaptured) {
          await this.cb.onNoteCaptured({
            rawText: rawCaptured,
            strippedText: stripped,
            timestamp: lockedTs,
            reason,
            audioBlob
          });
        }
      } else {
        this._playChime('cancel');
        if (this.cb.onEmptyCancel) {
          this.cb.onEmptyCancel(reason);
        }
      }
      this._isSaving = false;
    }

    async cancelRecording() {
      this._clearSilenceCountdown();
      await this._stopAudioCapture(true);
      this.finalBuffer = '';
      this.interimBuffer = '';
      this.lockedTimestamp = null;
      this._playChime('cancel');

      if (this.standbyEnabled) {
        this.mode = 'standby';
        this._spawnRecognition();
      } else {
        this.mode = 'idle';
        this._stopRecognitionInstance();
      }
      this._emitState();
    }

    toggleRecord() {
      if (this.mode === 'recording') {
        this.commitRecording('manual');
      } else {
        this.startRecording();
      }
    }

    setStandby(enabled) {
      ensureAudioCtx();
      this.standbyEnabled = Boolean(enabled);
      if (this.standbyEnabled) {
        if (this.mode === 'idle') {
          this.mode = 'standby';
          this.finalBuffer = '';
          this.interimBuffer = '';
          this._playChime('standby');
          this._emitState();
          this._spawnRecognition();
        } else {
          this._emitState();
        }
      } else {
        if (this.mode === 'standby') {
          this.mode = 'idle';
          this.finalBuffer = '';
          this.interimBuffer = '';
          this._stopRecognitionInstance();
          this._emitState();
        } else {
          this._emitState();
        }
      }
    }

    stopAll() {
      this.standbyEnabled = false;
      this.mode = 'idle';
      this._clearSilenceCountdown();
      this._stopAudioCapture(true);
      this._stopRecognitionInstance();
      this.finalBuffer = '';
      this.interimBuffer = '';
      this.lockedTimestamp = null;
      this._emitState();
    }
  }

  root.FieldNotesVoice = {
    VoiceController,
    WakeLockManager,
    Chimes,
    cleanupWithGemini,
    supported: Boolean(SpeechRecognitionCtor)
  };
})(window);
