import { formatMessage } from '@/utils/formatMessage';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy, Columns3, Pencil, Plus, Redo2, Trash2, Undo2, Upload, X } from 'lucide-react';
import { gridAllowsEmptyText, gridCellText, gridColumnReadOnlyReason, gridDeclaredValue, gridInputHint, gridValueDraft, GRID_MAX_WIDTH, GRID_MIN_WIDTH } from '../../lib/dataGridPresentation';
import useGridColumns from './useGridColumns';
import DataGridCellEditor from './DataGridCellEditor';
import './index.css';

const readObjectValue = (row, column) => gridDeclaredValue(row?.[column.key], column);
const isReadOnlyColumn = column => Boolean(gridColumnReadOnlyReason(column));

function CellValue({ value }) {
    if (value == null) return <span className="dg-null">NULL</span>;
    if (value === '') return <span className="dg-empty-value">empty</span>;
    if (typeof value === 'boolean') return <span className={`dg-boolean dg-boolean-${value}`}>{String(value)}</span>;
    return <span dir="auto" className={typeof value === 'number' ? 'dg-number' : undefined}>{gridCellText(value)}</span>;
}

/** Shared keyboard/resize surface. Only validated SQL callbacks can change data. */
export default function DataGrid({ columns, rows, label, scopeKey, readValue = readObjectValue, tableClassName = '',
    getEditContext, onEdit, editDisabledReason = '', onImport, importOpening = false, onUndo, onRedo, canUndo = false, canRedo = false,
    registerSaveHandler, onPendingChange, emptyMessage = 'No rows yet', toolbarSummary, toolbarActions }) {
    const [active, setActive] = useState({ row: 0, col: 0 });
    const [editing, setEditing] = useState(null);
    const [newRow, setNewRow] = useState(null);
    const [deleteRequest, setDeleteRequest] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [focusSequence, setFocusSequence] = useState(0);
    const tableRef = useRef(null);
    const inputRef = useRef(null);
    const addRowRef = useRef(null);
    const firstRowRef = useRef(null);
    const focusRequestRef = useRef(null);
    const lifetimeRef = useRef(null);
    const inFlightRef = useRef(null);
    const helpId = useId();
    const schemaKey = JSON.stringify(columns.map(column => [column.key, column.type, column.dialect, isReadOnlyColumn(column), column.notNull, column.defaultVal, column.enumValues, column.allowedValues]));
    const lifetimeKey = JSON.stringify([scopeKey, schemaKey]);
    const editable = Boolean(onEdit);
    const canEdit = editable && !editDisabledReason;
    const hasEditing = Boolean(editing);
    const editRow = editing?.row;
    const editCol = editing?.col;
    const editMode = editing?.value.mode;
    const selectOnOpen = editing?.selectOnOpen;
    const rowIndex = Math.min(active.row, Math.max(0, rows.length - 1));
    const colIndex = Math.min(active.col, Math.max(0, columns.length - 1));
    const sizing = useGridColumns({ columns, rows, readValue, scopeKey, tableRef });

    useLayoutEffect(() => {
        const lifetime = {};
        lifetimeRef.current = lifetime;
        focusRequestRef.current = null;
        inFlightRef.current = null; setBusy(false);
        setEditing(null); setNewRow(null); setDeleteRequest(null); setError(''); setMessage(''); setActive({ row: 0, col: 0 });
        return () => { if (lifetimeRef.current === lifetime) lifetimeRef.current = null; };
    }, [lifetimeKey]);
    useEffect(() => {
        onPendingChange?.(Boolean(editing || newRow || busy));
        return () => onPendingChange?.(false);
    }, [editing, newRow, busy, onPendingChange]);
    useEffect(() => {
        if (hasEditing) {
            const input = inputRef.current; input?.focus();
            if (input?.tagName === 'TEXTAREA' || input?.tagName === 'INPUT' && /^(?:text|search|url|tel|password)$/.test(input.type)) {
                if (selectOnOpen) input.select?.();
                else input.setSelectionRange?.(input.value.length, input.value.length);
            }
        }
    }, [hasEditing, editRow, editCol, editMode, selectOnOpen]);
    const hasNewRow = Boolean(newRow);
    useEffect(() => {
        if (hasNewRow) (tableRef.current?.querySelector('tfoot [data-required="true"]:not(:disabled)') || tableRef.current?.querySelector('tfoot input:not(:disabled), tfoot select:not(:disabled)'))?.focus();
        if (hasNewRow) tableRef.current?.querySelector('tfoot')?.scrollIntoView?.({ block: 'nearest' });
    }, [hasNewRow]);

    const focusCell = useCallback((row, col) => {
        setActive({ row, col });
        const cell = tableRef.current?.querySelector(`[data-dg-row="${row}"][data-dg-col="${col}"]`);
        cell?.focus({ preventScroll: true });
        cell?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }, []);

    const restoreFocus = useCallback((request, lifetime = lifetimeRef.current) => {
        if (lifetimeRef.current !== lifetime) return;
        focusRequestRef.current = { ...request, lifetime };
        setFocusSequence(value => value + 1);
    }, []);
    useLayoutEffect(() => {
        const request = focusRequestRef.current;
        if (!request) return;
        focusRequestRef.current = null;
        if (request.lifetime !== lifetimeRef.current || tableRef.current?.closest('[hidden], [aria-hidden="true"]')) return;
        if (request.element?.isConnected && !request.element.disabled) { request.element.focus({ preventScroll: true }); return; }
        if (rows.length && columns.length) focusCell(Math.max(0, Math.min(request.row ?? rowIndex, rows.length - 1)), Math.max(0, Math.min(request.col ?? colIndex, columns.length - 1)));
        else (firstRowRef.current || addRowRef.current)?.focus({ preventScroll: true });
        // Focus requests are one-shot consequences of explicit actions. Ordinary
        // row refreshes and rerenders must never pull focus back into the grid.
    }, [focusSequence, rows.length, columns.length, rowIndex, colIndex, focusCell]);

    const apply = useCallback(async (request, context, afterSuccess) => {
        if (!lifetimeRef.current) return { ok: false };
        if (inFlightRef.current) return { ok: false, message: 'Wait for the current change to finish.' };
        if (!onEdit || editDisabledReason) { setError(editDisabledReason || 'This result is read-only.'); return { ok: false }; }
        const lifetime = lifetimeRef.current;
        const failureFocus = inputRef.current || tableRef.current?.querySelector('tfoot .dg-draft-active input, tfoot .dg-draft-active select') || document.activeElement;
        setBusy(true); setError(''); setMessage('');
        const promise = Promise.resolve().then(() => onEdit(request, context?.revision));
        inFlightRef.current = promise;
        try {
            const result = await promise;
            if (lifetimeRef.current !== lifetime) return { ok: false };
            if (!result?.ok) { setError(result?.message || 'The change could not be applied.'); restoreFocus({ element: failureFocus }, lifetime); return { ok: false, message: result?.message }; }
            afterSuccess?.();
            setMessage('Applied to SQL. Save your file to keep your changes.');
            return result;
        } catch (failure) {
            if (lifetimeRef.current === lifetime) { setError(failure?.message || 'The change could not be applied.'); restoreFocus({ element: failureFocus }, lifetime); }
            return { ok: false };
        } finally {
            if (inFlightRef.current === promise) inFlightRef.current = null;
            if (lifetimeRef.current === lifetime) setBusy(false);
        }
    }, [onEdit, editDisabledReason, restoreFocus]);

    const commitEdit = useCallback(async (next) => {
        if (!editing) return { ok: true };
        const { row, col, value, context, originalRow } = editing;
        const original = gridValueDraft(readValue(originalRow, columns[col], col));
        if (value.mode === original.mode && value.text === original.text) {
            setEditing(null); if (next) focusCell(next.row, next.col); return { ok: true };
        }
        return apply({ action: 'update', row: originalRow, columnName: columns[col].key, value }, context, () => {
            setEditing(null); focusCell(next?.row ?? row, next?.col ?? col);
        });
    }, [editing, columns, readValue, apply, focusCell]);

    const commitRow = useCallback(async () => {
        if (!newRow) return { ok: true };
        return apply({ action: 'insert', values: newRow.values }, newRow.context, () => {
            setNewRow(null); setActive({ row: rows.length, col: 0 }); restoreFocus({ row: rows.length, col: 0 });
        });
    }, [newRow, apply, rows.length, restoreFocus]);

    useEffect(() => {
        const lifetime = lifetimeRef.current;
        return registerSaveHandler?.(async () => {
            // A cached registration belongs to the scope that created it. It
            // must not submit an old draft after replacement or unmount.
            if (!lifetime || lifetimeRef.current !== lifetime) return { ok: false };
            if (inFlightRef.current) {
                try { const result = await inFlightRef.current; return lifetimeRef.current === lifetime ? result || { ok: false } : { ok: false }; }
                catch { return { ok: false }; }
            }
            if (editing) return commitEdit();
            if (newRow) return commitRow();
            return { ok: true };
        });
    }, [registerSaveHandler, lifetimeKey, editing, newRow, commitEdit, commitRow]);

    const startEdit = (row, col, replacement) => {
        if (!canEdit || isReadOnlyColumn(columns[col]) || busy || newRow || editing) return;
        setActive({ row, col }); setError(''); setMessage(''); setDeleteRequest(null);
        setEditing({ row, col, selectOnOpen: replacement === undefined, columnLabel: columns[col].label || columns[col].key, originalRow: rows[row], context: getEditContext?.(),
            value: replacement === undefined ? gridValueDraft(readValue(rows[row], columns[col], col)) : { mode: 'value', text: replacement } });
    };
    const chooseCell = async (row, col) => {
        if (busy || newRow || editing?.row === row && editing?.col === col) return;
        if (editing && !(await commitEdit({ row, col })).ok) { inputRef.current?.focus(); return; }
        setDeleteRequest(null); focusCell(row, col);
    };
    const beginRow = async () => {
        if (!canEdit || busy || newRow) return;
        if (editing && !(await commitEdit()).ok) return;
        setError(''); setMessage(''); setDeleteRequest(null);
        setNewRow({ context: getEditContext?.(), activeKey: columns.find(column => !isReadOnlyColumn(column))?.key, values: Object.fromEntries(columns.filter(column => !isReadOnlyColumn(column)).map(column => [column.key, {
            mode: 'default', text: '',
        }])) });
    };
    const cancelDraft = () => {
        if (busy) return;
        setEditing(null); setNewRow(null); setError(''); restoreFocus({ row: rowIndex, col: colIndex });
    };
    const cancelDelete = () => { setDeleteRequest(null); restoreFocus({ row: rowIndex, col: colIndex }); };
    const copyCell = async () => {
        if (!rows.length) return;
        try { await navigator.clipboard.writeText(gridCellText(readValue(rows[rowIndex], columns[colIndex], colIndex))); setMessage('Cell copied.'); }
        catch { setError('Use Ctrl+C or ⌘C on the selected cell to copy it.'); }
    };
    const historyAction = async callback => {
        if (editing || newRow || busy) return;
        const result = await callback?.();
        setError(result?.ok === false ? result.message || 'The SQL workspace changed.' : '');
        setMessage(result?.ok ? 'Data change updated in SQL.' : '');
    };
    const handleCellKey = (event, row, col) => {
        if (editing || newRow || busy) return;
        if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase()) && editable) {
            event.preventDefault(); event.stopPropagation();
            historyAction(event.key.toLowerCase() === 'y' || event.shiftKey ? onRedo : onUndo); return;
        }
        if (event.shiftKey && event.key === 'Enter' && canEdit) { event.preventDefault(); beginRow(); return; }
        const moves = { ArrowLeft: [row, Math.max(0, col - 1)], ArrowRight: [row, Math.min(columns.length - 1, col + 1)],
            ArrowUp: [Math.max(0, row - 1), col], ArrowDown: [Math.min(rows.length - 1, row + 1), col],
            Home: [event.ctrlKey || event.metaKey ? 0 : row, 0], End: [event.ctrlKey || event.metaKey ? rows.length - 1 : row, columns.length - 1] };
        if (moves[event.key]) { event.preventDefault(); focusCell(...moves[event.key]); return; }
        if (event.key === 'Tab') {
            const index = row * columns.length + col + (event.shiftKey ? -1 : 1);
            if (index >= 0 && index < rows.length * columns.length) { event.preventDefault(); focusCell(Math.floor(index / columns.length), index % columns.length); }
        } else if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); startEdit(row, col); }
        else if (event.key === 'Delete' || event.key === 'Backspace') { if (canEdit) { event.preventDefault(); startEdit(row, col, ''); } }
        else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && canEdit) { event.preventDefault(); startEdit(row, col, event.key); }
    };
    const handleEditKey = event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelDraft(); }
        else if (event.key === 'Enter' && !event.shiftKey || event.key === 'Tab') {
            event.preventDefault(); event.stopPropagation();
            const index = editing.row * columns.length + editing.col + (event.key === 'Tab' ? event.shiftKey ? -1 : 1 : columns.length);
            const next = index >= 0 && index < rows.length * columns.length ? { row: Math.floor(index / columns.length), col: index % columns.length } : undefined;
            commitEdit(next);
        }
    };
    const draftColumn = editing ? columns[editing.col] : columns.find(column => column.key === newRow?.activeKey);
    const draftValue = editing?.value || (draftColumn && newRow?.values[draftColumn.key]);
    const updateDraftValue = value => {
        if (editing) setEditing(current => ({ ...current, selectOnOpen: false, value }));
        else if (newRow && draftColumn) setNewRow(current => ({ ...current, values: { ...current.values, [draftColumn.key]: value } }));
    };

    return <div className="dg" aria-busy={busy || undefined} onKeyDown={event => {
        if (event.key === 'Escape' && (editing || newRow) && !busy) { event.preventDefault(); event.stopPropagation(); cancelDraft(); }
        else if (event.key === 'Escape' && deleteRequest && !busy) { event.preventDefault(); event.stopPropagation(); cancelDelete(); }
    }}>
        <div className="dg-toolbar" role="toolbar" aria-label={`${label} actions`}>
            {toolbarSummary && <div className="dg-toolbar-summary">{toolbarSummary}</div>}
            {editable && <div className="dg-tools">
                <button ref={addRowRef} type="button" onClick={beginRow} disabled={!canEdit || busy || Boolean(newRow)} title={editDisabledReason || 'Add a row · Shift+Enter'}><Plus size={13} /><span>{'Add row'}</span></button>
                {onImport && <button type="button" onClick={async () => { if (importOpening) return; if (!editing || (await commitEdit()).ok) onImport(); }} disabled={!canEdit || busy || Boolean(newRow)} aria-disabled={importOpening || undefined} aria-busy={importOpening || undefined} title={editDisabledReason || (importOpening ? 'Opening import…' : 'Import CSV, TSV, text, or Excel rows')}><Upload size={13} className={importOpening ? 'dg-import-opening' : undefined} /><span>{'Import'}</span></button>}
                {importOpening && <span role="status" className="dg-opening-status">Opening data import… Press Escape to cancel.</span>}
            </div>}
            <div className="dg-tools dg-tools-end">
                {editable && <>
                    <button type="button" aria-label={'Undo data edit'} title={'Undo data edit'} disabled={!canEdit || !canUndo || busy || Boolean(editing || newRow)} onClick={() => historyAction(onUndo)}><Undo2 size={14} /></button>
                    <button type="button" aria-label={'Redo data edit'} title={'Redo data edit'} disabled={!canEdit || !canRedo || busy || Boolean(editing || newRow)} onClick={() => historyAction(onRedo)}><Redo2 size={14} /></button>
                    <button type="button" aria-label={'Delete selected row'} title={'Delete selected row'} disabled={!canEdit || !rows.length || busy || Boolean(editing || newRow)} onClick={() => { setDeleteRequest({ row: rows[rowIndex], rowIndex, context: getEditContext?.() }); setError(''); }}><Trash2 size={14} /></button>
                </>}
                <button type="button" aria-label={'Fit all columns'} title={'Fit all columns to their contents'} onClick={sizing.fitAll}><Columns3 size={14} /></button>
                <button type="button" aria-label={'Copy selected cell'} title="Copy selected cell · Ctrl+C / ⌘C" onClick={copyCell} disabled={!rows.length || Boolean(editing)}><Copy size={14} /></button>
                {toolbarActions}
            </div>
        </div>
        {editDisabledReason && <p className="dg-notice">{editDisabledReason}</p>}
        <div className="dg-scroll">
            <table dir="ltr" ref={tableRef} className={`dg-table ${tableClassName}`} style={sizing.style} role="grid" aria-label={label} aria-readonly={!canEdit} aria-describedby={helpId} aria-rowcount={rows.length + 1} aria-colcount={columns.length + 1}>
                <colgroup><col style={{ width: 42 }} />{columns.map((column, index) => <col key={column.key} style={{ width: `var(--dg-col-${index})` }} />)}</colgroup>
                <thead><tr><th className="dg-row-number" scope="col">#</th>{columns.map((column, index) => <th key={column.key} scope="col" title={[column.label, column.type, column.pk && 'Primary key', gridColumnReadOnlyReason(column)].filter(Boolean).join(' · ')}>
                    <span className="dg-column-name">{column.label || column.key}{column.pk && <span className="dg-key">PK</span>}</span>
                    {column.type && <span className="dg-column-type">{column.type}{isReadOnlyColumn(column) ? ' · read-only' : ''}</span>}
                    <span className="dg-resize" role="separator" tabIndex={0} aria-label={`Resize ${column.label || column.key} column`} aria-orientation="vertical" aria-valuemin={GRID_MIN_WIDTH} aria-valuemax={GRID_MAX_WIDTH} aria-valuenow={sizing.widths[index]} onPointerDown={event => sizing.beginResize(event, index)} onDoubleClick={() => sizing.fit(index)} onKeyDown={event => sizing.resizeKey(event, index)} title="Drag to resize · Double-click to fit · Arrow keys to resize" />
                </th>)}</tr></thead>
                <tbody>{rows.length ? rows.map((row, rowIdx) => <tr key={rowIdx} className={rowIdx === rowIndex ? 'dg-active-row' : ''} aria-rowindex={rowIdx + 2}>
                    <td className="dg-row-number"><button type="button" tabIndex={-1} aria-label={`Select row ${rowIdx + 1}`} onClick={() => chooseCell(rowIdx, colIndex)}>{rowIdx + 1}</button></td>
                    {columns.map((column, colIdx) => {
                        const selected = rowIdx === rowIndex && colIdx === colIndex;
                        const isEditing = editing?.row === rowIdx && editing?.col === colIdx;
                        const value = readValue(row, column, colIdx);
                        return <td key={column.key} role="gridcell" data-dg-row={rowIdx} data-dg-col={colIdx} aria-colindex={colIdx + 2} aria-selected={selected} aria-readonly={!canEdit || isReadOnlyColumn(column)} tabIndex={selected ? 0 : -1}
                            className={`${selected ? 'dg-cell-active' : ''} ${isEditing ? 'dg-cell-editing' : ''}`} title={gridCellText(value)} onClick={() => chooseCell(rowIdx, colIdx)} onDoubleClick={() => startEdit(rowIdx, colIdx)} onFocus={() => { if (!editing && !newRow) setActive({ row: rowIdx, col: colIdx }); }} onKeyDown={event => { if (event.target === event.currentTarget) handleCellKey(event, rowIdx, colIdx); }}
                            onCopy={event => { if (!isEditing) { event.preventDefault(); event.clipboardData.setData('text/plain', gridCellText(value)); } }}>
                            {isEditing ? <DataGridCellEditor column={column} value={editing.value} inputRef={inputRef} label={`Edit ${column.label || column.key}, row ${rowIdx + 1}`} multiline onChange={value => setEditing(current => ({ ...current, selectOnOpen: false, value }))} onKeyDown={handleEditKey} disabled={busy} /> : <CellValue value={value} />}
                        </td>;
                    })}
                </tr>) : !newRow && <tr><td colSpan={columns.length + 1} className="dg-empty">{emptyMessage}{canEdit && <button ref={firstRowRef} type="button" onClick={beginRow}><Plus size={13} />{'Add your first row'}</button>}</td></tr>}</tbody>
                {newRow && <tfoot><tr className="dg-draft-row"><td className="dg-row-number">+</td>{columns.map(column => {
                    const value = newRow.values[column.key] || { mode: 'default', text: '' };
                    const required = (column.pk || column.notNull) && !column.autoIncrement && !column.sqliteRowidAlias && !column.autoUuid && column.defaultVal == null;
                    return <td key={column.key} className={newRow.activeKey === column.key ? 'dg-draft-active' : ''}>{isReadOnlyColumn(column) ? <span className="dg-null" title={gridColumnReadOnlyReason(column)}>{column.autoIncrement ? gridInputHint(column, 'default') : 'Generated'}</span> :
                        <DataGridCellEditor column={column} value={value} required={required} label={`New ${column.label || column.key}`} disabled={busy} onFocus={() => setNewRow(current => current ? { ...current, activeKey: column.key } : current)} onChange={value => setNewRow(current => ({ ...current, values: { ...current.values, [column.key]: value } }))} onKeyDown={event => { if (event.nativeEvent.isComposing) return; if (event.key === 'Escape') { event.preventDefault(); cancelDraft(); } else if (event.key === 'Enter') { event.preventDefault(); commitRow(); } }} />
                    }</td>;
                })}</tr></tfoot>}
            </table>
        </div>
        {(editing || newRow) && <div className="dg-edit-bar">
            <span><Pencil size={12} />{newRow ? `New row · ${draftColumn?.label || draftColumn?.key || ''}` : `${editing.columnLabel} · row ${editing.row + 1}`}<small>{draftColumn?.type}</small></span>
            {draftColumn && <div className="dg-cell-options" role="group" aria-label="Focused cell value">
                <button type="button" disabled={busy || draftColumn.notNull || draftColumn.pk} aria-pressed={draftValue?.mode === 'null'} onClick={() => updateDraftValue({ mode: 'null', text: '' })}>{'Set NULL'}</button>
                <button type="button" disabled={busy} aria-pressed={draftValue?.mode === 'default'} onClick={() => updateDraftValue({ mode: 'default', text: '' })}>{'Use default'}</button>
                {gridAllowsEmptyText(draftColumn) && <button type="button" disabled={busy} aria-pressed={draftValue?.mode === 'value' && draftValue.text === ''} onClick={() => updateDraftValue({ mode: 'value', text: '' })}>{'Empty text'}</button>}
            </div>}
            <button type="button" className="dg-apply" onClick={() => newRow ? commitRow() : commitEdit()} disabled={busy}><Check size={13} />{busy ? 'Checking…' : (newRow ? 'Add row' : 'Apply')}</button>
            <button type="button" onClick={cancelDraft} disabled={busy}><X size={13} />{'Cancel'}</button>
        </div>}
        {deleteRequest && <div className="dg-edit-bar dg-delete-confirm"><span>{formatMessage('Delete row {count}?', { count: deleteRequest.rowIndex + 1 })}</span><button type="button" disabled={busy} onClick={() => apply({ action: 'delete', row: deleteRequest.row }, deleteRequest.context, () => { setDeleteRequest(null); restoreFocus({ row: deleteRequest.rowIndex, col: colIndex }); })}><Trash2 size={13} />{'Delete row'}</button><button type="button" disabled={busy} onClick={cancelDelete}>{'Cancel'}</button></div>}
        {error && <p className="dg-error" role="alert">{error}</p>}
        <div className="dg-footer"><span id={helpId}>{editing ? 'Enter to apply · Shift+Enter for a new line · Escape to cancel' : newRow ? 'Type to set a value. Untouched cells use your schema defaults.' : rows.length ? `Row ${rowIndex + 1} · ${columns[colIndex]?.label || columns[colIndex]?.key}` : 'Your schema stays in SQL.'}</span>
            {canEdit && rows.length > 0 && !editing && !newRow && <button type="button" className="dg-edit-selected" aria-label={'Edit selected cell'} disabled={busy || isReadOnlyColumn(columns[colIndex])} title={gridColumnReadOnlyReason(columns[colIndex]) || undefined} onClick={() => startEdit(rowIndex, colIndex)}><Pencil size={11} />{'Edit cell'}</button>}
            <span className="dg-status" role="status">{message}</span>
            {!message && !editing && !newRow && <span className="dg-help">{canEdit ? 'Enter to edit · Drag edges to resize' : 'Read-only · Arrow keys to explore'}</span>}
        </div>
    </div>;
}
