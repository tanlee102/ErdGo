import { describe, expect, it } from 'vitest';
import { generateSampleData, inspectSampleSchema } from '@/features/data-view/lib/sampleData';
import { inferSampleGenerator, sampleColumnName, sampleNumericProfile } from '@/features/data-view/lib/sampleDataGenerators';
import { createSampleRandom, samplePerson, sampleValue } from '@/features/data-view/lib/sampleDataValues';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';
import { sampleLocaleVocabulary } from '@/features/data-view/lib/sampleDataLocale';

function fixture(sql, overrides = {}, options = {}) {
    const model = inspectSampleSchema(sql, options.dialect);
    const tables = Object.fromEntries(model.tables.map(table => [table.name, { enabled: true, count: 24, ...overrides[table.name] }]));
    const generated = generateSampleData({ sql, tables, seed: 'meaningful-samples', ...options });
    const result = createSqlExecutor({ dialect: options.dialect || 'auto' }).execute(sql + '\n' + generated.sql);
    expect(result.log.filter(entry => entry.type === 'error')).toEqual([]);
    return { generated, tables: result.tables };
}

function scalar(name, type, generator, ordinal = 0) {
    const random = createSampleRandom('scalar-meaning');
    return sampleValue({ column: { name, type }, config: { generator }, ordinal, random, person: samplePerson(random), unique: false, hints: {} });
}

