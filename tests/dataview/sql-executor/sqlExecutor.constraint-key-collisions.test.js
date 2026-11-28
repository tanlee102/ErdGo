/** Constraint keys must preserve tuple boundaries and distinguish SQL NULL from text. */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor.js';

const separator = '\u0001';
const first = [`a${separator}b`, 'c'];
const second = ['a', `b${separator}c`];
const quote = value => `'${value.replace(/'/g, "''")}'`;
const tuple = values => `(${values.map(quote).join(',')})`;
const errors = result => result.log.filter(entry => entry.type === 'error');
function run(executor, sql) {
    const start = executor.executionLog.length;
    const result = executor.execute(sql);
    return { ...result, log: result.log.slice(start) };
}

describe.each([false, true])('unambiguous constraint key encoding; cache %s', cacheInsertConstraints => {
    it.each(['PRIMARY KEY', 'UNIQUE'])('keeps distinct %s tuples containing separator characters', constraint => {
        const sql = `CREATE TABLE items(a TEXT,b TEXT,${constraint}(a,b));
            INSERT INTO items VALUES${tuple(first)},${tuple(second)};`;
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite', cacheInsertConstraints });
        try {
            native.exec(sql);
            expect(errors(run(executor, sql))).toEqual([]);
            expect(executor.tables.get('items').rows.map(row => [row.a, row.b])).toEqual(native.prepare('SELECT a,b FROM items').all().map(row => [row.a, row.b]));
            expect(() => native.exec(`INSERT INTO items VALUES${tuple(first)};`)).toThrow(/UNIQUE/);
            expect(errors(run(executor, `INSERT INTO items VALUES${tuple(first)};`))).toHaveLength(1);
            expect(executor.tables.get('items').rows).toHaveLength(2);
        } finally { native.close(); }
    });

    it.each(['PRIMARY KEY', 'UNIQUE'])('retains distinct %s tuples during UPDATE and rejects real duplicates atomically', constraint => {
        const setup = `CREATE TABLE items(a TEXT,b TEXT,${constraint}(a,b));
            INSERT INTO items VALUES${tuple(first)},('a','other');`;
        const change = `UPDATE items SET b=${quote(second[1])} WHERE a='a';`;
        const duplicate = `UPDATE items SET a=${quote(first[0])},b='c' WHERE a='a';`;
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite', cacheInsertConstraints });
        try {
            native.exec(`${setup} ${change}`);
            expect(errors(run(executor, `${setup} ${change}`))).toEqual([]);
            expect(executor.tables.get('items').rows.map(row => [row.a, row.b])).toEqual(native.prepare('SELECT a,b FROM items').all().map(row => [row.a, row.b]));
            expect(() => native.exec(duplicate)).toThrow(/UNIQUE/);
            expect(errors(run(executor, duplicate))).toHaveLength(1);
            expect(executor.tables.get('items').rows.map(row => [row.a, row.b])).toEqual([first, second]);
        } finally { native.close(); }
    });

    it('keeps partial UNIQUE tuple boundaries through INSERT and UPDATE', () => {
        const sql = `CREATE TABLE items(a TEXT,b TEXT,active INTEGER);
            CREATE UNIQUE INDEX active_key ON items(a,b) WHERE active=1;
            INSERT INTO items VALUES(${quote(first[0])},'c',1),('a',${quote(second[1])},1),(${quote(first[0])},'c',0);`;
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite', cacheInsertConstraints });
        try {
            native.exec(sql);
            expect(errors(run(executor, sql))).toEqual([]);
            const conflict = 'UPDATE items SET active=1 WHERE active=0;';
            expect(() => native.exec(conflict)).toThrow(/UNIQUE/);
            expect(errors(run(executor, conflict))).toHaveLength(1);
            expect(executor.tables.get('items').rows.map(row => [row.a, row.b, row.active])).toEqual(native.prepare('SELECT a,b,active FROM items').all().map(row => [row.a, row.b, row.active]));
        } finally { native.close(); }
    });

    it('separates SQL Server NULL keys from literal sentinel-like strings', () => {
        const executor = createSqlExecutor({ dialect: 'mssql', cacheInsertConstraints });
        expect(errors(run(executor, `CREATE TABLE items(id INT PRIMARY KEY,value NVARCHAR(50) UNIQUE);
            INSERT INTO items VALUES(1,NULL),(2,${quote('\u0000NULL')}),(3,'null');`))).toEqual([]);
        expect(executor.tables.get('items').rows).toEqual([{ id: 1, value: null }, { id: 2, value: '\u0000NULL' }, { id: 3, value: 'null' }]);
        expect(errors(run(executor, 'INSERT INTO items VALUES(4,NULL);'))).toHaveLength(1);
        expect(executor.tables.get('items').rows).toHaveLength(3);
    });

    it('separates NULL components from strings in SQL Server composite UNIQUE keys', () => {
        const executor = createSqlExecutor({ dialect: 'mssql', cacheInsertConstraints });
        expect(errors(run(executor, `CREATE TABLE items(id INT PRIMARY KEY,a NVARCHAR(50),b NVARCHAR(50),UNIQUE(a,b));
            INSERT INTO items VALUES(1,NULL,'x'),(2,${quote('\u0000NULL')},'x');`))).toEqual([]);
        expect(errors(run(executor, "INSERT INTO items VALUES(3,NULL,'x');"))).toHaveLength(1);
        expect(executor.tables.get('items').rows).toHaveLength(2);
    });

    it('does not confuse a nullable SQLite composite PK component with literal null text during UPDATE', () => {
        const sql = `CREATE TABLE items(a TEXT,b TEXT,PRIMARY KEY(a,b));
            INSERT INTO items VALUES(NULL,'x'),('other','x'); UPDATE items SET a='null' WHERE a='other';`;
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite', cacheInsertConstraints });
        try {
            native.exec(sql);
            expect(errors(run(executor, sql))).toEqual([]);
            expect(executor.tables.get('items').rows.map(row => [row.a, row.b])).toEqual(native.prepare('SELECT a,b FROM items').all().map(row => [row.a, row.b]));
        } finally { native.close(); }
    });

    it('matches native tuple identity for a deterministic control-character and Unicode domain', () => {
        const domain = ['', separator, `a${separator}b`, 'c', '\u0000NULL', 'null', '"quoted"', '😀'];
        const executor = createSqlExecutor({ dialect: 'sqlite', cacheInsertConstraints });
        const native = new DatabaseSync(':memory:');
        try {
            native.exec('CREATE TABLE items(a TEXT,b TEXT,PRIMARY KEY(a,b));');
            expect(errors(run(executor, 'CREATE TABLE items(a TEXT,b TEXT,PRIMARY KEY(a,b));'))).toEqual([]);
            const insert = native.prepare('INSERT INTO items VALUES(?,?)');
            for (const a of domain) for (const b of domain) {
                insert.run(a, b);
                expect(errors(run(executor, `INSERT INTO items VALUES${tuple([a, b])};`)), JSON.stringify([a, b])).toEqual([]);
            }
            expect(executor.tables.get('items').rows.map(row => [row.a, row.b])).toEqual(native.prepare('SELECT a,b FROM items').all().map(row => [row.a, row.b]));
        } finally { native.close(); }
    });
});
