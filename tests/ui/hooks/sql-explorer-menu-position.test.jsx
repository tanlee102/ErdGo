// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useExplorerMenuPosition from '@/features/editor/components/SqlExplorer/useExplorerMenuPosition';

let observers;
const setViewport = (width, height) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
};
function setup({ anchor = { x: 120, y: 90 }, width = 240, height = 180, ...overrides } = {}) {
    const menu = document.createElement('div');
    document.body.append(menu);
    menu.getBoundingClientRect = vi.fn(() => ({ width, height }));
    const menuRef = { current: menu };
    const onClose = vi.fn();
    const props = { open: true, anchor, menuRef, onClose, ...overrides };
    return { ...renderHook(options => useExplorerMenuPosition(options), { initialProps: props }), props, menu, onClose };
}

beforeEach(() => {
    setViewport(1024, 768);
    observers = [];
    vi.stubGlobal('ResizeObserver', class {
        constructor(callback) { this.callback = callback; this.observe = vi.fn(); this.disconnect = vi.fn(); observers.push(this); }
    });
});
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('SQL Explorer anchored context menu position', () => {
    it('places a measured menu at an ordinary opening point', () => {
        const { result, menu } = setup();
        expect(result.current).toEqual({ left: 120, top: 90, ready: true, maxHeight: 752 });
        expect(observers[0].observe).toHaveBeenCalledWith(menu);
    });

    it('flips beside the anchor near the right and bottom edges', () => {
        setViewport(320, 640);
        const { result } = setup({ anchor: { x: 310, y: 630 } });
        expect(result.current).toEqual({ left: 70, top: 450, ready: true, maxHeight: 624 });
        expect(result.current.left + 240).toBeLessThanOrEqual(312);
        expect(result.current.top + 180).toBeLessThanOrEqual(632);
    });

    it('clamps negative/edge points and contains a tall menu within a short viewport', () => {
        setViewport(320, 160);
        const { result } = setup({ anchor: { x: -50, y: 150 }, height: 900 });
        expect(result.current).toEqual({ left: 8, top: 8, ready: true, maxHeight: 144 });
    });

    it('remeasures a submenu without changing its opening point', () => {
        setViewport(320, 640);
        const { result, menu } = setup({ anchor: { x: 300, y: 550 }, height: 100 });
        expect(result.current.top).toBe(450);
        menu.getBoundingClientRect.mockReturnValue({ width: 240, height: 340 });
        act(() => observers[0].callback());
        expect(result.current).toEqual({ left: 60, top: 210, ready: true, maxHeight: 624 });
    });

    it.each(['resize', 'blur'])('dismisses once on window %s and marks the current position hidden', type => {
        const { result, onClose } = setup();
        act(() => { window.dispatchEvent(new Event(type)); window.dispatchEvent(new Event(type)); });
        expect(onClose).toHaveBeenCalledOnce();
        expect(result.current.ready).toBe(false);
        act(() => observers[0].callback());
        expect(result.current.ready).toBe(false);
    });

    it('keeps internal menu scrolling open but dismisses when another surface scrolls', () => {
        const { menu, onClose } = setup();
        const inner = document.createElement('div'); menu.append(inner);
        act(() => inner.dispatchEvent(new Event('scroll')));
        expect(onClose).not.toHaveBeenCalled();
        const explorer = document.createElement('div'); document.body.append(explorer);
        act(() => explorer.dispatchEvent(new Event('scroll')));
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('dismisses document/window scroll without attempting Node containment on Window', () => {
        const { onClose } = setup();
        expect(() => act(() => window.dispatchEvent(new Event('scroll')))).not.toThrow();
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('uses the latest close callback without moving or recreating the observer', () => {
        const { props, rerender, result, onClose } = setup();
        const nextClose = vi.fn();
        rerender({ ...props, onClose: nextClose });
        expect(observers).toHaveLength(1);
        expect(result.current.ready).toBe(true);
        act(() => window.dispatchEvent(new Event('blur')));
        expect(nextClose).toHaveBeenCalledOnce(); expect(onClose).not.toHaveBeenCalled();
    });

    it('replaces the opening anchor and revokes old observers and event listeners', () => {
        const { props, rerender, result, onClose } = setup();
        const oldObserver = observers[0];
        rerender({ ...props, anchor: { x: 300, y: 200 } });
        expect(oldObserver.disconnect).toHaveBeenCalledOnce();
        expect(result.current.left).toBe(300);
        act(() => oldObserver.callback());
        expect(result.current.left).toBe(300);
        act(() => window.dispatchEvent(new Event('blur')));
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('does not leave dismiss listeners after closing or unmounting', () => {
        const { props, rerender, unmount, result, onClose } = setup();
        rerender({ ...props, open: false });
        expect(result.current.ready).toBe(false);
        expect(observers[0].disconnect).toHaveBeenCalledOnce();
        act(() => { window.dispatchEvent(new Event('resize')); window.dispatchEvent(new Event('scroll')); window.dispatchEvent(new Event('blur')); });
        expect(onClose).not.toHaveBeenCalled();
        rerender(props); unmount();
        expect(observers[1].disconnect).toHaveBeenCalledOnce();
        act(() => { window.dispatchEvent(new Event('resize')); observers[1].callback(); });
        expect(onClose).not.toHaveBeenCalled();
    });

    it.each([null, { x: NaN, y: 100 }, { x: 100, y: Infinity }])('does not position an invalid anchor %j', anchor => {
        const { result } = setup({ anchor });
        expect(result.current.ready).toBe(false);
        expect(result.current.maxHeight).toBe(752);
        expect(observers).toHaveLength(0);
    });
});
