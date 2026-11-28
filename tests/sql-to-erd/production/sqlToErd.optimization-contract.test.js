/** Pre-refactor fingerprints include details intentionally omitted by JSON goldens. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sqlToErdSchema } from '@/lib/erdJsonSchema';
import { parseAST } from '@/lib/parse-ast/parseAst';
import { ownPropertyFingerprint } from '../../utils/ownPropertyGraph';

// Captured from the unmodified implementation before optimization. Changes
// require an intentional public-contract review, never automatic regeneration.
const BASELINES = [
    ['sql/postgres_inventory.sql', '664ac4ce1ccbb731c6aa2394351d090658146b1f728ffa1971ffdb777f1bd6d8', '69488cca1aaf1a8a828a453763459c6e73a2ba3b117004d07d8931d14a53a037'],
    ['sql/mysql_workspace.sql', '243527a726b865a5751a7ec2b5dd9caecb42b9976c68f2dbe03999ce524cab0d', '00912a23a41f5f0e103dea111ba1a2ed244ec44b768546aad925853b5dbc726a'],
    ['sql/mssql_banking.sql', '9210b916e3c4d18869756cb56e54e3fc0d8b36b490dfa2a1d57d5b986f82d293', '1b41a4b7fc54a127ff03530fcdedbfa9039166b4441df7327fb8238c5dfc071c'],
    ['sql/sqlite_mobile_sync.sql', 'baca1fd2f03426e6d6cff9ad238614c10c89abec2c2377f5fbb1d646ea1774d2', '6a8bf902f386dc029fb616ce7e4a50386cd76b081f63d5a0fe64f485cc56e31e'],
    ['sql/semantic_hardening.sql', 'de3ad252fa2a5118790b419dcdcea6ac494d1c4531c0f48af68867dd8fb21943', 'd83a8890cabda7216b604d735940c8fd6adfd3e1c03ce6869cef86362cded81d'],
    ['sql/partial_unique_semantics.sql', '88c3e65de4904bc9c2ba37c319b45b87656547fd3a5cc7952c6394f73e931bcd', '60bd1a1a510bdabb70d80ee46324efeab132032c64f917595d1c2b4ea06cae03'],
    ['broken-sql/bad_fk_target_column.sql', '3dd46c5fe2324bcd4e19f22657f6fc760cb3e15066b4c45d4da6f319d8f6e9ed', '1a922a365c6cc9b319f251a710d759a4e1d696d2d651ed49d57ca5cadda1db51'],
    ['broken-sql/mixed_dialect_partial_recovery.sql', 'cfa0fa5eeac7a20dac9ba467f7c7a6990756d757057f9eeaa31cbfc61ae1aae6', '3e41049001c5124b00d9aea3d0f91d64da02f114baa0323cd52053392627e978'],
    ['broken-sql/unclosed_create_table.sql', '0818af03964118b6fcd2204adcc01b099968e67dccf2ea02f3d4615f6e77186a', '58fe99bea95b7cb8325b944aac0e07e05971e0067fc92331f33b1bad3df27d54'],
];

describe('SQL processing optimization compatibility', () => {
    it('makes the fingerprint sensitive to hidden state, order and shared-reference changes', () => {
        const shared = { value: 1 };
        expect(ownPropertyFingerprint({ a: shared, b: shared })).not.toBe(ownPropertyFingerprint({ a: { value: 1 }, b: { value: 1 } }));
        expect(ownPropertyFingerprint({ a: 1, b: 2 })).not.toBe(ownPropertyFingerprint({ b: 2, a: 1 }));
        const visible = { a: 1 }, hidden = { a: 1 };
        Object.defineProperty(hidden, 'sourcePosition', { value: { line: 2 }, enumerable: false });
        expect(ownPropertyFingerprint(visible)).not.toBe(ownPropertyFingerprint(hidden));
        expect(ownPropertyFingerprint({ a: undefined })).not.toBe(ownPropertyFingerprint({}));
    });
    it.each(BASELINES)('retains all own properties, diagnostics, order and aliasing for %s', (file, erdHash, astHash) => {
        const sql = readFileSync(new URL(`../../fixtures/sql-to-erd/${file}`, import.meta.url), 'utf8');
        expect(ownPropertyFingerprint(sqlToErdSchema(sql))).toBe(erdHash);
        expect(ownPropertyFingerprint(parseAST(sql))).toBe(astHash);
    });

    it('never shares mutable results or private indexes between calls and dialects', () => {
        const sql = 'CREATE TABLE parent(id INT PRIMARY KEY); CREATE TABLE child(id INT PRIMARY KEY, parent_id INT REFERENCES parent(id));';
        const expected = ownPropertyFingerprint(sqlToErdSchema(sql, 'postgres'));
        const changed = sqlToErdSchema(sql, 'postgres');
        changed.tables[0].nameParts[0].value = 'changed';
        changed.tables[0].columns[0].constraints.push('changed');
        changed.relations[0].from.table = 'changed';
        changed._parseErrors.push({ message: 'changed' });
        sqlToErdSchema('CREATE TABLE parent(id TEXT);', 'sqlite');
        expect(ownPropertyFingerprint(sqlToErdSchema(sql, 'postgres'))).toBe(expected);
    });

    it('keeps relationship tuple boundaries distinct and first declaration metadata unchanged', () => {
        const sql = `CREATE TABLE p(id INT PRIMARY KEY);
CREATE TABLE "a:b" (id INT PRIMARY KEY, c INT, CONSTRAINT first_fk FOREIGN KEY(c) REFERENCES p(id) ON DELETE CASCADE, CONSTRAINT repeated_fk FOREIGN KEY(c) REFERENCES p(id) ON DELETE SET NULL);
CREATE TABLE a(id INT PRIMARY KEY, "b:c" INT REFERENCES p(id));`;
        const schema = sqlToErdSchema(sql, 'postgres');
        expect(schema.relations.map(edge => [edge.from.table, edge.from.column, edge.to.table, edge.to.column])).toEqual([['a:b', 'c', 'p', 'id'], ['a', 'b:c', 'p', 'id']]);
        expect(schema.relations[0]).toMatchObject({ fkName: 'first_fk', actions: { onDelete: 'CASCADE' } });
    });

    it('resolves a large forward chain in source order without losing FK positions', () => {
        const sql = Array.from({ length: 600 }, (_, i) => `CREATE TABLE t_${i}(id INT PRIMARY KEY${i < 599 ? `, next_id INT REFERENCES t_${i + 1}(id)` : ''});`).join('\n');
        const schema = sqlToErdSchema(sql, 'sqlite');
        expect(schema._parseErrors).toEqual([]);
        expect(schema.tables).toHaveLength(600);
        expect(schema.relations).toHaveLength(599);
        schema.relations.forEach((edge, i) => expect(edge).toMatchObject({ from: { table: `t_${i}`, column: 'next_id' }, to: { table: `t_${i + 1}`, column: 'id' }, position: { line: i + 1 } }));
    });
});
