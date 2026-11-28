/** Custom fixtures and grid values share the same lossless temporal scalar boundary. */
import { describe, expect, it } from 'vitest';
import { normalizeSampleValue } from '@/features/data-view/lib/sampleDataTypes';
import { generateSampleData, inspectSampleSchema } from '@/features/data-view/lib/sampleData';
import { prepareDataGridEdit } from '@/features/data-view/lib/dataGridEdits';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

describe('temporal input validation', () => {
    it.each(['TIMESTAMPTZ', 'TIMESTAMPTZ(6)'])('retains datetime inference for PostgreSQL %s', type => {
        const sql = `CREATE TABLE events(moment ${type} NOT NULL);`;
        const model = inspectSampleSchema(sql, 'postgres');
        expect(model.errors).toEqual([]);
        expect(model.tables[0].columns[0].suggested).toBe('datetime');
        const generated = generateSampleData({ sql, dialect: 'postgres', tables: { events: { enabled: true, count: 2, columns: {} } } });
        expect(generated.previews[0].rows).toHaveLength(2);
        for (const row of generated.previews[0].rows) expect(row.moment).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    });
    describe.each(['postgres', 'auto'])('qualified PostgreSQL timestamp inference in %s', dialect => {
        it.each([
            'pg_catalog.timestamp', 'pg_catalog.timestamp(6)', 'pg_catalog.timestamptz(6)',
            'PG_CATALOG.TIMESTAMPTZ', '"pg_catalog"."timestamp"', '"pg_catalog"."timestamptz"(6)',
            'pg_catalog.timestamp(6) WITHOUT TIME ZONE', '"pg_catalog".timestamp(6) WITH TIME ZONE',
        ])('generates and replays temporal values for %s', type => {
            const sql = `CREATE TABLE events(moment ${type} NOT NULL);`;
            // Omit the option entirely for the ordinary Auto workflow.
            const model = dialect === 'auto' ? inspectSampleSchema(sql) : inspectSampleSchema(sql, dialect);
            expect(model.errors).toEqual([]);
            expect(model.tables[0].columns[0].suggested).toBe('datetime');
            const generated = generateSampleData({ sql, ...(dialect === 'auto' ? {} : { dialect }), tables: { events: { enabled: true, count: 2, columns: {} } } });
            const replay = createSqlExecutor({ dialect: model.dialect }).execute(`${sql}\n${generated.sql}`);
            expect(replay.log.filter(entry => entry.type === 'error')).toEqual([]);
            const rows = replay.tables.get('events').rows;
            expect(rows).toHaveLength(2);
            expect(rows).toEqual(generated.previews[0].rows);
            for (const row of rows) expect(row.moment).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
        });
        it.each([
            'custom.timestamp', '"PG_CATALOG".timestamp', 'pg_catalog."TIMESTAMP"',
            '"pg_catalog.timestamp"', '"pg_catalog"."time""stamp"',
        ])('keeps unrelated or differently quoted type %s outside the builtin inference', type => {
            const model = inspectSampleSchema(`CREATE TABLE events(moment ${type} NOT NULL);`, dialect);
            expect(model.errors).toEqual([]);
            expect(model.tables[0].columns[0].suggested).toBe('sentence');
        });
    });
    it.each(['2025-01-02X12:34:56', '2025-01-02/12:34:56', '2025-01-02_12:34:56', '2025-01-02112:34:56'])('rejects a malformed timestamp separator in %s', value => {
        expect(() => normalizeSampleValue(value, { name: 'moment', type: 'TIMESTAMP' }, 'postgres')).toThrow(/date|time/i);
    });
    it.each(['2025-01-02 12:34:56', '2025-01-02T12:34:56.123456', '2025-01-02T12:34:56+07:00'])('preserves valid timestamp notation and precision in %s', value => {
        expect(normalizeSampleValue(value, { name: 'moment', type: 'TIMESTAMP' }, 'postgres')).toBe(value);
    });
    it.each([
        ['postgres', 'TIMESTAMP', '2025-01-02 12:34:56+99:99'],
        ['postgres', 'TIMESTAMP WITH TIME ZONE', '2025-01-02 12:34:56+16:00'],
        ['postgres', 'TIME WITH TIME ZONE', '12:34:56-00:60'],
        ['mssql', 'DATETIMEOFFSET', '2025-01-02 12:34:56+14:01'],
        ['mssql', 'DATETIMEOFFSET(7)', '2025-01-02 12:34:56-15:00'],
    ])('rejects invalid %s %s offsets in %s', (dialect, type, value) => {
        expect(() => normalizeSampleValue(value, { name: 'moment', type }, dialect)).toThrow(/offset/i);
    });
    it.each([
        ['postgres', 'TIMESTAMP WITH TIME ZONE', '2025-01-02 12:34:56.123456+15:59'],
        ['postgres', 'TIME WITH TIME ZONE', '12:34:56-15:59'],
        ['mssql', 'DATETIMEOFFSET(7)', '2025-01-02 12:34:56.1234567+14:00'],
        ['mssql', 'DATETIMEOFFSET(7)', '2025-01-02 12:34:56.1234567-14:00'],
    ])('preserves supported %s %s offset and precision in %s', (dialect, type, value) => {
        expect(normalizeSampleValue(value, { name: 'moment', type }, dialect)).toBe(value);
    });
    it('rejects invalid offsets through sample generation and grid SQL preparation', () => {
        const sql = 'CREATE TABLE events(id INT IDENTITY PRIMARY KEY, moment DATETIMEOFFSET NOT NULL);';
        expect(() => generateSampleData({ sql, dialect: 'mssql', tables: { events: { enabled: true, count: 1, columns: { moment: { generator: 'choice', choices: ['2025-01-02 12:34:56+14:01'] } } } } })).toThrow(/offset/i);
        const mutation = prepareDataGridEdit({ sql, tableName: 'events', action: 'insert', values: { moment: { mode: 'value', text: '2025-01-02 12:34:56+14:01' } } });
        expect(mutation.ok).toBe(false);
        expect(mutation.sql).toBeUndefined();
    });
    it('rejects malformed custom timestamps before a sample artifact or grid SQL can be emitted', () => {
        const sql = 'CREATE TABLE events(id SERIAL PRIMARY KEY, moment TIMESTAMP NOT NULL);';
        expect(() => generateSampleData({ sql, dialect: 'postgres', tables: { events: { enabled: true, count: 1, columns: { moment: { generator: 'choice', choices: ['2025-01-02X12:34:56'] } } } } })).toThrow(/date|time/i);
        const mutation = prepareDataGridEdit({ sql, tableName: 'events', action: 'insert', values: { moment: { mode: 'value', text: '2025-01-02X12:34:56' } } });
        expect(mutation.ok).toBe(false);
        expect(mutation.sql).toBeUndefined();
    });
});