describe('sample data meaning and format boundaries', () => {
    it('normalizes camel case, acronyms, spaces, and punctuation into complete words', () => {
        expect(sampleColumnName('HTTPResponseCode')).toBe('http_response_code');
        expect(sampleColumnName('customerAge')).toBe('customer_age');
        expect(sampleColumnName('  Shipping E-mail ')).toBe('shipping_e_mail');
    });

    it.each([
        ['age', 'integer', 'INT'], ['storage', 'integer', 'INT'], ['package_count', 'integer', 'INT'],
        ['company_id', 'sequence', 'TEXT'], ['email_id', 'sequence', 'VARCHAR(20)'],
        ['product_code', 'sku', 'VARCHAR(30)'], ['item_code', 'sku', 'TEXT'], ['product_name', 'product', 'TEXT'],
        ['billing_email', 'email', 'TEXT'], ['emailAddress', 'email', 'TEXT'],
        ['email_verified', 'sentence', 'TEXT'], ['email_template', 'sentence', 'TEXT'],
        ['image_count', 'sentence', 'TEXT'], ['image_url', 'url', 'TEXT'], ['file_name', 'sentence', 'TEXT'],
        ['filename', 'sentence', 'TEXT'], ['country_code', 'countryCode', 'CHAR(2)'],
        ['user_agent', 'sentence', 'TEXT'], ['profile_birthday', 'sentence', 'TEXT'],
        ['firstName', 'firstName', 'TEXT'], ['last_name', 'lastName', 'TEXT'], ['POINT', 'sentence', 'POINT'],
    ])('infers %s as %s without substring guesses', (name, expected, type) => {
        expect(inferSampleGenerator({ name, type })).toBe(expected);
    });

    it.each([
        ['products', 'product'], ['order_items', 'product'], ['companies', 'company'],
        ['organizations', 'company'], ['departments', 'department'], ['users', 'name'], ['files', 'sentence'],
    ])('uses explicit %s table context for a generic name column', (tableName, expected) => {
        expect(inferSampleGenerator({ name: 'name', type: 'TEXT', tableName })).toBe(expected);
    });

    it('keeps native types, IDs, enums and calculated values authoritative', () => {
        expect(inferSampleGenerator({ name: 'email', type: 'INT' })).toBe('integer');
        expect(inferSampleGenerator({ name: 'email_id', type: 'UUID' })).toBe('uuid');
        expect(inferSampleGenerator({ name: 'first_name', type: 'TIMESTAMP' })).toBe('datetime');
        expect(inferSampleGenerator({ name: 'name', type: 'TEXT', enumValues: ['small', 'large'], isEnum: true })).toBe('choice');
        expect(inferSampleGenerator({ name: 'name', type: 'INT', generatedExpr: [{ raw: '2' }] })).toBe('default');
        expect(inferSampleGenerator({ name: 'name', type: 'INT', autoIncrement: true })).toBe('default');
    });

    it('does not infer multi-bit strings or PostgreSQL bit strings as Boolean', () => {
        expect(inferSampleGenerator({ name: 'enabled', type: 'BOOLEAN', dialect: 'postgres' })).toBe('boolean');
        expect(inferSampleGenerator({ name: 'enabled', type: 'BIT', dialect: 'mssql' })).toBe('boolean');
        expect(inferSampleGenerator({ name: 'enabled', type: 'BIT(1)', dialect: 'mysql' })).toBe('boolean');
        expect(inferSampleGenerator({ name: 'flags', type: 'BIT(8)', dialect: 'mysql' })).not.toBe('boolean');
        expect(inferSampleGenerator({ name: 'flags', type: 'BIT(1)', dialect: 'postgres' })).not.toBe('boolean');
    });

    it('bounds age, percentages, ratings and probabilities without matching storage or package', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, age INT, customerAge INT, storage INT, package_count INT, message_count INT, discount_percent INT, percentage DECIMAL(5,2), rating INT, probability DECIMAL(4,3), rate DECIMAL(8,2));';
        const { tables } = fixture(sql); const rows = tables.get('t').rows;
        for (const row of rows) {
            for (const name of ['age', 'customerAge']) expect(row[name]).toBeGreaterThanOrEqual(18);
            for (const name of ['age', 'customerAge']) expect(row[name]).toBeLessThanOrEqual(80);
            for (const name of ['discount_percent', 'percentage']) expect(row[name]).toBeGreaterThanOrEqual(0);
            for (const name of ['discount_percent', 'percentage']) expect(row[name]).toBeLessThanOrEqual(100);
            expect(row.rating).toBeGreaterThanOrEqual(1); expect(row.rating).toBeLessThanOrEqual(5);
            expect(row.probability).toBeGreaterThanOrEqual(0); expect(row.probability).toBeLessThanOrEqual(1);
        }
        expect(rows[0]).toMatchObject({ age: 18, customerAge: 18, storage: 0, package_count: 0, message_count: 0 });
        expect(rows[1]).toMatchObject({ age: 80, customerAge: 80, storage: 1000, package_count: 100, message_count: 100, discount_percent: 100, rating: 5, probability: 1, rate: 1000 });
        expect(sampleNumericProfile({ name: 'storage' })).toEqual({ min: 0, max: 1000 });
    });

    it('lets CHECK constraints and explicit numeric overrides replace suggestions', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, age INT CHECK(age BETWEEN 5 AND 10), rating INT CHECK(rating BETWEEN 0 AND 10), probability DECIMAL(5,2) CHECK(probability >= 10));';
        const { tables } = fixture(sql, { t: { columns: { rating: { generator: 'integer', min: 7, max: 8 } } } });
        for (const row of tables.get('t').rows) {
            expect(row.age).toBeGreaterThanOrEqual(5); expect(row.age).toBeLessThanOrEqual(10);
            expect(row.rating).toBeGreaterThanOrEqual(7); expect(row.rating).toBeLessThanOrEqual(8);
            expect(row.probability).toBeGreaterThanOrEqual(10);
        }
        const manual = fixture('CREATE TABLE t(id INT PRIMARY KEY, age INT);', { t: { columns: { age: { generator: 'integer', min: 95, max: 100 } } } });
        expect(manual.tables.get('t').rows.every(row => row.age >= 95 && row.age <= 100)).toBe(true);
    });

    it('emits a valid deterministic short reserved email instead of truncating it', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, email VARCHAR(15) UNIQUE NOT NULL);';
        const first = fixture(sql); const second = fixture(sql);
        expect(first.generated.sql).toBe(second.generated.sql);
        const emails = first.tables.get('t').rows.map(row => row.email);
        expect(new Set(emails).size).toBe(emails.length);
        for (const email of emails) { expect(email.length).toBeLessThanOrEqual(15); expect(email).toMatch(/^[a-z0-9]+@example\.com$/); }
        expect(() => fixture('CREATE TABLE t(email VARCHAR(12) NOT NULL);')).toThrow(/too short for a valid email/);
    });

    it.each([
        ['email', 'email', 'VARCHAR(12)'], ['website', 'url', 'VARCHAR(8)'], ['uid', 'uuid', 'VARCHAR(12)'],
        ['payload', 'json', 'VARCHAR(8)'], ['phone', 'phone', 'VARCHAR(5)'], ['sku', 'sku', 'VARCHAR(3)'],
        ['color', 'color', 'VARCHAR(3)'], ['date', 'date', 'VARCHAR(6)'], ['ip', 'ip', 'VARCHAR(5)'],
    ])('never truncates %s into a malformed %s', (name, generator, type) => {
        expect(() => scalar(name, type, generator)).toThrow(/too short for a valid/);
    });

    it('does not rewrite explicit custom values and preserves Unicode code points in human text', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, name VARCHAR(3), email VARCHAR(20));';
        const { tables } = fixture(sql, { t: { columns: { name: { generator: 'choice', choices: ['你好呀'] }, email: { generator: 'choice', choices: ['custom@sample.test'] } } } });
        expect(tables.get('t').rows[0]).toMatchObject({ name: '你好呀', email: 'custom@sample.test' });
        const random = createSampleRandom('unicode');
        const value = sampleValue({ column: { name: 'name', type: 'VARCHAR(3)' }, config: { generator: 'name' }, ordinal: 0, random, person: { fullName: '🧑🏾Alice' }, unique: false, hints: {} });
        expect([...value]).toHaveLength(3); expect(value).toBe('🧑🏾A');
    });

    it.each(['vi', 'fr-FR', 'ja-JP', 'ko-KR', 'ar-SA', 'en'])('generates complete %s descriptions and products without random word concatenation', locale => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, description TEXT, product_name TEXT, email VARCHAR(100));';
        const { tables } = fixture(sql, {}, { locale });
        const vocabulary = sampleLocaleVocabulary(locale);
        for (const row of tables.get('t').rows) {
            expect(vocabulary.descriptions).toContain(row.description);
            expect(vocabulary.products).toContain(row.product_name);
            expect(row.description).not.toContain('(sample');
            expect(row.email).toMatch(/^[a-z0-9.]+@example\.com$/);
        }
    });
});
