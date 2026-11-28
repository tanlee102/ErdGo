// @vitest-environment jsdom
/** Data/Query share a document-local materialization without replaying nondeterministic defaults. */
import { renderHook } from '@testing-library/react';
import { StrictMode, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useSqlDataExecution from '@/features/editor/hooks/useSqlDataExecution';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

vi.mock('@/features/data-view/lib/sqlExecutor', async importOriginal => {
    const actual = await importOriginal();
    return { ...actual, createSqlExecutor: vi.fn(actual.createSqlExecutor) };
});

const sql = 'CREATE TABLE events(id UUID DEFAULT gen_random_uuid(),created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);INSERT INTO events DEFAULT VALUES;';
const props = { sql, documentKey: 'first:1', enabled: true };

describe('SQL Data execution lifetime', () => {
    beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z')); });
    afterEach(() => vi.useRealTimers());

    it('stays lazy in ERD, even while SQL changes, and materializes only the latest source when needed', () => {
        const { result, rerender } = renderHook(options => useSqlDataExecution(options), { initialProps: { ...props, enabled: false } });
        expect(result.current).toBeNull();
        expect(createSqlExecutor).not.toHaveBeenCalled();
        const next = { ...props, sql: 'CREATE TABLE latest(id INT);INSERT INTO latest VALUES(7);' };
        rerender({ ...next, enabled: false });
        expect(createSqlExecutor).not.toHaveBeenCalled();
        rerender(next);
        expect(createSqlExecutor).toHaveBeenCalledTimes(1);
        expect([...result.current.tables.keys()]).toEqual(['latest']);
        expect(result.current.tables.get('latest').rows).toEqual([{ id: 7 }]);
    });

    it('retains UUID/time defaults and exact snapshot identity through ERD and table-backed view switches', () => {
        const { result, rerender } = renderHook(options => useSqlDataExecution(options), { initialProps: props });
        const first = result.current;
        const initialRow = { ...first.tables.get('events').rows[0] };
        expect(initialRow.id).toMatch(/^[a-f0-9-]{36}$/i);
        expect(initialRow.created_at).toBe('2026-01-01T00:00:00.000Z');
        vi.setSystemTime(new Date('2026-02-01T00:00:00.000Z'));
        rerender({ ...props, enabled: false });
        expect(result.current).toBeNull();
        rerender(props);
        expect(result.current).toBe(first);
        expect(result.current.tables.get('events').rows[0]).toEqual(initialRow);
        // Data↔Query does not change the source or enabled state either.
        rerender({ ...props });
        expect(result.current).toBe(first);
        expect(createSqlExecutor).toHaveBeenCalledTimes(1);
    });

    it('reexecutes changed SQL, resets on document/load replacement, and reuses a stable first-save workspace', () => {
        const { result, rerender } = renderHook(options => useSqlDataExecution(options), { initialProps: props });
        const first = result.current;
        const changed = { ...props, sql: `${sql}INSERT INTO events DEFAULT VALUES;` };
        rerender(changed);
        expect(result.current).not.toBe(first);
        expect(result.current.tables.get('events').rows).toHaveLength(2);
        const beforeSave = result.current;
        rerender({ ...changed });
        expect(result.current).toBe(beforeSave);
        rerender({ ...changed, documentKey: 'second:1' });
        expect(result.current).not.toBe(beforeSave);
        const second = result.current;
        rerender({ ...changed, documentKey: 'second:2' });
        expect(result.current).not.toBe(second);
        expect(createSqlExecutor).toHaveBeenCalledTimes(4);
    });

    it('keeps the committed snapshot through an aborted SQL render and later view switches in StrictMode', () => {
        const pending = new Promise(() => {});
        const wrapper = ({ children }) => <StrictMode><Suspense fallback={<span>Waiting</span>}>{children}</Suspense></StrictMode>;
        const initial = { ...props, suspend: false };
        const { result, rerender } = renderHook(options => {
            const value = useSqlDataExecution(options);
            if (options.suspend) throw pending;
            return value;
        }, { initialProps: initial, wrapper });
        const first = result.current;
        rerender({ ...initial, sql: `${sql}INSERT INTO events DEFAULT VALUES;`, suspend: true });
        rerender(initial);
        expect(result.current).toBe(first);
        rerender({ ...initial, enabled: false });
        rerender(initial);
        expect(result.current).toBe(first);
        rerender({ ...initial, sql: `${sql}INSERT INTO events DEFAULT VALUES;` });
        expect(result.current.tables.get('events').rows).toHaveLength(2);
    });
});
