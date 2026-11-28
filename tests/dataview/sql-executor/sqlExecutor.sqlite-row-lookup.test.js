/** SQLite candidate indexes retain affinity, STRICT diagnostics and mutable-input semantics. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor.js';

afterEach(() => vi.restoreAllMocks());
const errors = result => result.log.filter(entry => entry.type === 'error').map(entry => entry.message);

describe('SQLite candidate row lookup', () => {
    it.each([false, true])('bounds own-key enumeration for wide candidates, STRICT: %s', strict => {
        const width = 40, rowCount = 12;
        const keys = Object.keys;
        let rowScans = 0;
        vi.spyOn(Object, 'keys').mockImplementation(value => {
            const result = keys(value);
            if (result.length === width && result[0] === 'c0' && result.at(-1) === `c${width - 1}`) rowScans++;
            return result;
        });
        const sql = `CREATE TABLE wide(${Array.from({ length: width }, (_, i) => `c${i} INTEGER NOT NULL`).join(',')})${strict ? ' STRICT' : ''};
            INSERT INTO wide VALUES ${Array.from({ length: rowCount }, (_, r) => `(${Array.from({ length: width }, (_, c) => `'${r + c}.0'`).join(',')})`).join(',')};`;
        const result = createSqlExecutor({ dialect: 'sqlite' }).execute(sql);

        expect(errors(result)).toEqual([]);
        expect(result.tables.get('wide').rows).toEqual(Array.from({ length: rowCount }, (_, r) => Object.fromEntries(Array.from({ length: width }, (_, c) => [`c${c}`, r + c]))));
        expect(rowScans).toBeGreaterThan(0);
        // Extra candidate stages may inspect keys, but never once per field.
        expect(rowScans).toBeLessThanOrEqual(rowCount * 6);
    });

    it('keeps lossless numeric/text affinity, ANY text and NULL values', () => {
        const result = createSqlExecutor({ dialect: 'sqlite' }).execute(`
            CREATE TABLE mixed(id INTEGER PRIMARY KEY, quantity INTEGER, amount REAL, label TEXT, payload ANY, bytes BLOB) STRICT;
            INSERT INTO mixed VALUES(1,'01','2.5',42,'01',NULL),(2,NULL,NULL,NULL,NULL,NULL);
        `);
        expect(errors(result)).toEqual([]);
        expect(result.tables.get('mixed').rows).toEqual([
            { id: 1, quantity: 1, amount: 2.5, label: '42', payload: '01', bytes: null },
            { id: 2, quantity: null, amount: null, label: null, payload: null, bytes: null },
        ]);
    });

    it('retains all STRICT diagnostics in column order and rejects the complete batch', () => {
        const result = createSqlExecutor({ dialect: 'sqlite' }).execute(`
            CREATE TABLE mixed(id INTEGER PRIMARY KEY, quantity INTEGER, amount REAL, label TEXT, payload ANY, bytes BLOB) STRICT;
            INSERT INTO mixed VALUES(1,'01','2.5',42,'01',NULL),(2,'bad','bad',42,'01','text');
        `);
        expect(errors(result)).toEqual([
            'INSERT INTO "mixed" row 2: cannot store TEXT value in INTEGER column "quantity"',
            'INSERT INTO "mixed" row 2: cannot store TEXT value in REAL column "amount"',
            'INSERT INTO "mixed" row 2: cannot store TEXT value in BLOB column "bytes"',
        ]);
        expect(result.tables.get('mixed').rows).toEqual([]);
    });

    it.each([false, true])('keeps the first case-insensitive own key during updates, STRICT: %s', strict => {
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        executor.execute(`CREATE TABLE mixed(id INTEGER, Value INTEGER, marker TEXT)${strict ? ' STRICT' : ''};`);
        executor.tables.get('mixed').rows = [{ id: 1, VALUE: '01', Value: '02', marker: 'start', '': '007' }];
        const result = executor.execute("UPDATE mixed SET marker='next';");
        expect(errors(result)).toEqual([]);
        expect(result.tables.get('mixed').rows).toEqual([{ id: 1, VALUE: 1, Value: '02', marker: 'next', '': '007' }]);
    });

    it('does not reuse keys or column affinities after external edits between execute calls', () => {
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        executor.execute('CREATE TABLE mixed(id INTEGER, Value INTEGER, marker TEXT) STRICT;');
        const table = executor.tables.get('mixed');
        table.rows = [{ id: 1, VALUE: '01', value: '02', marker: 'start' }];
        expect(errors(executor.execute("UPDATE mixed SET marker='first';"))).toEqual([]);
        expect(table.rows[0].VALUE).toBe(1);
        delete table.rows[0].VALUE;
        table.rows[0].value = '04';
        expect(errors(executor.execute("UPDATE mixed SET marker='second';"))).toEqual([]);
        expect(table.rows[0].value).toBe(4);
        table.columns.find(column => column.name === 'Value').type = 'TEXT';
        table.rows[0].value = 9;
        expect(errors(executor.execute("UPDATE mixed SET marker='third';"))).toEqual([]);
        expect(table.rows[0].value).toBe('9');
    });

    it('materializes external row accessors before affinity and preserves their read/commit order', () => {
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        executor.execute('CREATE TABLE watched(id INTEGER, value INTEGER, later INTEGER, marker TEXT) STRICT;');
        const events = [];
        let backing = '02';
        const row = {
            id: 1,
            get value() { events.push('get'); delete this.later; this.later = '03'; return backing; },
            set value(value) { events.push(['set', value]); backing = value; },
            later: '01', marker: 'start',
        };
        executor.tables.get('watched').rows = [row];
        const result = executor.execute("UPDATE watched SET marker='next';");
        expect(errors(result)).toEqual([]);
        expect(events).toEqual(['get', 'get', ['set', 2]]);
        expect(backing).toBe(2);
        expect(row.later).toBe(3);
        expect(row.marker).toBe('next');
    });

    it('retains the existing empty-name key truthiness rule', () => {
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        executor.execute('CREATE TABLE empty_name(id INTEGER) STRICT;');
        executor.tables.get('empty_name').columns.push({ name: '', type: 'INTEGER', defaultVal: "'007'" });
        const result = executor.execute('INSERT INTO empty_name(id) VALUES(1);');
        expect(errors(result)).toEqual([]);
        expect(result.tables.get('empty_name').rows).toEqual([{ id: 1, '': '007' }]);
    });

    it.each(['postgres', 'mysql', 'mssql'])('does not apply SQLite affinity to %s rows', dialect => {
        const result = createSqlExecutor({ dialect }).execute("CREATE TABLE typed(quantity INTEGER, amount REAL, label TEXT); INSERT INTO typed VALUES('01','2.5',42);");
        expect(errors(result)).toEqual([]);
        expect(result.tables.get('typed').rows).toEqual([{ quantity: '01', amount: '2.5', label: 42 }]);
    });
});
