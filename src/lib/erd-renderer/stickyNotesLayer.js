/** Accessible DOM notes follow the canvas camera; only completed gestures persist. */
import { normalizeStickyNotes, STICKY_NOTE_COLORS, STICKY_NOTE_LIMIT, STICKY_NOTE_TEXT_LIMIT } from './stickyNotes.js';
import './stickyNotes.css';

export function createStickyNotesLayer({ canvas, getNotes, getCamera, screenToWorld, getTables, editable, isActive, onCommit, onActivate, translate }) {
    const root = document.createElement('div');
    root.className = 'erd-sticky-notes nokey';
    root.setAttribute('aria-label', translate('Note'));
    canvas.parentElement.append(root);
    const items = new Map();
    const addButton = document.getElementById('erd-add-btn');
    let disposed = false, drag = null, frame = null, lastNotes = null, lastCamera = '';
    const active = () => !disposed && isActive();
    const viewNotes = () => drag ? getNotes().map(note => note.id === drag.id ? drag.preview : note) : getNotes();
    const find = id => getNotes().find(note => note.id === id);

    function commit(notes, group = null) {
        if (!editable || !active()) return false;
        if (onCommit(normalizeStickyNotes(notes), group) === false) return false;
        lastNotes = null;
        sync();
        return true;
    }
    function patch(id, change, group = null) {
        if (!find(id)) return;
        commit(getNotes().map(note => note.id === id ? { ...note, ...change } : note), group);
    }
    function remove(id) {
        if (!find(id) || !commit(getNotes().filter(note => note.id !== id))) return;
        addButton?.focus({ preventScroll: true });
    }
    function button(label, className, content) {
        const element = document.createElement('button');
        element.type = 'button'; element.className = className;
        element.setAttribute('aria-label', label); element.title = label;
        element.textContent = content;
        return element;
    }
    function keyboardPosition(event, id, resize) {
        const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        const note = find(id);
        if (!direction || !note || !editable || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        const amount = event.shiftKey ? 40 : 8;
        if (resize) {
            const width = Math.max(160, Math.min(520, note.width + direction[0] * amount));
            const height = Math.max(120, Math.min(520, note.height + direction[1] * amount));
            patch(id, { width, height, x: note.x + (width - note.width) / 2, y: note.y + (height - note.height) / 2 });
        } else patch(id, { x: note.x + direction[0] * amount, y: note.y + direction[1] * amount });
    }
    function createItem(note) {
        const element = document.createElement('section');
        element.className = 'erd-sticky-note';
        element.setAttribute('aria-label', translate('Note'));
        element.dataset.readonly = String(!editable);
        const heading = document.createElement('div'); heading.className = 'erd-sticky-note-heading';
        const move = button(translate('Note'), 'erd-sticky-note-move', `⠿ ${translate('Note')}`);
        move.addEventListener('pointerdown', event => start(event, note.id, false));
        move.addEventListener('keydown', event => {
            if (editable && ['Delete', 'Backspace'].includes(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); remove(note.id); }
            else keyboardPosition(event, note.id, false);
        });
        const text = document.createElement('textarea');
        text.setAttribute('aria-label', translate('Note text'));
        text.placeholder = translate('Note text'); text.maxLength = STICKY_NOTE_TEXT_LIMIT;
        text.readOnly = !editable; text.spellcheck = true;
        const item = { element, text, colors: [], session: null };
        move.addEventListener('click', event => { if (event.detail === 0) text.focus({ preventScroll: true }); });
        text.addEventListener('focus', () => { item.session = Symbol('sticky note text'); });
        // Publish immediately, including IME input, so Save always sees the visible text.
        text.addEventListener('input', () => patch(note.id, { text: text.value }, item.session));
        text.addEventListener('blur', () => { item.session = null; });
        text.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); move.focus(); }
        });
        const footer = document.createElement('div'); footer.className = 'erd-sticky-note-footer';
        if (editable) {
            heading.append(move);
            const removeButton = button(translate('Delete note'), 'erd-sticky-note-delete', '×');
            removeButton.addEventListener('click', () => remove(note.id)); heading.append(removeButton);
            const colors = document.createElement('div'); colors.className = 'erd-sticky-note-colors';
            colors.setAttribute('role', 'group'); colors.setAttribute('aria-label', translate('Color'));
            for (const color of STICKY_NOTE_COLORS) {
                const swatch = button(`${translate('Color')} ${color}`, '', '');
                swatch.style.setProperty('--sticky-swatch-color', color);
                swatch.addEventListener('click', () => patch(note.id, { color }));
                item.colors.push({ swatch, color }); colors.append(swatch);
            }
            const resize = button(`${translate('Note')}: ${translate('Size')}`, 'erd-sticky-note-resize', '⌟');
            resize.addEventListener('pointerdown', event => start(event, note.id, true));
            resize.addEventListener('keydown', event => keyboardPosition(event, note.id, true));
            footer.append(colors, resize);
        } else heading.textContent = translate('Note');
        element.append(heading, text, footer); root.append(element);
        return item;
    }
    function sync() {
        if (!active()) return;
        const persisted = getNotes();
        // An unused note layer does no camera/DOM work in the renderer's frame loop.
        if (!persisted.length && !items.size) { lastNotes = persisted; return; }
        const camera = getCamera();
        const cameraKey = `${camera.zoom},${camera.offsetX},${camera.offsetY}`;
        const cameraChanged = lastCamera !== cameraKey;
        const notes = viewNotes();
        if (lastNotes === notes && lastCamera === cameraKey) return;
        if (!notes.length && !items.size && lastCamera === cameraKey) return;
        lastCamera = cameraKey; lastNotes = notes;
        const live = new Set(notes.map(note => note.id));
        for (const [id, item] of items) if (!live.has(id)) { item.element.remove(); items.delete(id); }
        for (const [index, note] of notes.entries()) {
            let item = items.get(note.id);
            if (!item) { item = createItem(note); items.set(note.id, item); }
            if (item.note === note && !cameraChanged) continue;
            item.note = note;
            item.element.style.width = `${note.width}px`; item.element.style.height = `${note.height}px`;
            item.element.style.transform = `translate(${camera.offsetX + (note.x - note.width / 2) * camera.zoom}px, ${camera.offsetY + (note.y - note.height / 2) * camera.zoom}px) scale(${camera.zoom})`;
            item.element.style.setProperty('--sticky-note-color', note.color);
            item.element.setAttribute('aria-label', `${translate('Note')}: ${note.text.split('\n')[0].slice(0, 80) || index + 1}`);
            if (item.text.value !== note.text) item.text.value = note.text;
            for (const { swatch, color } of item.colors) swatch.setAttribute('aria-pressed', String(color === note.color));
        }
    }
    function add() {
        if (!active() || !editable || getNotes().length >= STICKY_NOTE_LIMIT) return false;
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        const center = screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
        const start = screenToWorld(rect.left + 8, rect.top + 8), end = screenToWorld(rect.right - 8, rect.bottom - 8);
        const occupied = [...getTables(), ...getNotes()];
        const note = { id: globalThis.crypto?.randomUUID?.() || `note-${Date.now()}-${Math.random().toString(36).slice(2)}`, ...center, width: 220, height: 180, text: '', color: STICKY_NOTE_COLORS[0] };
        // Prefer a free visible spot, without rearranging tables or moving the camera.
        search: for (let ring = 0; ring < 4; ring++) for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
            const x = center.x + dx * 244, y = center.y + dy * 204;
            if (x - 110 < start.x || x + 110 > end.x || y - 90 < start.y || y + 90 > end.y) continue;
            if (occupied.some(item => Math.abs(item.x - x) < (item.width + 220) / 2 + 12 && Math.abs(item.y - y) < (item.height + 180) / 2 + 12)) continue;
            note.x = x; note.y = y; break search;
        }
        if (!commit([...getNotes(), note])) return false;
        items.get(note.id)?.text.focus({ preventScroll: true });
        return true;
    }
    function preview(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        if (!drag.moved && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < 3) return;
        drag.moved = true;
        const point = screenToWorld(event.clientX, event.clientY);
        const anchor = drag.resize ? drag.lastPoint : drag.start;
        const dx = point.x - anchor.x, dy = point.y - anchor.y;
        const original = drag.resize ? drag.preview : drag.original;
        if (drag.resize) {
            const width = Math.max(160, Math.min(520, original.width + dx)), height = Math.max(120, Math.min(520, original.height + dy));
            drag.preview = { ...original, width, height, x: original.x + (width - original.width) / 2, y: original.y + (height - original.height) / 2 };
        } else drag.preview = { ...original, x: original.x + dx, y: original.y + dy };
        // Rebase resize input even at a bound, so reversing direction responds
        // immediately rather than forcing the pointer back through an overshoot.
        drag.lastPoint = point;
        lastNotes = null; sync();
    }
    function movePointer(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        if (!active()) { finish(true); return; }
        event.preventDefault(); event.stopImmediatePropagation();
        if (frame !== null) cancelAnimationFrame(frame);
        // Capture scalar pointer data, not a pooled/retargeted event.
        const point = { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId };
        frame = requestAnimationFrame(() => { frame = null; preview(point); });
    }
    function finish(cancelled, event) {
        if (!drag) return;
        if (event && event.pointerId !== drag.pointerId) return;
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        if (event && !cancelled && active()) preview(event);
        const current = drag; drag = null;
        window.removeEventListener('pointermove', movePointer, true);
        window.removeEventListener('pointerup', release, true);
        window.removeEventListener('pointercancel', cancel, true);
        window.removeEventListener('pointerdown', additionalPointer, true);
        window.removeEventListener('keydown', cancelKey, true);
        window.removeEventListener('blur', cancel);
        window.removeEventListener('resize', cancel);
        lastNotes = null;
        if (!cancelled && active() && current.moved) patch(current.id, current.preview);
        sync();
        if (!cancelled && active() && !current.moved && !current.resize) items.get(current.id)?.text.focus({ preventScroll: true });
    }
    function release(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        if (!active()) { finish(true); return; }
        event.preventDefault(); event.stopImmediatePropagation(); finish(false, event);
    }
    function cancel(event) { if (!event || event.type !== 'pointercancel' || event.pointerId === drag?.pointerId) finish(true); }
    function additionalPointer(event) { if (drag && event.pointerId !== drag.pointerId) finish(true); }
    function cancelKey(event) { if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); finish(true); } }
    function start(event, id, resize) {
        if (!editable || !active() || event.button !== 0 || event.isPrimary === false || drag) return;
        const note = find(id); if (!note) return;
        event.preventDefault(); event.stopPropagation();
        event.currentTarget.focus({ preventScroll: true }); onActivate();
        const point = screenToWorld(event.clientX, event.clientY);
        drag = { id, resize, pointerId: event.pointerId, original: note, preview: note, moved: false, clientX: event.clientX, clientY: event.clientY, start: point, lastPoint: point };
        window.addEventListener('pointermove', movePointer, { capture: true, passive: false });
        window.addEventListener('pointerup', release, true);
        window.addEventListener('pointercancel', cancel, true);
        window.addEventListener('pointerdown', additionalPointer, true);
        window.addEventListener('keydown', cancelKey, true);
        window.addEventListener('blur', cancel);
        window.addEventListener('resize', cancel);
    }
    root.addEventListener('pointerdown', onActivate);
    root.addEventListener('mousedown', event => event.stopPropagation());
    root.addEventListener('touchstart', event => event.stopPropagation());
    root.addEventListener('keydown', event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') return;
        event.stopPropagation();
    });
    root.addEventListener('wheel', event => {
        finish(true);
        if (event.target instanceof HTMLTextAreaElement && document.activeElement === event.target && !event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        canvas.dispatchEvent(new WheelEvent('wheel', { clientX: event.clientX, clientY: event.clientY, deltaX: event.deltaX, deltaY: event.deltaY, deltaZ: event.deltaZ, deltaMode: event.deltaMode, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, shiftKey: event.shiftKey, cancelable: true }));
    }, { passive: false });
    sync();
    return { add, sync, getFontFamily: () => getComputedStyle(root).fontFamily, dispose() {
        finish(true); disposed = true;
        root.remove(); items.clear();
    } };
}
