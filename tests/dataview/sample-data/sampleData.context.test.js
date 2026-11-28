import { describe, expect, it } from 'vitest';
import { generateSampleData, inspectSampleSchema } from '@/features/data-view/lib/sampleData';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';
import { inferSampleGenerator, sampleNumericProfile } from '@/features/data-view/lib/sampleDataInference';
import { sampleStatusChoices, sampleCategoryLabels, sampleHttpStatusChoices } from '@/features/data-view/lib/sampleDataDomains';

function fixture(sql, overrides = {}, { dialect = 'auto', seed = 'contextual', ...options } = {}) {
    const model = inspectSampleSchema(sql, dialect);
    expect(model.errors).toEqual([]);
    const tables = Object.fromEntries(model.tables.map(table => [table.name, { enabled: true, count: 24, ...overrides[table.name] }]));
    const generated = generateSampleData({ sql, dialect, seed, tables, ...options });
    const result = createSqlExecutor({ dialect }).execute(sql + '\n' + generated.sql);
    expect(result.log.filter(entry => entry.type === 'error')).toEqual([]);
    return { generated, tables: result.tables };
}

describe('conservative contextual sample generation', () => {
    it('uses sensible quantity and nonnegative money profiles without substring matches', () => {
        const sql = 'CREATE TABLE inventory(id INT PRIMARY KEY, unit_price DECIMAL(8,2), unit_cost DECIMAL(8,2), total_amount DECIMAL(8,2), quantity INT, qty INT, stock INT, package_count INT, message_count INT, account INT, storage INT, discount INT);';
        const { tables } = fixture(sql); const rows = tables.get('inventory').rows;
        expect(rows[0]).toMatchObject({ unit_price: 0, unit_cost: 0, total_amount: 0, quantity: 0, qty: 0, stock: 0, package_count: 0 });
        expect(rows[1]).toMatchObject({ unit_price: 500, unit_cost: 250, total_amount: 1000, quantity: 100, qty: 100, stock: 100, package_count: 100, message_count: 100, account: 1000, storage: 1000, discount: 1000 });
        for (const row of rows) {
            expect(row.unit_price >= 0 && row.unit_price <= 500).toBe(true);
            expect(row.unit_cost >= 0 && row.unit_cost <= 250).toBe(true);
            expect(row.total_amount >= 0 && row.total_amount <= 1000).toBe(true);
            expect(row.quantity >= 0 && row.quantity <= 100).toBe(true);
        }
        expect(sampleNumericProfile({ name: 'wholesalePrice' })).toEqual({ min: 0, max: 500 });
        expect(sampleNumericProfile({ name: 'costume' })).toEqual({ min: 0, max: 1000 });
        expect(sampleNumericProfile({ name: 'discount' })).toEqual({ min: 0, max: 1000 });
    });

    it('retains explicit negative money ranges and SQL bounds instead of imposing suggestions', () => {
        const sql = 'CREATE TABLE t(id INT PRIMARY KEY, amount DECIMAL(8,2) CHECK(amount BETWEEN -50 AND -1), quantity INT CHECK(quantity BETWEEN 200 AND 205), price DECIMAL(8,2));';
        const { tables } = fixture(sql, { t: { columns: { price: { generator: 'decimal', min: -10, max: -2 } } } });
        for (const row of tables.get('t').rows) {
            expect(row.amount >= -50 && row.amount <= -1).toBe(true);
            expect(row.quantity >= 200 && row.quantity <= 205).toBe(true);
            expect(row.price >= -10 && row.price <= -2).toBe(true);
        }
    });

    it.each([
        ['http_status', 'logs', 'INT', 'httpStatus'], ['http_status_code', 'events', 'INT', 'httpStatus'],
        ['http_code', 'events', 'VARCHAR(3)', 'httpStatus'], ['response_status', 'events', 'INT', 'httpStatus'],
        ['response_status_code', 'events', 'INT', 'httpStatus'], ['status_code', 'api_requests', 'INT', 'httpStatus'],
        ['status_code', 'http_access_logs', 'VARCHAR(3)', 'httpStatus'],
        ['status_code', 'orders', 'INT', 'integer'], ['status_code', 'finance', 'INT', 'integer'],
        ['code', 'api_requests', 'INT', 'integer'], ['response_count', 'events', 'INT', 'integer'],
        ['http_status_id', 'events', 'TEXT', 'sequence'], ['http_status', 'events', 'BOOLEAN', 'boolean'],
        ['http_status', 'events', 'UUID', 'uuid'], ['http_status', 'events', 'TIMESTAMP', 'datetime'],
    ])('infers %s in %s (%s) as %s with explicit HTTP context only', (name, tableName, type, expected) => {
        expect(inferSampleGenerator({ name, tableName, type })).toBe(expected);
    });

    it('generates diverse valid HTTP codes for integers and three-character text', () => {
        const sql = 'CREATE TABLE api_requests(id INT PRIMARY KEY, status_code INT, response_status_code VARCHAR(3), http_code INT);';
        const { tables, generated } = fixture(sql);
        const allowed = new Set(sampleHttpStatusChoices({ type: 'INT' }));
        const rows = tables.get('api_requests').rows;
        expect(new Set(rows.map(row => row.status_code)).size).toBeGreaterThan(12);
        for (const row of rows) {
            expect(allowed.has(row.status_code)).toBe(true);
            expect(allowed.has(Number(row.response_status_code))).toBe(true);
            expect(row.response_status_code).toMatch(/^\d{3}$/);
            expect(allowed.has(row.http_code)).toBe(true);
        }
        expect(fixture(sql).generated.sql).toBe(generated.sql);
    });

    it('respects HTTP CHECKs and unique-domain exhaustion without inventing response codes', () => {
        const sql = 'CREATE TABLE requests(id INT PRIMARY KEY, http_status INT CHECK(http_status BETWEEN 200 AND 299));';
        const { tables } = fixture(sql);
        expect(tables.get('requests').rows.every(row => [200, 201, 202, 204, 206].includes(row.http_status))).toBe(true);
        const uniqueSql = 'CREATE TABLE requests(id INT PRIMARY KEY, http_status TINYINT UNIQUE);';
        const result = fixture(uniqueSql, { requests: { count: 4 } });
        expect(new Set(result.tables.get('requests').rows.map(row => row.http_status))).toEqual(new Set([100, 101, 102, 103]));
        expect(() => fixture(uniqueSql, { requests: { count: 5 } })).toThrow(/HTTP status.*exhausted/);
        const explicit = fixture(sql, { requests: { columns: { http_status: { generator: 'integer', min: 250, max: 250 } } } });
        expect(explicit.tables.get('requests').rows.every(row => row.http_status === 250)).toBe(true);
    });

    it('keeps primary keys and explicit numeric identities before HTTP semantics', () => {
        expect(inferSampleGenerator({ name: 'http_status', tableName: 'requests', type: 'INT', pk: true })).toBe('sequence');
        expect(inferSampleGenerator({ name: 'payment_id', tableName: 'payments', type: 'NUMERIC(10,0)' })).toBe('sequence');
        const { tables } = fixture('CREATE TABLE requests(http_status INT PRIMARY KEY); CREATE TABLE payments(payment_id NUMERIC(10,0) PRIMARY KEY);');
        expect(tables.get('requests').rows.map(row => row.http_status)).toEqual(Array.from({ length: 24 }, (_, index) => index + 1));
        expect(tables.get('payments').rows.map(row => row.payment_id)).toEqual(Array.from({ length: 24 }, (_, index) => index + 1));
    });

    it('generates category and tag labels instead of personal names, including explicit label fields', () => {
        const sql = 'CREATE TABLE categories(id INT PRIMARY KEY, name TEXT UNIQUE); CREATE TABLE tags(id INT PRIMARY KEY, name TEXT UNIQUE); CREATE TABLE products(id INT PRIMARY KEY, category_name TEXT, tag_name TEXT);';
        const { tables } = fixture(sql);
        const categoryPool = sampleCategoryLabels({ name: 'name', tableName: 'categories' });
        const tagPool = sampleCategoryLabels({ name: 'name', tableName: 'tags' });
        for (const row of tables.get('categories').rows) expect(categoryPool.some(label => row.name.startsWith(label))).toBe(true);
        for (const row of tables.get('tags').rows) expect(tagPool.some(label => row.name.startsWith(label))).toBe(true);
        expect(new Set(tables.get('categories').rows.map(row => row.name)).size).toBe(24);
        expect(new Set(tables.get('tags').rows.map(row => row.name)).size).toBe(24);
        for (const row of tables.get('products').rows) {
            expect(categoryPool).toContain(row.category_name);
            expect(tagPool).toContain(row.tag_name);
        }
    });

    it.each(['users', 'accounts', 'orders', 'payments', 'shipping', 'tasks'])('uses coherent %s status vocabulary and keeps values diverse', tableName => {
        const sql = `CREATE TABLE ${tableName}(id INT PRIMARY KEY, status TEXT);`;
        const { tables } = fixture(sql);
        const allowed = sampleStatusChoices({ name: 'status', tableName });
        const statuses = tables.get(tableName).rows.map(row => row.status);
        expect(new Set(statuses)).toEqual(new Set(allowed));
        for (const status of statuses) expect(allowed).toContain(status);
    });

    it('uses a field-specific status context before the table context without substring matches', () => {
        expect(sampleStatusChoices({ name: 'payment_status', tableName: 'orders' })).toEqual(sampleStatusChoices({ name: 'status', tableName: 'payments' }));
        expect(sampleStatusChoices({ name: 'shipping_status', tableName: 'orders' })).toEqual(sampleStatusChoices({ name: 'status', tableName: 'shipping' }));
        expect(sampleStatusChoices({ name: 'status', tableName: 'taskmaster' })).toEqual(sampleStatusChoices({ name: 'status', tableName: 'unknown' }));
        expect(sampleStatusChoices({ name: 'status', tableName: 'membership' })).toEqual(sampleStatusChoices({ name: 'status', tableName: 'unknown' }));
    });

    it('gives enum/CHECK/custom choices priority over every contextual default', () => {
        const sql = "CREATE TYPE payment_state AS ENUM('ready','settled'); CREATE TABLE payments(id INT PRIMARY KEY, status payment_state NOT NULL); CREATE TABLE orders(id INT PRIMARY KEY, status TEXT CHECK(status IN ('review','accepted'))); CREATE TABLE users(id INT PRIMARY KEY, status TEXT); CREATE TABLE categories(id INT PRIMARY KEY, name TEXT);";
        const { tables } = fixture(sql, {
            users: { columns: { status: { generator: 'choice', choices: ['custom_status'] } } },
            categories: { columns: { name: { generator: 'choice', choices: ['Custom label'] } } },
        });
        expect(tables.get('payments').rows.every(row => ['ready', 'settled'].includes(row.status))).toBe(true);
        expect(tables.get('orders').rows.every(row => ['review', 'accepted'].includes(row.status))).toBe(true);
        expect(tables.get('users').rows.every(row => row.status === 'custom_status')).toBe(true);
        expect(tables.get('categories').rows.every(row => row.name === 'Custom label')).toBe(true);
    });
});
