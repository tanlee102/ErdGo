/** Local binding indexes must preserve ambiguity, correlated scopes and live qualified reads. */
import { describe, expect, it } from 'vitest';
import { executeSelectQuery } from '@/features/query-view/lib/queryExecutor';

function table(name, names, rows) {
    return { name, dialect: 'postgres', columns: names.map(name => ({ name, type: 'INT' })), rows };
}

function joinedTables() {
    return new Map([
        ['parents', table('parents', ['id', 'parent_value'], [{ id: 1, parent_value: 10 }, { id: 2, parent_value: 20 }])],
        ['children', table('children', ['id', 'parent_id', 'child_value'], [{ id: 4, parent_id: 1, child_value: 5 }, { id: 5, parent_id: 1, child_value: 7 }])],
    ]);
}

describe('Query context column binding compatibility', () => {
    it('retains joined star labels and NULL outer rows alongside unqualified lookups', () => {
        const tables = joinedTables();
        const result = executeSelectQuery({ tables, query: 'SELECT * FROM parents p LEFT JOIN children c ON p.id=c.parent_id ORDER BY p.id,c.id' });
        expect(result.errors).toEqual([]);
        expect(result.columns.map(column => column.label)).toEqual(['p.id', 'parent_value', 'c.id', 'parent_id', 'child_value']);
        expect(result.rows).toEqual([[1, 10, 4, 1, 5], [1, 10, 5, 1, 7], [2, 20, null, null, null]]);
        expect(executeSelectQuery({ tables, query: 'SELECT child_value FROM parents p LEFT JOIN children c ON p.id=c.parent_id ORDER BY p.id,c.id' }).rows).toEqual([[5], [7], [null]]);
    });

    it('treats repeated case-insensitive schema names as ambiguous even when their values match', () => {
        const tables = new Map([['duplicates', table('duplicates', ['id', 'ID'], [{ id: 1 }])]]);
        const result = executeSelectQuery({ tables, query: 'SELECT id FROM duplicates' });
        expect(result.errors).toEqual([{ type: 'error', message: 'Column "id" is ambiguous. Qualify it with a table or alias.' }]);
        const star = executeSelectQuery({ tables, query: 'SELECT * FROM duplicates' });
        expect(star.errors).toEqual([]);
        expect(star.columns.map(column => column.label)).toEqual(['duplicates.id', 'duplicates.ID']);
        expect(star.rows).toEqual([[1, 1]]);
    });

    it('falls back to an outer scope only for absent columns, retaining correlated aggregate results', () => {
        const tables = joinedTables();
        const result = executeSelectQuery({ tables, query: 'SELECT p.id,(SELECT SUM(parent_value) FROM children WHERE parent_id=p.id) AS total FROM parents p ORDER BY p.id' });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual([[1, 20], [2, null]]);
        const ambiguous = executeSelectQuery({ tables, query: 'SELECT p.id,(SELECT id FROM children c JOIN children d ON c.id=d.id LIMIT 1) FROM parents p' });
        expect(ambiguous.errors).toEqual([{ type: 'error', message: 'Column "id" is ambiguous. Qualify it with a table or alias.' }]);
    });

    it.each([
        ['SELECT parents.id FROM parents p', 'Unknown table or alias "parents".'],
        ['SELECT missing FROM parents', 'Unknown column "missing".'],
        ['SELECT id FROM parents p JOIN children c ON p.id=c.parent_id', 'Column "id" is ambiguous. Qualify it with a table or alias.'],
    ])('retains exact binding diagnostics for %s', (query, message) => {
        expect(executeSelectQuery({ tables: joinedTables(), query }).errors).toEqual([{ type: 'error', message }]);
    });

    it('keeps unqualified snapshot values separate from qualified live row reads', () => {
        let reads = 0;
        const row = { get value() { return ++reads; } };
        const tables = new Map([['live', table('live', ['value'], [row])]]);
        const result = executeSelectQuery({ tables, query: 'SELECT value AS snapshot, live.value AS qualified, value AS again FROM live' });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual([[1, 2, 1]]);
        expect(reads).toBe(2);
    });
});
