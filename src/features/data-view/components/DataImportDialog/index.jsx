/** A local, atomic import review. Selecting a file never changes the SQL document. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileUp, Upload, X } from 'lucide-react';
import useModalFocus from '@/components/Modal/useModalFocus';
import { DATA_GRID_IMPORT_LIMITS, isRequiredDataGridImportColumn, mapDataGridImportRows, prepareDataGridImport, readDataGridImportFile, readDataGridImportText } from '@/features/data-view/lib/dataGridImport';
import './index.css';

function PreviewValue({ cell }) {
    if (cell.mode === 'default') return <em>Default</em>;
    if (cell.mode === 'null') return <em>NULL</em>;
    if (cell.text === '') return <em>Empty text</em>;
    return <span title={cell.text}>{cell.text}</span>;
}

export default function DataImportDialog({ table, onClose, onApply }) {
    const [workbook, setWorkbook] = useState(null);
    const [sheetIndex, setSheetIndex] = useState(0);
    const [hasHeader, setHasHeader] = useState(true);
    const [mapping, setMapping] = useState({});
    const [blankPolicy, setBlankPolicy] = useState('empty');
    const [pasteText, setPasteText] = useState('');
    const [reading, setReading] = useState(false);
    const [applying, setApplying] = useState(false);
    const [error, setError] = useState('');
    const [dragging, setDragging] = useState(false);
    const dialogRef = useRef(null);
    const inputRef = useRef(null);
    const mountedRef = useRef(true);
    const requestRef = useRef(0);
    const applyingRef = useRef(false);
    const tableRef = useRef(table);
    const close = useCallback(() => { if (!applyingRef.current) onClose(); }, [onClose]);
    useModalFocus(dialogRef, true, close);
    useEffect(() => {
        const requests = requestRef;
        mountedRef.current = true;
        return () => { mountedRef.current = false; requests.current++; };
    }, []);
    useEffect(() => { tableRef.current = table; }, [table]);

    const sheet = workbook?.sheets[sheetIndex];
    const prepared = useMemo(() => {
        try { return prepareDataGridImport(table, sheet?.rows, { hasHeader }); }
        catch (cause) { return { columns: [], rows: [], sourceColumns: [], skippedBlankRows: 0, error: cause.message }; }
    }, [table, sheet, hasHeader]);
    const mappedCount = prepared.columns.filter(column => Object.hasOwn(mapping, column.name) && mapping[column.name] >= 0).length;
    const tooManyRows = prepared.rows.length > DATA_GRID_IMPORT_LIMITS.rows;
    const missingRequired = prepared.columns.filter(column => isRequiredDataGridImportColumn(column) && (!Object.hasOwn(mapping, column.name) || mapping[column.name] < 0));
    const preview = useMemo(() => {
        if (!sheet || !prepared.rows.length || !mappedCount || tooManyRows) return [];
        // Preview has the same mapping contract as Apply, bounded to the first five data rows.
        try {
            return mapDataGridImportRows({ table, sheetRows: hasHeader ? [sheet.rows[0], ...prepared.rows.slice(0, 5)] : prepared.rows.slice(0, 5), hasHeader, mapping, blankPolicy });
        } catch { return []; }
    }, [table, sheet, prepared, mappedCount, tooManyRows, hasHeader, mapping, blankPolicy]);

    const readSource = async reader => {
        const request = ++requestRef.current;
        const origin = tableRef.current;
        setReading(true); setWorkbook(null); setError(''); setDragging(false);
        try {
            const next = await reader();
            if (!mountedRef.current || requestRef.current !== request) return;
            if (tableRef.current !== origin) { setError('The table changed while this file was loading. Close Import and reopen it for the current table.'); return; }
            setWorkbook(next); setSheetIndex(0);
            setMapping(prepareDataGridImport(origin, next.sheets[0]?.rows, { hasHeader }).mapping);
        } catch (cause) {
            if (mountedRef.current && requestRef.current === request) setError(cause?.message || 'This file could not be read. Try a CSV or .xlsx export.');
        } finally {
            if (mountedRef.current && requestRef.current === request) setReading(false);
        }
    };
    const chooseFile = file => { if (file && !applyingRef.current) void readSource(() => readDataGridImportFile(file)); };
    const changeSheet = index => {
        setSheetIndex(index); setError('');
        setMapping(prepareDataGridImport(table, workbook.sheets[index]?.rows, { hasHeader }).mapping);
    };
    const changeHeader = checked => {
        setHasHeader(checked); setError('');
        setMapping(prepareDataGridImport(table, sheet?.rows, { hasHeader: checked }).mapping);
    };
    const apply = async () => {
        if (applyingRef.current || reading || !sheet) return;
        setError('');
        let rows;
        try { rows = mapDataGridImportRows({ table, sheetRows: sheet.rows, hasHeader, mapping, blankPolicy }); }
        catch (cause) { setError(cause.message); return; }
        applyingRef.current = true; setApplying(true);
        try {
            const response = await onApply(rows);
            if (!mountedRef.current) return;
            if (response?.ok === true) onClose();
            else setError(response?.message || 'Rows could not be imported. Your existing data is unchanged.');
        } catch (cause) {
            if (mountedRef.current) setError(cause?.message || 'Rows could not be imported. Please try again.');
        } finally {
            applyingRef.current = false;
            if (mountedRef.current) setApplying(false);
        }
    };

    return createPortal(
        <div className="data-import-overlay" onMouseDown={event => event.target === event.currentTarget && close()}>
            <section className="data-import-dialog" role="dialog" aria-modal="true" aria-labelledby="data-import-title" aria-describedby="data-import-description" ref={dialogRef} tabIndex={-1}>
                <header className="data-import-header">
                    <span className="data-import-icon"><FileUp size={20} aria-hidden="true" /></span>
                    <div><h2 id="data-import-title">Import rows into {table.name}</h2><p id="data-import-description">Match your file columns, review the values, then add rows to your SQL.</p></div>
                    <button className="data-import-close" type="button" onClick={close} disabled={applying} aria-label="Close data import"><X size={18} aria-hidden="true" /></button>
                </header>
                <div className="data-import-scroll">
                    <fieldset className="data-import-config" disabled={applying}>
                        <div className={`data-import-source${dragging ? ' is-dragging' : ''}`} role="region" aria-label="Import file drop area"
                            onDragOver={event => { event.preventDefault(); if (!applying) setDragging(true); }}
                            onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
                            onDrop={event => {
                                event.preventDefault(); setDragging(false);
                                if (applyingRef.current) return;
                                if (event.dataTransfer.files.length > 1) {
                                    requestRef.current++; setReading(false); setWorkbook(null); setError('Choose one file at a time.'); return;
                                }
                                chooseFile(event.dataTransfer.files[0]);
                            }}>
                            <div><strong>{workbook?.fileName || 'Drop a CSV or Excel file here'}</strong><span>CSV, TSV, TXT, or XLSX · up to 1,000 rows · 25 MB</span></div>
                            <input className="data-import-file" ref={inputRef} type="file" accept=".csv,.tsv,.txt,.xlsx" aria-label="Choose data file" tabIndex={-1} onChange={event => { chooseFile(event.target.files[0]); event.target.value = ''; }} />
                            <button type="button" data-modal-autofocus="true" onClick={() => inputRef.current?.click()}><Upload size={14} aria-hidden="true" />{workbook ? 'Replace file' : 'Choose file'}</button>
                        </div>
                        <details className="data-import-paste"><summary>Or paste CSV / spreadsheet cells</summary>
                            <label>CSV or tab-separated data<textarea rows={4} value={pasteText} spellCheck={false} placeholder={'id,name\n1,Ada'} onChange={event => setPasteText(event.target.value)} /></label>
                            <button type="button" disabled={!pasteText.trim()} onClick={() => void readSource(() => readDataGridImportText(pasteText))}>Use pasted data</button>
                        </details>
                        {reading && <p className="data-import-help" role="status">Reading your data…</p>}
                        {sheet && <>
                            <div className="data-import-options">
                                {workbook.sheets.length > 1 && <label>Worksheet<select value={sheetIndex} onChange={event => changeSheet(Number(event.target.value))}>{workbook.sheets.map((item, index) => <option key={index} value={index}>{item.name}</option>)}</select></label>}
                                <label>Empty cells<select value={blankPolicy} onChange={event => { setBlankPolicy(event.target.value); setError(''); }}><option value="empty">Empty text ("")</option><option value="null">SQL NULL</option></select></label>
                                <label className="data-import-checkbox"><input type="checkbox" checked={hasHeader} onChange={event => changeHeader(event.target.checked)} />First row is column names</label>
                            </div>
                            <div className="data-import-mapping-heading"><h3>Match columns</h3><span>{mappedCount} of {prepared.columns.length} mapped</span></div>
                            <p className="data-import-help">Unmapped columns use their SQL default, automatic value, or NULL. The text “NULL” stays text.</p>
                            <div className="data-import-mapping">
                                {prepared.columns.map(column => {
                                    const selected = Object.hasOwn(mapping, column.name) ? mapping[column.name] : -1;
                                    const required = isRequiredDataGridImportColumn(column);
                                    return <label className="data-import-column" key={column.name}>
                                        <span><strong>{column.name}{required && <small className="data-import-required">Required</small>}</strong><small>{column.type}{column.autoIncrement || column.autoUuid || column.sqliteRowidAlias ? ' · automatic' : column.defaultVal != null ? ' · SQL default' : !column.notNull && !column.pk ? ' · nullable' : ''}</small></span>
                                        <select aria-label={`Source column for ${column.name}`} value={selected} onChange={event => { setMapping(current => ({ ...current, [column.name]: Number(event.target.value) })); setError(''); }}>
                                            <option value={-1}>Use default / leave unmapped</option>
                                            {prepared.sourceColumns.map(source => <option key={source.index} value={source.index} disabled={selected !== source.index && prepared.columns.some(other => other.name !== column.name && Object.hasOwn(mapping, other.name) && mapping[other.name] === source.index)}>{source.label}</option>)}
                                        </select>
                                    </label>;
                                })}
                            </div>
                            {prepared.columns.length < table.columns.length && <p className="data-import-help">Computed columns are filled automatically.</p>}
                            {missingRequired.length > 0 && <p className="data-import-notice">Map required {missingRequired.length === 1 ? 'column' : 'columns'}: {missingRequired.map(column => column.name).join(', ')}.</p>}
                            <div className="data-import-preview-heading"><h3>{prepared.rows.length.toLocaleString()} data {prepared.rows.length === 1 ? 'row' : 'rows'}</h3><span>{prepared.skippedBlankRows ? `${prepared.skippedBlankRows} blank ${prepared.skippedBlankRows === 1 ? 'row skipped' : 'rows skipped'}` : 'Preview · first 5 rows'}</span></div>
                            {tooManyRows && <p className="data-import-notice" role="alert">Import up to 1,000 rows at a time. Split this file into smaller batches.</p>}
                            {!prepared.rows.length && <p className="data-import-help">No data rows found. Check the worksheet or turn off the header setting.</p>}
                            {preview.length > 0 && <div className="data-import-grid"><table aria-label="Import preview"><thead><tr>{prepared.columns.map(column => <th key={column.name} scope="col">{column.name}</th>)}</tr></thead><tbody>{preview.map((row, index) => <tr key={index}>{prepared.columns.map(column => <td key={column.name}><PreviewValue cell={row[column.name]} /></td>)}</tr>)}</tbody></table></div>}
                        </>}
                    </fieldset>
                    {(error || prepared.error) && <p className="data-import-error" role="alert">{error || prepared.error}</p>}
                    {applying && <p className="data-import-help" role="status">Checking and adding rows…</p>}
                </div>
                <footer className="data-import-footer"><span>Existing rows stay intact. All new rows must pass SQL checks.</span><div><button type="button" onClick={close} disabled={applying}>Cancel</button><button className="data-import-primary" type="button" onClick={apply} disabled={reading || applying || !sheet || !prepared.rows.length || tooManyRows || !mappedCount || missingRequired.length > 0}>{applying ? 'Importing…' : `Import ${prepared.rows.length ? `${prepared.rows.length.toLocaleString()} ` : ''}${prepared.rows.length === 1 ? 'row' : 'rows'}`}</button></div></footer>
            </section>
        </div>, document.body,
    );
}
