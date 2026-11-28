/** Accepted predicates retain SQL three-valued logic without tightening syntax. */
import { describe, expect, it } from 'vitest';
import { executeSelectQuery } from '@/features/query-view/lib/queryExecutor.js';

function source(dialect, rows, names = ['id', 'value', 'low', 'high']) {
    return new Map([['samples', { name: 'samples', dialect, columns: names.map(name => ({ name, type: 'INT' })), rows }]]);
}

const truth = (dialect, value) => value === null ? null : dialect === 'sqlite' ? Number(value) : value;

describe.each(['auto', 'sqlite', 'postgres', 'mysql', 'mssql'])('predicate correctness in %s', dialect => {
    it('uses false-dominant three-valued logic for BETWEEN and NOT BETWEEN', () => {
        const values = [null, -1, 0, 1, 2];
        const rows = values.flatMap(value => values.flatMap(low => values.map(high => ({ id: 0, value, low, high }))));
        rows.forEach((row, i) => { row.id = i; });
        const result = executeSelectQuery({ tables: source(dialect, rows), query: 'SELECT id,value BETWEEN low AND high AS inside,value NOT BETWEEN low AND high AS outside FROM samples ORDER BY id' });
        const expected = rows.map(({ id, value, low, high }) => {
            const lower = value === null || low === null ? null : value >= low;
            const upper = value === null || high === null ? null : value <= high;
            const between = lower === false || upper === false ? false : lower === null || upper === null ? null : true;
            return [id, truth(dialect, between), truth(dialect, between === null ? null : !between)];
        });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual(expected);
    });

    it('treats empty IN subqueries as empty sets even when the left value is NULL', () => {
        const tables = source(dialect, [{ id: 1, value: null }, { id: 2, value: 1 }]);
        const result = executeSelectQuery({ tables, query: 'SELECT id,value IN(SELECT value FROM samples WHERE id<0) AS inside,value NOT IN(SELECT value FROM samples WHERE id<0) AS outside FROM samples ORDER BY id' });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual([[1, truth(dialect, false), truth(dialect, true)], [2, truth(dialect, false), truth(dialect, true)]]);
        expect(executeSelectQuery({ tables, query: 'SELECT id FROM samples WHERE value NOT IN(SELECT value FROM samples WHERE id<0) ORDER BY id' }).rows).toEqual([[1], [2]]);
    });

    it('retains UNKNOWN for NULL left values against nonempty subqueries and NULL-containing lists', () => {
        const tables = source(dialect, [{ id: 1, value: null }, { id: 2, value: 1 }]);
        const result = executeSelectQuery({ tables, query: 'SELECT id,value IN(SELECT value FROM samples) AS a,value NOT IN(SELECT value FROM samples) AS b,value NOT IN(2,NULL) AS c FROM samples ORDER BY id' });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual([[1, null, null, null], [2, truth(dialect, true), truth(dialect, false), null]]);
    });

    it('still reports invalid subquery output columns when the left side is NULL', () => {
        const tables = source(dialect, [{ id: 1, value: null }]);
        expect(executeSelectQuery({ tables, query: 'SELECT value IN(SELECT id,value FROM samples) FROM samples' }).errors[0]?.message).toContain('IN subquery must return exactly one column');
        expect(executeSelectQuery({ tables, query: 'SELECT value IN(SELECT missing FROM samples) FROM samples' }).errors[0]?.message).toContain('Unknown column');
    });
});

describe('predicate evaluation order', () => {
    it('evaluates BETWEEN left values only once per row', () => {
        let reads = 0;
        const row = { id: 1, get value() { reads++; return 1; } };
        const tables = source('sqlite', [row]);
        const result = executeSelectQuery({ tables, query: 'SELECT s.value BETWEEN 2 AND NULL AS inside FROM samples s' });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual([[0]]);
        // One context snapshot and one live qualified evaluation.
        expect(reads).toBe(2);
    });

    it('keeps projection types private and never mutates source table metadata or rows', () => {
        const rows = Object.freeze([Object.freeze({ id: 1, text: '1' })]);
        const columns = Object.freeze([Object.freeze({ name: 'id', type: 'INT' }), Object.freeze({ name: 'text', type: 'TEXT' })]);
        const original = Object.freeze({ name: 'samples', dialect: 'sqlite', rows, columns });
        const tables = new Map([['samples', original]]);
        const result = executeSelectQuery({ tables, query: 'WITH codes(value) AS(SELECT text FROM samples) SELECT id,1 IN(SELECT value FROM codes) AS matches FROM samples' });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual([[1, 1]]);
        expect(Reflect.ownKeys(result)).toEqual(['columns', 'rows', 'errors', 'warnings', 'meta']);
        expect(Reflect.ownKeys(result.columns)).toEqual(['0', '1', 'length']);
        expect(result.columns).toEqual([{ key: 'c0', label: 'id' }, { key: 'c1', label: 'matches' }]);
        result.columns.forEach(column => expect(Reflect.ownKeys(column)).toEqual(['key', 'label']));
        expect([...tables.keys()]).toEqual(['samples']);
        expect(tables.get('samples')).toBe(original);
        expect(original.columns).toBe(columns);
        expect(original.rows).toBe(rows);
    });

    it.each(['auto', 'postgres', 'mysql', 'mssql'])('keeps existing non-SQLite + behavior in %s', dialect => {
        const result = executeSelectQuery({ tables: source(dialect, [{ id: 1 }]), query: "SELECT 'abc'+1 AS text_sum,'2'+3 AS numeric_sum FROM samples" });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual([['abc1', 5]]);
    });
});

describe('compound operator dialect boundaries', () => {
    it.each([
        ['SELECT 1 AS value UNION SELECT 2 INTERSECT SELECT 2 ORDER BY value', [[2]]],
        ['SELECT 1 AS value EXCEPT SELECT 2 INTERSECT SELECT 2 ORDER BY value', []],
        ['SELECT 1 AS value UNION ALL SELECT 1 UNION ALL SELECT 2 INTERSECT SELECT 1 UNION ALL SELECT 3 ORDER BY value', [[1], [3]]],
        ['SELECT 1 AS value UNION ALL SELECT 2 INTERSECT SELECT 2 ORDER BY value LIMIT 10 OFFSET 1', []],
        // Extended ALL operators remain accepted even though SQLite itself
        // does not provide this syntax; their bag semantics stay intact.
        ['SELECT 1 AS value UNION ALL SELECT 1 INTERSECT ALL SELECT 1 ORDER BY value', [[1]]],
    ])('groups SQLite operators left-to-right: %s', (query, rows) => {
        const result = executeSelectQuery({ tables: source('sqlite', [{ id: 1 }]), query });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual(rows);
    });

    it.each(['auto', 'postgres', 'mysql', 'mssql'])('keeps existing INTERSECT precedence for %s', dialect => {
        const result = executeSelectQuery({ tables: source(dialect, [{ id: 1 }]), query: 'SELECT 1 AS value UNION SELECT 2 INTERSECT SELECT 2 ORDER BY value' });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual([[1], [2]]);
    });

    it('keeps neutral precedence for mixed-dialect no-FROM sources', () => {
        const tables = source('sqlite', [{ id: 1 }]);
        tables.set('other', { name: 'other', dialect: 'postgres', columns: [], rows: [] });
        const result = executeSelectQuery({ tables, query: 'SELECT 1 AS value UNION SELECT 2 INTERSECT SELECT 2 ORDER BY value' });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual([[1], [2]]);
    });
});
