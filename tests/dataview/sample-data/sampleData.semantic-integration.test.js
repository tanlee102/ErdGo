import { describe, expect, it } from 'vitest';
import { generateSampleData, inspectSampleSchema } from '@/features/data-view/lib/sampleData';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';
import { sampleLocaleVocabulary } from '@/features/data-view/lib/sampleDataLocale';
import { SAMPLE_TEMPORAL_REFERENCE_DATE } from '@/features/data-view/lib/sampleDataTemporal';

let DatabaseSync;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* Native verification is available with the supported Node runtime. */ }

function settings(sql, dialect, overrides = {}) {
    const model = inspectSampleSchema(sql, dialect);
    expect(model.errors).toEqual([]);
    return Object.fromEntries(model.tables.map(table => [table.name, { enabled: true, count: 20, ...overrides[table.name] }]));
}

function generate(sql, options = {}) {
    const { dialect = 'auto', overrides = {}, ...extra } = options;
    const generated = generateSampleData({ sql, dialect, seed: 'semantic-integration', tables: settings(sql, dialect, overrides), ...extra });
    const result = createSqlExecutor({ dialect }).execute(sql + '\n' + generated.sql);
    expect(result.log.filter(entry => entry.type === 'error')).toEqual([]);
    for (const preview of generated.previews) {
        const name = preview.name.split('.').at(-1);
        expect(preview.rows).toEqual(result.tables.get(name).rows.slice(-preview.count).slice(0, 5));
    }
    return { generated, tables: result.tables };
}

function ageAt(birth) {
    return Number(SAMPLE_TEMPORAL_REFERENCE_DATE.slice(0, 4)) - Number(birth.slice(0, 4)) - (birth.slice(5, 10) > SAMPLE_TEMPORAL_REFERENCE_DATE.slice(5, 10) ? 1 : 0);
}

