/** SAVEPOINT transaction boundaries are checked against independent SQLite state. */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor.js';

const schema = `PRAGMA foreign_keys=ON;
    CREATE TABLE parent(id INTEGER PRIMARY KEY);
    CREATE TABLE child(id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED);`;

function execute(executor, sql) {
    const start = executor.executionLog.length;
    const result = executor.execute(sql);
    return result.log.slice(start).filter(entry => entry.type === 'error');
}

function compareRows(native, executor) {
    for (const tableName of ['parent', 'child']) {
        const expected = native.prepare(`SELECT * FROM ${tableName} ORDER BY id`).all().map(row => ({ ...row }));
        expect(executor.tables.get(tableName).rows.map(row => ({ ...row }))).toEqual(expected);
    }
}

function fixture(cached, scenario) {
    const native = new DatabaseSync(':memory:');
    const executor = createSqlExecutor({ dialect: 'sqlite', cacheInsertConstraints: cached });
    try {
        native.exec(schema);
        expect(execute(executor, schema)).toEqual([]);
        scenario(native, executor, sql => {
            native.exec(sql);
            expect(execute(executor, sql), sql).toEqual([]);
            compareRows(native, executor);
        });
    } finally { native.close(); }
}

describe.each([false, true])('SQLite savepoint-owned transactions (constraint cache %s)', cached => {
    it('starts a deferred transaction with SAVEPOINT and commits the outer RELEASE', () => fixture(cached, (native, executor, run) => {
        run('SAVEPOINT outer_work; INSERT INTO child VALUES(1,10); INSERT INTO parent VALUES(10); RELEASE outer_work;');
        // After RELEASE the connection must be in autocommit, so a new orphan
        // is rejected at statement end instead of leaking into a transaction.
        expect(() => native.exec('INSERT INTO child VALUES(2,99);')).toThrow(/FOREIGN KEY/);
        expect(execute(executor, 'INSERT INTO child VALUES(2,99);')).toHaveLength(1);
        compareRows(native, executor);
    }));

    it('validates deferred foreign keys before releasing the outer mark and retains every mark on failure', () => fixture(cached, (native, executor, run) => {
        run('SAVEPOINT outer_work; INSERT INTO parent VALUES(1); SAVEPOINT before_child; INSERT INTO child VALUES(2,99);');
        expect(() => native.exec('RELEASE outer_work;')).toThrow(/FOREIGN KEY/);
        expect(execute(executor, 'RELEASE outer_work;')).toHaveLength(1);
        compareRows(native, executor);
        run('ROLLBACK TO before_child; RELEASE before_child; INSERT INTO child VALUES(3,1); RELEASE outer_work;');
    }));

    it('allows a failed outer RELEASE to be repaired and committed directly', () => fixture(cached, (native, executor, run) => {
        run('SAVEPOINT outer_work; INSERT INTO child VALUES(1,10);');
        expect(() => native.exec('RELEASE outer_work;')).toThrow(/FOREIGN KEY/);
        expect(execute(executor, 'RELEASE outer_work;')).toHaveLength(1);
        run('INSERT INTO parent VALUES(10); COMMIT;');
        expect(() => native.exec('ROLLBACK TO outer_work;')).toThrow(/savepoint/);
        expect(execute(executor, 'ROLLBACK TO outer_work;')).toHaveLength(1);
    }));

    it('releases an inner mark without prematurely validating deferred rows', () => fixture(cached, (_native, _executor, run) => {
        run('SAVEPOINT outer_work; SAVEPOINT inner_work; INSERT INTO child VALUES(1,10); RELEASE inner_work;');
        run('INSERT INTO parent VALUES(10); RELEASE outer_work;');
    }));

    it('keeps an explicit BEGIN transaction open after its last savepoint is released', () => fixture(cached, (_native, _executor, run) => {
        run('BEGIN; SAVEPOINT only_mark; INSERT INTO child VALUES(1,10); RELEASE only_mark;');
        run('INSERT INTO parent VALUES(10); COMMIT;');
    }));

    it('ROLLBACK TO retains the outer mark and restores rows before a later RELEASE', () => fixture(cached, (_native, _executor, run) => {
        run('INSERT INTO parent VALUES(1); SAVEPOINT outer_work; INSERT INTO child VALUES(2,1);');
        run('ROLLBACK TO outer_work; INSERT INTO parent VALUES(3); RELEASE outer_work;');
    }));

    it('matches the most recent duplicate name and rolls back released inner work with the outer transaction', () => fixture(cached, (native, executor, run) => {
        run('SAVEPOINT repeated; INSERT INTO parent VALUES(1); SAVEPOINT repeated; INSERT INTO parent VALUES(2);');
        run('ROLLBACK TO repeated; INSERT INTO parent VALUES(3); RELEASE repeated; ROLLBACK;');
        expect(() => native.exec('RELEASE repeated;')).toThrow(/savepoint/);
        expect(execute(executor, 'RELEASE repeated;')).toHaveLength(1);
        compareRows(native, executor);
    }));

    it('rolls back transactional DDL and SQLite rowid allocation from an outer SAVEPOINT', () => fixture(cached, (native, executor, run) => {
        run('SAVEPOINT outer_work; CREATE TABLE transient(id INTEGER PRIMARY KEY); INSERT INTO parent VALUES(NULL);');
        run('ROLLBACK; INSERT INTO parent VALUES(NULL);');
        expect(native.prepare("SELECT name FROM sqlite_schema WHERE name='transient'").all()).toEqual([]);
        expect(executor.tables.has('transient')).toBe(false);
        expect(executor.tables.get('parent').rows).toEqual([{ id: 1 }]);
    }));

    it('does not change FK enforcement inside a savepoint-owned transaction', () => fixture(cached, (native, executor, run) => {
        run('SAVEPOINT outer_work; PRAGMA foreign_keys=OFF; RELEASE outer_work;');
        expect(() => native.exec('INSERT INTO child VALUES(1,99);')).toThrow(/FOREIGN KEY/);
        expect(execute(executor, 'INSERT INTO child VALUES(1,99);')).toHaveLength(1);
        compareRows(native, executor);
    }));
});

describe('savepoint dialect boundary', () => {
    it.each(['postgres', 'mysql', 'mssql'])('retains the explicit transaction requirement for %s', dialect => {
        const executor = createSqlExecutor({ dialect });
        const errors = execute(executor, 'SAVEPOINT standalone;');
        expect(errors.map(error => error.message)).toEqual(['SAVEPOINT "standalone": no transaction is active']);
    });
});
