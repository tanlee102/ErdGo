/** Keep a mouse drag owned until release, even over DOM overlays or outside the canvas. */
export function createCanvasMouseDrag({ isActive, onMove, onEnd }) {
    let dragging = false, frame = null, point = null, origin = null, moved = false;

    function flush() {
        frame = null;
        if (!dragging || !point) return;
        if (!isActive()) { finish(false); return; }
        const latest = point; point = null;
        onMove(latest);
    }
    function cleanup() {
        window.removeEventListener('mousemove', move, true);
        window.removeEventListener('mouseup', release, true);
        window.removeEventListener('blur', cancel);
        window.removeEventListener('pointercancel', pointerCancel, true);
        document.removeEventListener('visibilitychange', visibility);
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
    }
    function finish(notify = true) {
        if (!dragging) return;
        cleanup();
        const current = notify && isActive();
        if (current) flush();
        dragging = false; point = null; origin = null; moved = false;
        if (current && isActive()) onEnd();
    }
    function move(event) {
        if (!dragging) return;
        if (!isActive()) { finish(false); return; }
        // Recover if release happened outside the browser and no mouseup arrived.
        if ((event.buttons & 1) === 0) { finish(); return; }
        event.preventDefault(); event.stopImmediatePropagation();
        if (!moved && event.clientX === origin.clientX && event.clientY === origin.clientY) return;
        moved = true;
        point = { clientX: event.clientX, clientY: event.clientY };
        if (frame === null) frame = requestAnimationFrame(flush);
    }
    function release(event) {
        if (!dragging || event.button !== 0) return;
        if (!isActive()) { finish(false); return; }
        event.preventDefault(); event.stopImmediatePropagation();
        // A plain selection click must not run alignment or change position.
        if (moved || event.clientX !== origin.clientX || event.clientY !== origin.clientY) point = { clientX: event.clientX, clientY: event.clientY };
        finish();
    }
    function cancel() { finish(); }
    function pointerCancel(event) {
        if (!event.pointerType || event.pointerType === 'mouse' || event.pointerType === 'pen') cancel();
    }
    function visibility() { if (document.visibilityState === 'hidden') cancel(); }

    return {
        get active() { return dragging; },
        start(event) {
            if (dragging || event.button !== 0 || !isActive()) return false;
            event.preventDefault();
            dragging = true;
            origin = { clientX: event.clientX, clientY: event.clientY };
            window.addEventListener('mousemove', move, { capture: true, passive: false });
            window.addEventListener('mouseup', release, true);
            window.addEventListener('blur', cancel);
            window.addEventListener('pointercancel', pointerCancel, true);
            document.addEventListener('visibilitychange', visibility);
            return true;
        },
        cancel,
        dispose() { finish(false); },
    };
}
