/** Ranking/offset windows retain SQL semantics without materializing unused row frames. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeSelectQuery } from '@/features/query-view/lib/queryExecutor';

afterEach(() => vi.restoreAllMocks());

const functions = ['ROW_NUMBER()', 'RANK()', 'DENSE_RANK()', 'NTILE(3)', 'LAG(amount,1,-1)', 'LEAD(amount,1,-2)'];
const rankingRows = [
    [1, 1, 1, 1, 1, -1, 20],
    [2, 2, 2, 2, 1, 10, null],
    [3, 3, 2, 2, 2, 20, 40],
    [4, 4, 4, 3, 3, null, -2],
    [5, 1, 1, 1, 1, -1, -2],
];

function tables(dialect = 'postgres') {
    return new Map([['events', {
        name: 'events', dialect,
        columns: [{ name: 'id', type: 'INT' }, { name: 'seq', type: 'INT' }, { name: 'team', type: 'TEXT' }, { name: 'amount', type: 'INT' }],
        rows: [
            { id: 1, seq: 1, team: 'A', amount: 10 },
            { id: 2, seq: 2, team: 'A', amount: 20 },
            { id: 3, seq: 2, team: 'A', amount: null },
            { id: 4, seq: 3, team: 'A', amount: 40 },
            { id: 5, seq: 1, team: 'B', amount: 50 },
        ],
    }]]);
}

describe.each(['auto', 'postgres', 'mysql', 'mssql', 'sqlite'])('ranking frame compatibility in %s', dialect => {
    it.each([
        ['', [[10, 10], [10, null], [10, null], [10, 40], [50, 50]]],
        ['ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW', [[10, 10], [10, 20], [10, null], [10, 40], [50, 50]]],
        ['ROWS BETWEEN 20 FOLLOWING AND 21 FOLLOWING', [[null, null], [null, null], [null, null], [null, null], [null, null]]],
    ])('keeps peers, partition boundaries, offset defaults and value windows for %s', (frame, valueRows) => {
        const over = `PARTITION BY team ORDER BY seq ${frame}`;
        const items = [...functions, 'FIRST_VALUE(amount)', 'LAST_VALUE(amount)'].map((fn, i) => `${fn} OVER(${over}) AS w${i}`);
        const result = executeSelectQuery({ tables: tables(dialect), query: `SELECT id,${items.join(',')} FROM events ORDER BY id` });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual(rankingRows.map((row, index) => [...row, ...valueRows[index]]));
        expect(result.columns.map(column => column.label)).toEqual(['id', ...items.map((_, i) => `w${i}`)]);
    });

    it('does not merge different partition tuples containing separator text', () => {
        const source = tables(dialect);
        source.get('events').columns.push({ name: 'scope', type: 'TEXT' });
        source.get('events').rows = [
            { id: 1, team: 'A\u0001string:B', scope: 'C', amount: 10 },
            { id: 2, team: 'A', scope: 'B\u0001string:C', amount: 20 },
            { id: 3, team: 'A\u0001string:B', scope: 'C', amount: 30 },
        ];
        const result = executeSelectQuery({ tables: source, query: `SELECT id,
            ROW_NUMBER() OVER(PARTITION BY team,scope ORDER BY id) AS position,
            SUM(amount) OVER(PARTITION BY team,scope) AS total,
            LAG(amount) OVER(PARTITION BY team,scope ORDER BY id) AS previous,
            FIRST_VALUE(amount) OVER(PARTITION BY team,scope ORDER BY id) AS first
            FROM events ORDER BY id` });
        expect(result.errors).toEqual([]);
        expect(result.rows).toEqual([[1, 1, 40, null, 10], [2, 1, 20, null, 20], [3, 2, 40, 10, 10]]);
    });
});

describe('unused ranking/offset frames', () => {
    it('avoids copying partition prefixes for ranking and offset functions, while retaining value-window frames', () => {
        const source = tables();
        source.get('events').rows = Array.from({ length: 1500 }, (_, i) => ({ id: i + 1, seq: 1, team: 'A', amount: i }));
        const originalSlice = Array.prototype.slice;
        let frameCopies = 0;
        vi.spyOn(Array.prototype, 'slice').mockImplementation(function (...args) {
            if (this[0]?.subject && Array.isArray(this[0]?.orderValues)) frameCopies++;
            return originalSlice.apply(this, args);
        });
        const items = functions.map((fn, i) => `${fn} OVER(ORDER BY seq) AS w${i}`);
        const result = executeSelectQuery({ tables: source, query: `SELECT ${items.join(',')} FROM events` });
        expect(result.errors).toEqual([]);
        expect(result.rows).toHaveLength(1500);
        expect(result.rows[0]).toEqual([1, 1, 1, 1, -1, 1]);
        expect(result.rows.at(-1)).toEqual([1500, 1, 1, 3, 1498, -2]);
        expect(frameCopies).toBe(0);

        const valueResult = executeSelectQuery({ tables: tables(), query: 'SELECT FIRST_VALUE(amount) OVER(ORDER BY seq), LAST_VALUE(amount) OVER(ORDER BY seq) FROM events' });
        expect(valueResult.errors).toEqual([]);
        expect(frameCopies).toBeGreaterThan(0);
    });

    it.each(functions)('still validates invalid frames before evaluating %s', fn => {
        for (const [frame, message] of [
            ['RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW', 'RANGE'],
            ['ROWS BETWEEN CURRENT ROW AND 1 PRECEDING', 'start must not be after'],
        ]) {
            const result = executeSelectQuery({ tables: tables(), query: `SELECT ${fn} OVER(ORDER BY seq ${frame}) FROM events` });
            expect(result.rows).toEqual([]);
            expect(result.errors[0]?.message).toContain(message);
        }
    });
});
