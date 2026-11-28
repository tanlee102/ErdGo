/** Diagnostic guidance is local, specific and separate from the SQL engine contract. */
import { describe, expect, it } from 'vitest';
import { getSqlDiagnosticHelp } from '@/lib/sqlDiagnosticHelp';

describe('SQL diagnostic next steps', () => {
    it('explains an undeclared type without claiming it is always invalid SQL', () => {
        const diagnostic = { message: "Column 'note' missing data type", severity: 'error' };
        expect(getSqlDiagnosticHelp(diagnostic)).toContain('SQLite also allows columns without a declared type.');
        expect(diagnostic).toEqual({ message: "Column 'note' missing data type", severity: 'error' });
    });

    it.each([
        [{ kind: 'unclosed_string', message: 'Unclosed single-quoted string' }, 'two single quotes'],
        [{ kind: 'unclosed_block_comment', message: 'Unclosed block comment' }, '*/'],
        [{ message: "Unclosed parenthesis in table 'draft'." }, 'Readable definitions'],
        [{ message: 'Unexpected double comma' }, 'one comma'],
        [{ kind: 'relation_dropped_unknown_table', message: 'Missing parent' }, 'active SQL tabs'],
        [{ kind: 'relation_dropped_unknown_column', message: 'Missing field' }, 'renamed by ALTER TABLE'],
        [{ kind: 'relation_dropped_non_unique_target', message: 'Not unique' }, 'complete PRIMARY KEY or UNIQUE'],
        [{ kind: 'relation_dropped_column_count_mismatch', message: 'Unequal counts' }, 'matching order'],
        [{ message: 'Column "id" is ambiguous. Qualify it with a table or alias.' }, 'table alias'],
        [{ message: 'Unknown table or alias "users".' }, 'FROM and JOIN'],
        [{ message: 'Unknown column "missing".' }, 'column spelling'],
        [{ message: 'IN subquery must return exactly one column, but returned 2.' }, 'just the column'],
        [{ type: 'error', message: 'INSERT INTO "users" row 2: NOT NULL column "name" got NULL' }, 'required column'],
        [{ type: 'error', message: 'INSERT INTO "users" row 2: duplicate composite PRIMARY KEY (a, b) = (1, 2)' }, 'combination'],
        [{ type: 'error', message: 'INSERT INTO "users" row 2: CHECK "positive" constraint failed (amount>0)' }, 'true or NULL'],
    ])('explains %j without modifying it', (diagnostic, expected) => {
        const original = structuredClone(diagnostic);
        expect(getSqlDiagnosticHelp(diagnostic)).toContain(expected);
        expect(diagnostic).toEqual(original);
    });

    it.each([null, undefined, false, 12, {}, { message: null }, { message: 'Unrecognized vendor extension' },
        { type: 'success', message: 'Unknown column "not-an-error".' }, { type: 'info', message: 'Unknown column "not-an-error".' }])('does not invent advice for %j', diagnostic => {
        expect(getSqlDiagnosticHelp(diagnostic)).toBeNull();
    });

    it('supports raw messages and special object-key-like kinds without treating them as help entries', () => {
        expect(getSqlDiagnosticHelp('Unknown column "constructor".')).toContain('column spelling');
        expect(getSqlDiagnosticHelp({ kind: 'constructor', message: 'Vendor-specific text' })).toBeNull();
        expect(getSqlDiagnosticHelp({ kind: '__proto__', message: 'Vendor-specific text' })).toBeNull();
    });
});
