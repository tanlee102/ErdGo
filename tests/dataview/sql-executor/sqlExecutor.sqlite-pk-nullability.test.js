/** SQLite's ordinary rowid tables allow nullable non-rowid keys; explicit rules still win. */
import { describe, expect, it } from 'vitest';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

const DatabaseSync = (await import('node:sqlite').catch(() => ({}))).DatabaseSync;

describe.skipIf(!DatabaseSync)('SQLite primary-key NULL compatibility', () => {
    it.each([
        ['a TEXT PRIMARY KEY,b TEXT', ''],
        ['a TEXT,b TEXT,PRIMARY KEY(a,b)', ''],
        ['a TEXT PRIMARY KEY NOT NULL,b TEXT', ''],
        ['a TEXT NOT NULL PRIMARY KEY,b TEXT', ''],
        ['a TEXT PRIMARY KEY,b TEXT', 'STRICT'],
        ['a TEXT,b TEXT,PRIMARY KEY(a,b)', 'WITHOUT ROWID'],
    ])('matches native NULL acceptance for %s %s', (definition, options) => {
        const sql = `CREATE TABLE items(${definition}) ${options};`;
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        try {
            native.exec(sql);
            executor.execute(sql);
            for (const insert of ["INSERT INTO items VALUES(NULL,'x');", "INSERT INTO items VALUES(NULL,'x');"]) {
                let rejected = false;
                try { native.exec(insert); } catch { rejected = true; }
                const before = executor.executionLog.length;
                const result = executor.execute(insert);
                expect(result.log.slice(before).some(entry => entry.type === 'error')).toBe(rejected);
                expect(result.tables.get('items').rows.map(row => [row.a, row.b])).toEqual(native.prepare('SELECT a,b FROM items').all().map(row => [row.a, row.b]));
            }
        } finally { native.close(); }
    });
});
