// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import useSqlExplorer from '@/features/editor/hooks/useSqlExplorer';
import { useSqlTabs } from '@/features/editor/hooks/useSqlTabs';
import { buildCombinedSql, serializeSqlTabs } from '@/features/editor/lib/sqlTabs';

const ORIGINAL_TABS = [
    { id: 'schema', title: 'Schema', sql: 'CREATE TABLE users(id INT);', isInactive: false },
    { id: 'data', title: 'Data', sql: 'INSERT INTO users VALUES(1);', isInactive: false },
    { id: 'private', title: 'Private draft', sql: 'SELECT secret FROM future;', isInactive: true },
];
const folder = (id, name = id, parentId = null) => ({ id, name, parentId });
const metadata = (folders = [], tabFolders = {}, preferences = {}) => ({ version: 1, folders, tabFolders, ...preferences });

function setup(overrides = {}, options = {}) {
    let liveTabs = ORIGINAL_TABS.map(tab => ({ ...tab }));
    const sqlTabs = {
        tabs: liveTabs, hydratedLoadVersion: 1,
        getTabs: vi.fn(() => liveTabs),
        addTab: vi.fn(() => { const tab = { id: `new-${liveTabs.length}`, title: 'SQL 4', sql: '', isInactive: false }; liveTabs = [...liveTabs, tab]; return tab; }),
        renameTab: vi.fn((id, title) => { liveTabs = liveTabs.map(tab => tab.id === id ? { ...tab, title } : tab); }),
        removeTab: vi.fn(id => { if (liveTabs.length < 2 || !liveTabs.some(tab => tab.id === id)) return false; liveTabs = liveTabs.filter(tab => tab.id !== id); return true; }),
        replaceWithSingleTab: vi.fn(sql => { liveTabs = [{ id: 'fresh-blank', title: 'SQL 1', sql, isInactive: false }]; }),
        activateTab: vi.fn(),
    };
    const savedContext = { sqlExplorer: metadata([folder('a', 'Sources')], { schema: 'a', private: 'a' }, { panelOpen: true, width: 240 }), tablePositions: { users: { x: 10, y: 20 } }, queryView: { query: 'SELECT * FROM users;' } };
    const contextRef = { current: savedContext };
    const onContextChange = vi.fn();
    const props = { documentKey: 'file-a', loadVersion: 1, isLoading: false, savedContext, contextRef, sqlTabs, onContextChange, ...overrides };
    const view = renderHook(value => useSqlExplorer(value), { initialProps: props, ...options });
    return { ...view, props, sqlTabs, contextRef, onContextChange, getLiveTabs: () => liveTabs,
        replaceTabs(next) { liveTabs = next; return { ...sqlTabs, tabs: next }; } };
}

