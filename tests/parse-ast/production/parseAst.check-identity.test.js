/** CHECK notation keeps identifier identity without tightening partial parsing. */
import { describe, expect, it } from 'vitest';
import { parseAST } from '@/lib/parse-ast/parseAst.js';

describe('CHECK expression identity', () => {
    it.each([
        ['postgres', '"full  name+"'],
        ['mysql', '`full  name+`'],
        ['mssql', '[full  name+]'],
        ['sqlite', '"full  name+"'],
    ])('retains %s quoted identifiers in inline, table and ALTER CHECK text', (dialect, name) => {
        const { ast, errors } = parseAST(`
            CREATE TABLE checked (${name} TEXT CHECK (${name} <> 'inline'), CHECK (length(${name}) > 0));
            ALTER TABLE checked ADD CONSTRAINT nonempty CHECK (${name} <> 'alter');
        `, { dialect });
        expect(errors).toEqual([]);
        expect(ast.tables[0].columns[0].check).toBe(`${name} <> 'inline'`);
        expect(ast.tables[0].constraints[0].expression).toBe(`length(${name}) > 0`);
        expect(ast.alters[0].expression).toContain(`${name} <> 'alter'`);
    });

    it('never mistakes source identifiers or literal text for formatter placeholders', () => {
        const { ast, errors } = parseAST(`
            CREATE TABLE protected_names (
                __SQL_LITERAL_0__ TEXT CHECK (__SQL_LITERAL_0__ <> 'first'),
                __SQL_LITERAL__0__ TEXT CHECK (__SQL_LITERAL__0__ <> '__SQL_LITERAL_0__')
            );
        `, { dialect: 'sqlite' });
        expect(errors).toEqual([]);
        expect(ast.tables[0].columns.map(column => column.check)).toEqual([
            "__SQL_LITERAL_0__ <> 'first'",
            "__SQL_LITERAL__0__ <> '__SQL_LITERAL_0__'",
        ]);
    });

    it('retains healthy tables after an unfinished CHECK instead of rejecting the document', () => {
        const { ast, errors } = parseAST(`
            CREATE TABLE unfinished (value INTEGER, CHECK (value > 0
            CREATE TABLE healthy (id INTEGER PRIMARY KEY);
        `, { dialect: 'sqlite' });
        expect(errors.length).toBeGreaterThan(0);
        expect(ast.tables.some(table => table.name === 'healthy' && table.columns[0].name === 'id')).toBe(true);
    });

    it.each([
        ['DEFERRABLE', true],
        ['NOT DEFERRABLE', false],
    ])('retains explicit %s independently of INITIALLY metadata', (clause, deferrable) => {
        const { ast, errors } = parseAST(`
            CREATE TABLE parent(id INTEGER PRIMARY KEY);
            CREATE TABLE child(parent_id INTEGER REFERENCES parent(id) ${clause} INITIALLY DEFERRED);
        `, { dialect: 'sqlite' });
        expect(errors).toEqual([]);
        expect(ast.tables[1].columns[0].references).toMatchObject({ deferrable, initially: 'DEFERRED' });
    });
});