describe('semantic sample generation through the public facade', () => {
    it.each([
        ['postgres', 'SERIAL', 'BOOLEAN'], ['mysql', 'INT AUTO_INCREMENT', 'BOOLEAN'],
        ['sqlite', 'INTEGER', 'BOOLEAN'], ['auto', 'INT', 'BOOLEAN'], ['mssql', 'INT IDENTITY', 'BIT'],
    ])('serializes %s booleans with native literal syntax and replays matching values', (dialect, identity, boolean) => {
        const sql = `CREATE TABLE flags(id ${identity} PRIMARY KEY, enabled ${boolean} NOT NULL, disabled ${boolean} NOT NULL);`;
        const { generated, tables } = generate(sql, { dialect });
        const rows = tables.get('flags').rows;
        expect(rows).toHaveLength(20);
        expect(new Set(rows.map(row => Number(row.enabled)))).toEqual(new Set([0, 1]));
        expect(rows.every(row => [true, false, 0, 1].includes(row.enabled))).toBe(true);
        if (dialect === 'mssql') {
            expect(generated.sql).not.toMatch(/\b(?:TRUE|FALSE)\b/);
            expect(generated.sql).toMatch(/\([01], [01]\)/);
        } else expect(generated.sql).toMatch(/\b(?:TRUE|FALSE)\b/);
    });

    it('keeps numeric columns numeric and does not infer booleans from their names', () => {
        const sql = 'CREATE TABLE flags(id INT PRIMARY KEY, enabled_count INT, active_users INT, verified_score DECIMAL(7,2));';
        const { tables } = generate(sql);
        for (const row of tables.get('flags').rows) {
            expect(typeof row.enabled_count).toBe('number');
            expect(typeof row.active_users).toBe('number');
            expect(typeof row.verified_score).toBe('number');
        }
        expect(tables.get('flags').rows.some(row => row.enabled_count > 1)).toBe(true);
    });

    it.each([
        ['postgres', 'BIT(1)'], ['postgres', 'BIT(8)'], ['postgres', 'BIT VARYING(8)'], ['mysql', 'BIT(8)'],
    ])('preserves the distinction between %s %s and a Boolean flag', (dialect, type) => {
        const optionalSql = `CREATE TABLE flags(id INT PRIMARY KEY, bits ${type});`;
        const optional = generate(optionalSql, { dialect });
        expect(optional.tables.get('flags').rows.every(row => row.bits === null)).toBe(true);
        expect(optional.generated.notes.join(' ')).toMatch(/bit|complex|unsupported/i);
        const requiredSql = `CREATE TABLE flags(id INT PRIMARY KEY, bits ${type} NOT NULL);`;
        expect(() => generate(requiredSql, { dialect })).toThrow(/bit|complex|unsupported/i);
    });

    it('handles a native MySQL single-bit flag as a Boolean scalar', () => {
        const sql = 'CREATE TABLE flags(id INT AUTO_INCREMENT PRIMARY KEY, enabled BIT(1) NOT NULL);';
        const { generated, tables } = generate(sql, { dialect: 'mysql' });
        expect(generated.sql).toMatch(/\b(?:TRUE|FALSE)\b/);
        expect(tables.get('flags').rows.every(row => [true, false, 0, 1].includes(row.enabled))).toBe(true);
    });

    it('carries table and dialect context into inference without overriding explicit custom choices', () => {
        const sql = 'CREATE TABLE products(id SERIAL PRIMARY KEY, name TEXT, product_code TEXT, description TEXT); CREATE TABLE companies(id SERIAL PRIMARY KEY, name TEXT); CREATE TABLE users(id SERIAL PRIMARY KEY, name TEXT, company_id TEXT, email_verified TEXT);';
        const model = inspectSampleSchema(sql, 'postgres');
        const suggestions = Object.fromEntries(model.tables.map(table => [table.name, Object.fromEntries(table.columns.map(column => [column.name, column.suggested]))]));
        expect(suggestions.products).toMatchObject({ name: 'product', product_code: 'sku', description: 'sentence' });
        expect(suggestions.companies.name).toBe('company');
        expect(suggestions.users).toMatchObject({ name: 'name', company_id: 'sequence', email_verified: 'sentence' });
        const { tables } = generate(sql, { dialect: 'postgres', overrides: { products: { columns: { name: { generator: 'choice', choices: ['Handmade bowl'] } } } } });
        expect(tables.get('products').rows.every(row => row.name === 'Handmade bowl' && /^SKU-/.test(row.product_code))).toBe(true);
        expect(tables.get('companies').rows.every(row => typeof row.name === 'string' && row.name.length > 2)).toBe(true);
        expect(tables.get('users').rows.every(row => row.company_id.startsWith('item_'))).toBe(true);
    });

    it('keeps natural numeric ranges bounded and CHECK constraints authoritative across the full replay', () => {
        const sql = 'CREATE TABLE users(id INT PRIMARY KEY, age INT, storage INT, package_count INT, percent INT, rating INT, probability DECIMAL(5,4), bounded_age INT CHECK(bounded_age BETWEEN 5 AND 8));';
        const { tables } = generate(sql);
        const rows = tables.get('users').rows;
        for (const row of rows) {
            expect(row.age >= 18 && row.age <= 80).toBe(true);
            expect(row.percent >= 0 && row.percent <= 100).toBe(true);
            expect(row.rating >= 1 && row.rating <= 5).toBe(true);
            expect(row.probability >= 0 && row.probability <= 1).toBe(true);
            expect(row.bounded_age >= 5 && row.bounded_age <= 8).toBe(true);
        }
        expect(rows[0]).toMatchObject({ storage: 0, package_count: 0 });
        expect(rows[1]).toMatchObject({ storage: 1000, package_count: 100 });
    });

    it.each(['vi', 'ja-JP', 'fr-FR', 'ar-SA'])('replays complete localized %s phrases and deterministic ASCII email identities', locale => {
        const sql = 'CREATE TABLE products(id INT PRIMARY KEY, name TEXT, description TEXT, contact_email TEXT UNIQUE);';
        const first = generate(sql, { locale });
        const second = generate(sql, { locale });
        const vocabulary = sampleLocaleVocabulary(locale);
        expect(first.generated.sql).toBe(second.generated.sql);
        for (const row of first.tables.get('products').rows) {
            expect(vocabulary.products).toContain(row.name);
            expect(vocabulary.descriptions).toContain(row.description);
            expect(row.contact_email).toMatch(/^[a-z0-9.]+@example\.com$/);
            expect(row.description).not.toMatch(/\(sample\s+\d+\)/);
        }
    });

    it('makes automatic birth dates agree with age and updated timestamps follow creation', () => {
        const sql = 'CREATE TABLE users(id INT PRIMARY KEY, age INT, birth_date DATE, created_at TIMESTAMP, updated_at TIMESTAMP);';
        const { generated, tables } = generate(sql);
        expect(generated.notes.join(' ')).toContain(SAMPLE_TEMPORAL_REFERENCE_DATE);
        for (const row of tables.get('users').rows) {
            expect(ageAt(row.birth_date)).toBe(row.age);
            expect(row.updated_at >= row.created_at).toBe(true);
        }
    });

    it('does not replace explicitly chosen dates or violate constrained temporal fields', () => {
        const sql = "CREATE TABLE users(id INT PRIMARY KEY, age INT CHECK(age BETWEEN 5 AND 8), birth_date DATE CHECK(birth_date >= '2024-01-01'), created_at TIMESTAMP, updated_at TIMESTAMP);";
        const { tables } = generate(sql, { overrides: { users: { columns: {
            created_at: { generator: 'choice', choices: ['2025-06-01 12:00:00'] },
            updated_at: { generator: 'choice', choices: ['2024-06-01 12:00:00'] },
        } } } });
        for (const row of tables.get('users').rows) {
            expect(row.age >= 5 && row.age <= 8).toBe(true);
            expect(row.birth_date >= '2024-01-01').toBe(true);
            expect(row.created_at).toBe('2025-06-01 12:00:00');
            expect(row.updated_at).toBe('2024-06-01 12:00:00');
        }
    });

    it('does not change a date foreign key when applying birth-date coherence', () => {
        const sql = 'CREATE TABLE calendar(day DATE PRIMARY KEY); CREATE TABLE users(id INT PRIMARY KEY, age INT, birth_date DATE NOT NULL REFERENCES calendar(day));';
        const { tables } = generate(sql);
        const days = new Set(tables.get('calendar').rows.map(row => row.day));
        expect(tables.get('users').rows.every(row => days.has(row.birth_date))).toBe(true);
    });
});

