import { useLayoutEffect, useRef, useState } from 'react';

const MARGIN = 8;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const viewport = () => ({ width: Math.max(0, window.innerWidth), height: Math.max(0, window.innerHeight) });

/** A fixed portal menu follows its opening point, never the scrolling Explorer. */
export default function useExplorerMenuPosition({ open, anchor, menuRef, onClose }) {
    const onCloseRef = useRef(onClose);
    // The hidden first render must still have measurable height. A zero cap
    // would measure an empty box and briefly reveal a tall menu at the wrong y.
    const [position, setPosition] = useState(() => ({ anchor: null, left: MARGIN, top: MARGIN,
        maxHeight: typeof window === 'undefined' ? 0 : Math.max(0, window.innerHeight - MARGIN * 2), ready: false }));
    useLayoutEffect(() => { onCloseRef.current = onClose; }, [onClose]);

    useLayoutEffect(() => {
        if (!open || !anchor || !finite(anchor.x) || !finite(anchor.y)) return undefined;
        const menu = menuRef.current;
        if (!menu) return undefined;
        let active = true;
        let dismissed = false;
        const measure = () => {
            if (!active || dismissed || menuRef.current !== menu) return;
            const size = viewport();
            const horizontalMargin = Math.min(MARGIN, size.width / 2);
            const verticalMargin = Math.min(MARGIN, size.height / 2);
            const maxHeight = Math.max(0, size.height - verticalMargin * 2);
            const bounds = menu.getBoundingClientRect();
            // CSS caps the actual menu width; maxHeight is applied by its owner.
            const width = Math.max(0, bounds.width);
            const height = Math.min(maxHeight, Math.max(0, bounds.height));
            const x = anchor.x + width <= size.width - horizontalMargin ? anchor.x : anchor.x - width;
            const y = anchor.y + height <= size.height - verticalMargin ? anchor.y : anchor.y - height;
            const left = Math.max(horizontalMargin, Math.min(x, size.width - horizontalMargin - width));
            const top = Math.max(verticalMargin, Math.min(y, size.height - verticalMargin - height));
            setPosition(current => current.anchor === anchor && current.left === left && current.top === top && current.maxHeight === maxHeight && current.ready
                ? current : { anchor, left, top, maxHeight, ready: true });
        };
        const dismiss = () => {
            if (!active || dismissed) return;
            dismissed = true;
            setPosition(current => current.anchor === anchor ? { ...current, ready: false } : current);
            onCloseRef.current?.();
        };
        const onScroll = event => {
            if (!(event.target instanceof Node) || !menu.contains(event.target)) dismiss();
        };
        measure();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        observer?.observe(menu);
        window.addEventListener('resize', dismiss);
        window.addEventListener('blur', dismiss);
        window.addEventListener('scroll', onScroll, true);
        return () => {
            active = false;
            observer?.disconnect();
            window.removeEventListener('resize', dismiss);
            window.removeEventListener('blur', dismiss);
            window.removeEventListener('scroll', onScroll, true);
        };
    }, [open, anchor, menuRef]);

    return { left: position.left, top: position.top, maxHeight: position.maxHeight,
        ready: Boolean(open && position.anchor === anchor && position.ready) };
}