describe('SQL Explorer context and document lifetime', () => {
    it('waits for matching tab hydration before reading folder assignments or allowing mutations', () => {
        const view = setup({ isLoading: true });
        expect(view.result.current.ready).toBe(false); expect(view.result.current.folders).toEqual([]);
        let result;
        act(() => { result = view.result.current.onCreateFolder(null, 'New'); });
        expect(result.ok).toBe(false); expect(view.onContextChange).not.toHaveBeenCalled();
        view.rerender({ ...view.props, isLoading: false, sqlTabs: { ...view.sqlTabs, hydratedLoadVersion: 0 } });
        expect(view.result.current.ready).toBe(false);
        expect(view.contextRef.current.sqlExplorer.tabFolders).toEqual({ schema: 'a', private: 'a' });
        view.rerender({ ...view.props, isLoading: false });
        expect(view.result.current.ready).toBe(true);
        expect(view.result.current.folders).toEqual([folder('a', 'Sources')]);
        expect(view.result.current.tabFolders).toEqual({ schema: 'a', private: 'a' });
        expect(view.onContextChange).not.toHaveBeenCalled();
    });
    it('keeps older files without Explorer metadata clean until an explicit organization or preference change', () => {
        const contextRef = { current: { queryView: { query: 'SELECT 1;' } } };
        const view = setup({ savedContext: contextRef.current, contextRef });
        expect(view.result.current).toMatchObject({ folders: [], tabFolders: {}, panelOpen: false, width: 220, ready: true });
        act(() => view.result.current.syncContext());
        expect(Object.hasOwn(contextRef.current, 'sqlExplorer')).toBe(false);
        expect(view.onContextChange).not.toHaveBeenCalled();
        act(() => view.result.current.togglePanel());
        expect(contextRef.current.sqlExplorer).toEqual(metadata([], {}, { panelOpen: true, width: 220 }));
        expect(contextRef.current.queryView).toEqual({ query: 'SELECT 1;' });
    });
    it('normalizes corrupted metadata and prototype-like IDs without writing during hydration', () => {
        const special = [{ id: '__proto__', title: 'One', sql: '', isInactive: true }, { id: 'constructor', title: 'Two', sql: '' }];
        const explorer = metadata([folder('a', '__proto__', 'b'), folder('b', 'constructor', 'a')], Object.fromEntries([['__proto__', 'a'], ['constructor', 'b'], ['deleted', 'a']]), { panelOpen: 'yes', width: Infinity });
        const savedContext = { sqlExplorer: explorer };
        const sqlTabs = { tabs: special, hydratedLoadVersion: 1, getTabs: () => special, addTab: vi.fn(), renameTab: vi.fn(), activateTab: vi.fn() };
        const view = setup({ savedContext, contextRef: { current: savedContext }, sqlTabs });
        expect(view.result.current.folders.every(item => item.parentId === null)).toBe(true);
        expect(Object.hasOwn(view.result.current.tabFolders, '__proto__')).toBe(true);
        expect(view.result.current.tabFolders.constructor).toBe('b');
        expect(view.result.current.width).toBe(220); expect(view.result.current.panelOpen).toBe(false);
        expect(view.onContextChange).not.toHaveBeenCalled();
        act(() => view.result.current.setPanelOpen(true));
        expect(view.result.current.tabFolders.__proto__).toBe('a');
    });
    it('writes create, move, and Save synchronization synchronously within one action while preserving SQL and inactive files', () => {
        const view = setup(); const before = JSON.stringify(view.getLiveTabs()); let created;
        act(() => {
            created = view.result.current.onCreateFolder(null, 'Migrations');
            expect(created.ok).toBe(true);
            expect(view.contextRef.current.sqlExplorer.folders.at(-1).id).toBe(created.id);
            expect(view.result.current.onMoveItem({ kind: 'tab', id: 'private' }, created.id).ok).toBe(true);
            view.result.current.syncContext();
            expect(view.contextRef.current.sqlExplorer.tabFolders.private).toBe(created.id);
        });
        expect(JSON.stringify(view.getLiveTabs())).toBe(before);
        expect(view.sqlTabs.addTab).not.toHaveBeenCalled(); expect(view.sqlTabs.renameTab).not.toHaveBeenCalled();
        expect(view.contextRef.current.tablePositions).toEqual({ users: { x: 10, y: 20 } });
        expect(view.contextRef.current.queryView).toEqual({ query: 'SELECT * FROM users;' });
        expect(view.onContextChange).toHaveBeenCalledWith('sql-explorer');
    });
    it('assigns a newly created tab using the live tab list before React rerenders', () => {
        const view = setup(); let response;
        act(() => { response = view.result.current.onCreateTab('a'); view.result.current.syncContext(); });
        expect(response).toEqual({ ok: true, id: 'new-3' });
        expect(view.contextRef.current.sqlExplorer.tabFolders['new-3']).toBe('a');
        expect(view.getLiveTabs().slice(0, 3)).toEqual(ORIGINAL_TABS);
        expect(view.getLiveTabs().at(-1)).toMatchObject({ sql: '', isInactive: false });
        expect(view.sqlTabs.addTab).toHaveBeenCalledOnce();
    });
    it('retains organization through saved-context/profile identity refreshes for the same document', () => {
        const view = setup(); let created;
        act(() => { created = view.result.current.onCreateFolder(null, 'Unsaved folder'); });
        view.rerender({ ...view.props, savedContext: { ...view.props.savedContext, sqlExplorer: { ...view.props.savedContext.sqlExplorer } }, onContextChange: vi.fn() });
        expect(view.result.current.folders.some(item => item.id === created.id)).toBe(true);
        expect(view.contextRef.current.sqlExplorer.folders.some(item => item.id === created.id)).toBe(true);
    });
    it('prunes deleted-tab assignments only after ready tab changes and keeps surviving inactive assignments', () => {
        const view = setup();
        const nextTabs = view.replaceTabs([ORIGINAL_TABS[1], ORIGINAL_TABS[2]]);
        view.rerender({ ...view.props, sqlTabs: nextTabs });
        expect(view.result.current.tabFolders).toEqual({ private: 'a' });
        expect(view.contextRef.current.sqlExplorer.tabFolders).toEqual({ private: 'a' });
        expect(view.getLiveTabs().map(tab => tab.id)).toEqual(['data', 'private']);
        expect(view.getLiveTabs()[1].isInactive).toBe(true);
    });
    it('deletes only folder metadata, promoting members while preserving exact tab order and SQL', () => {
        const explorer = metadata([folder('a'), folder('b', 'Nested', 'a')], { schema: 'a', private: 'b' });
        const savedContext = { sqlExplorer: explorer }; const contextRef = { current: savedContext };
        const view = setup({ savedContext, contextRef });
        act(() => { expect(view.result.current.onDeleteFolder('a').ok).toBe(true); });
        expect(view.result.current.folders).toEqual([folder('b', 'Nested')]);
        expect(view.result.current.tabFolders).toEqual({ private: 'b' });
        expect(view.getLiveTabs()).toEqual(ORIGINAL_TABS);
    });
    it('rejects folder mutation and tab creation/renaming during AI review without hiding view preferences', () => {
        const view = setup({ disabled: true }); const before = JSON.stringify(view.contextRef.current);
        act(() => {
            expect(view.result.current.onCreateFolder(null, 'Blocked').ok).toBe(false);
            expect(view.result.current.onMoveItem({ kind: 'tab', id: 'schema' }, null).ok).toBe(false);
            expect(view.result.current.onDeleteFolder('a').ok).toBe(false);
            expect(view.result.current.onCreateTab(null).ok).toBe(false);
            expect(view.result.current.onRenameTab('schema', 'Changed').ok).toBe(false);
        });
        expect(JSON.stringify(view.contextRef.current)).toBe(before);
        expect(view.sqlTabs.addTab).not.toHaveBeenCalled(); expect(view.sqlTabs.renameTab).not.toHaveBeenCalled();
        act(() => view.result.current.setPanelOpen(false));
        expect(view.result.current.panelOpen).toBe(false);
    });
    it('validates file names and missing tabs before delegating rename and selection', () => {
        const view = setup();
        act(() => {
            for (const name of ['', 'a/b', 'a\\b', 'a\nb', 'x'.repeat(81)]) expect(view.result.current.onRenameTab('schema', name).ok).toBe(false);
            expect(view.result.current.onRenameTab('missing', 'Fine').ok).toBe(false);
            expect(view.result.current.onRenameTab('private', '  __proto__  ').ok).toBe(true);
            view.result.current.onSelectTab('private');
        });
        expect(view.sqlTabs.renameTab).toHaveBeenCalledExactlyOnceWith('private', '__proto__');
        expect(view.sqlTabs.activateTab).toHaveBeenCalledExactlyOnceWith('private');
        expect(view.getLiveTabs().map(tab => tab.id)).toEqual(ORIGINAL_TABS.map(tab => tab.id));
        expect(view.getLiveTabs().at(-1).isInactive).toBe(true);
    });
    it('applies the current AI review freeze to previously captured callbacks without resetting local organization', () => {
        const view = setup(); let created;
        act(() => { created = view.result.current.onCreateFolder(null, 'Keep unsaved folder'); });
        const old = view.result.current; const before = JSON.stringify(view.contextRef.current);
        view.rerender({ ...view.props, disabled: true });
        act(() => {
            expect(old.onCreateFolder(null, 'Blocked old callback').ok).toBe(false);
            expect(old.onRenameFolder('a', 'Blocked').ok).toBe(false);
            expect(old.onMoveItem({ kind: 'tab', id: 'schema' }, null).ok).toBe(false);
            expect(old.onDeleteFolder('a').ok).toBe(false);
            expect(old.onCreateTab(null).ok).toBe(false);
            expect(old.onRenameTab('schema', 'Blocked').ok).toBe(false);
        });
        expect(JSON.stringify(view.contextRef.current)).toBe(before);
        expect(view.result.current.folders.some(item => item.id === created.id)).toBe(true);
        expect(view.sqlTabs.addTab).not.toHaveBeenCalled(); expect(view.sqlTabs.renameTab).not.toHaveBeenCalled();
        view.rerender(view.props);
        act(() => { expect(view.result.current.onRenameFolder(created.id, 'Review finished').ok).toBe(true); });
        expect(view.result.current.folders.find(item => item.id === created.id).name).toBe('Review finished');
    });
    it('persists bounded panel width and open state through existing context without new storage', () => {
        const view = setup();
        act(() => { view.result.current.onWidthChange(360); view.result.current.setPanelOpen(false); });
        expect(view.contextRef.current.sqlExplorer).toMatchObject({ panelOpen: false, width: 360 });
        for (const width of [159, 361, Infinity, NaN, '250']) {
            act(() => view.result.current.onWidthChange(width));
            expect(view.result.current.width).toBe(220);
        }
    });
    it('revokes captured actions on document replacement and hydrates the new document once', () => {
        const view = setup(); const old = view.result.current;
        const savedContext = { sqlExplorer: metadata([folder('new', 'New document')]) };
        view.contextRef.current = savedContext;
        view.rerender({ ...view.props, documentKey: 'file-b', loadVersion: 2, savedContext, sqlTabs: { ...view.sqlTabs, hydratedLoadVersion: 2 } });
        act(() => {
            expect(old.onCreateFolder(null, 'Stale').ok).toBe(false);
            expect(old.onCreateTab(null).ok).toBe(false);
            expect(old.onRenameTab('schema', 'Stale').ok).toBe(false);
            old.setPanelOpen(true); old.onWidthChange(300); old.onSelectTab('schema'); old.syncContext();
        });
        expect(view.result.current.folders).toEqual([folder('new', 'New document')]);
        expect(view.result.current.panelOpen).toBe(false);
        expect(view.onContextChange).not.toHaveBeenCalled();
        expect(view.sqlTabs.activateTab).not.toHaveBeenCalled();
    });
    it('does not revive old callbacks when readiness returns with the same document counters', () => {
        const view = setup(); const old = view.result.current;
        view.rerender({ ...view.props, isLoading: true });
        expect(view.result.current.ready).toBe(false);
        view.rerender(view.props);
        expect(view.result.current.ready).toBe(true);
        act(() => { expect(old.onCreateFolder(null, 'Revived stale folder').ok).toBe(false); old.togglePanel(); });
        expect(view.result.current.folders).toEqual([folder('a', 'Sources')]);
        expect(view.onContextChange).not.toHaveBeenCalled();
        act(() => { expect(view.result.current.onCreateFolder(null, 'Current folder').ok).toBe(true); });
        expect(view.result.current.folders.at(-1).name).toBe('Current folder');
    });
    it('revokes every captured action after unmount without context writes or tab changes', () => {
        const view = setup(); const old = view.result.current; const before = JSON.stringify(view.contextRef.current);
        view.unmount();
        expect(old.onCreateFolder(null, 'After unmount').ok).toBe(false);
        expect(old.onRenameFolder('a', 'After unmount').ok).toBe(false);
        expect(old.onDeleteFolder('a').ok).toBe(false);
        expect(old.onMoveItem({ kind: 'tab', id: 'schema' }, null).ok).toBe(false);
        expect(old.onCreateTab(null).ok).toBe(false); expect(old.onRenameTab('schema', 'Gone').ok).toBe(false);
        old.setPanelOpen(false); old.onWidthChange(300); old.togglePanel(); old.onSelectTab('schema'); old.syncContext();
        expect(JSON.stringify(view.contextRef.current)).toBe(before);
        expect(view.onContextChange).not.toHaveBeenCalled(); expect(view.sqlTabs.addTab).not.toHaveBeenCalled();
        expect(view.sqlTabs.renameTab).not.toHaveBeenCalled(); expect(view.sqlTabs.activateTab).not.toHaveBeenCalled();
    });
    it('hydrates safely through StrictMode replay without marking the document dirty', () => {
        const view = setup({}, { wrapper: StrictMode });
        expect(view.result.current.ready).toBe(true);
        expect(view.result.current.tabFolders).toEqual({ schema: 'a', private: 'a' });
        expect(view.onContextChange).not.toHaveBeenCalled();
        act(() => { expect(view.result.current.onRenameFolder('a', 'Strict sources').ok).toBe(true); });
        expect(view.contextRef.current.sqlExplorer.folders[0].name).toBe('Strict sources');
    });
});


