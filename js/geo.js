/**
 * FieldNotes Geo & Text Intelligence Module:
 * - Ray-casting Point-in-Polygon matcher where smallest polygon area wins (nested Easton zones!)
 * - Haversine radius fallback
 * - GeoJSON boundary parser (FeatureCollection, Feature, Polygon, MultiPolygon, raw rings)
 * - Global longest-first property & alias matcher (prevents overlapping name collisions)
 * - Trigger stripping, filler cleanup, custom landscaping/snow vocabulary dictionary, auto-categorizer
 */
(function (root) {
  'use strict';

  const Data = (typeof module !== 'undefined' && module.exports)
    ? require('./data.js')
    : root.FieldNotesData;

  const EARTH_RADIUS_M = 6371000;

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  /**
   * Haversine distance in meters between two lat/lng points.
   */
  function haversineMeters(lat1, lng1, lat2, lng2) {
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  /**
   * Ray-casting Point-in-Polygon test for a GeoJSON ring of [lng, lat] pairs.
   * Handles both explicitly closed rings and unclosed rings safely.
   */
  function pointInRing(lng, lat, ring) {
    if (!Array.isArray(ring) || ring.length < 3) return false;
    let inside = false;
    const n = ring.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = Number(ring[i][0]);
      const yi = Number(ring[i][1]);
      const xj = Number(ring[j][0]);
      const yj = Number(ring[j][1]);
      if (!Number.isFinite(xi) || !Number.isFinite(yi) || !Number.isFinite(xj) || !Number.isFinite(yj)) {
        continue;
      }
      const intersect =
        ((yi > lat) !== (yj > lat)) &&
        (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-15) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /**
   * Approximate surface area of a [lng, lat] ring in square meters (equirectangular projection
   * around the ring's mean latitude). Used to ensure smallest polygon area wins for nested zones.
   */
  function ringAreaSqMeters(ring) {
    if (!Array.isArray(ring) || ring.length < 3) return Infinity;
    let sumLat = 0;
    let count = 0;
    for (let i = 0; i < ring.length; i++) {
      const y = Number(ring[i][1]);
      if (Number.isFinite(y)) {
        sumLat += y;
        count++;
      }
    }
    if (count < 3) return Infinity;
    const meanLatRad = toRad(sumLat / count);
    const metersPerDegLat = 111320;
    const metersPerDegLng = 111320 * Math.cos(meanLatRad);

    let area2 = 0;
    const n = ring.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xj = Number(ring[j][0]) * metersPerDegLng;
      const yj = Number(ring[j][1]) * metersPerDegLat;
      const xi = Number(ring[i][0]) * metersPerDegLng;
      const yi = Number(ring[i][1]) * metersPerDegLat;
      area2 += xj * yi - xi * yj;
    }
    return Math.abs(area2) / 2;
  }

  /**
   * Compute centroid [lng, lat] of a polygon ring.
   */
  function ringCentroid(ring) {
    if (!Array.isArray(ring) || ring.length === 0) return null;
    let sx = 0, sy = 0, n = 0;
    const lastIdx = ring.length - 1;
    const isClosed =
      ring.length > 1 &&
      ring[0][0] === ring[lastIdx][0] &&
      ring[0][1] === ring[lastIdx][1];
    const limit = isClosed ? ring.length - 1 : ring.length;
    for (let i = 0; i < limit; i++) {
      const x = Number(ring[i][0]);
      const y = Number(ring[i][1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        sx += x;
        sy += y;
        n++;
      }
    }
    if (!n) return null;
    return { lng: Number((sx / n).toFixed(6)), lat: Number((sy / n).toFixed(6)) };
  }

  /**
   * Match GPS coordinates (lat, lng) against all properties.
   * 1. Ray-casting Point-in-Polygon across all property rings.
   *    If multiple polygons contain the point (nested zones), SMALLEST polygon area wins.
   * 2. Fallback: Haversine pin distance within property.radiusMeters (closest wins).
   * Also returns nearest property distance for UI display.
   */
  function matchGpsToProperty(lat, lng, properties) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Array.isArray(properties)) {
      return { property: null, method: 'none', areaSqM: null, distanceM: null, nearest: null };
    }

    let bestPolyMatch = null;
    let bestPolyArea = Infinity;

    let bestPinMatch = null;
    let bestPinDist = Infinity;

    let nearestProp = null;
    let nearestDist = Infinity;

    for (const prop of properties) {
      if (!prop) continue;

      if (Number.isFinite(prop.lat) && Number.isFinite(prop.lng)) {
        const dist = haversineMeters(lat, lng, prop.lat, prop.lng);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestProp = prop;
        }
        const radius = Number(prop.radiusMeters) || 200;
        if (dist <= radius && dist < bestPinDist) {
          bestPinDist = dist;
          bestPinMatch = prop;
        }
      }

      if (Array.isArray(prop.polygons)) {
        for (const ring of prop.polygons) {
          if (pointInRing(lng, lat, ring)) {
            const area = ringAreaSqMeters(ring);
            if (area < bestPolyArea) {
              bestPolyArea = area;
              bestPolyMatch = prop;
            }
          }
        }
      }
    }

    if (bestPolyMatch) {
      const dist = (Number.isFinite(bestPolyMatch.lat) && Number.isFinite(bestPolyMatch.lng))
        ? Math.round(haversineMeters(lat, lng, bestPolyMatch.lat, bestPolyMatch.lng))
        : 0;
      return {
        property: bestPolyMatch,
        method: 'polygon',
        areaSqM: Math.round(bestPolyArea),
        distanceM: dist,
        nearest: { property: nearestProp, distanceM: Math.round(nearestDist) }
      };
    }

    if (bestPinMatch) {
      return {
        property: bestPinMatch,
        method: 'radius',
        areaSqM: null,
        distanceM: Math.round(bestPinDist),
        nearest: { property: nearestProp, distanceM: Math.round(nearestDist) }
      };
    }

    return {
      property: null,
      method: 'none',
      areaSqM: null,
      distanceM: null,
      nearest: nearestProp ? { property: nearestProp, distanceM: Math.round(nearestDist) } : null
    };
  }

  /**
   * Parse pasted GeoJSON (FeatureCollection, Feature, Polygon, MultiPolygon, or raw ring array)
   * into an array of [lng, lat] rings.
   */
  function parseGeoJsonBoundaries(input) {
    let parsed = input;
    if (typeof input === 'string') {
      parsed = JSON.parse(input.trim());
    }
    const rings = [];

    function isCoordPair(pt) {
      return Array.isArray(pt) && pt.length >= 2 &&
        typeof pt[0] === 'number' && typeof pt[1] === 'number' &&
        Number.isFinite(pt[0]) && Number.isFinite(pt[1]);
    }

    function isRing(arr) {
      return Array.isArray(arr) && arr.length >= 3 && arr.every(isCoordPair);
    }

    function extractGeometry(geom) {
      if (!geom) return;
      if (geom.type === 'FeatureCollection' && Array.isArray(geom.features)) {
        geom.features.forEach(extractGeometry);
      } else if (geom.type === 'Feature' && geom.geometry) {
        extractGeometry(geom.geometry);
      } else if (geom.type === 'GeometryCollection' && Array.isArray(geom.geometries)) {
        geom.geometries.forEach(extractGeometry);
      } else if (geom.type === 'Polygon' && Array.isArray(geom.coordinates) && geom.coordinates[0]) {
        if (isRing(geom.coordinates[0])) {
          rings.push(geom.coordinates[0].map((c) => [c[0], c[1]]));
        }
      } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
        for (const poly of geom.coordinates) {
          if (Array.isArray(poly) && poly[0] && isRing(poly[0])) {
            rings.push(poly[0].map((c) => [c[0], c[1]]));
          }
        }
      } else if (Array.isArray(geom)) {
        if (isRing(geom)) {
          rings.push(geom.map((c) => [c[0], c[1]]));
        } else if (geom.every(isRing)) {
          geom.forEach((r) => rings.push(r.map((c) => [c[0], c[1]])));
        } else if (Array.isArray(geom[0]) && Array.isArray(geom[0][0]) && isRing(geom[0][0])) {
          geom.forEach((poly) => {
            if (Array.isArray(poly) && poly[0] && isRing(poly[0])) {
              rings.push(poly[0].map((c) => [c[0], c[1]]));
            }
          });
        }
      }
    }

    extractGeometry(parsed);
    if (!rings.length) {
      throw new Error('No valid GeoJSON polygon rings found. Paste a Polygon, MultiPolygon, Feature, FeatureCollection, or [[lng, lat], ...] array.');
    }
    return rings;
  }

  /**
   * Normalize text for property/trigger matching (lowercase, hyphens/punctuation -> space).
   */
  function normalizeForMatch(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Global longest-first property & alias matching.
   * Ensures overlapping names like "Gateway-University District" ALWAYS win over "University District".
   */
  function matchSpokenProperty(text, properties) {
    if (!text || !Array.isArray(properties) || !properties.length) return null;
    const normText = ` ${normalizeForMatch(text)} `;
    if (normText.trim().length === 0) return null;

    const candidates = [];
    for (const prop of properties) {
      if (!prop || !prop.name) continue;
      const terms = [prop.name, ...(Array.isArray(prop.aliases) ? prop.aliases : [])];
      for (const rawTerm of terms) {
        const normTerm = normalizeForMatch(rawTerm);
        if (normTerm.length >= 2) {
          candidates.push({ term: normTerm, property: prop });
        }
      }
    }

    // Sort globally longest-first so specific/composite site names always win
    candidates.sort((a, b) => b.term.length - a.term.length);

    for (const cand of candidates) {
      if (normText.includes(` ${cand.term} `)) {
        return { property: cand.property, matchedTerm: cand.term };
      }
    }
    return null;
  }

  /**
   * Build a flexible regex for a trigger phrase (e.g. "Bravo Note" matches "bravo, note", "bravo note.", etc.)
   */
  function buildTriggerRegex(phrase, flags = 'gi') {
    const words = normalizeForMatch(phrase).split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const pattern = '\\b' + words.map(escapeRegex).join('[\\s,.:;!?-]+') + '\\b[\\s,.:;!?-]*';
    return new RegExp(pattern, flags);
  }

  /**
   * Detect if transcript contains a trigger phrase and return index info.
   */
  function findTrigger(text, phrase) {
    const rx = buildTriggerRegex(phrase, 'i');
    if (!rx) return null;
    const match = rx.exec(String(text || ''));
    if (!match) return null;
    return {
      index: match.index,
      endIndex: match.index + match[0].length,
      matched: match[0]
    };
  }

  /**
   * Strip start trigger (everything up to and including it if at start, or any occurrence)
   * and stop trigger (the stop trigger and anything trailing it) cleanly so triggers NEVER appear in saved notes.
   */
  function stripTriggers(text, startTrigger, stopTrigger) {
    let out = String(text || '');

    if (stopTrigger && stopTrigger.trim()) {
      const stopMatch = findTrigger(out, stopTrigger);
      if (stopMatch) {
        out = out.slice(0, stopMatch.index);
      }
    }

    if (startTrigger && startTrigger.trim()) {
      const startRx = buildTriggerRegex(startTrigger, 'gi');
      if (startRx) {
        out = out.replace(startRx, ' ');
      }
    }

    return out.replace(/\s+/g, ' ').trim();
  }

  /**
   * Apply landscaping/snow vocabulary dictionary replacements (longest-first).
   */
  function applyDictionary(text, dictionary) {
    let out = String(text || '');
    const list = Array.isArray(dictionary) && dictionary.length
      ? dictionary
      : Data.DEFAULT_DICTIONARY;

    const sorted = [...list]
      .filter((entry) => entry && entry.from && typeof entry.to === 'string')
      .sort((a, b) => b.from.length - a.from.length);

    for (const entry of sorted) {
      const words = entry.from.trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      const rx = new RegExp('\\b' + words.map(escapeRegex).join('[\\s-]+') + '\\b', 'gi');
      out = out.replace(rx, entry.to);
    }

    // Prevent accidental doubled phrases like "backflow preventer preventer"
    out = out.replace(/\b(backflow preventer)\s+preventer\b/gi, '$1');
    return out;
  }

  /**
   * Clean raw voice/typed text: strip triggers, strip fillers, apply vocabulary dictionary,
   * fix spacing & capitalize sentence start.
   */
  function cleanNoteText(rawText, options = {}) {
    let out = stripTriggers(
      rawText,
      options.startTrigger ?? Data.DEFAULT_SETTINGS.startTrigger,
      options.stopTrigger ?? Data.DEFAULT_SETTINGS.stopTrigger
    );

    if (options.stripFillers !== false) {
      for (const rx of Data.FILLER_PATTERNS) {
        out = out.replace(rx, ' ');
      }
    }

    out = applyDictionary(out, options.dictionary);
    out = out
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/\s+/g, ' ')
      .replace(/^[,.;:\-\s]+/, '')
      .trim();

    if (out.length > 0) {
      out = out.charAt(0).toUpperCase() + out.slice(1);
    }
    return out;
  }

  /**
   * Auto-categorize a note into 'maintenance', 'office', or 'personal'.
   * Uses word-boundary scoring across landscaping/snow/office/personal rules.
   */
  function classifyCategory(text) {
    const norm = ` ${normalizeForMatch(text)} `;
    const scores = { maintenance: 0, office: 0, personal: 0 };

    for (const [cat, keywords] of Object.entries(Data.CLASSIFIER_RULES)) {
      for (const kw of keywords) {
        const nkw = normalizeForMatch(kw);
        if (!nkw) continue;
        if (norm.includes(` ${nkw} `)) {
          // Multi-word keywords carry extra confidence
          scores[cat] += nkw.includes(' ') ? 2.5 : 1.2;
        }
      }
    }

    // Explicit spoken category prefix overrides
    if (/^\s*(personal|private)\b/i.test(text)) scores.personal += 5;
    if (/^\s*(office|client|admin|quote|bid)\b/i.test(text)) scores.office += 5;
    if (/^\s*(maintenance|site|snow|irrigation|turf)\b/i.test(text)) scores.maintenance += 5;

    if (scores.personal > scores.maintenance && scores.personal > scores.office) {
      return 'personal';
    }
    if (scores.office > scores.maintenance && scores.office >= scores.personal && scores.office > 0) {
      return 'office';
    }
    if (scores.maintenance > 0) {
      return 'maintenance';
    }
    return 'maintenance';
  }

  /**
   * Resolve Property Tag using strict priority:
   * 1. Manual dropdown selection (manualPropertyId)
   * 2. Spoken site name / alias (longest-first global match)
   * 3. GPS Polygon (smallest area wins) -> GPS Pin radius fallback
   */
  function resolvePropertyTag({ manualPropertyId, text, gps, properties }) {
    if (manualPropertyId === '__none__') {
      return { propertyId: null, propertyName: '', propertySource: 'manual' };
    }
    if (manualPropertyId && manualPropertyId !== 'auto') {
      const prop = (properties || []).find((p) => p.id === manualPropertyId);
      if (prop) {
        return { propertyId: prop.id, propertyName: prop.name, propertySource: 'manual' };
      }
    }

    const spoken = matchSpokenProperty(text, properties);
    if (spoken && spoken.property) {
      return { propertyId: spoken.property.id, propertyName: spoken.property.name, propertySource: 'spoken' };
    }

    if (gps && Number.isFinite(gps.lat) && Number.isFinite(gps.lng)) {
      const geo = matchGpsToProperty(gps.lat, gps.lng, properties);
      if (geo.property) {
        return {
          propertyId: geo.property.id,
          propertyName: geo.property.name,
          propertySource: geo.method === 'polygon' ? 'gps-polygon' : 'gps-pin'
        };
      }
    }

    return { propertyId: null, propertyName: '', propertySource: 'none' };
  }

  const FieldNotesGeo = {
    haversineMeters,
    pointInRing,
    ringAreaSqMeters,
    ringCentroid,
    matchGpsToProperty,
    parseGeoJsonBoundaries,
    normalizeForMatch,
    matchSpokenProperty,
    findTrigger,
    stripTriggers,
    applyDictionary,
    cleanNoteText,
    classifyCategory,
    resolvePropertyTag
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FieldNotesGeo;
  } else {
    root.FieldNotesGeo = FieldNotesGeo;
  }
})(typeof window !== 'undefined' ? window : globalThis);
