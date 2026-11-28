/** Canvas creation menu for tables and notes. */
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Plus, StickyNote, Table2 } from 'lucide-react';
import { getToolbarPopupPosition } from '@/lib/genErdScript';
import './index.css';

export default function ErdAddControl({ onAddTable, notes, readOnly }) {
    const [open, setOpen] = useState(false);
    const trigger = useRef(null), menu = useRef(null);
    const focusLast = useRef(false);
    const id = useId();
    const visible = open && !readOnly;
    const close = (restore = false) => { setOpen(false); if (restore) trigger.current?.focus({ preventScroll: true }); };

    useLayoutEffect(() => {
        if (!visible) return undefined;
        const panel = menu.current, button = trigger.current;
        if (!panel || !button) return undefined;
        const toolbar = button.closest('#erd-controls');
        const place = () => {
            const anchor = button.getBoundingClientRect();
            const rail = toolbar?.getBoundingClientRect();
            if (rail && (anchor.bottom <= rail.top || anchor.top >= rail.bottom)) { setOpen(false); return; }
            const position = getToolbarPopupPosition({ triggerRect: anchor,
                popupRect: { width: panel.offsetWidth, height: panel.offsetHeight },
                bounds: { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight } });
            panel.style.left = `${position.left}px`; panel.style.top = `${position.top}px`;
            panel.style.setProperty('--erd-add-arrow-top', `${position.arrowTop}px`);
            panel.style.setProperty('--erd-add-arrow-left', `${Math.max(16, Math.min((anchor.left + anchor.right) / 2 - position.left, panel.offsetWidth - 16))}px`);
            panel.dataset.placement = position.placement;
            panel.dataset.stackDirection = position.top >= anchor.bottom ? 'below' : position.top + panel.offsetHeight <= anchor.top ? 'above' : 'none';
        };
        const outside = event => {
            if (!panel.contains(event.target) && !button.contains(event.target)) setOpen(false);
        };
        const escape = event => {
            if (event.key !== 'Escape') return;
            event.preventDefault(); event.stopPropagation(); setOpen(false); button.focus({ preventScroll: true });
        };
        place();
        const choices = [...panel.querySelectorAll('button:not(:disabled)')];
        (focusLast.current ? choices.at(-1) : choices[0])?.focus({ preventScroll: true });
        focusLast.current = false;
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
        observer?.observe(panel);
        window.addEventListener('resize', place);
        toolbar?.addEventListener('scroll', place, { passive: true });
        document.addEventListener('pointerdown', outside);
        document.addEventListener('focusin', outside);
        document.addEventListener('keydown', escape);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', place);
            toolbar?.removeEventListener('scroll', place);
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('focusin', outside);
            document.removeEventListener('keydown', escape);
        };
    }, [visible]);

    function navigate(event) {
        if (event.key === 'Tab') { close(true); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        const items = [...menu.current.querySelectorAll('button:not(:disabled)')];
        const current = items.indexOf(document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus({ preventScroll: true });
    }

    return <>
        <button ref={trigger} id="erd-add-btn" className={`erd-btn erd-btn--toggle ${visible ? 'active' : ''}`} type="button"
            aria-label="Add" data-erd-help="Add" aria-haspopup="menu" aria-controls={visible ? id : undefined} aria-expanded={visible}
            disabled={readOnly} onClick={() => { focusLast.current = false; visible ? close() : setOpen(true); }}
            onKeyDown={event => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); focusLast.current = event.key === 'ArrowUp'; setOpen(true); } }}>
            <Plus size={22} strokeWidth={2.4} aria-hidden="true" /><ChevronDown className="erd-add-chevron" size={9} aria-hidden="true" />
        </button>
        {visible && createPortal(<div ref={menu} id={id} className="erd-add-menu" role="menu" aria-label="Add" onKeyDown={navigate}>
            <div className="erd-add-menu-items" role="none">
                <button type="button" role="menuitem" aria-label="Add Table" onClick={() => { close(true); onAddTable(); }}><Table2 size={18} aria-hidden="true" /><span>Table</span></button>
                <button type="button" role="menuitem" aria-label="Add note" disabled={notes.disabled} onClick={() => { if (notes.add?.()) close(); }}><StickyNote size={18} aria-hidden="true" /><span>Note</span></button>
            </div>
        </div>, document.body)}
    </>;
}
