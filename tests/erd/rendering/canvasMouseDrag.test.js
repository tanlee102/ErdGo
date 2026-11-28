// @vitest-environment jsdom
/** Table mouse ownership survives overlay crossings and never outlives release/disposal. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanvasMouseDrag } from '@/lib/erd-renderer/canvasMouseDrag.js';

describe('canvas table mouse drag', () => {
    let drag, active, onMove, onEnd, overlay;
    const mouse = (target, type, x, y, options = {}) => target.dispatchEvent(new MouseEvent(type, {
        bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1, ...options,
    }));
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal('requestAnimationFrame', callback => setTimeout(callback, 16));
        vi.stubGlobal('cancelAnimationFrame', clearTimeout);
        active = true; onMove = vi.fn(); onEnd = vi.fn();
        overlay = document.createElement('button'); document.body.append(overlay);
        drag = createCanvasMouseDrag({ isActive: () => active, onMove, onEnd });
    });
    afterEach(() => { drag.dispose(); overlay.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
    const start = () => drag.start(new MouseEvent('mousedown', { button: 0, buttons: 1, cancelable: true }));

    it('coalesces fast overlay movements, flushes the exact release point, and stops afterwards', () => {
        const overlayMove = vi.fn(); overlay.addEventListener('mousemove', overlayMove);
        start();
        for (let x = 10; x <= 200; x += 10) mouse(overlay, 'mousemove', x, 90);
        expect(onMove).not.toHaveBeenCalled(); expect(overlayMove).not.toHaveBeenCalled();
        vi.advanceTimersByTime(16);
        expect(onMove).toHaveBeenCalledExactlyOnceWith({ clientX: 200, clientY: 90 });
        mouse(window, 'mouseup', 350, 180, { buttons: 0 });
        expect(onMove).toHaveBeenLastCalledWith({ clientX: 350, clientY: 180 });
        expect(onEnd).toHaveBeenCalledOnce(); expect(drag.active).toBe(false);
        mouse(overlay, 'mousemove', 500, 500); vi.runAllTimers();
        expect(onMove).toHaveBeenCalledTimes(2); expect(overlayMove).toHaveBeenCalledOnce();
    });

    it('handles a fast release before the first animation frame without dropping movement', () => {
        start(); mouse(window, 'mousemove', 10, 10); mouse(window, 'mouseup', 400, 200, { buttons: 0 });
        expect(onMove).toHaveBeenCalledExactlyOnceWith({ clientX: 400, clientY: 200 });
        vi.runAllTimers(); expect(onMove).toHaveBeenCalledOnce();
    });

    it('a plain click selects without triggering alignment or moving the table', () => {
        start(); mouse(window, 'mousemove', 0, 0); mouse(window, 'mouseup', 0, 0, { buttons: 0 });
        vi.runAllTimers(); expect(onMove).not.toHaveBeenCalled(); expect(onEnd).toHaveBeenCalledOnce();
    });

    it('recovers a release outside the browser without moving the table on re-entry', () => {
        start(); mouse(window, 'mousemove', 60, 80); vi.advanceTimersByTime(16);
        mouse(window, 'mousemove', 500, 600, { buttons: 0 });
        expect(drag.active).toBe(false); expect(onEnd).toHaveBeenCalledOnce();
        expect(onMove).toHaveBeenCalledExactlyOnceWith({ clientX: 60, clientY: 80 });
    });

    it.each(['blur', 'pointercancel', 'cancel'])('ends safely on %s and removes queued callbacks', reason => {
        start(); mouse(overlay, 'mousemove', 50, 70);
        if (reason === 'cancel') drag.cancel(); else window.dispatchEvent(new Event(reason));
        vi.runAllTimers();
        expect(drag.active).toBe(false); expect(onMove).toHaveBeenCalledOnce(); expect(onEnd).toHaveBeenCalledOnce();
        mouse(window, 'mousemove', 600, 600); vi.runAllTimers(); expect(onMove).toHaveBeenCalledOnce();
    });

    it.each(['dispose', 'replacement'])('discards queued writes after %s', reason => {
        start(); mouse(window, 'mousemove', 80, 90);
        if (reason === 'dispose') drag.dispose(); else { active = false; mouse(window, 'mouseup', 90, 100); }
        vi.runAllTimers(); expect(drag.active).toBe(false); expect(onMove).not.toHaveBeenCalled(); expect(onEnd).not.toHaveBeenCalled();
    });

    it('a revoked drag cannot swallow mouseup on a newly opened page', () => {
        const nextPageRelease = vi.fn(); overlay.addEventListener('mouseup', nextPageRelease);
        start(); active = false;
        expect(mouse(overlay, 'mouseup', 200, 300, { buttons: 0 })).toBe(true);
        expect(nextPageRelease).toHaveBeenCalledOnce(); expect(drag.active).toBe(false);
        expect(onEnd).not.toHaveBeenCalled();
    });

    it('ignores secondary starts and releases and does not interfere before a drag', () => {
        expect(drag.start(new MouseEvent('mousedown', { button: 2 }))).toBe(false);
        mouse(overlay, 'mousemove', 100, 100); expect(onMove).not.toHaveBeenCalled();
        start(); mouse(window, 'mouseup', 100, 100, { button: 2 }); expect(drag.active).toBe(true);
        mouse(window, 'mouseup', 100, 100, { buttons: 0 }); expect(onEnd).toHaveBeenCalledOnce();
    });
});
