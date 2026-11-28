// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindPointerHoldRepeat } from '@/lib/pointerHoldRepeat';

const pointer = (target, type, fields = {}) => target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    pointerId: 1, button: 0, isPrimary: true, ...fields,
}));

describe('press-and-hold toolbar actions', () => {
    let button, action, cleanup;
    beforeEach(() => {
        vi.useFakeTimers();
        button = document.createElement('button'); document.body.append(button);
        action = vi.fn(); button.onclick = action;
        cleanup = bindPointerHoldRepeat(button, action);
    });
    afterEach(() => { cleanup(); button.remove(); vi.useRealTimers(); });

    it('preserves ordinary pointer and keyboard clicks without adding a repeat', () => {
        pointer(button, 'pointerdown'); vi.advanceTimersByTime(100);
        pointer(window, 'pointerup'); button.click();
        expect(action).toHaveBeenCalledOnce();
        vi.advanceTimersByTime(1000); expect(action).toHaveBeenCalledOnce();
        button.click(); expect(action).toHaveBeenCalledTimes(2);
    });

    it('repeats after the hold delay, stops on outside release, and suppresses its final click', () => {
        pointer(button, 'pointerdown'); vi.advanceTimersByTime(319);
        expect(action).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1 + 85 * 3); expect(action).toHaveBeenCalledTimes(4);
        pointer(window, 'pointerup'); button.click();
        expect(action).toHaveBeenCalledTimes(4);
        vi.advanceTimersByTime(1000); expect(action).toHaveBeenCalledTimes(4);
        button.click(); expect(action).toHaveBeenCalledTimes(5);
    });

    it('ignores unrelated release pointers and secondary presses', () => {
        pointer(button, 'pointerdown', { button: 2 });
        pointer(button, 'pointerdown', { isPrimary: false });
        vi.advanceTimersByTime(500); expect(action).not.toHaveBeenCalled();
        pointer(button, 'pointerdown');
        pointer(window, 'pointerup', { pointerId: 2 });
        vi.advanceTimersByTime(320); expect(action).toHaveBeenCalledOnce();
    });

    it.each(['pointercancel', 'blur'])('stops when %s cancels a hold', event => {
        pointer(button, 'pointerdown'); vi.advanceTimersByTime(405);
        const before = action.mock.calls.length;
        pointer(window, event); vi.advanceTimersByTime(1000);
        expect(action).toHaveBeenCalledTimes(before);
    });

    it('stops at disabled/disconnected buttons and cleans up pending repeats', () => {
        pointer(button, 'pointerdown'); button.disabled = true;
        vi.advanceTimersByTime(1000); expect(action).not.toHaveBeenCalled();
        button.disabled = false;
        pointer(button, 'pointerdown'); button.remove();
        vi.advanceTimersByTime(1000); expect(action).not.toHaveBeenCalled();
        document.body.append(button);
        pointer(button, 'pointerdown'); cleanup(); vi.advanceTimersByTime(1000);
        expect(action).not.toHaveBeenCalled();
    });
});
