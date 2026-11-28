// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSqlTabs } from '@/features/editor/hooks/useSqlTabs';
import { buildCombinedSql, hydrateSqlTabsFromContext, serializeSqlTabs } from '@/features/editor/lib/sqlTabs';

const { prepareDataGridEdit } = vi.hoisted(() => ({ prepareDataGridEdit: vi.fn() }));
vi.mock('@/features/data-view/lib/dataGridEdits', () => ({ prepareDataGridEdit }));

const initialTabs = [
    { id: 'schema', title: 'Schema', sql: 'CREATE TABLE t(id INTEGER PRIMARY KEY, name TEXT NOT NULL);' },
    { id: 'seed', title: 'Seed', sql: "INSERT INTO t VALUES (1, 'First');" },
    { id: 'private', title: 'Private draft', sql: 'SELECT secret FROM future;', isInactive: true },
];
const updateRequest = { tableName: 't', action: 'update', row: { id: 1, name: 'First' }, columnName: 'name', value: { mode: 'value', text: 'Edited' } };
const updateSql = ";\nUPDATE \"t\" SET \"name\" = 'Edited' WHERE \"id\" = 1;";

function setup(overrides = {}) {
    const sqlInput = buildCombinedSql(initialTabs).sql;
    const savedContext = { sqlTabs: serializeSqlTabs(initialTabs, 'private'), tablePositions: { t: { x: 123, y: 456 } } };
    const erdContextRef = { current: savedContext };
    const setSqlInput = vi.fn();
    const props = { sqlInput, savedSql: sqlInput, savedContext, loadVersion: 1, erdContextRef, setSqlInput, dataGridAccessKey: 'file:owner:edit', ...overrides };
    return { ...renderHook((value) => useSqlTabs(value), { initialProps: props }), props, erdContextRef, setSqlInput };
}

async function apply(result, request = updateRequest) {
    let response;
    const revision = result.current.getSampleDataContext().revision;
    await act(async () => { response = await result.current.applyDataGridEdit(request, revision); });
    return response;
}

beforeEach(() => {
    prepareDataGridEdit.mockReset();
    prepareDataGridEdit.mockResolvedValue({ ok: true, sql: updateSql, rowCount: 1 });
});

