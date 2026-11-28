/** Local row indexes must retain binding semantics and observe every new query input. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeSelectQuery } from '@/features/query-view/lib/queryExecutor';

afterEach(() => vi.restoreAllMocks());
describe('wide Query context lookup', () => {
    it('enumerates each input row once when building a wide unqualified projection', () => {
        const columns = Array.from({ length: 80 }, (_, i) => ({ name: `c${i}`, type: 'INT' }));
        const rows = Array.from({ length: 20 }, (_, r) => Object.fromEntries(columns.map((column, i) => [column.name, r + i])));
        const keys = Object.keys;
        const visits = new Map(rows.map(row => [row, 0]));
        vi.spyOn(Object, 'keys').mockImplementation(value => {
            if (visits.has(value)) visits.set(value, visits.get(value) + 1);
            return keys(value);
        });
        const tables = new Map([['wide', { name: 'wide', columns, rows, dialect: 'postgres' }]]);
        const result = executeSelectQuery({ tables, query: `SELECT ${columns.map(column => column.name).join(',')} FROM wide;` });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual(rows.map(row => columns.map(column => row[column.name])));
        expect([...visits.values()]).toEqual(rows.map(() => 1));
    });

    it('keeps first case-insensitive own keys, missing fields, empty keys and outer NULL rows unchanged', () => {
        const tables = new Map([
            ['left_rows', { name: 'left_rows', dialect: 'postgres', columns: [{ name: 'id', type: 'INT' }, { name: 'Name', type: 'TEXT' }, { name: '', type: 'TEXT' }], rows: [{ id: 1, NAME: 'first', Name: 'second', '': 'empty key' }, { id: 2 }] }],
            ['right_rows', { name: 'right_rows', dialect: 'postgres', columns: [{ name: 'id', type: 'INT' }, { name: 'label', type: 'TEXT' }], rows: [{ id: 1, label: 'matched' }] }],
        ]);
        const star = executeSelectQuery({ tables, query: 'SELECT * FROM left_rows;' });
        expect(star.errors).toEqual([]);
        expect(star.rows).toEqual([[1, 'first', undefined], [2, undefined, undefined]]);
        const joined = executeSelectQuery({ tables, query: 'SELECT l.Name, r.label FROM left_rows l LEFT JOIN right_rows r ON l.id=r.id ORDER BY l.id;' });
        expect(joined.errors).toEqual([]);
        expect(joined.rows).toEqual([['first', 'matched'], [undefined, null]]);
    });

    it('never retains stale values or key order after callers mutate the same row/table between queries', () => {
        const row = { id: 1, NAME: 'old' };
        const table = { name: 'users', dialect: 'postgres', columns: [{ name: 'id', type: 'INT' }, { name: 'name', type: 'TEXT' }], rows: [row] };
        const tables = new Map([['users', table]]);
        const run = () => executeSelectQuery({ tables, query: 'SELECT name FROM users;' });
        expect(run().rows).toEqual([['old']]);
        delete row.NAME; row.Name = 'new';
        expect(run().rows).toEqual([['new']]);
        row.name = 'later duplicate';
        expect(run().rows).toEqual([['new']]);
        delete row.Name;
        expect(run().rows).toEqual([['later duplicate']]);
    });
});
