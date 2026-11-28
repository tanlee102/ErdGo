import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clampGridWidth, gridColumnWidth, GRID_ROW_HEADER_WIDTH } from '../../lib/dataGridPresentation';

/** Column sizes stay in the mounted workbench. A drag previews CSS only and commits once. */
export default function useGridColumns({ columns, rows, readValue, scopeKey, tableRef }) {
    const [storedWidths, setStoredWidths] = useState({});
    const dragRef = useRef(null);
    const autoWidths = useMemo(() => columns.map((column, index) => gridColumnWidth(column, rows, readValue, index)), [columns, rows, readValue]);
    const scopeWidths = Object.hasOwn(storedWidths, scopeKey) ? storedWidths[scopeKey] : {};
    const widths = columns.map((column, index) => Object.hasOwn(scopeWidths, column.key) ? scopeWidths[column.key] : autoWidths[index]);
    const style = { '--dg-total-width': `calc(${GRID_ROW_HEADER_WIDTH}px + ${columns.map((_, index) => `var(--dg-col-${index})`).join(' + ') || '0px'})` };
    widths.forEach((width, index) => { style[`--dg-col-${index}`] = `${width}px`; });

    const saveWidth = useCallback((key, width) => setStoredWidths(current => ({
        ...current, [scopeKey]: { ...(Object.hasOwn(current, scopeKey) ? current[scopeKey] : {}), [key]: clampGridWidth(width) },
    })), [scopeKey]);

    const finish = useCallback((commit = false) => {
        const drag = dragRef.current;
        if (!drag) return;
        dragRef.current = null;
        cancelAnimationFrame(drag.frame);
        drag.cleanup();
        tableRef.current?.style.setProperty(`--dg-col-${drag.index}`, `${commit ? drag.width : drag.initial}px`);
        if (commit) drag.save(drag.key, drag.width);
    }, [tableRef]);

    useEffect(() => () => finish(false), [scopeKey, columns, finish]);

    const beginResize = (event, index) => {
        if (event.button !== 0) return;
        event.preventDefault(); event.stopPropagation();
        finish(false);
        const initial = widths[index];
        const drag = { index, key: columns[index].key, initial, width: initial, start: event.clientX, pointerId: event.pointerId, frame: 0, save: saveWidth };
        const move = next => {
            if (next.pointerId !== drag.pointerId) return;
            drag.width = clampGridWidth(initial + next.clientX - drag.start);
            cancelAnimationFrame(drag.frame);
            drag.frame = requestAnimationFrame(() => tableRef.current?.style.setProperty(`--dg-col-${index}`, `${drag.width}px`));
        };
        const up = next => { if (next.pointerId === drag.pointerId) finish(true); };
        const cancel = () => finish(false);
        const key = next => { if (next.key === 'Escape') { next.preventDefault(); next.stopPropagation(); cancel(); } };
        drag.cleanup = () => {
            window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', cancel); window.removeEventListener('blur', cancel); window.removeEventListener('keydown', key, true);
        };
        dragRef.current = drag;
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', cancel); window.addEventListener('blur', cancel); window.addEventListener('keydown', key, true);
    };
    const fit = index => saveWidth(columns[index].key, autoWidths[index]);
    const fitAll = () => { finish(false); setStoredWidths(current => ({ ...current, [scopeKey]: {} })); };
    const resizeKey = (event, index) => {
        if (event.key === 'Enter') { event.preventDefault(); fit(index); return; }
        const delta = event.shiftKey ? 32 : 8;
        const width = { ArrowLeft: widths[index] - delta, ArrowRight: widths[index] + delta, Home: 80, End: 640 }[event.key];
        if (width !== undefined) { event.preventDefault(); event.stopPropagation(); saveWidth(columns[index].key, width); }
    };
    return { style, widths, beginResize, resizeKey, fit, fitAll };
}
