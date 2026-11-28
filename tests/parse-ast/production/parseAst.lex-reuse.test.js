/** Auto detection must share default lexical work without changing dialect evidence. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tokenize } from '@/lib/parse-ast/tokenize';
import { parseAST } from '@/lib/parse-ast/parseAst';
import { detectSqlDialectProfile } from '@/lib/sqlDialectProfiles';

vi.mock('@/lib/parse-ast/tokenize', async original => {
    const actual = await original();
    return { ...actual, tokenize: vi.fn(actual.tokenize) };
});

beforeEach(() => { vi.mocked(tokenize).mockClear(); });
describe('parser lexical reuse', () => {
    it.each([
        ['CREATE TABLE t(id SERIAL PRIMARY KEY);', 'postgres'],
        ['CREATE TABLE t(id INT AUTO_INCREMENT PRIMARY KEY) ENGINE=InnoDB;', 'mysql'],
        ['CREATE TABLE t(id INT IDENTITY(1,1) PRIMARY KEY);', 'mssql'],
        ['PRAGMA foreign_keys=ON; CREATE TABLE t(id INTEGER PRIMARY KEY) STRICT;', 'sqlite'],
        ["CREATE TABLE t(\"SERIAL\" TEXT DEFAULT 'AUTO_INCREMENT');", 'auto'],
        ['CREATE TABLE t(id SERIAL); CREATE TABLE u(id INT AUTO_INCREMENT);', 'auto'],
    ])('lexes %s once and keeps detected %s', (sql, dialect) => {
        const expected = detectSqlDialectProfile(sql);
        vi.mocked(tokenize).mockClear();
        const result = parseAST(sql);
        expect(tokenize).toHaveBeenCalledOnce();
        expect(result.ast.dialectProfile.id).toBe(dialect);
        expect(result.ast.dialectProfile).toEqual(expected.profile);
    });

    it('keeps malformed lexical input neutral and diagnostics positioned in the original buffer', () => {
        const sql = "\n\nCREATE TABLE t(id SERIAL, name TEXT DEFAULT 'unfinished";
        const expected = detectSqlDialectProfile(sql);
        vi.mocked(tokenize).mockClear();
        const result = parseAST(sql);
        expect(tokenize).toHaveBeenCalledOnce();
        expect(result.ast.dialectProfile).toEqual(expected.profile);
        expect(result.ast.dialectProfile.id).toBe('auto');
        expect(result.errors.some(error => error.position?.line === 3 || error.start?.line === 3)).toBe(true);
    });

    it.each(['postgres', 'mysql', 'mssql', 'sqlite'])('retains explicit %s and ignores unrelated extra detector arguments', dialect => {
        expect(parseAST('CREATE TABLE t(id INT);', { dialect }).ast.dialectProfile.id).toBe(dialect);
        expect(tokenize).toHaveBeenCalledOnce();
        expect(detectSqlDialectProfile('CREATE TABLE t(id INT);', { tokens: [] })).toEqual(detectSqlDialectProfile('CREATE TABLE t(id INT);'));
    });
});
