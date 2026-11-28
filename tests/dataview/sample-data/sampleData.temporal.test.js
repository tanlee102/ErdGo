import { describe, expect, it } from 'vitest';
import { cohereSampleTemporalValues, SAMPLE_TEMPORAL_REFERENCE_DATE } from '@/features/data-view/lib/sampleDataTemporal';
import { createSampleRandom } from '@/features/data-view/lib/sampleDataValues';
import { generateSampleData } from '@/features/data-view/lib/sampleData';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

let DatabaseSync;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* Native SQLite is optional outside Node 24. */ }

const column = (name, type = 'DATE', extra = {}) => ({ name, type, ...extra });
const ageAt = (birth, reference = SAMPLE_TEMPORAL_REFERENCE_DATE) => Number(reference.slice(0, 4)) - Number(birth.slice(0, 4)) - (birth.slice(5, 10) > reference.slice(5, 10) ? 1 : 0);
const cohere = (columns, values, options = {}) => cohereSampleTemporalValues({ columns, values, random: createSampleRandom('temporal'), ...options });

describe('conservative sample temporal coherence', () => {
    it.each(['birth_date', 'birthdate', 'dob', 'date_of_birth', 'birthDate'])('gives automatic %s varied adult dates using the fixed reference', name => {
        const dates = [];
        const random = createSampleRandom('birthdays');
        for (let ordinal = 0; ordinal < 30; ordinal++) {
            const values = { [name]: '2025-01-01' };
            const result = cohere([column(name)], values, { random, ordinal });
            expect(result.values).toBe(values);
            expect(result.changed).toBe(true);
            expect(ageAt(values[name])).toBeGreaterThanOrEqual(18);
            expect(ageAt(values[name])).toBeLessThanOrEqual(80);
            expect(result.notes.join(' ')).toContain(SAMPLE_TEMPORAL_REFERENCE_DATE);
            dates.push(values[name]);
        }
        expect(new Set(dates).size).toBeGreaterThan(10);
    });

    it.each([0, 1, 17, 18, 65, 80, 125])('matches the completed integer age %s instead of inventing an independent date', age => {
        const values = { age, birth_date: '2025-01-01' };
        cohere([column('age', 'INTEGER'), column('birth_date')], values);
        expect(ageAt(values.birth_date)).toBe(age);
    });

    it('matches prefixed/camelCase ages, ignores percentage and does not confuse different people', () => {
        const values = { parentAgeYears: 45, child_age: 8, percentage: 90, parentBirthDate: '2025-01-01', child_birth_date: '2025-01-01' };
        cohere([column('parentAgeYears', 'INT'), column('child_age', 'INT'), column('percentage', 'INT'), column('parentBirthDate'), column('child_birth_date')], values);
        expect(ageAt(values.parentBirthDate)).toBe(45);
        expect(ageAt(values.child_birth_date)).toBe(8);
        expect(values.percentage).toBe(90);
    });

    it('does not guess between disagreeing ages or match invalid/non-integer age values', () => {
        const ambiguous = { age: 30, age_years: 60, birth_date: '2025-01-01' };
        expect(cohere([column('age', 'INT'), column('age_years', 'INT'), column('birth_date')], ambiguous).changed).toBe(false);
        for (const age of [-1, 126, 30.5, '30', null, Number.NaN]) {
            const values = { age, birth_date: '2025-01-01' };
            cohere([column('age', 'INT'), column('birth_date')], values);
            expect(ageAt(values.birth_date)).toBeGreaterThanOrEqual(18);
            expect(ageAt(values.birth_date)).toBeLessThanOrEqual(80);
        }
    });

    it.each(['DATE', 'TIMESTAMP', 'DATETIME2', 'TEXT', 'VARCHAR(40)'])('formats birth dates safely for %s', type => {
        const values = { age_years: 26, dob: '2025-01-01' };
        cohere([column('age_years', 'SMALLINT'), column('dob', type)], values);
        expect(ageAt(values.dob)).toBe(26);
        if (/TIMESTAMP|DATETIME/.test(type)) expect(values.dob).toMatch(/^\d{4}-\d{2}-\d{2} 00:00:00$/);
        else expect(values.dob).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('handles leap-day references without producing an impossible calendar date', () => {
        for (const referenceDate of ['2024-02-29', '2023-02-28']) {
            for (let ordinal = 0; ordinal < 12; ordinal++) {
                const values = { age: 23, birth_date: '2025-01-01' };
                cohere([column('age', 'INT'), column('birth_date')], values, { referenceDate, ordinal });
                expect(ageAt(values.birth_date, referenceDate)).toBe(23);
                expect(new Date(`${values.birth_date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(values.birth_date);
            }
        }
    });

    it('keeps SMALLDATETIME birth dates inside its native calendar range and skips impossible age intersections', () => {
        const values = { age: 125, birth_date: '2025-01-01 00:00:00' };
        const columns = [column('age', 'INT'), column('birth_date', 'SMALLDATETIME')];
        cohere(columns, values);
        expect(values.birth_date >= '1900-01-01 00:00:00').toBe(true);
        expect(ageAt(values.birth_date)).toBe(125);
        const unsafe = { age: 125, birth_date: '2024-01-01 00:00:00' };
        expect(cohere(columns, unsafe, { referenceDate: '2024-01-01' }).changed).toBe(false);
        expect(unsafe.birth_date).toBe('2024-01-01 00:00:00');
    });

    it('preserves all date fields marked as participating in a table-level date CHECK', () => {
        const columns = [column('birth_date', 'DATE', { temporalConstrained: true }), column('created_at', 'TIMESTAMP', { temporalConstrained: true }), column('updated_at', 'TIMESTAMP', { temporalConstrained: true })];
        const values = { birth_date: '2025-01-01', created_at: '2025-01-01 00:00:00', updated_at: '2024-01-01 00:00:00' };
        const before = { ...values };
        expect(cohere(columns, values).changed).toBe(false);
        expect(values).toEqual(before);
    });

    it.each([
        { generator: 'date' }, { generator: 'choice', choices: ['2025-01-01'] }, { generator: 'default' },
        { generator: 'auto', startDate: '2025-01-01' }, { endDate: '2025-12-31' }, { min: 1 }, { max: 10 },
    ])('preserves explicit birth-date settings %j', setting => {
        const values = { birth_date: '2025-01-01' };
        const result = cohere([column('birth_date')], values, { settings: { birth_date: setting } });
        expect(result.changed).toBe(false);
        expect(values.birth_date).toBe('2025-01-01');
        expect(result.notes).toEqual([]);
    });

    it.each([
        { pk: true }, { unique: true }, { fk: true }, { autoIncrement: true }, { generatedExpr: ['expression'] },
        { temporalConstrained: true }, { check: ['CHECK'] }, { isEnum: true }, { hints: { choices: ['2025-01-01'] } },
    ])('preserves a managed/constrained birth-date column %j', metadata => {
        const values = { birth_date: '2025-01-01' };
        expect(cohere([column('birth_date', 'DATE', metadata)], values).changed).toBe(false);
        expect(values.birth_date).toBe('2025-01-01');
    });

    it('keeps nullability, absent candidates and unrelated/generic dates unchanged', () => {
        const values = { birth_date: null, order_date: '2025-01-01', date: '2024-06-05', created_at: null, updated_at: '2024-01-01 00:00:00' };
        const before = { ...values };
        expect(cohere([column('birth_date'), column('dob'), column('order_date'), column('date'), column('created_at', 'TIMESTAMP'), column('updated_at', 'TIMESTAMP')], values).changed).toBe(false);
        expect(values).toEqual(before);
    });

    it('keeps automatic updated timestamps at or after their matching created timestamp', () => {
        const values = { created_at: '2025-03-01 14:23:45', updated_at: '2024-01-01 00:00:00', profile_created_on: '2025-05-04', profile_updated_on: '2025-01-01', other_updated_at: '2024-01-01 00:00:00' };
        const result = cohere([column('created_at', 'TIMESTAMP'), column('updated_at', 'TIMESTAMP'), column('profile_created_on'), column('profile_updated_on'), column('other_updated_at', 'TIMESTAMP')], values);
        expect(result.changed).toBe(true);
        expect(values.updated_at).toBe(values.created_at);
        expect(values.profile_updated_on).toBe(values.profile_created_on);
        expect(values.other_updated_at).toBe('2024-01-01 00:00:00');
    });

    it('leaves valid chronological pairs, manual values and unrelated lifecycle fields intact', () => {
        const columns = [column('created_at', 'TEXT'), column('updated_at', 'TEXT'), column('deleted_at', 'TEXT')];
        const values = { created_at: '2024-01-01 00:00:00', updated_at: '2025-01-01 00:00:00', deleted_at: '2023-01-01 00:00:00' };
        expect(cohere(columns, values).changed).toBe(false);
        const earlier = { ...values, updated_at: '2023-01-01 00:00:00' };
        expect(cohere(columns, earlier, { settings: { updated_at: { generator: 'datetime' } } }).changed).toBe(false);
        expect(earlier.updated_at).toBe('2023-01-01 00:00:00');
        expect(cohere(columns, earlier, { settings: { created_at: { startDate: '2024-01-01' } } }).changed).toBe(false);
    });

    it('rounds forward when an automatic updated field is less precise than created_at', () => {
        const timestamps = { created_at: '2025-04-01 12:30:00.125', updated_at: '2024-01-01 00:00:00' };
        cohere([column('created_at', 'TIMESTAMP'), column('updated_at', 'TIMESTAMP')], timestamps);
        expect(timestamps.updated_at).toBe('2025-04-01 12:30:01');
        const dates = { created_at: '2025-04-01 12:30:00', updated_at: '2024-01-01' };
        cohere([column('created_at', 'TIMESTAMP'), column('updated_at', 'DATE')], dates);
        expect(dates.updated_at).toBe('2025-04-02');
    });

    it('rounds automatic SMALLDATETIME updates forward to its native minute precision', () => {
        for (const created_at of ['2025-04-01 12:30:00.125', '2025-04-01 12:30:15', '2025-04-01 12:30:45']) {
            const values = { created_at, updated_at: '2024-01-01 00:00:00' };
            cohere([column('created_at', 'DATETIME2'), column('updated_at', 'SMALLDATETIME')], values);
            expect(values.updated_at).toBe('2025-04-01 12:31:00');
            expect(values.updated_at >= created_at).toBe(true);
        }
        const minute = { created_at: '2025-04-01 12:30:00', updated_at: '2024-01-01 00:00:00' };
        cohere([column('created_at', 'DATETIME2'), column('updated_at', 'SMALLDATETIME')], minute);
        expect(minute.updated_at).toBe('2025-04-01 12:30:00');
    });

    it('uses no wall-clock time and is stable for the same seed, ordinal and candidates', () => {
        const columns = [column('birth_date'), column('created_on'), column('updated_on')];
        const source = { birth_date: '2025-01-01', created_on: '2025-04-01', updated_on: '2024-02-01' };
        const first = cohere(columns, { ...source }, { ordinal: 5 });
        const second = cohere(columns, { ...source }, { ordinal: 5 });
        expect(first).toEqual(second);
        expect(() => cohere(columns, { ...source }, { referenceDate: '2024-02-30' })).toThrow(/reference date/);
    });
});

describe.skipIf(!DatabaseSync)('temporal candidate dates in native SQLite', () => {
    it('satisfies independently calculated age and chronology constraints', () => {
        const db = new DatabaseSync(':memory:');
        const random = createSampleRandom('native-temporal');
        try {
            db.exec(`CREATE TABLE people(age INTEGER NOT NULL, birth_date TEXT NOT NULL,
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                CHECK(age = CAST(strftime('%Y','2026-01-01') AS INTEGER) - CAST(strftime('%Y',birth_date) AS INTEGER) - (strftime('%m-%d',birth_date) > '01-01')),
                CHECK(date(birth_date) = birth_date), CHECK(updated_at >= created_at)) STRICT;`);
            const insert = db.prepare('INSERT INTO people VALUES(?,?,?,?)');
            const columns = [column('age', 'INTEGER'), column('birth_date'), column('created_at', 'TIMESTAMP'), column('updated_at', 'TIMESTAMP')];
            for (let ordinal = 0; ordinal < 80; ordinal++) {
                const values = { age: 18 + ordinal % 63, birth_date: '2025-01-01', created_at: '2025-12-01 00:00:00', updated_at: '2024-01-01 00:00:00' };
                cohereSampleTemporalValues({ columns, values, random, ordinal });
                insert.run(values.age, values.birth_date, values.created_at, values.updated_at);
            }
            expect(db.prepare('SELECT COUNT(*) AS count FROM people').get().count).toBe(80);
            expect(db.prepare('SELECT COUNT(DISTINCT birth_date) AS count FROM people').get().count).toBeGreaterThan(50);
        } finally { db.close(); }
    });
});

describe('temporal coherence in complete generated fixtures', () => {
    const fixtureRows = (sql, result) => {
        const materialized = createSqlExecutor({ dialect: 'sqlite' }).execute(`${sql}\n${result.sql}`);
        expect(materialized.log.filter(entry => entry.type === 'error')).toEqual([]);
        return materialized.tables.get('people').rows;
    };

    it('generates repeatable coherent ages, birth dates and timestamps through the full validation pipeline', () => {
        const sql = 'CREATE TABLE people(id INT PRIMARY KEY, age INT, birth_date DATE, created_at TIMESTAMP, updated_at TIMESTAMP);';
        const options = { sql, dialect: 'sqlite', seed: 'coherent-fixture', tables: { people: { enabled: true, count: 40 } } };
        const result = generateSampleData(options);
        const rows = fixtureRows(sql, result);
        expect(rows).toHaveLength(40);
        for (const row of rows) {
            expect(row.age).toBeGreaterThanOrEqual(18);
            expect(row.age).toBeLessThanOrEqual(80);
            expect(ageAt(row.birth_date)).toBe(row.age);
            expect(row.updated_at >= row.created_at).toBe(true);
        }
        expect(result.notes.join(' ')).toContain(SAMPLE_TEMPORAL_REFERENCE_DATE);
        expect(generateSampleData(options).sql).toBe(result.sql);
    });

    it('preserves date CHECK constraints instead of imposing the automatic adult/chronology convention', () => {
        const sql = `CREATE TABLE people(id INT PRIMARY KEY, birth_date DATE, created_at TIMESTAMP, updated_at TIMESTAMP,
            CHECK(birth_date >= '2024-01-01'), CHECK(updated_at <= created_at));`;
        const result = generateSampleData({ sql, dialect: 'sqlite', tables: { people: { enabled: true, count: 20 } } });
        for (const row of fixtureRows(sql, result)) {
            expect(row.birth_date >= '2024-01-01').toBe(true);
            expect(row.updated_at <= row.created_at).toBe(true);
        }
        expect(result.notes.join(' ')).not.toContain('Automatic birth dates');
    });

    it('retains an explicit birth-date interval even when an age field suggests another year', () => {
        const sql = 'CREATE TABLE people(id INT PRIMARY KEY, age INT, birth_date DATE);';
        const result = generateSampleData({ sql, dialect: 'sqlite', tables: { people: { enabled: true, count: 10, columns: { birth_date: { generator: 'auto', startDate: '2000-05-01', endDate: '2000-05-01' } } } } });
        expect(fixtureRows(sql, result).every(row => row.birth_date === '2000-05-01')).toBe(true);
    });
});
