/** Native type identities retain legacy fixture inference without substring guesses. */
import { describe, expect, it } from 'vitest';
import { generateSampleData, inspectSampleSchema } from '@/features/data-view/lib/sampleData';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

const types = [
    ['pg_catalog.uuid', 'uuid'], ['pg_catalog.bool', 'boolean'],
    ['pg_catalog.json', 'json'], ['pg_catalog.jsonb', 'json'],
    ['pg_catalog.int2', 'integer'], ['pg_catalog.int4', 'integer'], ['pg_catalog.int8', 'integer'],
    ['pg_catalog.numeric(8,2)', 'decimal'], ['pg_catalog.float4', 'decimal'],
    ['pg_catalog.float8', 'decimal'], ['pg_catalog.money', 'decimal'],
    ['FLOAT4', 'decimal'], ['FLOAT8', 'decimal'],
    ['"pg_catalog"."uuid"', 'uuid'], ['PG_CATALOG.JSONB', 'json'],
    ['pg_catalog /* outer /* nested */ end */ . /* type */ "int4"', 'integer'],
    ['"pg_catalog" -- namespace\n . "numeric"(8,2)', 'decimal'],
];

describe.each(['postgres', 'auto'])('native sample type compatibility in %s', dialect => {
    it.each(types)('inspects, generates and replays %s as %s', (type, generator) => {
        const sql = `CREATE TABLE fixtures(value ${type} NOT NULL);`;
        const model = dialect === 'auto' ? inspectSampleSchema(sql) : inspectSampleSchema(sql, dialect);
        expect(model.errors).toEqual([]);
        expect(model.tables[0].columns[0].suggested).toBe(generator);
        const generated = generateSampleData({ sql, ...(dialect === 'auto' ? {} : { dialect }), tables: { fixtures: { enabled: true, count: 3, columns: {} } } });
        const replay = createSqlExecutor({ dialect: model.dialect }).execute(`${sql}\n${generated.sql}`);
        expect(replay.log.filter(entry => entry.type === 'error')).toEqual([]);
        const rows = replay.tables.get('fixtures').rows;
        expect(rows).toHaveLength(3);
        expect(rows).toEqual(generated.previews[0].rows);
        for (const { value } of rows) {
            if (generator === 'uuid') expect(value).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
            else if (generator === 'boolean') expect(['true', 'false', '1', '0']).toContain(String(value));
            else if (generator === 'json') expect(() => JSON.parse(value)).not.toThrow();
            else if (generator === 'integer') expect(Number.isSafeInteger(Number(value))).toBe(true);
            else expect(Number.isFinite(Number(value))).toBe(true);
        }
    });

    it.each([
        'custom.uuid', 'custom.bool', 'pg_catalog.uuid_custom', 'pg_catalog."UUID"',
        '"PG_CATALOG".jsonb', '"pg_catalog.jsonb"', 'pg_catalog."int4""custom"',
        'pg_catalog.date', 'pg_catalog.time', 'pg_catalog.timetz', 'pg_catalog.inet',
        'pg_catalog.cidr', 'pg_catalog.interval', 'pg_catalog.point',
    ])('keeps %s outside this native compatibility mapping', type => {
        const model = inspectSampleSchema(`CREATE TABLE fixtures(value ${type});`, dialect);
        expect(model.errors).toEqual([]);
        expect(model.tables[0].columns[0].suggested).toBe('sentence');
    });

    it.each([
        ['pg_catalog.uuid[]', 'uuid'], ['pg_catalog.jsonb[]', 'json'],
        ['pg_catalog.int4[]', 'integer'], ['pg_catalog.timestamp[]', 'datetime'],
    ])('retains the legacy scalar-family suggestion for %s without adding array execution', (type, generator) => {
        const sql = `CREATE TABLE fixtures(value ${type});`;
        const model = inspectSampleSchema(sql, dialect);
        expect(model.errors).toEqual([]);
        expect(model.tables[0].columns[0].suggested).toBe(generator);
    });
});