describe.skipIf(!DatabaseSync)('semantic fixtures in native SQLite', () => {
    it('independently verifies Boolean storage, age/date agreement and timestamp ordering', () => {
        const sql = 'CREATE TABLE people(id INTEGER PRIMARY KEY, age INTEGER, birth_date DATE, created_at TIMESTAMP, updated_at TIMESTAMP, enabled BOOLEAN);';
        const { generated } = generate(sql, { dialect: 'sqlite' });
        const db = new DatabaseSync(':memory:');
        try {
            db.exec(sql); db.exec(generated.sql);
            expect(db.prepare('SELECT COUNT(*) AS count FROM people').get().count).toBe(20);
            expect(db.prepare('SELECT COUNT(*) AS count FROM people WHERE enabled NOT IN (0,1) OR enabled IS NULL').get().count).toBe(0);
            expect(db.prepare(`SELECT COUNT(*) AS count FROM people WHERE age != CAST(strftime('%Y','${SAMPLE_TEMPORAL_REFERENCE_DATE}') AS INTEGER) - CAST(strftime('%Y',birth_date) AS INTEGER) - (strftime('%m-%d',birth_date) > '${SAMPLE_TEMPORAL_REFERENCE_DATE.slice(5)}')`).get().count).toBe(0);
            expect(db.prepare('SELECT COUNT(*) AS count FROM people WHERE updated_at < created_at').get().count).toBe(0);
        } finally { db.close(); }
    });
});
