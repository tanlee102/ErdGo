/** Expression metadata must preserve operator tokens, not silently rewrite SQL. */
import { describe, expect, it } from 'vitest';
import { parseAST } from '@/lib/parse-ast/parseAst.js';
import { sqlToErdSchema } from '@/lib/erdJsonSchema.js';

const expressions = [
    ['sqlite', "value != 'excluded'"],
    ['sqlite', 'value << 2 > 0'],
    ['sqlite', 'value >> 2 >= 0'],
    ['sqlite', "payload -> 'name' IS NOT NULL"],
    ['sqlite', "payload ->> 'name' <> ''"],
    ['postgres', "payload #> '{name}' IS NOT NULL"],
    ['postgres', "payload #>> '{name}' <> ''"],
    ['postgres', "payload @> '{}'"],
    ['postgres', "payload <@ '{}'"],
    ['postgres', "payload ?| names"],
    ['postgres', "payload ?& names"],
    ['postgres', 'value && other'],
    ['postgres', "value ~* '^allowed'"],
    ['postgres', "value !~ '^excluded'"],
    ['postgres', "value !~* '^excluded'"],
    ['mysql', 'value <=> other'],
];

describe('atomic operators in reconstructed expressions', () => {
    it.each(expressions)('preserves %s CHECK expression %s inline, at table level and in ALTER', (dialect, expression) => {
        const { ast, errors } = parseAST(`
            CREATE TABLE checked (value TEXT CHECK (${expression}), payload JSON, names TEXT, other TEXT,
                CHECK (${expression}));
            ALTER TABLE checked ADD CONSTRAINT same_rule CHECK (${expression});
        `, { dialect });
        expect(errors).toEqual([]);
        expect(ast.tables[0].columns[0].check).toBe(expression);
        expect(ast.tables[0].constraints[0].expression).toBe(expression);
        expect(ast.alters[0].expression).toBe(expression);
    });

    it.each(['auto', 'sqlite', 'postgres', 'mysql', 'mssql'])('retains operator-like quoted text and badges in %s', dialect => {
        const expression = `"a->>b" != '!= << ->> !~* __SQL_LITERAL_0__'`;
        const schema = sqlToErdSchema(`CREATE TABLE checked ("a->>b" TEXT, CHECK (${expression}));`, { dialect });
        expect(schema._parseErrors).toEqual([]);
        expect(schema.tables[0].columns[0].extras).toEqual([`CHECK (${expression})`]);
    });

    it('keeps defaults and generated-expression operators intact with their existing formatting', () => {
        const { ast, errors } = parseAST(`CREATE TABLE computed (
            value INTEGER,
            distinct_value INTEGER DEFAULT (1 != 2),
            shifted INTEGER GENERATED ALWAYS AS (value << 2) STORED
        );`, { dialect: 'sqlite' });
        expect(errors).toEqual([]);
        expect(ast.tables[0].columns[1].default).toContain('1 != 2');
        expect(ast.tables[0].columns[2].generated).toContain('value << 2');
    });

    it.each([
        '$$a||b$$',
        '$tag$a||b != c ->> d #>> e$tag$',
        '$body$first\r\n  second\n\tthird || fourth$body$',
        '$quoted$single \' and "double" and \\ backslash || text$quoted$',
        '$outer$different $inner$tag$inner$ and $$pair$$ || text$outer$',
        '$marker$__SQL_LITERAL_0__ || __SQL_LITERAL__0__$marker$',
    ])('preserves dollar-quoted literal %s across reconstructed expressions', literal => {
        const expression = `payload <> ${literal}`;
        const { ast, errors } = parseAST(`CREATE TABLE checked (
            payload TEXT CHECK (${expression}),
            initial TEXT DEFAULT ${literal},
            computed TEXT GENERATED ALWAYS AS (${literal}) STORED,
            CHECK (${expression}));
            ALTER TABLE checked ADD CONSTRAINT same_rule CHECK (${expression});`, { dialect: 'postgres' });
        expect(errors).toEqual([]);
        expect(ast.tables[0].columns[0].check).toBe(expression);
        expect(ast.tables[0].columns[1].default).toBe(literal);
        expect(ast.tables[0].columns[2].generated).toBe(`GENERATED ALWAYS AS (${literal}) STORED`);
        expect(ast.tables[0].constraints[0].expression).toBe(expression);
        expect(ast.alters[0].expression).toBe(expression);
        const schema = sqlToErdSchema(`CREATE TABLE checked(payload TEXT CHECK (${expression}));`, { dialect: 'postgres' });
        expect(schema._parseErrors).toEqual([]);
        expect(schema.tables[0].columns[0].extras).toContain(`CHECK (${expression})`);
    });

    it('keeps dollar-like quoted values and incomplete-dollar recovery permissive', () => {
        const source = `CREATE TABLE checked(payload TEXT DEFAULT '$tag$a||b$tag$');`;
        const complete = parseAST(source, { dialect: 'postgres' });
        expect(complete.errors).toEqual([]);
        expect(complete.ast.tables[0].columns[0].default).toBe("'$tag$a||b$tag$'");
        const unfinished = parseAST('CREATE TABLE partial(payload TEXT DEFAULT $tag$a||b);', { dialect: 'postgres' });
        expect(unfinished.errors.some(error => error.kind === 'unclosed_dollar_quote')).toBe(true);
        expect(unfinished.ast.tables[0].columns[0].default).toContain('$tag$a || b');
    });
});