describe('Data grid SQL tab edits and persistence', () => {
    it('preserves existing tabs, selection and context while adding persistent DML in one active trailing tab', async () => {
        const { result, setSqlInput, erdContextRef } = setup();
        const before = result.current.tabs;
        expect((await apply(result)).ok).toBe(true);
        expect(prepareDataGridEdit).toHaveBeenCalledWith({ ...updateRequest, sql: buildCombinedSql(before).sql });
        expect(result.current.tabs.slice(0, 3)).toEqual(before);
        expect(result.current.activeTabId).toBe('private');
        expect(result.current.tabs.at(-1)).toMatchObject({ title: 'Data edits', sql: updateSql, isInactive: false });
        expect(result.current.combinedSql).toContain(updateSql);
        expect(result.current.combinedSql).not.toContain('SELECT secret');
        expect(setSqlInput).toHaveBeenCalledTimes(1);
        expect(erdContextRef.current.tablePositions).toEqual({ t: { x: 123, y: 456 } });
        const reloaded = hydrateSqlTabsFromContext(result.current.combinedSql, erdContextRef.current);
        expect(reloaded.map((tab) => [tab.id, tab.sql, tab.isInactive])).toEqual(result.current.tabs.map((tab) => [tab.id, tab.sql, tab.isInactive]));
        expect(Object.keys(erdContextRef.current).sort()).toEqual(['sqlTabs', 'tablePositions']);
    });

    it('appends whole operation blocks to the same tab and chooses collision-free titles when a new tab is needed', async () => {
        const { result } = setup();
        await apply(result);
        const firstId = result.current.tabs.at(-1).id;
        prepareDataGridEdit.mockResolvedValue({ ok: true, sql: ';\nDELETE FROM t WHERE id = 1;', rowCount: 1 });
        await apply(result, { tableName: 't', action: 'delete', row: { id: 1 } });
        expect(result.current.tabs).toHaveLength(4);
        expect(result.current.tabs.at(-1).id).toBe(firstId);
        expect(result.current.tabs.at(-1).sql).toBe(`${updateSql}\n\n;\nDELETE FROM t WHERE id = 1;`);
        act(() => result.current.addTab());
        await apply(result);
        expect(result.current.tabs.at(-1).title).toBe('Data edits 2');
        expect(result.current.tabs.at(-1).id).not.toBe(firstId);
    });

    it('returns validation failures without changing SQL, history or the draft-owning caller', async () => {
        const { result, setSqlInput } = setup();
        prepareDataGridEdit.mockResolvedValue({ ok: false, message: 'name cannot be NULL.' });
        expect(await apply(result)).toEqual({ ok: false, message: 'name cannot be NULL.' });
        expect(result.current.tabs).toHaveLength(3);
        expect(setSqlInput).not.toHaveBeenCalled();
        expect(result.current.canUndoDataGridEdit).toBe(false);
        expect(result.current.canRedoDataGridEdit).toBe(false);
    });

    it('never appends into a manually edited or inactive managed tab', async () => {
        const { result } = setup();
        await apply(result);
        const first = result.current.tabs.at(-1).id;
        act(() => { result.current.activateTab(first); result.current.setActiveTabSql(`${updateSql}\n-- user SQL`); });
        await apply(result);
        expect(result.current.tabs.find((tab) => tab.id === first).sql).toContain('-- user SQL');
        expect(result.current.tabs.at(-1)).toMatchObject({ title: 'Data edits 2', sql: updateSql });
        const second = result.current.tabs.at(-1).id;
        act(() => result.current.toggleTabInactive(second));
        await apply(result);
        expect(result.current.tabs.find((tab) => tab.id === second).isInactive).toBe(true);
        expect(result.current.tabs.at(-1)).toMatchObject({ title: 'Data edits 3', isInactive: false });
    });

    it('undoes and redoes one operation block while retaining focus and cosmetic tab renames', async () => {
        const { result } = setup();
        await apply(result);
        const dataTabId = result.current.tabs.at(-1).id;
        prepareDataGridEdit.mockResolvedValue({ ok: true, sql: ';\nINSERT INTO t VALUES (2, \'Second\');', rowCount: 1 });
        await apply(result);
        const twoEdits = result.current.combinedSql;
        act(() => { result.current.renameTab(dataTabId, 'My data'); result.current.renameTab('schema', 'Model'); result.current.activateTab('schema'); });
        expect(result.current.canUndoDataGridEdit).toBe(true);
        act(() => expect(result.current.undoDataGridEdit().ok).toBe(true));
        expect(result.current.tabs.at(-1)).toMatchObject({ id: dataTabId, title: 'My data', sql: updateSql });
        expect(result.current.activeTabId).toBe('schema');
        expect(result.current.canRedoDataGridEdit).toBe(true);
        act(() => expect(result.current.undoDataGridEdit().ok).toBe(true));
        expect(result.current.tabs).toHaveLength(3);
        expect(result.current.tabs[0].title).toBe('Model');
        expect(result.current.canUndoDataGridEdit).toBe(false);
        act(() => expect(result.current.redoDataGridEdit().ok).toBe(true));
        expect(result.current.tabs.at(-1).title).toBe('My data');
        act(() => expect(result.current.redoDataGridEdit().ok).toBe(true));
        expect(result.current.combinedSql).toBe(twoEdits);
        expect(result.current.canRedoDataGridEdit).toBe(false);
    });

    it.each(['SQL edit', 'inactive membership', 'tab reorder', 'close tab'])('invalidates grid history after an external %s', async (kind) => {
        const { result } = setup();
        await apply(result);
        act(() => {
            if (kind === 'SQL edit') result.current.setActiveTabSql('-- private changed');
            if (kind === 'inactive membership') result.current.toggleTabInactive('seed');
            if (kind === 'tab reorder') result.current.moveTab('schema', 1);
            if (kind === 'close tab') result.current.removeTab('seed');
        });
        const current = result.current.tabs;
        expect(result.current.canUndoDataGridEdit).toBe(false);
        act(() => expect(result.current.undoDataGridEdit().ok).toBe(false));
        expect(result.current.tabs).toEqual(current);
    });

    it('ends Redo when another data operation follows Undo', async () => {
        const { result } = setup();
        await apply(result);
        act(() => result.current.undoDataGridEdit());
        expect(result.current.canRedoDataGridEdit).toBe(true);
        await apply(result);
        expect(result.current.canRedoDataGridEdit).toBe(false);
    });
});