describe('SQL Explorer confirmed file deletion', () => {
    it('deletes an inactive file without reordering or rewriting surviving files and prunes membership before same-event Save', () => {
        const view = setup();
        const confirmed = { ...view.getLiveTabs().find(tab => tab.id === 'private') };
        const before = view.getLiveTabs().slice(0, 2);
        act(() => {
            expect(view.result.current.onDeleteTab('private', confirmed)).toEqual({ ok: true });
            expect(view.contextRef.current.sqlExplorer.tabFolders).toEqual({ schema: 'a' });
            view.result.current.syncContext();
            expect(view.contextRef.current.sqlExplorer.folders).toEqual([folder('a', 'Sources')]);
        });
        expect(view.getLiveTabs()).toEqual(before);
        expect(view.result.current.tabFolders).toEqual({ schema: 'a' });
        expect(view.result.current).toMatchObject({ panelOpen: true, width: 240 });
        expect(view.contextRef.current.queryView).toEqual({ query: 'SELECT * FROM users;' });
        expect(view.sqlTabs.removeTab).toHaveBeenCalledExactlyOnceWith('private');
        expect(view.sqlTabs.replaceWithSingleTab).not.toHaveBeenCalled();
    });

    it('keeps one fresh blank tab after deleting the last file and preserves empty folders and panel preferences', () => {
        const view = setup();
        const original = { ...ORIGINAL_TABS[2] };
        const sqlTabs = view.replaceTabs([original]);
        view.rerender({ ...view.props, sqlTabs });
        act(() => {
            expect(view.result.current.onDeleteTab('private', { ...original })).toEqual({ ok: true, id: 'fresh-blank' });
            expect(view.contextRef.current.sqlExplorer.tabFolders).toEqual({});
        });
        expect(view.getLiveTabs()).toEqual([{ id: 'fresh-blank', title: 'SQL 1', sql: '', isInactive: false }]);
        expect(view.sqlTabs.replaceWithSingleTab).toHaveBeenCalledExactlyOnceWith('');
        expect(view.sqlTabs.removeTab).not.toHaveBeenCalled();
        expect(view.result.current).toMatchObject({ folders: [folder('a', 'Sources')], panelOpen: true, width: 240 });
    });

    it.each(['id', 'sql', 'title', 'isInactive'])('rejects a confirmation whose %s snapshot changed', field => {
        const view = setup();
        const confirmed = { ...view.getLiveTabs()[0] };
        const changed = { ...confirmed, [field]: field === 'isInactive' ? true : `${confirmed[field]} changed` };
        const sqlTabs = view.replaceTabs([changed, ...view.getLiveTabs().slice(1)]);
        view.rerender({ ...view.props, sqlTabs });
        const before = JSON.stringify(view.contextRef.current);
        act(() => { expect(view.result.current.onDeleteTab('schema', confirmed).ok).toBe(false); });
        expect(view.sqlTabs.removeTab).not.toHaveBeenCalled();
        expect(view.sqlTabs.replaceWithSingleTab).not.toHaveBeenCalled();
        expect(JSON.stringify(view.contextRef.current)).toBe(before);
    });

    it('requires a current confirmation snapshot and reports an already deleted file safely', () => {
        const view = setup();
        act(() => {
            expect(view.result.current.onDeleteTab('schema').ok).toBe(false);
            expect(view.result.current.onDeleteTab('schema', { ...ORIGINAL_TABS[0], id: 'data' }).ok).toBe(false);
            expect(view.result.current.onDeleteTab('missing', ORIGINAL_TABS[0]).ok).toBe(false);
        });
        expect(view.sqlTabs.removeTab).not.toHaveBeenCalled();
        expect(view.sqlTabs.replaceWithSingleTab).not.toHaveBeenCalled();
    });

    it('does not prune metadata if the tab facade refuses deletion', () => {
        const view = setup(); const before = JSON.stringify(view.contextRef.current);
        view.sqlTabs.removeTab.mockReturnValue(false);
        act(() => { expect(view.result.current.onDeleteTab('schema', ORIGINAL_TABS[0]).ok).toBe(false); });
        expect(JSON.stringify(view.contextRef.current)).toBe(before);
        expect(view.getLiveTabs()).toEqual(ORIGINAL_TABS);
    });

    it('honors the current AI freeze even through an older captured delete callback', () => {
        const view = setup(); const captured = view.result.current.onDeleteTab;
        view.rerender({ ...view.props, disabled: true });
        act(() => { expect(captured('schema', ORIGINAL_TABS[0]).ok).toBe(false); });
        expect(view.sqlTabs.removeTab).not.toHaveBeenCalled();
        expect(view.getLiveTabs()).toEqual(ORIGINAL_TABS);
    });

    it('revokes captured deletion after unmount or a loading round trip', () => {
        const view = setup(); const old = view.result.current.onDeleteTab;
        view.rerender({ ...view.props, isLoading: true }); view.rerender(view.props);
        act(() => { expect(old('schema', ORIGINAL_TABS[0]).ok).toBe(false); });
        const current = view.result.current.onDeleteTab;
        view.unmount();
        expect(current('schema', ORIGINAL_TABS[0]).ok).toBe(false);
        expect(view.sqlTabs.removeTab).not.toHaveBeenCalled();
    });

    it('uses the real SQL-tab facade to preserve active selection, source order and synchronous saved context', () => {
        const sql = buildCombinedSql(ORIGINAL_TABS).sql;
        const savedContext = { sqlTabs: serializeSqlTabs(ORIGINAL_TABS, 'data'), sqlExplorer: metadata([folder('a')], { schema: 'a', private: 'a' }, { panelOpen: true, width: 260 }) };
        const contextRef = { current: savedContext };
        const setSqlInput = vi.fn();
        const view = renderHook(() => {
            const sqlTabs = useSqlTabs({ sqlInput: sql, savedSql: sql, savedContext, erdContextRef: contextRef, setSqlInput, loadVersion: 1 });
            const explorer = useSqlExplorer({ documentKey: 'saved', loadVersion: 1, savedContext, contextRef, sqlTabs, isLoading: false });
            return { sqlTabs, explorer };
        });
        const hydratedTabs = view.result.current.sqlTabs.getTabs();
        const confirmed = { ...hydratedTabs[0] };
        act(() => {
            expect(view.result.current.explorer.onDeleteTab('schema', confirmed).ok).toBe(true);
            view.result.current.explorer.syncContext();
            expect(contextRef.current.sqlTabs.activeTabId).toBe('data');
            expect(contextRef.current.sqlExplorer.tabFolders).toEqual({ private: 'a' });
            expect(contextRef.current.sqlTabs.tabs.map(tab => tab.id)).toEqual(['data', 'private']);
        });
        expect(view.result.current.sqlTabs.getTabs()).toEqual(hydratedTabs.slice(1));
        expect(view.result.current.sqlTabs.activeTabId).toBe('data');
        expect(setSqlInput).toHaveBeenLastCalledWith(ORIGINAL_TABS[1].sql);
        act(() => {
            expect(view.result.current.explorer.onDeleteTab('private', { ...view.result.current.sqlTabs.getTabs()[1] }).ok).toBe(true);
            expect(view.result.current.explorer.onDeleteTab('data', { ...view.result.current.sqlTabs.getTabs()[0] }).ok).toBe(true);
        });
        const blank = view.result.current.sqlTabs.getTabs();
        expect(blank).toHaveLength(1); expect(blank[0]).toMatchObject({ sql: '', isInactive: false });
        expect(blank[0].id).not.toBe('data');
        expect(contextRef.current.sqlExplorer.tabFolders).toEqual({});
        expect(contextRef.current.sqlTabs.activeTabId).toBe(blank[0].id);
        expect(setSqlInput).toHaveBeenLastCalledWith('');
    });
});
