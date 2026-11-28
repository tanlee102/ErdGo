import { describe, expect, it } from 'vitest';
import { prepareDataGridEdit } from '@/features/data-view/lib/dataGridEdits';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

const cell = text => ({ mode: 'value', text: String(text) });
const nil = { mode: 'null', text: '' };
const defaultCell = { mode: 'default', text: '' };
function data(sql) { return createSqlExecutor().execute(sql); }
function row(sql, name = 't', index = 0) { return data(sql).tables.get(name).rows[index]; }
function edit(sql, fields) { return prepareDataGridEdit({ sql, tableName: 't', ...fields }); }
function replay(sql, result, tableName = 't') {
    expect(result.ok, result.message).toBe(true);
    const resultData = data(sql + '\n' + result.sql);
    expect(resultData.log.filter(entry => entry.type === 'error')).toEqual([]);
    return resultData.tables.get(tableName).rows;
}

describe('SQL-backed Data grid edits', () => {
    it('quotes literal strings and preserves empty text, NULL, and the text NULL separately', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, name TEXT); INSERT INTO t VALUES(1,NULL);';
        const changed = edit(sql, { action: 'update', row: row(sql), columnName: 'name', value: cell("O'Reilly'); DELETE FROM t; --") });
        expect(replay(sql, changed)).toEqual([{ id: 1, name: "O'Reilly'); DELETE FROM t; --" }]);
        expect(replay(sql, edit(sql, { action: 'update', row: row(sql), columnName: 'name', value: cell('') }))[0].name).toBe('');
        expect(replay(sql, edit(sql, { action: 'update', row: row(sql), columnName: 'name', value: cell('NULL') }))[0].name).toBe('NULL');
        const withName = sql + "UPDATE t SET name='Ada' WHERE id=1;";
        expect(replay(withName, edit(withName, { action: 'update', row: row(withName), columnName: 'name', value: nil }))[0].name).toBeNull();
    });

    it('omits Default cells and applies defaults, generators, and generated columns during insertion', () => {
        const sql = "CREATE TABLE t(id SERIAL PRIMARY KEY, name TEXT DEFAULT 'new', amount INT DEFAULT 3, doubled INT GENERATED ALWAYS AS (amount * 2) STORED);";
        const result = edit(sql, { action: 'insert', values: { name: defaultCell, doubled: defaultCell } });
        expect(replay(sql, result)).toEqual([{ id: 1, name: 'new', amount: 3, doubled: 6 }]);
    });

    it('rejects an untouched required field while accepting deliberately empty text', () => {
        const sql = 'CREATE TABLE t(id SERIAL PRIMARY KEY, name TEXT NOT NULL);';
        const missing = edit(sql, { action: 'insert', values: { id: defaultCell, name: defaultCell } });
        expect(missing).toMatchObject({ ok: false, message: expect.stringMatching(/NULL|required/i) });
        expect(replay(sql, edit(sql, { action: 'insert', values: { id: defaultCell, name: cell('') } }))[0].name).toBe('');
    });

    it('uses complete composite keys and does not edit adjacent rows', () => {
        const sql = "CREATE TABLE t(tenant INT, id INT, name TEXT, PRIMARY KEY(tenant,id)); INSERT INTO t VALUES(1,1,'first'),(2,1,'second');";
        const result = edit(sql, { action: 'update', row: row(sql), columnName: 'name', value: cell('changed') });
        expect(result.sql).toMatch(/WHERE "tenant" = 1 AND "id" = 1/);
        expect(replay(sql, result)).toEqual([{ tenant: 1, id: 1, name: 'changed' }, { tenant: 2, id: 1, name: 'second' }]);
    });

    it('can identify one keyless tuple with SQL NULL predicates and rejects duplicate tuples', () => {
        const sql = "CREATE TABLE t(name TEXT, rank INT); INSERT INTO t VALUES('Ada',NULL),('Linus',2);";
        expect(replay(sql, edit(sql, { action: 'update', row: row(sql), columnName: 'name', value: cell('Grace') }))[0].name).toBe('Grace');
        expect(replay(sql, edit(sql, { action: 'delete', row: row(sql) }))).toEqual([{ name: 'Linus', rank: 2 }]);
        const duplicates = "CREATE TABLE t(name TEXT, rank INT); INSERT INTO t VALUES('Ada',NULL),('Ada',NULL);";
        expect(edit(duplicates, { action: 'update', row: row(duplicates), columnName: 'name', value: cell('changed') })).toMatchObject({ ok: false, message: expect.stringMatching(/identified safely/) });
        expect(edit(duplicates, { action: 'delete', row: row(duplicates) }).ok).toBe(false);
    });

    it.each([
        ['postgres', 'CREATE TABLE sales.t(id SERIAL PRIMARY KEY, "Display Name" TEXT);', '"sales"."t"', '"Display Name"', 'é'],
        ['mysql', 'CREATE TABLE sales.t(id INT AUTO_INCREMENT PRIMARY KEY, `Display Name` TEXT);', '`sales`.`t`', '`Display Name`', 'a\\b'],
        ['mssql', 'CREATE TABLE dbo.t(id INT IDENTITY PRIMARY KEY, [Display Name] NVARCHAR(30));', '[dbo].[t]', '[Display Name]', '你好'],
        ['sqlite', 'CREATE TABLE t(id INTEGER PRIMARY KEY, "Display Name" TEXT) STRICT;', '"t"', '"Display Name"', 'é'],
    ])('emits source-qualified native %s identifiers and literals', (_dialect, sql, tableName, column, text) => {
        const result = edit(sql, { action: 'insert', values: { 'Display Name': cell(text) } });
        expect(result.ok, result.message).toBe(true);
        expect(result.sql).toContain(`INSERT INTO ${tableName} (${column})`);
        expect(replay(sql, result)[0]['Display Name']).toBe(text);
    });

    it('retains PostgreSQL unquoted folding and quoted letter case', () => {
        const sql = 'CREATE TABLE SALES.T(ID SERIAL PRIMARY KEY, "DisplayName" TEXT);';
        const result = edit(sql, { action: 'insert', values: { DisplayName: cell('Ada') } });
        expect(result.sql).toContain('"sales"."t"');
        expect(replay(sql, result, 'T')[0].DisplayName).toBe('Ada');
    });

    it('enforces integer, boolean, text length, JSON, UUID, date and decimal boundaries', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, flag BOOLEAN, title VARCHAR(3), payload JSONB, uid UUID, date DATE, amount DECIMAL(5,2));';
        for (const [name, text] of [['id', '1.2'], ['id', ''], ['id', '0x20'], ['flag', 'yes'], ['title', 'long'], ['payload', '{bad}'], ['uid', 'oops'], ['date', '2026-02-30'], ['amount', '1.005']]) {
            expect(edit(sql, { action: 'insert', values: { id: cell('1'), [name]: cell(text) } }).ok, `${name}: ${text}`).toBe(false);
        }
        const valid = edit(sql, { action: 'insert', values: { id: cell('1'), flag: cell('false'), title: cell('cat'), payload: cell('{"ok":true}'), uid: cell('c6bca01a-fc24-4237-8a7c-a3e75e7c3e3a'), date: cell('2026-02-28'), amount: cell('1.25') } });
        expect(replay(sql, valid)[0]).toMatchObject({ id: 1, flag: false, amount: 1.25 });
    });

    it('rejects unsafe precision, zero bytes, invalid cell modes and unknown columns', () => {
        const sql = 'CREATE TABLE t(id BIGINT PRIMARY KEY, value DECIMAL, name TEXT);';
        for (const values of [
            { id: cell('9007199254740993') }, { id: cell('1'), value: cell('0.12345678901234567') },
            { id: cell('1'), value: cell('1000000000000000.1') }, { id: cell('1'), value: cell('1e-999') },
            { id: cell('1'), name: cell('bad\0value') }, { id: { mode: 'expression', text: '1' } },
            { id: cell('1'), missing: cell('no') }, { id: { mode: 'value', text: 1 } },
        ]) expect(edit(sql, { action: 'insert', values }).ok).toBe(false);
    });

    it('allows exact safe SQLite integers larger than INT32', () => {
        const sql = 'CREATE TABLE t(id INTEGER PRIMARY KEY, amount INTEGER) STRICT;';
        expect(replay(sql, edit(sql, { action: 'insert', values: { amount: cell('9007199254740991') } }))[0].amount).toBe(Number.MAX_SAFE_INTEGER);
    });

    it('uses SQL comparison semantics when deciding whether a keyless predicate is unique', () => {
        const sql = "CREATE TABLE t(name VARCHAR(20)) ENGINE=InnoDB; INSERT INTO t VALUES('Ada'),('ADA');";
        expect(edit(sql, { action: 'delete', row: row(sql) }).ok).toBe(false);
    });

    it('keeps structured and binary fields outside scalar editing', () => {
        const sql = 'CREATE TABLE t(id SERIAL PRIMARY KEY, value BYTEA);';
        expect(edit(sql, { action: 'insert', values: { value: cell('binary') } })).toMatchObject({ ok: false, message: expect.stringMatching(/structured or binary/) });
    });

    it('can edit an ordinary cell in a table with an omitted binary field', () => {
        const sql = "CREATE TABLE t(id INTEGER PRIMARY KEY, value BLOB, name TEXT) STRICT; INSERT INTO t(id,name) VALUES(1,'Ada');";
        const result = edit(sql, { action: 'update', row: row(sql), columnName: 'name', value: cell('Grace') });
        expect(replay(sql, result)[0].name).toBe('Grace');
    });

    it('validates unique, foreign-key, NOT NULL and CHECK failures before emitting SQL', () => {
        const sql = "CREATE TABLE p(id INT PRIMARY KEY); INSERT INTO p VALUES(1); CREATE TABLE t(id INT PRIMARY KEY, pid INT REFERENCES p(id), name TEXT NOT NULL, score INT CHECK(score>0)); INSERT INTO t VALUES(1,1,'Ada',1);";
        for (const [columnName, value] of [['id', cell('1')], ['pid', cell('9')], ['name', nil], ['score', cell('0')]]) {
            const result = edit(sql, { action: 'insert', values: { id: cell('2'), pid: cell('1'), name: cell('Grace'), score: cell('1'), [columnName]: value } });
            expect(result.ok, columnName).toBe(false); expect(result).not.toHaveProperty('sql');
        }
        expect(edit(sql, { action: 'update', row: row(sql), columnName: 'pid', value: cell('9') }).ok).toBe(false);
        expect(prepareDataGridEdit({ sql, tableName: 'p', action: 'delete', row: row(sql, 'p') }).ok).toBe(false);
    });

    it('imports all rows atomically and rejects a later invalid row without returning partial SQL', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, label TEXT NOT NULL);';
        const rows = [{ id: cell('1'), label: cell('Ada') }, { id: cell('2'), label: cell('Grace') }];
        const valid = edit(sql, { action: 'import', rows });
        expect(valid.rowCount).toBe(2); expect(replay(sql, valid)).toHaveLength(2);
        const invalid = edit(sql, { action: 'import', rows: [...rows, { id: cell('2'), label: cell('duplicate') }] });
        expect(invalid.ok).toBe(false); expect(invalid).not.toHaveProperty('sql');
        expect(data(sql).tables.get('t').rows).toEqual([]);
        expect(edit(sql, { action: 'import', rows: [] }).ok).toBe(false);
        expect(edit(sql, { action: 'import', rows: Array.from({ length: 1001 }, () => ({})) }).ok).toBe(false);
    });

    it('keeps generated columns read-only for edits and explicit insert values', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, amount INT, total INT GENERATED ALWAYS AS (amount*2) STORED); INSERT INTO t(id,amount) VALUES(1,3);';
        expect(edit(sql, { action: 'update', row: row(sql), columnName: 'total', value: cell('99') })).toMatchObject({ ok: false, message: expect.stringMatching(/generated columns/) });
        expect(edit(sql, { action: 'insert', values: { id: cell('2'), amount: cell('2'), total: cell('4') } }).ok).toBe(false);
        expect(replay(sql, edit(sql, { action: 'update', row: row(sql), columnName: 'amount', value: cell('4') }))[0].total).toBe(8);
    });

    it('does not emit native identity overrides from permissive import materialization', () => {
        for (const sql of [
            'CREATE TABLE t(id INT IDENTITY PRIMARY KEY, name NVARCHAR(20));',
            'CREATE TABLE t(id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name TEXT);',
        ]) {
            expect(edit(sql, { action: 'insert', values: { id: cell('4'), name: cell('Ada') } })).toMatchObject({ ok: false, message: expect.stringMatching(/identity values/) });
            const result = edit(sql, { action: 'insert', values: { id: defaultCell, name: cell('Ada') } });
            expect(replay(sql, result)[0].id).toBe(1);
        }
    });

    it('applies explicit update Default for PostgreSQL and native SQLite syntax', () => {
        for (const sql of ["CREATE TABLE t(id SERIAL PRIMARY KEY, name TEXT DEFAULT 'new'); INSERT INTO t(name) VALUES('old');", "CREATE TABLE t(id INTEGER PRIMARY KEY, name TEXT DEFAULT 'new') STRICT; INSERT INTO t(name) VALUES('old');"]) {
            expect(replay(sql, edit(sql, { action: 'update', row: row(sql), columnName: 'name', value: defaultCell }))[0].name).toBe('new');
        }
    });

    it('rejects views, ambiguous schemas, changed namespace context and existing SQL errors', () => {
        const viewSql = 'CREATE TABLE base(id INT); INSERT INTO base VALUES(1); CREATE VIEW t AS SELECT * FROM base;';
        expect(edit(viewSql, { action: 'insert', values: { id: cell('2') } })).toMatchObject({ ok: false, message: expect.stringMatching(/Views are read-only/) });
        const collision = 'CREATE TABLE a.t(id INT); CREATE TABLE b.t(id INT);';
        expect(edit(collision, { action: 'insert', values: { id: cell('2') } })).toMatchObject({ ok: false, message: expect.stringMatching(/Multiple tables/) });
        expect(edit('CREATE TABLE t(id SERIAL); SET search_path TO other;', { action: 'insert', values: { id: cell('2') } }).ok).toBe(false);
        expect(edit('CREATE TABLE t(id INT PRIMARY KEY); INSERT INTO t VALUES(1),(1);', { action: 'insert', values: { id: cell('2') } }).ok).toBe(false);
    });

    it('does not rely on a nondeterministic UUID key or edit duplicate stable tuples', () => {
        const sql = "CREATE TABLE t(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT); INSERT INTO t(name) VALUES('same'),('same');";
        expect(edit(sql, { action: 'update', row: row(sql), columnName: 'name', value: cell('changed') })).toMatchObject({ ok: false, message: expect.stringMatching(/identified safely/) });
        const unique = "CREATE TABLE t(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT UNIQUE); INSERT INTO t(name) VALUES('Ada');";
        const result = edit(unique, { action: 'update', row: row(unique), columnName: 'name', value: cell('Grace') });
        expect(result.sql).toContain('WHERE "name" = \'Ada\'');
        expect(replay(unique, result)[0].name).toBe('Grace');
    });

    it('rejects stale rows instead of emitting a zero-row update', () => {
        const sql = "CREATE TABLE t(id INT PRIMARY KEY, name TEXT); INSERT INTO t VALUES(1,'Ada');";
        expect(edit(sql, { action: 'delete', row: { id: 9, name: 'Missing' } })).toMatchObject({ ok: false, message: expect.stringMatching(/identified safely/) });
        expect(edit(sql, { action: 'delete', row: { id: 1 } }).ok).toBe(false);
    });

    it('handles identifier names inherited by ordinary JavaScript objects safely', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, "constructor" TEXT, "toString" TEXT);';
        const values = Object.fromEntries([['id', cell('1')], ['toString', cell('safe')], ['constructor', cell('also safe')]]);
        const result = edit(sql, { action: 'insert', values });
        expect(result.ok, result.message).toBe(true);
        expect(result.sql).toContain('"toString"');
        expect(result.sql).toContain("'also safe'");
        const unsupported = 'CREATE TABLE t(id INT PRIMARY KEY, "__proto__" TEXT);';
        expect(edit(unsupported, { action: 'insert', values: Object.fromEntries([['id', cell('1')], ['__proto__', cell('safe')]]) }).ok).toBe(false);
    });

    it('safely appends after SQL without a final semicolon and a trailing line comment', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, name TEXT) -- definition';
        expect(replay(sql, edit(sql, { action: 'insert', values: { id: cell('1'), name: cell('Ada') } }))).toEqual([{ id: 1, name: 'Ada' }]);
    });

    it('rejects pending deferred foreign-key errors without closing source transactions', () => {
        const sql = 'CREATE TABLE p(id SERIAL PRIMARY KEY); CREATE TABLE t(id INT PRIMARY KEY, pid INT REFERENCES p(id) DEFERRABLE INITIALLY DEFERRED); BEGIN;';
        expect(edit(sql, { action: 'insert', values: { id: cell('1'), pid: cell('99') } }).ok).toBe(false);
    });
});