describe('Data grid asynchronous snapshot guards', () => {
    it('requires the originating revision and rejects SQL that changed away and back before validation', async () => {
        const { result } = setup();
        const snapshot = result.current.getSampleDataContext();
        const original = result.current.activeSql;
        act(() => { result.current.setActiveTabSql('-- temporary'); result.current.setActiveTabSql(original); });
        let response;
        await act(async () => { response = await result.current.applyDataGridEdit(updateRequest, snapshot.revision); });
        expect(response.ok).toBe(false);
        expect(prepareDataGridEdit).not.toHaveBeenCalled();
        await act(async () => { response = await result.current.applyDataGridEdit(updateRequest); });
        expect(response.ok).toBe(false);
    });

    it.each(['SQL ABA', 'reload', 'loading round trip', 'access round trip', 'unmount'])('rejects a pending validation after %s', async (kind) => {
        const { result, props, rerender, unmount, setSqlInput } = setup();
        let resolveValidation;
        let validationStarted;
        const started = new Promise((resolve) => { validationStarted = resolve; });
        prepareDataGridEdit.mockImplementation(() => { validationStarted(); return new Promise((resolve) => { resolveValidation = resolve; }); });
        const snapshot = result.current.getSampleDataContext();
        let pending;
        await act(async () => { pending = result.current.applyDataGridEdit(updateRequest, snapshot.revision); await started; });
        if (kind === 'SQL ABA') {
            const original = result.current.activeSql;
            act(() => { result.current.setActiveTabSql('-- changed'); result.current.setActiveTabSql(original); });
        }
        if (kind === 'reload') rerender({ ...props, loadVersion: 2 });
        if (kind === 'loading round trip') { rerender({ ...props, isLoading: true }); rerender({ ...props, isLoading: false }); }
        if (kind === 'access round trip') { rerender({ ...props, dataGridAccessKey: 'file:other:edit' }); rerender(props); }
        if (kind === 'unmount') unmount();
        setSqlInput.mockClear();
        let response;
        await act(async () => { resolveValidation({ ok: true, sql: updateSql, rowCount: 1 }); response = await pending; });
        expect(response.ok).toBe(false);
        expect(response.message).toMatch(/draft is still available/);
        expect(setSqlInput).not.toHaveBeenCalled();
    });

    it('accepts title and focus changes during validation and commits once against the captured SQL', async () => {
        const { result } = setup();
        let resolveValidation;
        let validationStarted;
        const started = new Promise((resolve) => { validationStarted = resolve; });
        prepareDataGridEdit.mockImplementation(() => { validationStarted(); return new Promise((resolve) => { resolveValidation = resolve; }); });
        let pending;
        await act(async () => { pending = result.current.applyDataGridEdit(updateRequest, result.current.getSampleDataContext().revision); await started; });
        act(() => { result.current.activateTab('schema'); result.current.renameTab('seed', 'Examples'); });
        let response;
        await act(async () => { resolveValidation({ ok: true, sql: updateSql, rowCount: 1 }); response = await pending; });
        expect(response.ok).toBe(true);
        expect(result.current.activeTabId).toBe('schema');
        expect(result.current.tabs[1].title).toBe('Examples');
    });

    it('does not allow any data action while the document is loading', async () => {
        const { result } = setup({ isLoading: true });
        expect((await apply(result)).ok).toBe(false);
        expect(prepareDataGridEdit).not.toHaveBeenCalled();
        expect(result.current.undoDataGridEdit().ok).toBe(false);
    });

    it('does not duplicate two concurrent edits validated against the same revision', async () => {
        const { result, setSqlInput } = setup();
        const revision = result.current.getSampleDataContext().revision;
        let responses;
        await act(async () => { responses = await Promise.all([result.current.applyDataGridEdit(updateRequest, revision), result.current.applyDataGridEdit(updateRequest, revision)]); });
        expect(responses.filter((response) => response.ok)).toHaveLength(1);
        expect(result.current.tabs).toHaveLength(4);
        expect(result.current.tabs.at(-1).sql).toBe(updateSql);
        expect(setSqlInput).toHaveBeenCalledTimes(1);
    });
});
