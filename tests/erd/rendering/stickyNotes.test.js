// @vitest-environment jsdom
/** Annotations round-trip without SQL semantics and commit only completed gestures. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ContextManager from '@/lib/ContextManager.js';
import { normalizeStickyNotes, STICKY_NOTE_COLORS } from '@/lib/erd-renderer/stickyNotes.js';
import { createStickyNotesLayer } from '@/lib/erd-renderer/stickyNotesLayer.js';

const saved = { id: 'n', x: 200, y: 180, width: 220, height: 180, text: 'Review', color: '#ffe08a' };
const pointer = (target, type, x, y) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
    target.dispatchEvent(event);
};

describe('sticky-note persistence', () => {
    it('tolerates old/malformed context, normalizes bounds, and detaches input records', () => {
        expect(new ContextManager().getFullContext()).not.toHaveProperty('stickyNotes');
        const raw = { ...saved, width: 900, height: 0, x: 2e9, text: 'a\r\nb', color: 'red' };
        const notes = normalizeStickyNotes([null, {}, raw, saved, { ...saved, id: 'bad', y: Infinity }]);
        expect(notes).toEqual([{ ...saved, width: 520, height: 120, x: 1e6, text: 'a\nb' }]);
        expect(raw.width).toBe(900);
        expect(normalizeStickyNotes(Array.from({ length: 60 }, (_, i) => ({ ...saved, id: String(i) })))).toHaveLength(50);
    });

    it('publishes visible text synchronously for Save, preserves unchanged references and omits the last removed note', () => {
        const changed = vi.fn();
        const cm = new ContextManager({ stickyNotes: [saved], sqlTabs: [{ id: 'keep' }] }, changed);
        const note = cm.stickyNotes[0];
        cm.setStickyNotes([{ ...saved }]);
        expect(changed).not.toHaveBeenCalled(); expect(cm.stickyNotes[0]).toBe(note);
        cm.setStickyNotes([{ ...saved, text: 'Latest input' }]);
        expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ stickyNotes: [{ ...saved, text: 'Latest input' }] }));
        const restored = new ContextManager(JSON.parse(JSON.stringify(cm.getFullContext())));
        expect(restored.stickyNotes[0].text).toBe('Latest input');
        cm.setStickyNotes([]);
        expect(cm.getFullContext()).not.toHaveProperty('stickyNotes');
        expect(cm.getFullContext().sqlTabs).toEqual([{ id: 'keep' }]);
    });
});

describe('note controls and gesture lifetime', () => {
    let layer, host, canvas, notes, active, commit;
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal('requestAnimationFrame', callback => setTimeout(callback, 16));
        vi.stubGlobal('cancelAnimationFrame', clearTimeout);
        host = document.createElement('div'); canvas = document.createElement('canvas'); host.append(canvas); document.body.append(host);
        canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 });
        notes = []; active = true;
        commit = vi.fn(next => { notes = next; return true; });
    });
    function setup(editable = true) {
        layer = createStickyNotesLayer({ canvas, getNotes: () => notes, getCamera: () => ({ zoom: 2, offsetX: 10, offsetY: 20 }), screenToWorld: (x, y) => ({ x: x / 2, y: y / 2 }), getTables: () => [], editable, isActive: () => active, onCommit: commit, onActivate: vi.fn(), translate: text => text });
    }
    afterEach(() => { layer?.dispose(); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

    it('adds and focuses editable text, changes every color, supports keyboard movement/resize and deletes the last DOM note', () => {
        setup(); expect(layer.add()).toBe(true);
        const text = host.querySelector('textarea'); expect(text).toHaveFocus();
        text.value = '<script>plain text</script>'; text.dispatchEvent(new Event('input', { bubbles: true }));
        expect(notes[0].text).toBe(text.value); expect(host.querySelector('script')).toBeNull();
        for (const color of STICKY_NOTE_COLORS) { host.querySelector(`[aria-label="Color ${color}"]`).click(); expect(notes[0].color).toBe(color); }
        const before = notes[0];
        host.querySelector('.erd-sticky-note-move').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        expect(notes[0].x).toBe(before.x + 8);
        host.querySelector('.erd-sticky-note-resize').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }));
        expect(notes[0].height).toBe(before.height + 40);
        host.querySelector('.erd-sticky-note-delete').click();
        expect(notes).toEqual([]); expect(host.querySelector('.erd-sticky-note')).toBeNull();
    });

    it('commits a drag only on release in world units, and allows immediate reversal after a resize bound', () => {
        notes = [saved]; setup();
        pointer(host.querySelector('.erd-sticky-note-move'), 'pointerdown', 200, 180);
        pointer(window, 'pointermove', 240, 200); vi.advanceTimersByTime(16);
        expect(notes[0]).toEqual(saved); expect(commit).not.toHaveBeenCalled();
        pointer(window, 'pointerup', 260, 220);
        expect(notes[0]).toMatchObject({ x: 230, y: 200 }); expect(commit).toHaveBeenCalledTimes(1);
        pointer(host.querySelector('.erd-sticky-note-resize'), 'pointerdown', 100, 100);
        pointer(window, 'pointermove', 1500, 1500); vi.advanceTimersByTime(16);
        pointer(window, 'pointerup', 1480, 1480);
        expect(notes[0]).toMatchObject({ width: 510, height: 510 });
    });

    it.each(['Escape', 'blur', 'pointercancel', 'resize', 'replacement', 'dispose'])('cancels %s without saving a preview or leaving listeners', reason => {
        notes = [saved]; setup();
        pointer(host.querySelector('.erd-sticky-note-move'), 'pointerdown', 200, 180);
        pointer(window, 'pointermove', 240, 200); vi.advanceTimersByTime(16);
        if (reason === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        else if (reason === 'replacement') { active = false; pointer(window, 'pointerup', 260, 220); }
        else if (reason === 'dispose') layer.dispose();
        else if (reason === 'pointercancel') pointer(window, reason, 240, 200);
        else window.dispatchEvent(new Event(reason));
        pointer(window, 'pointerup', 260, 220); vi.runAllTimers();
        expect(notes).toEqual([saved]); expect(commit).not.toHaveBeenCalled();
    });

    it('shows public notes as read-only and rejects stale, over-limit and owner-rejected creation', () => {
        notes = [saved]; setup(false);
        expect(host.querySelector('textarea').readOnly).toBe(true);
        expect(host.querySelector('button')).toBeNull(); expect(layer.add()).toBe(false);
        layer.dispose(); setup(); active = false; expect(layer.add()).toBe(false);
        active = true; notes = Array.from({ length: 50 }, (_, i) => ({ ...saved, id: String(i) })); expect(layer.add()).toBe(false);
        notes = []; commit.mockReturnValue(false); expect(layer.add()).toBe(false);
    });

    it.each(['pointermove', 'pointerup'])('a revoked note gesture leaves %s available to the next page', type => {
        notes = [saved]; setup();
        pointer(host.querySelector('.erd-sticky-note-move'), 'pointerdown', 200, 180);
        const nextControl = document.createElement('button'), nextInput = vi.fn();
        host.append(nextControl); nextControl.addEventListener(type, nextInput);
        active = false; pointer(nextControl, type, 300, 280);
        expect(nextInput).toHaveBeenCalledOnce(); expect(commit).not.toHaveBeenCalled();
        pointer(window, 'pointerup', 300, 280); vi.runAllTimers();
        expect(notes).toEqual([saved]);
    });
});
