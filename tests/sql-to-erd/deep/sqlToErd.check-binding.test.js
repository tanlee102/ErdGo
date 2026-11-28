/** CHECK badges bind expression columns, not similarly named literals/functions/types. */
import { describe, expect, it } from 'vitest';
import { sqlToErdSchema } from '@/lib/erdJsonSchema.js';

it.each(['sqlite', 'postgres'])('does not bind SQL constant names as CHECK column references in %s', dialect => {
    const schema = sqlToErdSchema(`CREATE TABLE constants("null" TEXT,"current_date" TEXT,value TEXT,
        CHECK(NULL IS NULL AND CURRENT_DATE IS NOT NULL AND value<>'null'));`, { dialect });
    expect(schema._parseErrors).toEqual([]);
    const columns = schema.tables[0].columns;
    expect(columns.find(column => column.name === 'null').extras).toEqual([]);
    expect(columns.find(column => column.name === 'current_date').extras).toEqual([]);
    expect(columns.find(column => column.name === 'value').extras).toContainEqual(expect.stringContaining('CHECK'));
});

const columns = schema => Object.fromEntries(schema.tables[0].columns.map(column => [column.name, column]));

describe('SQL-to-ERD CHECK reference binding', () => {
    it('ignores string contents, function names, CAST types and collation names', () => {
        const schema = sqlToErdSchema(`
            CREATE TABLE checked (
                value TEXT, literal TEXT, length INTEGER, TEXT TEXT, nocase TEXT,
                CHECK (length(value) > 0 AND value <> 'literal' AND CAST(value AS TEXT) <> '' AND value COLLATE nocase <> 'length')
            );
        `, { dialect: 'sqlite' });
        const byName = columns(schema);
        expect(schema._parseErrors).toEqual([]);
        expect(byName.value.extras).toHaveLength(1);
        for (const name of ['literal', 'length', 'TEXT', 'nocase']) expect(byName[name].extras, name).toEqual([]);
    });

    it.each([
        ['postgres', '"full  name+"'],
        ['mysql', '`full  name+`'],
        ['mssql', '[full  name+]'],
        ['sqlite', '"full  name+"'],
    ])('binds a complete %s quoted identifier without changing its spacing or operators', (dialect, name) => {
        const schema = sqlToErdSchema(`CREATE TABLE checked (${name} TEXT, other TEXT, CHECK (length(${name}) > 0));`, { dialect });
        expect(schema._parseErrors).toEqual([]);
        expect(schema.tables[0].columns[0].extras).toEqual([`CHECK (length(${name}) > 0)`]);
        expect(schema.tables[0].columns[1].extras).toEqual([]);
    });

    it('uses exact PostgreSQL quoted identity and folds unquoted references separately', () => {
        const schema = sqlToErdSchema(`
            CREATE TABLE checked ("Code" TEXT, code TEXT, CHECK ("Code" <> 'code'), CHECK (code <> 'Code'));
        `, { dialect: 'postgres' });
        const byName = columns(schema);
        expect(byName.Code.extras).toEqual([`CHECK ("Code" <> 'code')`]);
        expect(byName.code.extras).toEqual(["CHECK (code <> 'Code')"]);
    });

    it('does not confuse qualified/multiword PostgreSQL casts or EXTRACT fields with columns', () => {
        const schema = sqlToErdSchema(`
            CREATE TABLE checked (
                value TEXT, stamp TIMESTAMP, "interval" INTEGER, "custom" TEXT, "TIME" TEXT, year INTEGER,
                CHECK (value::app.custom <> '' AND stamp::TIMESTAMP WITH TIME ZONE IS NOT NULL AND EXTRACT(year FROM stamp) > 2000)
            );
        `, { dialect: 'postgres' });
        const byName = columns(schema);
        expect(byName.value.extras).toHaveLength(1);
        expect(byName.stamp.extras).toHaveLength(1);
        for (const name of ['interval', 'custom', 'TIME', 'year']) expect(byName[name].extras, name).toEqual([]);
    });

    it('binds ALTER-added checks without mistaking an actual column for a same-named function', () => {
        const schema = sqlToErdSchema(`
            CREATE TABLE checked (value TEXT, length INTEGER, "target" TEXT);
            ALTER TABLE checked ADD CONSTRAINT value_nonempty CHECK (length(value) > 0 AND "target" <> 'length');
            ALTER TABLE checked ADD CONSTRAINT positive_length CHECK (length > 0);
        `, { dialect: 'postgres' });
        const byName = columns(schema);
        expect(byName.value.extras).toHaveLength(1);
        expect(byName.target.extras).toHaveLength(1);
        expect(byName.length.extras).toEqual(['positive_length: CHECK (length > 0)']);
    });

    it('keeps escaped quoted identifiers and formatter-like names intact', () => {
        const schema = sqlToErdSchema(`
            CREATE TABLE checked ("a""b" TEXT, __SQL_LITERAL_0__ TEXT,
                CHECK ("a""b" <> '__SQL_LITERAL_0__' AND __SQL_LITERAL_0__ <> 'a"b'));
        `, { dialect: 'sqlite' });
        const byName = columns(schema);
        expect(byName['a"b'].extras).toEqual([`CHECK ("a""b" <> '__SQL_LITERAL_0__' AND __SQL_LITERAL_0__ <> 'a"b')`]);
        expect(byName.__SQL_LITERAL_0__.extras).toEqual(byName['a"b'].extras);
    });

    it('retains valid tables and useful partial CHECK metadata during recovery', () => {
        const schema = sqlToErdSchema(`
            CREATE TABLE unfinished (value INTEGER, CHECK (value > 0
            CREATE TABLE healthy (id INTEGER PRIMARY KEY);
        `, { dialect: 'sqlite' });
        expect(schema._parseErrors.length).toBeGreaterThan(0);
        expect(schema.tables.find(table => table.name === 'healthy')?.columns[0]).toMatchObject({ name: 'id', pk: true });
    });
});
