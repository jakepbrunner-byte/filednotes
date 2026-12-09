# FieldNotes PWA

Offline-first, zero-build installable Progressive Web App for landscape & snow-management field notes, pre-loaded with **12 verified Columbus, OH GeoJSON site boundaries**.

**Live on GitHub Pages:** https://jakepbrunner-byte.github.io/filednotes/

## Key Features
- **Installable Offline-First PWA**: Vanilla HTML/CSS/JS, IndexedDB storage, on-device Canvas photo compression, JSON export/import backup, optional free Supabase cloud sync, and optional Google Gemini 2.5 Flash noisy-cab audio cleanup.
- **Hands-Free Voice & Custom Triggers**: Oversized Record pad + Hands-Free Voice Standby (`Bravo Note` → `Roger Done`, cleanly stripped before saving), configurable 4–30s silence auto-timeout fallback with countdown bar, Web Audio confirmation chimes, and Screen Wake Lock.
- **4 Dedicated Views**:
  - **Today**: Global search across all dates & Project Notes, date picker, quick typing bar with camera photo attachment, Eloquent Paste modal, and Maintenance / Office / Personal sections.
  - **Running Log**: Continuous inline-editable chronological history filterable by Category & Property.
  - **Project Notes**: Multi-line scratchpad for long bids, enhancements, and follow-ups.
  - **Snow Storm / Driving Mode**: High-contrast dark night-cab overlay with live second-precision clock, locked timestamps, GPS geofence status, and 1-tap category re-sort.
- **1-Tap OneNote Copy**: Rich HTML (`ClipboardItem`) + plain-text copy with headings, bold timestamps, site tags, and `☐` checkboxes (no Microsoft login required).
- **Exact Columbus Point-in-Polygon Geofencing**: Ray-casting matcher where smallest polygon area wins for nested Easton zones inside Easton Association, plus global longest-first spoken alias matching, 1-tap "Pin Here", and GeoJSON boundary paste.

## URL Deep-Links (iPhone Shortcuts / Action Button)
- `?action=record` — Open and start recording
- `?action=snow` — Launch Snow Storm / Driving Mode directly
- `?intake=TEXT` — Clean, auto-sort, geotag, and save dictated text immediately