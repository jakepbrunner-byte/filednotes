/**
 * FieldNotes 1-Tap OneNote Clipboard Formatter:
 * Produces clean rich HTML (ClipboardItem text/html) + plain text fallback
 * with headings, bold timestamps, site tags, and ☐/☑ checkboxes.
 * Zero Microsoft login or IT setup required!
 */
(function (root) {
  'use strict';

  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  }

  function formatDateHeading(dateKey) {
    const [y, m, d] = String(dateKey || '').split('-').map(Number);
    if (!y || !m || !d) return dateKey;
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }

  function noteLineHtml(note) {
    const box = note.done ? '☑' : '☐';
    const time = formatTime(note.timestamp);
    const site = note.propertyName ? ` <span style="color:#14533C;font-weight:600;">[${escHtml(note.propertyName)}]</span>` : '';
    const photoBadge = note.photoIds && note.photoIds.length ? ` <em>(${note.photoIds.length} photo${note.photoIds.length > 1 ? 's' : ''})</em>` : '';
    const textStyle = note.done ? 'text-decoration:line-through;color:#64748b;' : '';
    return `<p style="margin:3px 0;font-family:Calibri,Segoe UI,Arial,sans-serif;font-size:11pt;">${box} <b>${escHtml(time)}</b>${site} — <span style="${textStyle}">${escHtml(note.text)}</span>${photoBadge}</p>`;
  }

  function noteLineText(note) {
    const box = note.done ? '☑' : '☐';
    const time = formatTime(note.timestamp);
    const site = note.propertyName ? ` [${note.propertyName}]` : '';
    const photoBadge = note.photoIds && note.photoIds.length ? ` (${note.photoIds.length} photo${note.photoIds.length > 1 ? 's' : ''})` : '';
    return `${box} ${time}${site} — ${note.text}${photoBadge}`;
  }

  function buildSingleNote(note) {
    const cat = root.FieldNotesData.CATEGORIES[note.category]?.label || 'Maintenance';
    const html = `<div><p style="margin:0 0 4px 0;font-family:Calibri,Segoe UI,Arial,sans-serif;font-size:10pt;color:#475569;"><b>${escHtml(cat)}</b> · ${escHtml(formatDateHeading(note.dateKey))}</p>${noteLineHtml(note)}</div>`;
    const text = `${cat} (${note.dateKey})\n${noteLineText(note)}`;
    return { html, text };
  }

  function buildCategorySection(dateKey, categoryId, notes) {
    const cat = root.FieldNotesData.CATEGORIES[categoryId]?.label || categoryId;
    const sorted = [...notes].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    const html = [
      `<div style="font-family:Calibri,Segoe UI,Arial,sans-serif;">`,
      `<h3 style="margin:8px 0 4px 0;color:#0F3D2E;">${escHtml(cat)} — ${escHtml(formatDateHeading(dateKey))}</h3>`,
      ...sorted.map(noteLineHtml),
      `</div>`
    ].join('');
    const text = [
      `${cat.toUpperCase()} — ${formatDateHeading(dateKey)}`,
      ...sorted.map(noteLineText)
    ].join('\n');
    return { html, text };
  }

  function buildDay(dateKey, notes) {
    const heading = `Field Notes — ${formatDateHeading(dateKey)}`;
    const order = ['maintenance', 'office', 'personal'];
    const htmlParts = [
      `<div style="font-family:Calibri,Segoe UI,Arial,sans-serif;">`,
      `<h2 style="margin:0 0 8px 0;color:#0F3D2E;">${escHtml(heading)}</h2>`
    ];
    const textParts = [heading, '='.repeat(heading.length)];

    for (const catId of order) {
      const group = notes
        .filter((n) => n.category === catId)
        .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
      if (!group.length) continue;
      const cat = root.FieldNotesData.CATEGORIES[catId];
      htmlParts.push(`<h3 style="margin:12px 0 4px 0;color:${cat.color};">${escHtml(cat.label)} (${group.length})</h3>`);
      group.forEach((n) => htmlParts.push(noteLineHtml(n)));

      textParts.push('');
      textParts.push(`${cat.label.toUpperCase()} (${group.length})`);
      group.forEach((n) => textParts.push(noteLineText(n)));
    }

    htmlParts.push('</div>');
    return { html: htmlParts.join(''), text: textParts.join('\n') };
  }

  function buildRunningLog(notes, subtitle = '') {
    const byDate = new Map();
    for (const n of notes) {
      if (!byDate.has(n.dateKey)) byDate.set(n.dateKey, []);
      byDate.get(n.dateKey).push(n);
    }
    const dates = [...byDate.keys()].sort((a, b) => b.localeCompare(a));

    const title = subtitle ? `FieldNotes Running Log (${subtitle})` : 'FieldNotes Running Log';
    const htmlParts = [
      `<div style="font-family:Calibri,Segoe UI,Arial,sans-serif;">`,
      `<h2 style="margin:0 0 8px 0;color:#0F3D2E;">${escHtml(title)}</h2>`
    ];
    const textParts = [title, '='.repeat(title.length)];

    for (const dateKey of dates) {
      const dayNotes = byDate.get(dateKey).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
      htmlParts.push(`<h3 style="margin:12px 0 4px 0;color:#0F3D2E;">${escHtml(formatDateHeading(dateKey))}</h3>`);
      textParts.push('');
      textParts.push(formatDateHeading(dateKey));
      for (const n of dayNotes) {
        const catShort = root.FieldNotesData.CATEGORIES[n.category]?.short || 'Maint';
        const box = n.done ? '☑' : '☐';
        const time = formatTime(n.timestamp);
        const site = n.propertyName ? ` <span style="color:#14533C;font-weight:600;">[${escHtml(n.propertyName)}]</span>` : '';
        htmlParts.push(`<p style="margin:3px 0;font-size:11pt;">${box} <b>${escHtml(time)}</b> [${escHtml(catShort)}]${site} — ${escHtml(n.text)}</p>`);
        textParts.push(`${box} ${time} [${catShort}]${n.propertyName ? ` [${n.propertyName}]` : ''} — ${n.text}`);
      }
    }

    htmlParts.push('</div>');
    return { html: htmlParts.join(''), text: textParts.join('\n') };
  }

  function buildProjectNote(pNote) {
    const statusObj = root.FieldNotesData.PROJECT_STATUSES.find((s) => s.id === pNote.status);
    const statusLabel = statusObj ? statusObj.label : pNote.status;
    const siteTag = pNote.propertyName ? ` [${pNote.propertyName}]` : '';
    const updated = new Date(pNote.updatedAt || pNote.createdAt).toLocaleString();
    const lines = String(pNote.body || '').split(/\r?\n/);

    const htmlLines = lines.map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return '<p style="margin:4px 0;">&nbsp;</p>';
      if (/^[-*•]\s+/.test(trimmed)) {
        return `<p style="margin:3px 0;font-size:11pt;">☐ ${escHtml(trimmed.replace(/^[-*•]\s+/, ''))}</p>`;
      }
      return `<p style="margin:3px 0;font-size:11pt;">${escHtml(line)}</p>`;
    });

    const html = [
      `<div style="font-family:Calibri,Segoe UI,Arial,sans-serif;">`,
      `<h2 style="margin:0 0 4px 0;color:#0F3D2E;">${escHtml(pNote.title)}${pNote.propertyName ? ` <span style="color:#14533C;">[${escHtml(pNote.propertyName)}]</span>` : ''}</h2>`,
      `<p style="margin:0 0 8px 0;font-size:10pt;color:#475569;"><b>Status:</b> ${escHtml(statusLabel)} &nbsp;|&nbsp; <b>Updated:</b> ${escHtml(updated)}</p>`,
      ...htmlLines,
      `</div>`
    ].join('');

    const textLines = lines.map((line) => {
      const trimmed = line.trim();
      if (/^[-*•]\s+/.test(trimmed)) return `☐ ${trimmed.replace(/^[-*•]\s+/, '')}`;
      return line;
    });

    const text = [
      `${pNote.title}${siteTag}`,
      `Status: ${statusLabel} | Updated: ${updated}`,
      '-'.repeat(40),
      ...textLines
    ].join('\n');

    return { html, text };
  }

  async function copyRichPayload({ html, text }) {
    // Prefer modern ClipboardItem so OneNote pastes rich headings + bold timestamps + checkboxes
    if (navigator.clipboard && typeof window.ClipboardItem !== 'undefined' && navigator.clipboard.write) {
      try {
        const htmlBlob = new Blob([html], { type: 'text/html' });
        const textBlob = new Blob([text], { type: 'text/plain' });
        await navigator.clipboard.write([
          new window.ClipboardItem({
            'text/html': htmlBlob,
            'text/plain': textBlob
          })
        ]);
        return 'rich';
      } catch (err) {
        // Fallback below if iOS Safari restricts ClipboardItem in certain contexts
      }
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return 'plain';
      } catch (err) {
        // Legacy fallback below
      }
    }

    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return 'plain';
  }

  root.FieldNotesOneNote = {
    buildSingleNote,
    buildCategorySection,
    buildDay,
    buildRunningLog,
    buildProjectNote,
    copyRichPayload
  };
})(window);
