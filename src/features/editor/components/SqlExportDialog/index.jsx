import { formatMessage } from '@/utils/formatMessage';
/** Optional, read-only workspace snapshot. Preview never loads Monaco or parses SQL. */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, FileCode2, Folder, FolderOpen, Archive, Download } from 'lucide-react';
import Modal from '@/components/Modal';
import { createSqlWorkspaceExportPlan, selectedSqlWorkspaceEntries, sqlWorkspaceArchiveName } from '../../lib/sqlWorkspaceExport';
import { startSqlWorkspaceArchive } from '../../lib/sqlWorkspaceExportClient';
import { downloadSqlBlob, downloadSqlFile } from '../../lib/sqlFileDownload';
import './index.css';

const sizeLabel = bytes => bytes < 1000 ? `${bytes} B` : bytes < 1000000 ? `${(bytes / 1000).toFixed(1)} KB` : `${(bytes / 1000000).toFixed(2)} MB`;

function SelectionBox({ checked, mixed, ...props }) {
    const input = useRef(null);
    useLayoutEffect(() => { input.current.indeterminate = mixed === true; }, [mixed]);
    return <input {...props} ref={input} type="checkbox" checked={checked} />;
}

function ExportNode({ node, selected, onToggle, previewKey, onPreview, activeTabId }) {
    const [expanded, setExpanded] = useState(true);
    const count = node.leafKeys.filter(key => selected.has(key)).length;
    const folder = node.kind === 'folder';
    const Icon = folder ? expanded ? FolderOpen : Folder : FileCode2;
    return <li>
        <div className={`sql-export-row${previewKey === node.key ? ' is-previewed' : ''}`}>
            <SelectionBox checked={count === node.leafKeys.length} mixed={count > 0 && count < node.leafKeys.length}
                aria-label={folder ? formatMessage('Include folder {name}', { name: node.name }) : formatMessage('Include file {name}', { name: node.name })}
                onChange={() => onToggle(node.leafKeys, count !== node.leafKeys.length)} />
            {folder && node.children.length > 0 ? <button type="button" className="sql-export-disclosure" aria-label={expanded ? formatMessage('Collapse folder {name}', { name: node.name }) : formatMessage('Expand folder {name}', { name: node.name })} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button> : <span className="sql-export-disclosure" />}
            <button type="button" className="sql-export-file" aria-pressed={previewKey === node.key} title={node.path} onClick={() => onPreview(node.key)}>
                <Icon size={15} aria-hidden="true" /><span dir="auto">{node.name}</span>
            </button>
            {node.tabId === activeTabId && <small className="sql-export-current">Current file</small>}
            {node.inactive && <small className="sql-export-inactive">Inactive</small>}
        </div>
        {folder && expanded && node.children.length > 0 && <ul>{node.children.map(child => <ExportNode key={child.key} node={child} {...{ selected, onToggle, previewKey, onPreview, activeTabId }} />)}</ul>}
    </li>;
}

