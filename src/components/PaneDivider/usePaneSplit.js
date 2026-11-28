import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
const INITIAL_METRICS = { size: 0, min: 0, max: 0, available: 0 };

/** Workspace-only vertical split. Drags preview; cancelled gestures never keep a ratio. */
export default function usePaneSplit({ containerRef, leadingRef, scopeKey, defaultKey, enabled = true, defaultSize, minFirst = 120, minSecond = 150 }) {
    const dividerRef = useRef(null);
    const ratioRef = useRef(null);
    const scopeRef = useRef(scopeKey);
    const defaultRef = useRef(defaultSize);
    const metricsRef = useRef(INITIAL_METRICS);
    const dragRef = useRef(null);
    const access = useMemo(() => ({ scopeKey, defaultKey, enabled }), [scopeKey, defaultKey, enabled]);
    const accessRef = useRef(null);
    const [metrics, setMetrics] = useState(INITIAL_METRICS);
    const [dragging, setDragging] = useState(false);
    useLayoutEffect(() => { defaultRef.current = defaultSize; });

    const publish = useCallback(next => {
        metricsRef.current = next;
        setMetrics(previous => Object.keys(next).every(key => previous[key] === next[key]) ? previous : next);
    }, []);
    const measure = useCallback(() => {
        const available = Math.max(0, (containerRef.current?.clientHeight || 0) - (leadingRef?.current?.offsetHeight || 0) - (dividerRef.current?.offsetHeight || 8));
        if (!available) return;
        const min = Math.min(minFirst, available * minFirst / (minFirst + minSecond));
        const max = Math.max(min, available - Math.min(minSecond, available - min));
        const requested = ratioRef.current == null ? defaultRef.current?.(available) ?? available / 2 : ratioRef.current * available;
        publish({ size: Math.max(min, Math.min(max, requested)), min, max, available });
    }, [containerRef, leadingRef, minFirst, minSecond, publish]);

    const finishDrag = useCallback((commit, event) => {
        const drag = dragRef.current;
        if (!drag || event?.pointerId != null && event.pointerId !== drag.pointerId) return;
        dragRef.current = null;
        drag.cleanup();
        if (commit) {
            const current = metricsRef.current;
            const requested = event && Number.isFinite(event.clientY) ? drag.startSize + event.clientY - drag.startY : drag.latest;
            ratioRef.current = Math.max(current.min, Math.min(current.max, requested)) / current.available;
        }
        setDragging(false);
        measure();
    }, [measure]);

    useLayoutEffect(() => {
        setDragging(false);
        if (scopeRef.current !== scopeKey) { scopeRef.current = scopeKey; ratioRef.current = null; }
        if (!enabled) return;
        accessRef.current = access;
        const resize = () => { if (accessRef.current !== access) return; finishDrag(false); measure(); };
        measure();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
        if (containerRef.current) observer?.observe(containerRef.current);
        if (leadingRef?.current) observer?.observe(leadingRef.current);
        window.addEventListener('resize', resize);
        return () => {
            if (accessRef.current === access) accessRef.current = null;
            const drag = dragRef.current; dragRef.current = null; drag?.cleanup();
            observer?.disconnect(); window.removeEventListener('resize', resize);
        };
    }, [scopeKey, enabled, access, containerRef, leadingRef, measure, finishDrag]);

    const begin = event => {
        if (!enabled || accessRef.current !== access || event.button !== 0 || event.isPrimary === false || !metricsRef.current.available || dragRef.current) return;
        event.preventDefault(); event.currentTarget.focus({ preventScroll: true });
        const body = document.body;
        const previous = { cursor: body.style.cursor, userSelect: body.style.userSelect };
        body.style.cursor = 'row-resize'; body.style.userSelect = 'none';
        const drag = { startY: event.clientY, startSize: metricsRef.current.size, latest: metricsRef.current.size, pointerId: event.pointerId, frame: null };
        const move = input => {
            if (input.pointerId !== drag.pointerId || dragRef.current !== drag) return;
            drag.latest = drag.startSize + input.clientY - drag.startY;
            if (drag.frame != null) return;
            drag.frame = requestAnimationFrame(() => {
                drag.frame = null;
                if (dragRef.current !== drag) return;
                const current = metricsRef.current;
                publish({ ...current, size: Math.max(current.min, Math.min(current.max, drag.latest)) });
            });
        };
        const up = input => finishDrag(true, input);
        const cancel = input => { if (input.type === 'keydown' && input.key !== 'Escape') return; if (input.type === 'keydown') input.preventDefault(); finishDrag(false, input.type === 'pointercancel' ? input : undefined); };
        drag.cleanup = () => {
            if (drag.frame != null) cancelAnimationFrame(drag.frame);
            window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); window.removeEventListener('blur', cancel); window.removeEventListener('keydown', cancel);
            body.style.cursor = previous.cursor; body.style.userSelect = previous.userSelect;
        };
        dragRef.current = drag; setDragging(true);
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel); window.addEventListener('blur', cancel); window.addEventListener('keydown', cancel);
    };
    const keyDown = event => {
        const current = metricsRef.current;
        if (accessRef.current !== access || dragRef.current || !current.available || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const requested = event.key === 'Home' ? current.min : event.key === 'End' ? current.max : current.size + (event.key === 'ArrowUp' ? -1 : 1) * (event.shiftKey ? 64 : 16);
        ratioRef.current = Math.max(current.min, Math.min(current.max, requested)) / current.available;
        measure();
    };
    return {
        firstStyle: enabled && metrics.available ? { height: metrics.size } : undefined,
        dividerProps: { ref: dividerRef, onPointerDown: begin, onKeyDown: keyDown, onDoubleClick: () => { if (accessRef.current !== access) return; finishDrag(false); ratioRef.current = null; measure(); }, 'aria-valuemin': Math.round(metrics.min), 'aria-valuemax': Math.round(metrics.max), 'aria-valuenow': Math.round(metrics.size), 'data-dragging': dragging || undefined },
    };
}
