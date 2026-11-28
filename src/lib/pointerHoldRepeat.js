const DEFAULT_HOLD_DELAY_MS = 320;
const DEFAULT_REPEAT_INTERVAL_MS = 85;

/** Repeat an action while a primary pointer remains pressed on a button. */
export function bindPointerHoldRepeat(button, action, {
    delay = DEFAULT_HOLD_DELAY_MS,
    interval = DEFAULT_REPEAT_INTERVAL_MS,
} = {}) {
    if (!button?.addEventListener || typeof action !== 'function') return () => {};

    let pointerId = null;
    let delayTimer = null;
    let repeatTimer = null;
    let clickResetTimer = null;
    let repeated = false;
    let suppressClick = false;

    const clearTimers = () => {
        if (delayTimer !== null) window.clearTimeout(delayTimer);
        if (repeatTimer !== null) window.clearTimeout(repeatTimer);
        delayTimer = null;
        repeatTimer = null;
    };

    const finish = (releaseClick = false) => {
        clearTimers();
        pointerId = null;
        const shouldSuppressClick = releaseClick && repeated;
        repeated = false;
        if (clickResetTimer !== null) window.clearTimeout(clickResetTimer);
        clickResetTimer = null;
        suppressClick = shouldSuppressClick;
        if (shouldSuppressClick) {
            // The browser dispatches click after pointerup in the same task.
            clickResetTimer = window.setTimeout(() => {
                suppressClick = false;
                clickResetTimer = null;
            }, 0);
        }
    };

    const repeat = () => {
        if (pointerId === null) return;
        if (!button.isConnected || button.disabled || action() === false) {
            finish(false);
            return;
        }
        repeated = true;
        repeatTimer = window.setTimeout(repeat, interval);
    };

    const onPointerDown = event => {
        if (button.disabled || event.isPrimary === false || event.button !== 0 || pointerId !== null) return;
        pointerId = event.pointerId;
        repeated = false;
        delayTimer = window.setTimeout(() => {
            delayTimer = null;
            repeat();
        }, delay);
    };
    const onPointerUp = event => {
        if (pointerId !== null && event.pointerId === pointerId) finish(true);
    };
    const onPointerCancel = event => {
        if (pointerId !== null && (event.pointerId == null || event.pointerId === pointerId)) finish(false);
    };
    const onVisibilityChange = () => {
        if (document.visibilityState === 'hidden') finish(false);
    };
    const onClickCapture = event => {
        if (!suppressClick) return;
        suppressClick = false;
        if (clickResetTimer !== null) window.clearTimeout(clickResetTimer);
        clickResetTimer = null;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
    };

    button.addEventListener('pointerdown', onPointerDown);
    button.addEventListener('click', onClickCapture, true);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('blur', onPointerCancel);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
        finish(false);
        button.removeEventListener('pointerdown', onPointerDown);
        button.removeEventListener('click', onClickCapture, true);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('blur', onPointerCancel);
        document.removeEventListener('visibilitychange', onVisibilityChange);
    };
}
