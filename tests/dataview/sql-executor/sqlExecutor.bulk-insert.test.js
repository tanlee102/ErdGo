import { describe, expect, it } from 'vitest';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor.js';

const sequenceDeclarations = [
    ['postgres', 'SERIAL PRIMARY KEY', [1, 2, 5]],
    ['mysql', 'INT AUTO_INCREMENT PRIMARY KEY', [1, 2, 5]],
    ['mssql', 'INT IDENTITY(4, 2) PRIMARY KEY', [4, 6, 12]],
    ['sqlite', 'INTEGER PRIMARY KEY AUTOINCREMENT', [1, 2, 3]],
];

function countExistingRowVisits(rows) {
    const iterate = rows[Symbol.iterator].bind(rows);
    let visits = 0;
    rows[Symbol.iterator] = function* () {
        for (const row of iterate()) {
            visits++;
            yield row;
        }
    };
    return () => visits;
}

describe('bulk INSERT row allocation', () => {
    it.each(['postgres', 'mysql', 'mssql', 'sqlite'])('does not repeatedly enumerate committed %s rows when every ID is explicit', dialect => {
        const executor = createSqlExecutor({ dialect });
        executor.execute(`CREATE TABLE items(id INT PRIMARY KEY, value INT NOT NULL);
            INSERT INTO items VALUES ${Array.from({ length: 32 }, (_, i) => `(${i},${i})`).join(',')};`);
        const rows = executor.tables.get('items').rows;
        const visits = countExistingRowVisits(rows);

        const result = executor.execute(`INSERT INTO items VALUES ${Array.from({ length: 128 }, (_, i) => `(${i + 32},${i + 32})`).join(',')};`);

        expect(result.log.filter(entry => entry.type === 'error')).toEqual([]);
        expect(rows).toHaveLength(160);
        expect(rows[159]).toEqual({ id: 159, value: 159 });
        // Final validation may snapshot existing rows, but each new tuple
        // must not recopy that same prefix merely to allocate an ID.
        expect(visits()).toBeLessThanOrEqual(32 * 3);
    });

    it.each(sequenceDeclarations)('advances %s counters without rescanning existing rows', (dialect, declaration) => {
        const executor = createSqlExecutor({ dialect });
        executor.execute(`CREATE TABLE items(id ${declaration}, value INT NOT NULL);
            INSERT INTO items(value) VALUES(1),(2);`);
        const rows = executor.tables.get('items').rows;
        const visits = countExistingRowVisits(rows);

        const result = executor.execute(`INSERT INTO items(value) VALUES ${Array.from({ length: 128 }, (_, i) => `(${i + 3})`).join(',')};`);

        expect(result.log.filter(entry => entry.type === 'error')).toEqual([]);
        expect(rows).toHaveLength(130);
        expect(rows[129]).toEqual({ id: dialect === 'mssql' ? 262 : 130, value: 130 });
        expect(visits()).toBeLessThanOrEqual(2 * 3);
    });

    it('allocates implicit SQLite rowids from existing and earlier staged rows, including negative and explicit IDs', () => {
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        const result = executor.execute(`
            CREATE TABLE items(id INTEGER PRIMARY KEY, value TEXT NOT NULL UNIQUE);
            INSERT INTO items VALUES(-5,'negative-five'),(-2,'negative-two');
            INSERT INTO items VALUES(NULL,'negative-one'),(20,'twenty'),(NULL,'twenty-one'),(3,'three'),(NULL,'twenty-two');
            DELETE FROM items WHERE id=22;
            INSERT INTO items(value) VALUES('reused-max');
        `);

        expect(result.log.filter(entry => entry.type === 'error')).toEqual([]);
        expect(result.tables.get('items').rows.map(row => row.id)).toEqual([-5, -2, -1, 20, 21, 3, 22]);
        executor.execute(`INSERT INTO items(value) VALUES('rejected'),('negative-five');`);
        expect(executor.tables.get('items').rows).toHaveLength(7);
        executor.execute(`INSERT INTO items(value) VALUES('after-failure');`);
        expect(executor.tables.get('items').rows.at(-1)).toEqual({ id: 23, value: 'after-failure' });
    });

    describe.each([false, true])('constraint cache enabled: %s', cacheInsertConstraints => {
        it.each(sequenceDeclarations)('keeps %s atomic failure and counter gaps', (dialect, declaration, ids) => {
            const executor = createSqlExecutor({ dialect, cacheInsertConstraints });
            executor.execute(`CREATE TABLE items(id ${declaration}, value INT NOT NULL UNIQUE);
                INSERT INTO items(value) VALUES(1),(2);`);
            const failed = executor.execute('INSERT INTO items(value) VALUES(3),(1);');

            expect(failed.tables.get('items').rows.map(row => row.id)).toEqual(ids.slice(0, 2));
            expect(failed.log.filter(entry => entry.type === 'error').map(entry => entry.message)).toEqual([
                'INSERT INTO "items" row 2: duplicate UNIQUE "value" = 1',
            ]);
            executor.execute('INSERT INTO items(value) VALUES(4);');
            expect(executor.tables.get('items').rows.map(row => row.id)).toEqual(ids);
        });
    });

    it('keeps INSERT SELECT rowid allocation in source result order', () => {
        const result = createSqlExecutor({ dialect: 'sqlite' }).execute(`
            CREATE TABLE source(value INT);
            INSERT INTO source VALUES(30),(10),(20);
            CREATE TABLE items(id INTEGER PRIMARY KEY, value INT);
            INSERT INTO items VALUES(7,70);
            INSERT INTO items(value) SELECT value FROM source ORDER BY value;
        `);
        expect(result.log.filter(entry => entry.type === 'error')).toEqual([]);
        expect(result.tables.get('items').rows).toEqual([
            { id: 7, value: 70 },
            { id: 8, value: 10 },
            { id: 9, value: 20 },
            { id: 10, value: 30 },
        ]);
    });
});
