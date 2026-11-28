import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import './index.css';

const choices = [
    { value: 'off', label: 'Off' },
    { value: 'dots', label: 'Dots' },
    { value: 'lines', label: 'Lines' },
    { value: 'crosses', label: 'Crosses' },
];

/** Shared, unboxed pattern glyphs keep the trigger and choices visually consistent. */
function GridPatternIcon({ pattern = 'dots' }) {
    const points = [6, 12, 18];
    return <svg className={`erd-grid-icon erd-grid-icon--${pattern}`} width="20" height="20" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {pattern === 'off' ? <><circle cx="12" cy="12" r="8" /><path d="m6.4 6.4 11.2 11.2" /></>
            : pattern === 'lines' ? <path d="M8 4v16M16 4v16M4 8h16M4 16h16" />
                : points.flatMap(x => points.map(y => pattern === 'crosses'
                    ? <path key={`${x}-${y}`} d={`M${x - 1.4} ${y}h2.8M${x} ${y - 1.4}v2.8`} strokeWidth="1.2" />
                    : <circle key={`${x}-${y}`} cx={x} cy={y} r="1.15" fill="currentColor" stroke="none" />))}
    </svg>;
}

/** A display preference menu; each choice is persisted by its document owner. */
export default function ErdGridControl({ rendering }) {
    const [open, setOpen] = useState(false);
    const trigger = useRef(null), menu = useRef(null);
    const id = useId();
    const active = rendering.gridVisible ? rendering.gridStyle || 'lines' : 'off';
    const close = restore => { setOpen(false); if (restore) trigger.current?.focus({ preventScroll: true }); };

    useLayoutEffect(() => {
        if (!open) return undefined;
        const panel = menu.current, button = trigger.current;
        if (!panel || !button) return undefined;
        const place = () => {
            const anchor = button.getBoundingClientRect();
            if (!button.getClientRects().length) { setOpen(false); return; }
            const margin = 8, gap = 10;
            const left = Math.max(margin, Math.min(anchor.left, window.innerWidth - panel.offsetWidth - margin));
            const below = anchor.bottom + gap + panel.offsetHeight <= window.innerHeight - margin;
            const top = below ? anchor.bottom + gap : Math.max(margin, anchor.top - gap - panel.offsetHeight);
            panel.style.left = `${left}px`;
            panel.style.top = `${top}px`;
            panel.style.setProperty('--erd-grid-arrow-x', `${Math.max(14, Math.min(anchor.left + anchor.width / 2 - left, panel.offsetWidth - 14))}px`);
            panel.dataset.placement = top >= anchor.bottom ? 'below' : top + panel.offsetHeight <= anchor.top ? 'above' : 'overlap';
        };
        const outside = event => {
            if (!panel.contains(event.target) && !button.contains(event.target)) setOpen(false);
        };
        const escape = event => {
            if (event.key !== 'Escape') return;
            event.preventDefault(); event.stopPropagation();
            setOpen(false); button.focus({ preventScroll: true });
        };
        place();
        panel.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
        observer?.observe(panel); observer?.observe(button);
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        document.addEventListener('pointerdown', outside);
        document.addEventListener('focusin', outside);
        document.addEventListener('keydown', escape, true);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', place);
            window.removeEventListener('scroll', place, true);
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('focusin', outside);
            document.removeEventListener('keydown', escape, true);
        };
    }, [open]);

    const navigate = event => {
        if (event.key === 'Tab') { close(true); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        const items = [...menu.current.querySelectorAll('button')];
        const index = items.indexOf(document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus({ preventScroll: true });
    };

    return <>
        <button ref={trigger} type="button" className={`erd-top-btn erd-top-btn--toggle ${rendering.gridVisible ? 'active' : ''}`}
            aria-label={'Grid'} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
            data-erd-help={`${'Grid'}: ${(choices.find(choice => choice.value === active)?.label || 'Off')}`}
            onClick={() => setOpen(value => !value)}
            onKeyDown={event => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setOpen(true); } }}>
            <GridPatternIcon pattern={active === 'off' ? 'dots' : active} />
        </button>
        {open && createPortal(<div ref={menu} id={id} className="erd-grid-menu" role="menu" aria-label={'Grid'} onKeyDown={navigate}>
            <div className="erd-grid-menu-heading">{'Grid'}</div>
            <div className="erd-grid-menu-choices" role="none">{choices.map(choice => <button key={choice.value} type="button"
                role="menuitemradio" aria-checked={active === choice.value} onClick={() => {
                    if (choice.value === 'off') rendering.setGridVisible(false);
                    else rendering.setGridStyle(choice.value);
                    close(true);
                }}>
                <GridPatternIcon pattern={choice.value} />
                <span>{choice.label}</span>
                {active === choice.value && <Check className="erd-grid-check" size={14} aria-hidden="true" />}
            </button>)}</div>
        </div>, document.body)}
    </>;
}
