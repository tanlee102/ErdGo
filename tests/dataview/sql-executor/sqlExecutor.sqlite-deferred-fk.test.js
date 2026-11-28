/** Native SQLite oracle for flexible deferred-FK transaction workflows. */
import { describe, expect, it } from 'vitest';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor.js';

const DatabaseSync = (await import('node:sqlite').catch(() => ({}))).DatabaseSync;

const schema = `
    PRAGMA foreign_keys=ON;
    CREATE TABLE parent(id INTEGER PRIMARY KEY);
    CREATE TABLE child(id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED);
`;
const errors = result => result.log.filter(entry => entry.type === 'error');
function run(executor, sql) {
    const start = executor.executionLog.length;
    const result = executor.execute(sql);
    return { ...result, log: result.log.slice(start) };
}
const rows = executor => ({
    parent: executor.tables.get('parent').rows.map(row => ({ ...row })),
    child: executor.tables.get('child').rows.map(row => ({ ...row })),
});
const nativeRows = database => ({
    parent: database.prepare('SELECT * FROM parent ORDER BY id').all().map(row => ({ ...row })),
    child: database.prepare('SELECT * FROM child ORDER BY id').all().map(row => ({ ...row })),
});

describe.skipIf(!DatabaseSync)('SQLite initially deferred foreign keys', () => {
    it.each([['NO ACTION', 'CASCADE'], ['CASCADE', 'NO ACTION']])('checks UPDATE NO ACTION after the complete statement plan (%s then %s)', (first, second) => {
        const sql = `PRAGMA foreign_keys=ON;
            CREATE TABLE parent(id INTEGER PRIMARY KEY);
            CREATE TABLE child(id INTEGER PRIMARY KEY,parent_id INTEGER,
                FOREIGN KEY(parent_id) REFERENCES parent(id) ON UPDATE ${first},
                FOREIGN KEY(parent_id) REFERENCES parent(id) ON UPDATE ${second});
            INSERT INTO parent VALUES(1); INSERT INTO child VALUES(1,1);
            UPDATE parent SET id=2;`;
        const native = new DatabaseSync(':memory:');
        try {
            native.exec(sql);
            const executor = createSqlExecutor({ dialect: 'sqlite' });
            expect(errors(executor.execute(sql))).toEqual([]);
            expect(rows(executor)).toEqual(nativeRows(native));
        } finally { native.close(); }
    });
    it('permits a child before its parent within BEGIN/COMMIT', () => {
        const sql = `${schema} BEGIN; INSERT INTO child VALUES(1,10); INSERT INTO parent VALUES(10); COMMIT;`;
        const native = new DatabaseSync(':memory:');
        try {
            native.exec(sql);
            const executor = createSqlExecutor({ dialect: 'sqlite' });
            const result = executor.execute(sql);
            expect(errors(result)).toEqual([]);
            expect(rows(executor)).toEqual(nativeRows(native));
        } finally { native.close(); }
    });

    it('keeps a failed deferred COMMIT open so later SQL can repair and commit it', () => {
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        try {
            const setup = `${schema} BEGIN; INSERT INTO child VALUES(1,10);`;
            native.exec(setup);
            expect(errors(run(executor, setup))).toEqual([]);
            expect(() => native.exec('COMMIT;')).toThrow(/FOREIGN KEY/);
            const failed = run(executor, 'COMMIT;');
            expect(errors(failed).map(entry => entry.message)).toEqual([
                'COMMIT "child": FOREIGN KEY (parent_id) has no matching key in "parent"',
            ]);
            expect(rows(executor)).toEqual(nativeRows(native));
            native.exec('INSERT INTO parent VALUES(10); COMMIT;');
            expect(errors(run(executor, 'INSERT INTO parent VALUES(10); COMMIT;'))).toEqual([]);
            expect(rows(executor)).toEqual(nativeRows(native));
        } finally { native.close(); }
    });

    it.each(['inline', 'table'])('keeps explicit NOT DEFERRABLE immediate for a %s declaration', kind => {
        const foreign = 'REFERENCES parent(id) NOT DEFERRABLE INITIALLY DEFERRED';
        const sql = `PRAGMA foreign_keys=ON; CREATE TABLE parent(id INTEGER PRIMARY KEY);
            CREATE TABLE child(id INTEGER PRIMARY KEY, parent_id INTEGER ${kind === 'inline' ? foreign : ''}
                ${kind === 'table' ? `, FOREIGN KEY(parent_id) ${foreign}` : ''}); BEGIN;`;
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        try {
            native.exec(sql);
            expect(errors(run(executor, sql))).toEqual([]);
            expect(() => native.exec('INSERT INTO child VALUES(1,10);')).toThrow(/FOREIGN KEY/);
            expect(errors(run(executor, 'INSERT INTO child VALUES(1,10);'))).toHaveLength(1);
            expect(executor.tables.get('child').foreignKeys[0]).toMatchObject({ deferrable: false, initiallyDeferred: false });
            native.exec('INSERT INTO parent VALUES(10); INSERT INTO child VALUES(1,10); COMMIT;');
            expect(errors(run(executor, 'INSERT INTO parent VALUES(10); INSERT INTO child VALUES(1,10); COMMIT;'))).toEqual([]);
            expect(rows(executor)).toEqual(nativeRows(native));
        } finally { native.close(); }
    });

    it.each(['DEFERRABLE', 'DEFERRABLE INITIALLY IMMEDIATE'])('keeps %s constraints immediate', clause => {
        const sql = schema.replace('DEFERRABLE INITIALLY DEFERRED', clause);
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        try {
            native.exec(`${sql} BEGIN;`);
            expect(errors(run(executor, `${sql} BEGIN;`))).toEqual([]);
            expect(() => native.exec('INSERT INTO child VALUES(1,10);')).toThrow(/FOREIGN KEY/);
            expect(errors(run(executor, 'INSERT INTO child VALUES(1,10);'))).toHaveLength(1);
            expect(rows(executor)).toEqual(nativeRows(native));
        } finally { native.close(); }
    });

    it('checks an initially deferred FK at statement end when there is no explicit transaction', () => {
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        try {
            native.exec(schema);
            expect(errors(run(executor, schema))).toEqual([]);
            expect(() => native.exec('INSERT INTO child VALUES(1,10);')).toThrow(/FOREIGN KEY/);
            expect(errors(run(executor, 'INSERT INTO child VALUES(1,10);'))).toHaveLength(1);
            expect(rows(executor)).toEqual(nativeRows(native));
        } finally { native.close(); }
    });

    it('retains savepoints after a failed COMMIT so ROLLBACK TO can repair the transaction', () => {
        const setup = `${schema} BEGIN; INSERT INTO parent VALUES(1); SAVEPOINT before_child; INSERT INTO child VALUES(2,99);`;
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        try {
            native.exec(setup);
            expect(errors(run(executor, setup))).toEqual([]);
            expect(() => native.exec('COMMIT;')).toThrow(/FOREIGN KEY/);
            expect(errors(run(executor, 'COMMIT;'))).toHaveLength(1);
            const repair = 'ROLLBACK TO before_child; RELEASE before_child; COMMIT;';
            native.exec(repair);
            expect(errors(run(executor, repair))).toEqual([]);
            expect(rows(executor)).toEqual(nativeRows(native));
            expect(rows(executor)).toEqual({ parent: [{ id: 1 }], child: [] });
        } finally { native.close(); }
    });

    it.each(['DELETE', 'UPDATE'])('permits temporary NO ACTION orphaning during %s and later repairs it', operation => {
        const setup = `${schema} INSERT INTO parent VALUES(1); INSERT INTO child VALUES(1,1); BEGIN;`;
        const change = operation === 'DELETE'
            ? 'DELETE FROM parent WHERE id=1; DELETE FROM child WHERE id=1;'
            : 'UPDATE parent SET id=2 WHERE id=1; UPDATE child SET parent_id=2 WHERE id=1;';
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        try {
            native.exec(`${setup} ${change} COMMIT;`);
            expect(errors(run(executor, `${setup} ${change} COMMIT;`))).toEqual([]);
            expect(rows(executor)).toEqual(nativeRows(native));
        } finally { native.close(); }
    });

    it.each(['DELETE', 'UPDATE'])('keeps RESTRICT immediate during %s even when the FK is deferred', operation => {
        const setup = `${schema.replace('DEFERRABLE', 'ON DELETE RESTRICT ON UPDATE RESTRICT DEFERRABLE')}
            INSERT INTO parent VALUES(1); INSERT INTO child VALUES(1,1); BEGIN;`;
        const change = operation === 'DELETE' ? 'DELETE FROM parent WHERE id=1;' : 'UPDATE parent SET id=2 WHERE id=1;';
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        try {
            native.exec(setup);
            expect(errors(run(executor, setup))).toEqual([]);
            expect(() => native.exec(change)).toThrow(/FOREIGN KEY/);
            expect(errors(run(executor, change))).toHaveLength(1);
            expect(rows(executor)).toEqual(nativeRows(native));
        } finally { native.close(); }
    });

    it.each([['NO ACTION', 'CASCADE'], ['CASCADE', 'NO ACTION']])('validates surviving NO ACTION rows after %s/%s delete effects', (first, second) => {
        const sql = `PRAGMA foreign_keys=ON;
            CREATE TABLE parent(id INTEGER PRIMARY KEY);
            CREATE TABLE child(id INTEGER PRIMARY KEY,
                a INTEGER REFERENCES parent(id) ON DELETE ${first},
                b INTEGER REFERENCES parent(id) ON DELETE ${second});
            INSERT INTO parent VALUES(1); INSERT INTO child VALUES(1,1,1);
            DELETE FROM parent WHERE id=1;`;
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        try {
            native.exec(sql);
            expect(errors(run(executor, sql))).toEqual([]);
            expect(rows(executor)).toEqual(nativeRows(native));
        } finally { native.close(); }
    });

    it('still rejects a surviving NO ACTION reference atomically before a later cascade removes it', () => {
        const setup = `PRAGMA foreign_keys=ON;
            CREATE TABLE parent(id INTEGER PRIMARY KEY);
            CREATE TABLE child(id INTEGER PRIMARY KEY,
                a INTEGER REFERENCES parent(id) ON DELETE NO ACTION,
                b INTEGER REFERENCES parent(id) ON DELETE CASCADE);
            INSERT INTO parent VALUES(1),(2); INSERT INTO child VALUES(1,1,2);`;
        const native = new DatabaseSync(':memory:');
        const executor = createSqlExecutor({ dialect: 'sqlite' });
        try {
            native.exec(setup);
            expect(errors(run(executor, setup))).toEqual([]);
            expect(() => native.exec('DELETE FROM parent WHERE id=1;')).toThrow(/FOREIGN KEY/);
            expect(errors(run(executor, 'DELETE FROM parent WHERE id=1;')).map(entry => entry.message)).toEqual([
                'DELETE FROM "parent": FOREIGN KEY (a) in "child" prevents deleting 1 referenced row(s) (NO ACTION)',
            ]);
            expect(rows(executor)).toEqual(nativeRows(native));
            native.exec('DELETE FROM parent WHERE id=2;');
            expect(errors(run(executor, 'DELETE FROM parent WHERE id=2;'))).toEqual([]);
            expect(rows(executor)).toEqual(nativeRows(native));
        } finally { native.close(); }
    });
});
