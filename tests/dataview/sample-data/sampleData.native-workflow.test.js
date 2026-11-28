/** Native SQLite independently enforces generated Unicode fixtures and their foreign keys. */
import { describe, expect, it } from 'vitest';
import { generateSampleData, inspectSampleSchema } from '@/features/data-view/lib/sampleData';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';
import { prepareDataGridEdit } from '@/features/data-view/lib/dataGridEdits';

let DatabaseSync;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* Optional on unsupported runtimes; release uses Node 24. */ }

const schema = `
CREATE TABLE accounts (
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
 enabled BOOLEAN NOT NULL, age INTEGER NOT NULL CHECK(age BETWEEN 18 AND 80),
 birth_date DATE, created_at TIMESTAMP, updated_at TIMESTAMP
);
CREATE TABLE teams(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE) STRICT;
CREATE TABLE memberships (
 account_id INTEGER NOT NULL REFERENCES accounts(id),
 team_id INTEGER NOT NULL REFERENCES teams(id), PRIMARY KEY(account_id, team_id)
);
CREATE TABLE orders (
 id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id),
 state TEXT NOT NULL CHECK(state IN ('pending','paid','cancelled')),
 amount NUMERIC(8,2) NOT NULL CHECK(amount BETWEEN 0 AND 999.99)
);`;

describe.skipIf(!DatabaseSync)('sample-data and grid SQL in an independent native engine', () => {
    it.each(['en', 'vi-VN', 'ja-JP'])('generates %s fixtures, then edits/imports/deletes them without breaking native constraints', locale => {
        const model = inspectSampleSchema(schema, 'sqlite');
        expect(model.errors).toEqual([]);
        const tables = Object.fromEntries(model.tables.map(table => [table.name, { enabled: true, count: { accounts: 20, teams: 6, memberships: 18, orders: 24 }[table.name] }]));
        const generated = generateSampleData({ sql: schema, dialect: 'sqlite', locale, seed: `native-audit-${locale}`, tables });
        const db = new DatabaseSync(':memory:');
        try {
            db.exec('PRAGMA foreign_keys = ON;');
            db.exec(schema);
            db.exec(generated.sql);
            expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
            for (const [table, count] of Object.entries({ accounts: 20, teams: 6, memberships: 18, orders: 24 })) expect(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count).toBe(count);
            expect(db.prepare('SELECT COUNT(*) AS count FROM accounts WHERE enabled NOT IN (0,1) OR age NOT BETWEEN 18 AND 80 OR updated_at < created_at').get().count).toBe(0);
            expect(db.prepare('SELECT COUNT(DISTINCT email) AS count FROM accounts').get().count).toBe(20);
            const executor = createSqlExecutor({ dialect: 'sqlite' });
            const materialized = executor.execute(schema + '\n' + generated.sql);
            expect(materialized.log.filter(entry => entry.type === 'error')).toEqual([]);
            let sql = schema + '\n' + generated.sql;
            const original = materialized.tables.get('accounts').rows[0];
            const update = prepareDataGridEdit({ sql, tableName: 'accounts', action: 'update', row: original, columnName: 'name', value: { mode: 'value', text: "  O'Reilly 日本語  " } });
            expect(update.ok, update.message).toBe(true);
            db.exec(update.sql); sql += '\n' + update.sql;
            expect(db.prepare('SELECT name FROM accounts WHERE id = ?').get(original.id).name).toBe("  O'Reilly 日本語  ");
            const imported = prepareDataGridEdit({ sql, tableName: 'teams', action: 'import', rows: [
                { name: { mode: 'value', text: '  000123  ' } },
                { name: { mode: 'value', text: 'Research 日本語' } },
            ] });
            expect(imported.ok, imported.message).toBe(true);
            db.exec(imported.sql); sql += '\n' + imported.sql;
            expect(db.prepare('SELECT name FROM teams WHERE name = ?').get('  000123  ').name).toBe('  000123  ');
            const data = createSqlExecutor({ dialect: 'sqlite' }).execute(sql);
            const unusedTeam = data.tables.get('teams').rows.find(row => row.name === 'Research 日本語');
            const deleted = prepareDataGridEdit({ sql, tableName: 'teams', action: 'delete', row: unusedTeam });
            expect(deleted.ok, deleted.message).toBe(true);
            db.exec(deleted.sql);
            expect(db.prepare('SELECT COUNT(*) AS count FROM teams').get().count).toBe(7);
            expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
            // A rejected batch must never supply SQL that could partially import.
            const rejected = prepareDataGridEdit({ sql, tableName: 'accounts', action: 'import', rows: [
                { name: { mode: 'value', text: 'Valid' }, email: { mode: 'value', text: 'new@example.com' }, enabled: { mode: 'value', text: 'true' }, age: { mode: 'value', text: '30' } },
                { name: { mode: 'value', text: 'Invalid' }, email: { mode: 'value', text: 'invalid@example.com' }, enabled: { mode: 'value', text: 'false' }, age: { mode: 'value', text: '300' } },
            ] });
            expect(rejected.ok).toBe(false);
            expect(rejected.sql).toBeUndefined();
            expect(db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count).toBe(20);
        } finally { db.close(); }
    });
});
