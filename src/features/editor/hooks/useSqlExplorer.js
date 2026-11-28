import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    SQL_EXPLORER_CONTEXT_KEY, normalizeSqlExplorer, createSqlExplorerFolder,
    renameSqlExplorerFolder, moveSqlExplorerItems, deleteSqlExplorerFolder,
} from '../lib/sqlExplorer';

const DEFAULT_WIDTH = 220;
const readWidth = value => Number.isFinite(value) && value >= 160 && value <= 360 ? value : DEFAULT_WIDTH;
const empty = () => ({ ...normalizeSqlExplorer(null), panelOpen: false, width: DEFAULT_WIDTH });
const read = (value, tabs) => ({ ...normalizeSqlExplorer(value, tabs), panelOpen: value?.panelOpen === true, width: readWidth(value?.width) });
const unavailable = () => ({ ok: false, message: 'Wait for this workspace to finish loading.' });

/** Virtual organization is independent of the flat tab order used to execute SQL. */
export default function useSqlExplorer({ documentKey, loadVersion, isLoading, savedContext, contextRef, sqlTabs, onContextChange, disabled = false }) {
    const lifetime = JSON.stringify([documentKey, loadVersion]);
    const loadedRef = useRef(null);
    const disabledRef = useRef(disabled);
    const snapshotRef = useRef(empty());
    const storedRef = useRef(false);
    const [snapshot, setSnapshot] = useState({ accessToken: null, value: empty() });
    const { tabs, hydratedLoadVersion, getTabs, addTab, removeTab, replaceWithSingleTab, renameTab, activateTab } = sqlTabs;
    const ready = !isLoading && hydratedLoadVersion === loadVersion;
    // Readiness round trips revoke old callbacks even when URL/load counters
    // return to their original values. Profile/context rerenders keep this token.
    const accessToken = useMemo(() => ({ ready, lifetime }), [ready, lifetime]);
    const tabIds = JSON.stringify(tabs.map(tab => tab.id));

    useLayoutEffect(() => () => { loadedRef.current = null; }, []);
    useLayoutEffect(() => { disabledRef.current = disabled; }, [disabled]);

    const write = useCallback(value => {
        if (!contextRef.current || typeof contextRef.current !== 'object' || Array.isArray(contextRef.current)) contextRef.current = {};
        if (JSON.stringify(contextRef.current[SQL_EXPLORER_CONTEXT_KEY]) === JSON.stringify(value)) return;
        contextRef.current = { ...contextRef.current, [SQL_EXPLORER_CONTEXT_KEY]: value };
        onContextChange?.('sql-explorer');
    }, [contextRef, onContextChange]);

    useLayoutEffect(() => {
        if (!ready) { loadedRef.current = null; return; }
        if (loadedRef.current === accessToken) return;
        loadedRef.current = accessToken;
        const saved = savedContext?.[SQL_EXPLORER_CONTEXT_KEY];
        storedRef.current = saved != null;
        snapshotRef.current = read(saved, getTabs());
        setSnapshot({ accessToken, value: snapshotRef.current });
        // Hydration is read-only: opening old files must not create unsaved edits.
    }, [ready, accessToken, savedContext, getTabs]);

    useLayoutEffect(() => {
        if (!ready || loadedRef.current !== accessToken) return;
        const value = read(snapshotRef.current, getTabs());
        if (JSON.stringify(value) === JSON.stringify(snapshotRef.current)) return;
        snapshotRef.current = value;
        setSnapshot({ accessToken, value });
        if (storedRef.current) write(value);
    }, [ready, accessToken, tabIds, getTabs, write]);

    const canUse = useCallback(() => ready && loadedRef.current === accessToken, [ready, accessToken]);
    const commit = useCallback(value => {
        snapshotRef.current = value;
        storedRef.current = true;
        setSnapshot({ accessToken, value });
        // Synchronous context writes let a following Save capture this exact action.
        write(value);
    }, [accessToken, write]);
    const mutate = useCallback(operation => {
        if (!canUse()) return unavailable();
        if (disabledRef.current) return { ok: false, message: 'Finish the AI review before organizing SQL files.' };
        const result = operation(snapshotRef.current, getTabs());
        if (result.ok && result.changed) commit({ ...result.state, panelOpen: snapshotRef.current.panelOpen, width: snapshotRef.current.width });
        return result;
    }, [canUse, getTabs, commit]);

    const onCreateFolder = useCallback((parentId, name) => {
        const id = `sql_folder_${globalThis.crypto.randomUUID()}`;
        const result = mutate((value, liveTabs) => createSqlExplorerFolder(value, { id, name, parentId }, liveTabs));
        return result.ok ? { ...result, id } : result;
    }, [mutate]);
    const onRenameFolder = useCallback((id, name) => mutate((value, liveTabs) => renameSqlExplorerFolder(value, id, name, liveTabs)), [mutate]);
    const onMoveItem = useCallback((item, parentId) => mutate((value, liveTabs) => moveSqlExplorerItems(value, [item], parentId, liveTabs)), [mutate]);
    const onDeleteFolder = useCallback(id => mutate((value, liveTabs) => deleteSqlExplorerFolder(value, id, liveTabs)), [mutate]);
    const onCreateTab = useCallback(parentId => {
        if (!canUse()) return unavailable();
        if (disabledRef.current) return { ok: false, message: 'Finish the AI review before adding SQL files.' };
        if (parentId != null && !snapshotRef.current.folders.some(folder => folder.id === parentId)) return { ok: false, message: 'The destination folder no longer exists.' };
        const tab = addTab();
        if (!tab) return unavailable();
        if (parentId != null) {
            const result = moveSqlExplorerItems(snapshotRef.current, [{ kind: 'tab', id: tab.id }], parentId, getTabs());
            if (result.ok) commit({ ...result.state, panelOpen: snapshotRef.current.panelOpen, width: snapshotRef.current.width });
        }
        return { ok: true, id: tab.id };
    }, [canUse, addTab, getTabs, commit]);
    const onRenameTab = useCallback((id, title) => {
        if (!canUse()) return unavailable();
        if (disabledRef.current) return { ok: false, message: 'Finish the AI review before renaming SQL files.' };
        const name = typeof title === 'string' ? title.trim() : '';
        // A SQL tab title is a virtual filename, not an operating-system path.
        if (!name || name.length > 80 || /[\\/\u0000-\u001f\u007f-\u009f]/.test(name)) return { ok: false, message: 'Use a file name of 1–80 characters without slashes or control characters.' }; // eslint-disable-line no-control-regex
        if (!getTabs().some(tab => tab.id === id)) return { ok: false, message: 'This SQL file no longer exists.' };
        renameTab(id, name);
        return { ok: true };
    }, [canUse, getTabs, renameTab]);
    const onDeleteTab = useCallback((id, expectedTab) => {
        if (!canUse()) return unavailable();
        if (disabledRef.current) return { ok: false, message: 'Finish the AI review before deleting SQL files.' };
        const liveTabs = getTabs();
        const current = liveTabs.find(tab => tab.id === id);
        if (!current) return { ok: false, message: 'This SQL file no longer exists.' };
        // Confirmation belongs to one exact file snapshot. Immutable copies are
        // harmless, but source, title, activity or identity changes need review.
        if (!expectedTab || expectedTab.id !== id || current.sql !== expectedTab.sql
            || current.title !== expectedTab.title || Boolean(current.isInactive) !== Boolean(expectedTab.isInactive)) {
            return { ok: false, message: 'This SQL file changed while Delete was open. Close Delete and review the current file before trying again.' };
        }
        const lastTab = liveTabs.length === 1;
        if (lastTab) replaceWithSingleTab('');
        else if (!removeTab(id)) return { ok: false, message: 'This SQL file could not be deleted. Try again.' };
        const remaining = getTabs();
        if (!remaining.length || remaining.some(tab => tab.id === id)) return { ok: false, message: 'This SQL file could not be deleted. Try again.' };
        // The tab facade synchronizes SQL first; prune membership before a Save
        // in this same event can capture the document. Other folders stay intact.
        commit(read(snapshotRef.current, remaining));
        return lastTab ? { ok: true, id: remaining[0].id } : { ok: true };
    }, [canUse, getTabs, removeTab, replaceWithSingleTab, commit]);
    const onSelectTab = useCallback(id => { if (canUse()) activateTab(id); }, [canUse, activateTab]);
    const setPanelOpen = useCallback(value => {
        if (!canUse()) return;
        commit({ ...snapshotRef.current, panelOpen: value === true });
    }, [canUse, commit]);
    const togglePanel = useCallback(() => { if (canUse()) setPanelOpen(!snapshotRef.current.panelOpen); }, [canUse, setPanelOpen]);
    const onWidthChange = useCallback(width => {
        if (canUse()) commit({ ...snapshotRef.current, width: readWidth(width) });
    }, [canUse, commit]);
    const syncContext = useCallback(() => {
        if (canUse() && storedRef.current) write(read(snapshotRef.current, getTabs()));
    }, [canUse, write, getTabs]);
    const loaded = ready && snapshot.accessToken === accessToken;
    const value = loaded ? snapshot.value : empty();
    return { ...value, ready: loaded, disabled: disabled || !loaded, togglePanel, setPanelOpen, onWidthChange, syncContext,
        onCreateFolder, onRenameFolder, onMoveItem, onDeleteFolder, onCreateTab, onRenameTab, onDeleteTab, onSelectTab };
}
