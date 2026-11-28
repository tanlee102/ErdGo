/** Numeric fixture boundaries are verified through emitted SQL and independent SQLite CHECKs. */
import { describe, expect, it } from 'vitest';
import { generateSampleData, inspectSampleSchema } from '@/features/data-view/lib/sampleData';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

let DatabaseSync;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* Optional outside the supported Node 24 runtime. */ }

function fixture(sql, { dialect = 'postgres', count = 1, columns = {} } = {}) {
    const inspected = inspectSampleSchema(sql, dialect);
    expect(inspected.errors).toEqual([]);
    const generated = generateSampleData({ sql, dialect, seed: 'numeric-boundaries', tables: { t: { enabled: true, count, columns } } });
    const replayed = createSqlExecutor({ dialect }).execute(`${sql}\n${generated.sql}`);
    expect(replayed.log.filter(entry => entry.type === 'error')).toEqual([]);
    expect(replayed.tables.get('t').rows).toHaveLength(count);
    return { generated, rows: replayed.tables.get('t').rows, inspected };
}

describe('sample numeric native boundaries', () => {
    it.each([
        ['postgres', 'SMALLINT', -32768], ['postgres', 'INT', -2147483648],
        ['mysql', 'TINYINT', -128], ['mysql', 'MEDIUMINT', -8388608],
        ['mysql', 'TINYINT UNSIGNED', 255], ['mysql', 'SMALLINT UNSIGNED', 65535],
        ['mysql', 'MEDIUMINT UNSIGNED', 16777215], ['mysql', 'INT UNSIGNED', 4294967295],
        ['mssql', 'TINYINT', 255], ['sqlite', 'INTEGER', -2147483648],
    ])('generates the valid %s %s endpoint %s required by a CHECK', (dialect, type, endpoint) => {
        const sql = `CREATE TABLE t(id INT PRIMARY KEY, value ${type} NOT NULL CHECK(value = ${endpoint}));`;
        const { rows } = fixture(sql, { dialect, count: 3 });
        expect(rows.map(row => row.value)).toEqual([endpoint, endpoint, endpoint]);
    });

    it('honors an explicit native signed minimum range without a CHECK', () => {
        const { rows } = fixture('CREATE TABLE t(value SMALLINT NOT NULL);', {
            columns: { value: { generator: 'integer', min: -32768, max: -32768 } }, count: 2,
        });
        expect(rows.map(row => row.value)).toEqual([-32768, -32768]);
    });

    it.each([0.29, 0.57, 1.15, -0.29, -0.57, -1.15])('retains exact DECIMAL equality %s instead of losing it to binary multiplication', value => {
        const sql = `CREATE TABLE t(value DECIMAL(4,2) NOT NULL CHECK(value = ${value}));`;
        expect(fixture(sql).rows[0].value).toBe(value);
    });

    it.each([
        'value > 0 AND value < 0.001',
        'value > 0 AND value < 1e-3',
    ])('fills the complete declared decimal grid for %s', check => {
        const sql = `CREATE TABLE t(value DECIMAL(5,4) UNIQUE NOT NULL CHECK(${check}));`;
        const { rows } = fixture(sql, { count: 9 });
        expect(rows.map(row => row.value).sort((a, b) => a - b)).toEqual(Array.from({ length: 9 }, (_, index) => (index + 1) / 10000));
        expect(() => fixture(sql, { count: 10 })).toThrow(/numeric range is exhausted/);
    });

    it('aligns strict bounds between representable values rather than subtracting one arbitrary step', () => {
        const sql = 'CREATE TABLE t(value DECIMAL(5,4) NOT NULL CHECK(value > 0.00005 AND value < 0.00015));';
        expect(fixture(sql).rows[0].value).toBe(0.0001);
    });

    it.each(['REAL', 'DOUBLE PRECISION'])('adapts bounded %s sample precision for a small scientific CHECK range', type => {
        const sql = `CREATE TABLE t(value ${type} UNIQUE NOT NULL CHECK(value > 0 AND value < 1e-3));`;
        const { rows } = fixture(sql, { count: 9 });
        expect(rows.map(row => row.value).sort((a, b) => a - b)).toEqual(Array.from({ length: 9 }, (_, index) => (index + 1) / 10000));
    });

    it('intersects BETWEEN and strict bounds instead of replacing earlier constraints', () => {
        const sql = 'CREATE TABLE t(value DECIMAL(4,2) UNIQUE NOT NULL CHECK(value > 0.29), CHECK(value BETWEEN 0.1 AND 0.31));';
        expect(fixture(sql, { count: 2 }).rows.map(row => row.value).sort((a, b) => a - b)).toEqual([0.3, 0.31]);
    });

    it('keeps strict HTTP status bounds authoritative without selecting excluded endpoint codes', () => {
        const sql = 'CREATE TABLE t(http_status INT UNIQUE NOT NULL CHECK(http_status > 200 AND http_status < 204));';
        expect(fixture(sql, { count: 2 }).rows.map(row => row.http_status).sort((a, b) => a - b)).toEqual([201, 202]);
    });
});

describe.skipIf(!DatabaseSync)('sample numeric output in native SQLite', () => {
    it.each([
        ['INTEGER', 'value = -2147483648', 1],
        ['DECIMAL(4,2)', 'value = 0.29', 1],
        ['DECIMAL(5,4)', 'value > 0 AND value < 1e-3', 9],
        ['REAL', 'value > 0 AND value < 1e-3', 9],
    ])('independently executes %s with %s', (type, check, count) => {
        const sql = `CREATE TABLE t(value ${type} NOT NULL CHECK(${check}));`;
        const { generated, rows } = fixture(sql, { dialect: 'sqlite', count });
        const db = new DatabaseSync(':memory:');
        try {
            db.exec(sql); db.exec(generated.sql);
            expect(db.prepare('SELECT value FROM t').all().map(row => row.value)).toEqual(rows.map(row => row.value));
        } finally { db.close(); }
    });
});
