// @vitest-environment jsdom
/** Generated rows belong to the executable workspace and a live document owner. */
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useSqlTabs } from '@/features/editor/hooks/useSqlTabs';
import { buildCombinedSql, serializeSqlTabs } from '@/features/editor/lib/sqlTabs';

const schemaSql = 'CREATE TABLE items(id INTEGER PRIMARY KEY,label TEXT);';
const generatedSql = "INSERT INTO items VALUES(1,'generated');";

function setup() {
    const tabs = [
        { id: 'schema', title: 'Schema', sql: schemaSql },
        { id: 'seed', title: 'Seed', sql: "INSERT INTO items VALUES(2,'existing');" },
    ];
    const context = { sqlTabs: serializeSqlTabs(tabs, 'schema'), zoom: 1 };
    const props = { sqlInput: buildCombinedSql(tabs).sql, savedContext: context, loadVersion: 1,
        setSqlInput: vi.fn(), erdContextRef: { current: context }, dataGridAccessKey: 'file:owner', isLoading: false };
    return { ...renderHook(value => useSqlTabs(value), { initialProps: props }), props };
}

describe('generated sample insertion lifetime', () => {
    it('accepts a fresh preview after loading finishes while rejecting the old preview', () => {
        const { result, rerender, props } = setup();
        const old = result.current.getSampleDataContext();
        rerender({ ...props, isLoading: true });
        rerender(props);
        const fresh = result.current.getSampleDataContext();
        expect(fresh.revision).not.toBe(old.revision);
        let staleResponse, freshResponse;
        act(() => { staleResponse = result.current.insertSampleDataTab(generatedSql, old.revision); });
        expect(staleResponse.ok).toBe(false);
        expect(props.setSqlInput).not.toHaveBeenCalled();
        act(() => { freshResponse = result.current.insertSampleDataTab(generatedSql, fresh.revision); });
        expect(freshResponse).toEqual({ ok: true });
        expect(props.setSqlInput).toHaveBeenCalledOnce();
        expect(result.current.combinedSql).toBe(`${fresh.sql}\n\n${generatedSql}`);
        expect(result.current.tabs.at(-1)).toMatchObject({ title: 'Sample Data', sql: generatedSql, isInactive: false });
    });
    it('rejects a generated preview completing after the tab owner unmounts without mutating SQL or saved context', async () => {
        const { result, unmount, props } = setup();
        const snapshot = result.current.getSampleDataContext();
        const insert = result.current.insertSampleDataTab;
        const original = structuredClone(props.erdContextRef.current);
        let finish;
        const generation = new Promise(resolve => { finish = resolve; });
        const completion = generation.then(sql => insert(sql, snapshot.revision));
        unmount();
        let response;
        await act(async () => { finish(generatedSql); response = await completion; });
        expect(response.ok).toBe(false);
        expect(props.setSqlInput).not.toHaveBeenCalled();
        expect(props.erdContextRef.current).toEqual(original);
    });

    it('rejects insertion while a replacement file is loading, including a freshly requested revision', () => {
        const { result, rerender, props } = setup();
        rerender({ ...props, isLoading: true });
        const duringLoad = result.current.getSampleDataContext();
        const before = structuredClone(props.erdContextRef.current);
        let response;
        act(() => { response = result.current.insertSampleDataTab(generatedSql, duringLoad.revision); });
        expect(response.ok).toBe(false);
        expect(props.setSqlInput).not.toHaveBeenCalled();
        expect(props.erdContextRef.current).toEqual(before);
    });

    it.each(['schema edit', 'tab order', 'membership', 'access', 'load'])('cannot revive an old generated snapshot after a %s round trip', kind => {
        const { result, rerender, props } = setup();
        const snapshot = result.current.getSampleDataContext();
        const insert = result.current.insertSampleDataTab;
        if (kind === 'schema edit') act(() => {
            result.current.setActiveTabSql('CREATE TABLE renamed(id INTEGER PRIMARY KEY);');
            result.current.setActiveTabSql(schemaSql);
        });
        if (kind === 'tab order') act(() => { result.current.moveTab('schema', 1); result.current.moveTab('schema', -1); });
        if (kind === 'membership') act(() => { result.current.toggleTabInactive('schema'); result.current.toggleTabInactive('schema'); });
        if (kind === 'access') { rerender({ ...props, dataGridAccessKey: 'file:preview' }); rerender(props); }
        if (kind === 'load') { rerender({ ...props, isLoading: true }); rerender(props); }
        expect(result.current.getSampleDataContext().sql).toBe(snapshot.sql);
        expect(result.current.getSampleDataContext().revision).not.toBe(snapshot.revision);
        const before = structuredClone(props.erdContextRef.current);
        props.setSqlInput.mockClear();
        let response;
        act(() => { response = insert(generatedSql, snapshot.revision); });
        expect(response.ok).toBe(false);
        expect(props.setSqlInput).not.toHaveBeenCalled();
        expect(props.erdContextRef.current).toEqual(before);
    });
});
