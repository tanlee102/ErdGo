/** Folder organization projects existing SQL tabs without changing their execution order. */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, FileCode2, FilePlus2, Folder, FolderOpen, FolderPlus, MoreHorizontal, PanelLeftClose, X } from 'lucide-react';
import useModalFocus from '@/components/Modal/useModalFocus';
import useExplorerMenuPosition from './useExplorerMenuPosition';
import './index.css';

const DRAG_TYPE = 'application/x-erdgo-sql-explorer';
const clampWidth = value => Math.max(160, Math.min(360, Number(value) || 220));
const itemKey = item => `${item.kind}:${item.id}`;
const containsNode = (container, target) => target instanceof Node && container.contains(target);

export default function SqlExplorer({
    tabs = [], activeTabId, folders = [], tabFolders = {}, dirtyTabIds,
    onSelectTab, onCreateTab, onCreateFolder, onRenameFolder, onRenameTab,
    onMoveItem, onDeleteFolder, onDeleteTab, onClose, disabled = false, width = 220, onWidthChange,
}) {
    const asideRef = useRef(null);
    const rowRefs = useRef(new Map());
    const dragRef = useRef(null);
    const resizeCleanupRef = useRef(null);
    const dialogRef = useRef(null);
    const actionsRef = useRef(null);
    const rootButtonRef = useRef(null);
    const pendingFocusRef = useRef(null);
    const dialogTitleId = useId();
    const [expanded, setExpanded] = useState(() => new Set(folders.map(folder => folder.id)));
    const [selected, setSelected] = useState(() => activeTabId ? { kind: 'tab', id: activeTabId } : null);
    const [focusedKey, setFocusedKey] = useState(() => activeTabId ? `tab:${activeTabId}` : null);
    const [editing, setEditing] = useState(null);
    const [actions, setActions] = useState(null);
    const [actionAnchor, setActionAnchor] = useState(null);
    const [error, setError] = useState('');
    const [dropTarget, setDropTarget] = useState(null);
    const [deleting, setDeleting] = useState(null);
    const menuPosition = useExplorerMenuPosition({ open: Boolean(actions) && !deleting, anchor: actionAnchor, menuRef: actionsRef, onClose: () => {
        if (actions && document.hasFocus()) pendingFocusRef.current = itemKey(actions);
        setActions(null);
    } });
    const folderMap = useMemo(() => new Map(folders.map(folder => [folder.id, folder])), [folders]);
    const parentOfTab = id => Object.hasOwn(tabFolders, id) && folderMap.has(tabFolders[id]) ? tabFolders[id] : null;
    // ARIA ownership is a whitespace-separated ID list; persisted IDs remain raw data.
    const groupId = id => `${dialogTitleId}-group-${Array.from(id, character => character.codePointAt(0).toString(16)).join('-')}`;
    const nameOf = item => item.kind === 'folder' ? folderMap.get(item.id)?.name : tabs.find(tab => tab.id === item.id)?.title;
    const parentOf = item => item.kind === 'folder' ? folderMap.get(item.id)?.parentId || null : parentOfTab(item.id);
    const selectedParent = selected?.kind === 'folder' && folderMap.has(selected.id) ? selected.id : selected ? parentOf(selected) : null;
    const activeAncestryKey = useMemo(() => {
        const ancestors = [];
        const seen = new Set();
        let id = Object.hasOwn(tabFolders, activeTabId) ? tabFolders[activeTabId] : null;
        while (id && folderMap.has(id) && !seen.has(id)) {
            seen.add(id);
            ancestors.push(id);
            id = folderMap.get(id).parentId;
        }
        return JSON.stringify(ancestors);
    }, [activeTabId, folderMap, tabFolders]);

    const expandParents = parentId => {
        setExpanded(current => {
            const next = new Set(current);
            const seen = new Set();
            let id = parentId;
            while (id && !seen.has(id)) { seen.add(id); next.add(id); id = folderMap.get(id)?.parentId; }
            return next;
        });
    };

    useEffect(() => {
        if (!activeTabId) return;
        setSelected({ kind: 'tab', id: activeTabId });
        setFocusedKey(`tab:${activeTabId}`);
    }, [activeTabId]);

    useEffect(() => {
        // A tab chosen in the horizontal strip must also be visible in its folder.
        if (!activeTabId) return;
        setExpanded(current => {
            const ancestors = JSON.parse(activeAncestryKey);
            return ancestors.every(id => current.has(id)) ? current : new Set([...current, ...ancestors]);
        });
    }, [activeTabId, activeAncestryKey]);

    useEffect(() => {
        const cancelDrag = () => { dragRef.current = null; setDropTarget(null); };
        const onKeyDown = event => { if (event.key === 'Escape') cancelDrag(); };
        window.addEventListener('blur', cancelDrag);
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('blur', cancelDrag);
            window.removeEventListener('keydown', onKeyDown);
            resizeCleanupRef.current?.();
        };
    }, []);

    useEffect(() => {
        if (!disabled) return;
        dragRef.current = null;
        setDropTarget(null);
        setEditing(null);
        setActions(null);
        setDeleting(null);
        resizeCleanupRef.current?.();
    }, [disabled]);

    const cancelRemoval = () => {
        if (deleting) pendingFocusRef.current = itemKey(deleting);
        setDeleting(null);
    };
    useModalFocus(dialogRef, Boolean(deleting), cancelRemoval);

    useEffect(() => {
        if (!actions || deleting || !menuPosition.ready) return;
        actionsRef.current?.querySelector('[data-explorer-action-focus]')?.focus();
    }, [actions, deleting, menuPosition.ready]);

    useEffect(() => {
        const target = !editing && !deleting && (pendingFocusRef.current === 'root' ? rootButtonRef.current : rowRefs.current.get(pendingFocusRef.current));
        if (target) { pendingFocusRef.current = null; target.focus(); }
    });

    useEffect(() => {
        if (!actions || deleting) return undefined;
        const dismiss = event => {
            if (event.type === 'keydown') {
                if (event.key !== 'Escape') return;
                setActions(null);
                rowRefs.current.get(itemKey(actions))?.focus();
            } else if (!actionsRef.current?.contains(event.target)) setActions(null);
        };
        document.addEventListener('pointerdown', dismiss);
        window.addEventListener('keydown', dismiss);
        return () => {
            document.removeEventListener('pointerdown', dismiss);
            window.removeEventListener('keydown', dismiss);
        };
    }, [actions, deleting]);

    const visibleRows = [];
    const collectRows = (parentId, depth = 1, visited = new Set()) => {
        folders.filter(folder => (folder.parentId || null) === parentId).forEach(folder => {
            if (visited.has(folder.id)) return;
            visibleRows.push({ kind: 'folder', id: folder.id, depth, parentId, name: folder.name });
            if (expanded.has(folder.id)) collectRows(folder.id, depth + 1, new Set([...visited, folder.id]));
        });
        tabs.filter(tab => parentOfTab(tab.id) === parentId).forEach(tab => visibleRows.push({ kind: 'tab', id: tab.id, depth, parentId, name: tab.title, tab }));
    };
    collectRows(null);
    const focusableKey = visibleRows.some(row => itemKey(row) === focusedKey) ? focusedKey : itemKey(visibleRows[0] || { kind: 'tab', id: '' });

    const focusItem = item => {
        const key = itemKey(item);
        setFocusedKey(key);
        setSelected({ kind: item.kind, id: item.id });
        rowRefs.current.get(key)?.focus();
    };
    const toggleFolder = id => setExpanded(current => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });
    const runAction = callback => {
        setError('');
        const result = callback?.();
        if (result?.ok === false) { setError(result.message || 'This change could not be applied.'); return result; }
        return result || { ok: true };
    };
    const startFolder = parentId => {
        setActions(null);
        setError('');
        expandParents(parentId);
        setEditing({ kind: 'folder', parentId, name: '', create: true });
    };
    const createTab = parentId => {
        if (disabled) return;
        const result = runAction(() => onCreateTab?.(parentId));
        if (result?.ok !== false) {
            expandParents(parentId);
            if (result.id) {
                const key = `tab:${result.id}`;
                pendingFocusRef.current = key;
                setFocusedKey(key);
            }
            setActions(null);
        }
    };
    const startRename = item => {
        if (disabled) return;
        setActions(null);
        setError('');
        setEditing({ ...item, name: nameOf(item) || '', create: false });
    };
    const restoreEditingFocus = () => {
        const key = editing?.create ? editing.parentId ? `folder:${editing.parentId}` : null : editing ? itemKey(editing) : null;
        (rowRefs.current.get(key) || rootButtonRef.current)?.focus();
    };
    const cancelEditing = () => { restoreEditingFocus(); setEditing(null); setError(''); };
    const commitEditing = event => {
        event.preventDefault();
        if (disabled || !editing) return;
        const name = editing.name.trim();
        if (!name) { setError('Enter a name.'); return; }
        const result = runAction(() => editing.create
            ? onCreateFolder?.(editing.parentId, name)
            : (editing.kind === 'folder' ? onRenameFolder : onRenameTab)?.(editing.id, name));
        if (result?.ok === false) return;
        if (editing.create && result.id) {
            expandParents(result.id);
            setSelected({ kind: 'folder', id: result.id });
            setFocusedKey(`folder:${result.id}`);
            pendingFocusRef.current = `folder:${result.id}`;
        }
        if (!editing.create) restoreEditingFocus();
        setEditing(null);
    };
    const openActions = (event, item) => {
        event.preventDefault();
        event.stopPropagation();
        if (disabled) return;
        setSelected({ kind: item.kind, id: item.id });
        const bounds = event.currentTarget.getBoundingClientRect();
        const rowBounds = rowRefs.current.get(itemKey(item))?.getBoundingClientRect() || bounds;
        const pointerContext = event.type === 'contextmenu' && (event.clientX || event.clientY);
        setActionAnchor(pointerContext ? { x: event.clientX, y: event.clientY } : { x: rowBounds.right + 4, y: bounds.top });
        setActions(item);
        setError('');
    };
    const isEligibleParent = (item, parentId) => {
        if (item.kind !== 'folder') return true;
        const seen = new Set();
        let id = parentId;
        while (id && !seen.has(id)) {
            if (id === item.id) return false;
            seen.add(id);
            id = folderMap.get(id)?.parentId;
        }
        return true;
    };
    const moveItem = (item, parentId) => {
        if (disabled || !isEligibleParent(item, parentId)) return;
        const result = runAction(() => onMoveItem?.({ kind: item.kind, id: item.id }, parentId));
        if (result?.ok !== false) {
            expandParents(parentId);
            pendingFocusRef.current = itemKey(item);
            setFocusedKey(itemKey(item));
            setActions(null);
        }
    };
    const folderPath = folder => {
        const names = [folder.name];
        const seen = new Set([folder.id]);
        let id = folder.parentId;
        while (id && folderMap.has(id) && !seen.has(id)) { seen.add(id); names.unshift(folderMap.get(id).name); id = folderMap.get(id).parentId; }
        return names.join(' / ');
    };

    const handleTreeKey = (event, row) => {
        if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
        const index = visibleRows.findIndex(item => itemKey(item) === itemKey(row));
        let next;
        if (event.key === 'ArrowDown') next = visibleRows[Math.min(index + 1, visibleRows.length - 1)];
        else if (event.key === 'ArrowUp') next = visibleRows[Math.max(index - 1, 0)];
        else if (event.key === 'Home') next = visibleRows[0];
        else if (event.key === 'End') next = visibleRows.at(-1);
        else if (event.key === 'ArrowRight') {
            if (row.kind === 'folder' && !expanded.has(row.id)) toggleFolder(row.id);
            else if (row.kind === 'folder' && visibleRows[index + 1]?.parentId === row.id) next = visibleRows[index + 1];
        } else if (event.key === 'ArrowLeft') {
            if (row.kind === 'folder' && expanded.has(row.id)) toggleFolder(row.id);
            else if (row.parentId) next = visibleRows.find(item => item.kind === 'folder' && item.id === row.parentId);
        } else if (event.key === 'Enter' || event.key === ' ') {
            if (row.kind === 'folder') toggleFolder(row.id); else onSelectTab?.(row.id);
        } else if (event.key === 'F2') startRename(row);
        else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { openActions(event, row); return; }
        else return;
        event.preventDefault();
        if (next) focusItem(next);
    };

    const isInternalDrag = event => !disabled && dragRef.current && Array.from(event.dataTransfer?.types || []).includes(DRAG_TYPE);
    const handleDragOver = (event, parentId, key) => {
        if (!isInternalDrag(event)) return;
        event.stopPropagation();
        if (!isEligibleParent(dragRef.current, parentId)) {
            event.dataTransfer.dropEffect = 'none';
            setDropTarget(null);
            return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDropTarget(key);
    };
    const handleDrop = (event, parentId) => {
        if (!isInternalDrag(event)) return;
        event.preventDefault();
        event.stopPropagation();
        const item = dragRef.current;
        dragRef.current = null;
        setDropTarget(null);
        moveItem(item, parentId);
    };

    const startResize = event => {
        if (disabled || event.button !== 0 || event.isPrimary === false) return;
        event.preventDefault();
        resizeCleanupRef.current?.();
        const panel = asideRef.current;
        const startX = event.clientX;
        const startWidth = panel.getBoundingClientRect().width || clampWidth(width);
        const originalWidth = panel.style.getPropertyValue('--sql-explorer-width');
        const pointerId = event.pointerId;
        const bodyCursor = document.body.style.cursor;
        const bodySelection = document.body.style.userSelect;
        const viewportWidth = window.innerWidth;
        let pendingWidth = startWidth;
        let frame = null;
        const matchesPointer = candidate => candidate.pointerId === pointerId;
        const cleanup = () => {
            if (frame !== null) window.cancelAnimationFrame(frame);
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', cancelPointer);
            window.removeEventListener('blur', cancel);
            window.removeEventListener('keydown', keydown);
            window.removeEventListener('resize', viewportChanged);
            panel.style.setProperty('--sql-explorer-width', originalWidth);
            panel.classList.remove('is-resizing');
            document.body.style.cursor = bodyCursor;
            document.body.style.userSelect = bodySelection;
            resizeCleanupRef.current = null;
        };
        const cancel = () => cleanup();
        const move = moveEvent => {
            if (!matchesPointer(moveEvent)) return;
            if (moveEvent.buttons === 0) { cancel(); return; }
            pendingWidth = clampWidth(startWidth + moveEvent.clientX - startX);
            if (frame !== null) return;
            frame = window.requestAnimationFrame(() => {
                frame = null;
                panel.style.setProperty('--sql-explorer-width', `${pendingWidth}px`);
            });
        };
        const finish = upEvent => {
            if (!matchesPointer(upEvent)) return;
            pendingWidth = clampWidth(startWidth + upEvent.clientX - startX);
            cleanup();
            if (pendingWidth !== clampWidth(width)) onWidthChange?.(pendingWidth);
        };
        const cancelPointer = cancelEvent => { if (matchesPointer(cancelEvent)) cancel(); };
        const keydown = keyEvent => { if (keyEvent.key === 'Escape') { keyEvent.preventDefault(); cancel(); } };
        const viewportChanged = () => { if (window.innerWidth !== viewportWidth) cancel(); };
        resizeCleanupRef.current = cleanup;
        panel.classList.add('is-resizing');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', cancelPointer);
        window.addEventListener('blur', cancel);
        window.addEventListener('keydown', keydown);
        window.addEventListener('resize', viewportChanged);
    };

    const renderNameEditor = (depth = 1) => (
        <form className="sql-explorer-name-form" style={{ '--sql-explorer-depth': depth }} onSubmit={commitEditing} onKeyDown={event => {
            event.stopPropagation();
            if (event.key === 'Escape') { event.preventDefault(); cancelEditing(); }
        }}>
            {editing.kind === 'folder' ? <Folder size={14} aria-hidden="true" /> : <FileCode2 size={14} aria-hidden="true" />}
            <input
                autoFocus aria-label={editing.create ? 'New folder name' : `Rename ${nameOf(editing)}`}
                value={editing.name} onFocus={event => event.currentTarget.select()}
                onChange={event => setEditing(current => ({ ...current, name: event.target.value }))}
            />
            <button type="submit" className="sql-explorer-icon-button" aria-label={editing.create ? 'Create folder' : 'Save name'} title={editing.create ? 'Create folder' : 'Save name'}><Check size={13} /></button>
            <button type="button" className="sql-explorer-icon-button" aria-label="Cancel name editing" title="Cancel" onClick={cancelEditing}><X size={13} /></button>
        </form>
    );
    const renderChildren = (parentId, depth = 1, visited = new Set()) => (
        <>
            {folders.filter(folder => (folder.parentId || null) === parentId && !visited.has(folder.id)).map(folder => {
                const row = { kind: 'folder', id: folder.id, name: folder.name, depth, parentId };
                const open = expanded.has(folder.id);
                return (
                    <li key={itemKey(row)} role="none">
                        {renderRow(row, open)}
                        {open && <ul role="group" id={groupId(folder.id)}>{renderChildren(folder.id, depth + 1, new Set([...visited, folder.id]))}</ul>}
                    </li>
                );
            })}
            {tabs.filter(tab => parentOfTab(tab.id) === parentId).map(tab => <li key={`tab:${tab.id}`} role="none">{renderRow({ kind: 'tab', id: tab.id, name: tab.title, depth, parentId, tab })}</li>)}
            {editing?.create && editing.parentId === parentId && <li role="none">{renderNameEditor(depth)}</li>}
        </>
    );
    const renderRow = (row, open) => {
        const key = itemKey(row);
        const active = row.kind === 'tab' && row.id === activeTabId;
        const dirty = row.kind === 'tab' && (dirtyTabIds instanceof Set ? dirtyTabIds.has(row.id) : dirtyTabIds?.includes(row.id));
        const actionsOpen = actions && itemKey(actions) === key;
        const inactive = row.kind === 'tab' && row.tab.isInactive;
        const isEditing = editing && !editing.create && itemKey(editing) === key;
        const Icon = row.kind === 'folder' ? open ? FolderOpen : Folder : FileCode2;
        return (
            <div
                ref={node => { if (node) rowRefs.current.set(key, node); else rowRefs.current.delete(key); }}
                role="treeitem" aria-label={`${row.name}${inactive ? ', inactive' : ''}${dirty ? ', unsaved changes' : ''}`}
                aria-level={row.depth} aria-expanded={row.kind === 'folder' ? open : undefined}
                aria-owns={row.kind === 'folder' && open ? groupId(row.id) : undefined}
                aria-selected={selected?.kind === row.kind && selected.id === row.id}
                tabIndex={key === focusableKey && !isEditing ? 0 : -1}
                className={`sql-explorer-row${active ? ' is-active' : ''}${inactive ? ' is-inactive' : ''}${dropTarget === key ? ' is-drop-target' : ''}`}
                style={{ '--sql-explorer-depth': row.depth }}
                title={`${row.name}${inactive ? ' · Excluded from combined SQL' : ''}`}
                draggable={!disabled && !isEditing}
                onFocus={event => { if (event.target === event.currentTarget) setFocusedKey(key); }}
                onClick={event => {
                    if (event.target.closest('button, input, form')) return;
                    focusItem(row);
                    setActions(null);
                    if (row.kind === 'folder') toggleFolder(row.id); else onSelectTab?.(row.id);
                }}
                onDoubleClick={event => {
                    if (!event.target.closest('button, input, form') && row.kind === 'folder') startRename(row);
                }}
                onKeyDown={event => handleTreeKey(event, row)}
                onContextMenu={event => { if (!event.target.closest('input, form')) openActions(event, row); }}
                onDragStart={event => {
                    if (disabled || editing) { event.preventDefault(); return; }
                    dragRef.current = { kind: row.kind, id: row.id };
                    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(dragRef.current));
                    event.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={event => handleDragOver(event, row.kind === 'folder' ? row.id : row.parentId, key)}
                onDragLeave={event => { if (!containsNode(event.currentTarget, event.relatedTarget)) setDropTarget(null); }}
                onDrop={event => handleDrop(event, row.kind === 'folder' ? row.id : row.parentId)}
                onDragEnd={() => { dragRef.current = null; setDropTarget(null); }}
            >
                {isEditing ? renderNameEditor(row.depth) : <>
                    <span className={`sql-explorer-chevron${open ? ' is-expanded' : ''}`} aria-hidden="true">{row.kind === 'folder' && <ChevronRight size={12} />}</span>
                    <Icon className="sql-explorer-item-icon" size={14} aria-hidden="true" />
                    <span className="sql-explorer-item-name">{row.name}</span>
                    {inactive && <span className="sql-explorer-inactive-label" aria-hidden="true">inactive</span>}
                    <span className={`sql-explorer-row-actions${actionsOpen ? ' is-open' : ''}`}>
                        {dirty && <span className="sql-explorer-dirty" aria-hidden="true" title="Unsaved changes" />}
                        <button className="sql-explorer-icon-button sql-explorer-more" type="button" tabIndex={key === focusableKey ? 0 : -1} aria-label={`Actions for ${row.name}`} aria-haspopup="menu" aria-expanded={Boolean(actionsOpen)} aria-controls={actionsOpen ? `${dialogTitleId}-actions` : undefined} title={`Actions for ${row.name}`} disabled={disabled} onClick={event => openActions(event, row)}><MoreHorizontal size={16} /></button>
                    </span>
                </>}
            </div>
        );
    };

    return (
        <aside ref={asideRef} className="sql-explorer" aria-label="SQL Explorer" style={{ '--sql-explorer-width': `${clampWidth(width)}px` }}>
            <header className="sql-explorer-header">
                <span className="sql-explorer-title">Explorer</span>
                <div className="sql-explorer-header-actions">
                    <button type="button" className="sql-explorer-icon-button" aria-label="New SQL file" title={selectedParent ? `New SQL file in ${folderMap.get(selectedParent)?.name}` : 'New SQL file'} disabled={disabled} onClick={() => createTab(selectedParent)}><FilePlus2 size={15} /></button>
                    <button type="button" className="sql-explorer-icon-button" aria-label="New folder" title={selectedParent ? `New folder in ${folderMap.get(selectedParent)?.name}` : 'New folder'} disabled={disabled} onClick={() => startFolder(selectedParent)}><FolderPlus size={15} /></button>
                    <button type="button" className="sql-explorer-icon-button" aria-label="Close SQL Explorer" title="Close SQL Explorer" onClick={onClose}><PanelLeftClose size={15} /></button>
                </div>
            </header>
            <p className="sql-explorer-create-target" title={`Create in ${selectedParent ? folderPath(folderMap.get(selectedParent)) : 'SQL files'}`}>Create in <span>{selectedParent ? folderPath(folderMap.get(selectedParent)) : 'SQL files'}</span></p>
            <div
                className={`sql-explorer-content${dropTarget === 'root' ? ' is-drop-target' : ''}`}
                onDragOver={event => handleDragOver(event, null, 'root')}
                onDrop={event => handleDrop(event, null)}
                onDragLeave={event => { if (!containsNode(event.currentTarget, event.relatedTarget)) setDropTarget(null); }}
            >
                <button ref={rootButtonRef} className="sql-explorer-root" type="button" title="Select the root folder" aria-pressed={!selected} onClick={() => { setSelected(null); setActions(null); }}>SQL files</button>
                <ul role="tree" aria-label="SQL files and folders" aria-describedby={`${dialogTitleId}-order-hint`} className="sql-explorer-tree">{renderChildren(null)}</ul>
                {!tabs.length && !folders.length && !editing && <p className="sql-explorer-empty">Create a SQL file or folder to get started.</p>}
            </div>
            {actions && !deleting && nameOf(actions) && createPortal(<section
                ref={actionsRef} id={`${dialogTitleId}-actions`} className="sql-explorer-actions"
                role="menu" aria-label={`Actions for ${nameOf(actions)}`}
                style={{ left: menuPosition.left, top: menuPosition.top, maxHeight: menuPosition.maxHeight, visibility: menuPosition.ready ? 'visible' : 'hidden' }}
                onBlur={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setActions(null); }}
                onKeyDown={event => {
                    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setActions(null); rowRefs.current.get(itemKey(actions))?.focus(); }
                    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
                    const controls = [...actionsRef.current.querySelectorAll('button:not(:disabled)')];
                    const index = controls.indexOf(document.activeElement);
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + controls.length) % controls.length;
                    event.preventDefault(); event.stopPropagation(); controls[next]?.focus();
                }}
            >
                <button type="button" role="menuitem" tabIndex={-1} data-explorer-action-focus onClick={() => startRename(actions)}>Rename<kbd aria-hidden="true">F2</kbd></button>
                {actions.kind === 'folder' && <>
                    <button type="button" role="menuitem" tabIndex={-1} onClick={() => createTab(actions.id)}>New SQL file here</button>
                    <button type="button" role="menuitem" tabIndex={-1} onClick={() => startFolder(actions.id)}>New folder here</button>
                </>}
                <button type="button" role="menuitem" tabIndex={-1} className="sql-explorer-action-danger" disabled={actions.kind === 'tab' && !onDeleteTab} onClick={() => {
                    setDeleting({ ...actions, name: nameOf(actions), ...(actions.kind === 'tab' && { snapshot: tabs.find(tab => tab.id === actions.id) }) });
                    setActions(null);
                }}>{actions.kind === 'folder' ? 'Remove folder…' : 'Delete file…'}</button>
                {error && <p className="sql-explorer-error" role="alert">{error}</p>}
            </section>, document.body)}
            {error && !deleting && !actions && <p className="sql-explorer-error" role="alert">{error}</p>}
            <p id={`${dialogTitleId}-order-hint`} className="sql-explorer-order-hint">Folders organize files. Tabs set run order.</p>
            <div
                role="separator" aria-label="Resize SQL Explorer" aria-orientation="vertical" aria-valuemin={160} aria-valuemax={360} aria-valuenow={clampWidth(width)} aria-disabled={disabled}
                tabIndex={disabled ? -1 : 0} className="sql-explorer-resizer" onPointerDown={startResize}
                onKeyDown={event => {
                    if (disabled || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    // A narrow panel may cap the requested width; each step must
                    // still move from the size currently visible to the user.
                    const renderedWidth = asideRef.current?.getBoundingClientRect().width;
                    const currentWidth = renderedWidth > 0 ? renderedWidth : clampWidth(width);
                    onWidthChange?.(event.key === 'Home' ? 160 : event.key === 'End' ? 360 : clampWidth(currentWidth + (event.key === 'ArrowLeft' ? -10 : 10)));
                }}
            />
            {deleting && createPortal(<div className="sql-explorer-confirm-overlay" onMouseDown={event => { if (event.target === event.currentTarget) cancelRemoval(); }}>
                <section ref={dialogRef} className="sql-explorer-confirm" role="dialog" aria-modal="true" aria-labelledby={dialogTitleId} tabIndex={-1}>
                    <h3 id={dialogTitleId}>{deleting.kind === 'folder' ? 'Remove' : 'Delete'} “{deleting.name}”?</h3>
                    <p>{deleting.kind === 'folder' ? 'Remove this folder? Its files and subfolders move to the parent. SQL files are kept.' : `This removes the SQL file from this workspace. ${deleting.snapshot?.isInactive ? 'Its inactive SQL will be removed.' : 'Its SQL will be removed from the combined diagram.'}${tabs.length === 1 ? ' A new blank file will stay open.' : ''} Save the document to keep the deletion.`}</p>
                    {error && <p role="alert">{error}</p>}
                    <footer><button type="button" onClick={cancelRemoval}>Cancel</button><button type="button" onClick={() => {
                        const result = runAction(() => deleting.kind === 'folder' ? onDeleteFolder?.(deleting.id) : onDeleteTab?.(deleting.id, deleting.snapshot));
                        if (result?.ok !== false) { pendingFocusRef.current = 'root'; setDeleting(null); setActions(null); setSelected(null); }
                    }}>{deleting.kind === 'folder' ? 'Remove folder' : 'Delete file'}</button></footer>
                </section>
            </div>, document.body)}
        </aside>
    );
}