export default function SqlExportDialog({ tabs, explorer, activeTabId, workspaceName, onClose }) {
    const plan = useMemo(() => createSqlWorkspaceExportPlan(tabs, explorer), [tabs, explorer]);
    const [selected, setSelected] = useState(() => new Set(plan.leaves.map(entry => entry.key)));
    const [previewKey, setPreviewKey] = useState(() => plan.files.find(file => file.tabId === activeTabId)?.key || plan.leaves[0]?.key);
    const [busy, setBusy] = useState(false), [progress, setProgress] = useState(0), [error, setError] = useState(false);
    const jobRef = useRef(null), alive = useRef(true), id = useId();
    useLayoutEffect(() => () => { alive.current = false; jobRef.current?.cancel(); jobRef.current = null; }, []);
    useEffect(() => { alive.current = true; }, []);
    const preview = plan.entries.find(entry => entry.key === previewKey);
    const files = plan.files.filter(file => selected.has(file.key));
    const entries = selectedSqlWorkspaceEntries(plan, selected);
    const folderCount = entries.length - files.length;
    const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
    const current = plan.files.find(file => file.tabId === activeTabId);
    const toggle = (keys, include) => {
        setError(false);
        setSelected(previous => { const next = new Set(previous); for (const key of keys) { if (include) next.add(key); else next.delete(key); } return next; });
    };
    const close = () => { jobRef.current?.cancel(); jobRef.current = null; onClose(); };
    const downloadArchive = async () => {
        if (jobRef.current || !entries.length) return;
        setBusy(true); setError(false); setProgress(0);
        let job;
        try {
            job = startSqlWorkspaceArchive(entries, (done, total) => { if (alive.current && jobRef.current === job) setProgress(Math.round(done / total * 100)); });
            jobRef.current = job;
            const result = await job.promise;
            if (!alive.current || jobRef.current !== job) return;
            downloadSqlBlob(new Blob([result], { type: 'application/zip' }), sqlWorkspaceArchiveName(workspaceName));
            jobRef.current = null; onClose();
        } catch (failure) {
            if (alive.current && failure.name !== 'AbortError') setError(true);
        } finally {
            if (jobRef.current === job) jobRef.current = null;
            if (alive.current) setBusy(false);
        }
    };
    return <Modal displayModal setDisplayModal={close} onRequestClose={close} title="Export SQL files" className="sql-workspace-export" body={<>
        <div className="sql-export-intro"><p>Choose files and folders. SQL is exported exactly as written.</p><code dir="auto" title={sqlWorkspaceArchiveName(workspaceName)}><Archive size={13} aria-hidden="true" />{sqlWorkspaceArchiveName(workspaceName)}</code></div>
        <div className="sql-export-panes">
            <fieldset className="sql-export-selection" disabled={busy}>
                <legend className="sql-export-sr-only">Files to export</legend>
                <div className="sql-export-selection-bar"><label><SelectionBox checked={selected.size > 0 && selected.size === plan.leaves.length} mixed={selected.size > 0 && selected.size < plan.leaves.length} onChange={() => toggle(plan.leaves.map(entry => entry.key), selected.size !== plan.leaves.length)} />Select all</label>
                    <button type="button" disabled={!current} onClick={() => { setSelected(new Set([current.key])); setPreviewKey(current.key); setError(false); }}>Current file</button>
                </div>
                <nav className="sql-export-tree" aria-label="Export files and folders"><ul>{plan.tree.map(node => <ExportNode key={node.key} {...{ node, selected, previewKey, activeTabId }} onToggle={toggle} onPreview={setPreviewKey} />)}</ul></nav>
            </fieldset>
            <section className="sql-export-preview" aria-label="SQL preview">
                <header><span>Preview</span>{preview && <code dir="auto" title={preview.path}>{preview.path}</code>}</header>
                {preview?.kind === 'file' ? preview.sql ? <pre tabIndex={0} dir="ltr" aria-label={'SQL preview'}><code>{preview.sql.slice(0, 60000)}</code></pre> : <p className="sql-export-empty">This file is empty.</p> : <p className="sql-export-empty">{preview?.kind === 'folder' ? 'Folder structure is preserved in the ZIP archive.' : 'Select a file to preview its SQL.'}</p>}
                {preview?.sql?.length > 60000 && <small className="sql-export-preview-note">Preview shortened. Downloads include the complete file.</small>}
            </section>
        </div>
        {plan.adjustedNames > 0 && <p className="sql-export-note">Some names were adjusted for safe, unique filenames.</p>}
        {error && <p className="sql-export-error" role="alert">Export could not be prepared. Your workspace has not changed. Please try again.</p>}
        {busy && <div className="sql-export-progress" role="progressbar" aria-label={'Export progress'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>}
        <footer className="sql-export-footer">
            <div className="sql-export-summary" id={`${id}-summary`} role="status"><span>{files.length === 1 ? formatMessage('{count} SQL file', { count: files.length }) : formatMessage('{count} SQL files', { count: files.length })} · {folderCount === 1 ? formatMessage('{count} folder', { count: folderCount }) : formatMessage('{count} folders', { count: folderCount })}</span><small>{sizeLabel(bytes)} · ZIP</small></div>
            <div className="sql-export-footer-buttons"><button type="button" onClick={close}>Cancel</button>
                {files.length === 1 && <button type="button" aria-label={'Download SQL'} disabled={busy} onClick={() => { downloadSqlFile(files[0].sql, files[0].name); onClose(); }}><span className="sql-export-full-label">Download SQL</span><span className="sql-export-short-label" aria-hidden="true"><Download size={14} />SQL</span></button>}
                <button type="button" className="sql-export-primary" aria-label={'Download ZIP'} disabled={busy || !entries.length} onClick={downloadArchive} aria-describedby={`${id}-summary`}><Download size={15} aria-hidden="true" />{busy ? 'Preparing ZIP…' : <><span className="sql-export-full-label">Download ZIP</span><span className="sql-export-short-label" aria-hidden="true">ZIP</span></>}</button>
            </div>
        </footer>
    </>} />;
}
