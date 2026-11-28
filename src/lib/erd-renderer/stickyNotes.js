/** Optional, plain-text canvas annotations; never SQL or schema semantics. */
import { drawCanvasText } from './canvasText.js';
export const STICKY_NOTE_LIMIT = 50;
export const STICKY_NOTE_TEXT_LIMIT = 4000;
export const STICKY_NOTE_COLORS = ['#ffe08a', '#d9eafe', '#d9efcf', '#e6dcfa', '#f9dce5'];
const bounded = (value, fallback, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

export function normalizeStickyNotes(value) {
    if (!Array.isArray(value)) return [];
    const notes = [], ids = new Set();
    for (const item of value) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const id = typeof item.id === 'string' ? item.id.trim() : '';
        if (!id || id.length > 160 || ids.has(id) || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
        ids.add(id);
        notes.push({ id, x: bounded(item.x, 0, -1000000, 1000000), y: bounded(item.y, 0, -1000000, 1000000),
            width: bounded(item.width, 220, 160, 520), height: bounded(item.height, 180, 120, 520),
            text: typeof item.text === 'string' ? item.text.slice(0, STICKY_NOTE_TEXT_LIMIT).replace(/\r\n?/g, '\n') : '',
            color: STICKY_NOTE_COLORS.includes(item.color) ? item.color : STICKY_NOTE_COLORS[0] });
        if (notes.length === STICKY_NOTE_LIMIT) break;
    }
    return notes;
}

/** Use the same font, wrapping width and clipping region as the on-canvas textarea. */
export function drawStickyNotes(ctx, notes, fontFamily = 'Arial, sans-serif') {
    for (const note of notes) {
        const left = note.x - note.width / 2, top = note.y - note.height / 2;
        ctx.save();
        ctx.shadowColor = '#00000025'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
        ctx.fillStyle = note.color; ctx.beginPath();
        if (typeof ctx.roundRect === 'function') ctx.roundRect(left, top, note.width, note.height, 4);
        else ctx.rect(left, top, note.width, note.height);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.beginPath(); ctx.rect(left + 10, top + 34, note.width - 20, Math.max(0, note.height - 56)); ctx.clip();
        ctx.fillStyle = '#383222'; ctx.font = `12px ${fontFamily}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        let y = top + 34;
        const width = note.width - 20;
        for (const paragraph of note.text.split('\n')) {
            let line = '';
            const flush = () => { drawCanvasText(ctx, line, left + 10, y); y += 18; line = ''; };
            for (const word of paragraph.split(/(\s+)/)) {
                if (line && ctx.measureText(line + word).width > width) flush();
                for (const character of word) {
                    if (line && ctx.measureText(line + character).width > width) flush();
                    line += character;
                }
            }
            flush();
            if (y > top + note.height) break;
        }
        ctx.restore();
    }
}
