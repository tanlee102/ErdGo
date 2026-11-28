/** Context enrichments are defaults only: native types, SQL constraints and explicit picks win. */
import { describe, expect, it } from 'vitest';
import { generateSampleData, inspectSampleSchema } from '@/features/data-view/lib/sampleData';
import { inferSampleGenerator, isSampleHttpStatus, sampleTableName } from '@/features/data-view/lib/sampleDataInference';
import { sampleCategoryLabels, sampleStatusChoices } from '@/features/data-view/lib/sampleDataDomains';
import { SAMPLE_NAME_DICTIONARIES } from '@/features/data-view/lib/sampleDataGenerators';
import { sampleLocaleVocabulary } from '@/features/data-view/lib/sampleDataLocale';
import { cohereSampleTemporalValues } from '@/features/data-view/lib/sampleDataTemporal';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

let DatabaseSync;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* Optional outside Node 24. */ }

function fixture(sql, { dialect = 'postgres', locale = 'en', count = 24, columns = {} } = {}) {
    const model = inspectSampleSchema(sql, dialect);
    expect(model.errors).toEqual([]);
    const options = { sql, dialect, locale, seed: 'context-enrichment', tables: Object.fromEntries(model.tables.map(table => [table.name, { enabled: true, count, columns: columns[table.name] || {} }])) };
    const generated = generateSampleData(options);
    const replay = createSqlExecutor({ dialect }).execute(`${sql}\n${generated.sql}`);
    expect(replay.log.filter(entry => entry.type === 'error')).toEqual([]);
    return { options, generated, tables: replay.tables };
}

const field = (name, type = 'TEXT', tableName = 'records', extra = {}) => ({ name, type, tableName, ...extra });

describe('rich sample domains with conservative business context', () => {
    it('keeps only the table leaf as context and never borrows meanings from its schema', () => {
        expect(sampleTableName('payments.users')).toBe('users');
        expect(sampleStatusChoices(field('status', 'TEXT', 'payments.users'))).toEqual(sampleStatusChoices(field('status', 'TEXT', 'users')));
        expect(sampleStatusChoices(field('payment_status', 'TEXT', 'crm.invoices'))).toEqual(sampleStatusChoices(field('status', 'TEXT', 'payments')));
        expect(isSampleHttpStatus(field('status_code', 'INT', 'api.orders'))).toBe(false);
        expect(isSampleHttpStatus(field('status_code', 'INT', 'warehouse.api_requests'))).toBe(true);
        expect(sampleCategoryLabels(field('name', 'TEXT', 'tags.categories'))).toEqual(sampleCategoryLabels(field('name', 'TEXT', 'categories')));
        const { tables } = fixture('CREATE TABLE payments.users(id INT PRIMARY KEY, status TEXT);');
        expect(tables.get('users').rows.every(row => sampleStatusChoices(field('status', 'TEXT', 'users')).includes(row.status))).toBe(true);
    });

    it.each([
        ['invoices', ['draft', 'issued', 'sent', 'partially_paid', 'paid', 'overdue', 'void']],
        ['subscriptions', ['trialing', 'active', 'paused', 'past_due', 'cancelled', 'expired']],
        ['projects', ['planned', 'active', 'on_hold', 'completed', 'cancelled', 'archived']],
        ['support_tickets', ['open', 'pending', 'in_progress', 'waiting_on_customer', 'resolved', 'closed']],
    ])('generates each useful %s status without mixing another workflow', (tableName, expected) => {
        const { tables } = fixture(`CREATE TABLE ${tableName}(id INT PRIMARY KEY, status TEXT NOT NULL);`, { count: 28 });
        expect(new Set(tables.get(tableName).rows.map(row => row.status))).toEqual(new Set(expected));
    });

    it('uses valid shorter statuses when a native text field cannot fit its full contextual pool', () => {
        const sql = 'CREATE TABLE invoices(id INT PRIMARY KEY, status VARCHAR(4) UNIQUE NOT NULL);';
        expect(fixture(sql, { count: 3 }).tables.get('invoices').rows.map(row => row.status).sort()).toEqual(['paid', 'sent', 'void']);
        expect(() => fixture(sql, { count: 4 })).toThrow(/status domain is exhausted/);
        expect(() => fixture('CREATE TABLE invoices(status VARCHAR(2) NOT NULL);', { count: 1 })).toThrow(/no status values fit/);
    });

    it('retains native type, explicit enum, CHECK and custom-list precedence', () => {
        const sql = "CREATE TYPE lifecycle AS ENUM('manual_a','manual_b'); CREATE TABLE invoices(id INT PRIMARY KEY, status lifecycle NOT NULL, invoice_state INT, support_status TEXT CHECK(support_status IN ('new','old')), payment_status TEXT);";
        const { tables } = fixture(sql, { columns: { invoices: { payment_status: { generator: 'choice', choices: ['manual_paid'] } } } });
        for (const row of tables.get('invoices').rows) {
            expect(['manual_a', 'manual_b']).toContain(row.status);
            expect(typeof row.invoice_state).toBe('number');
            expect(['new', 'old']).toContain(row.support_status);
            expect(row.payment_status).toBe('manual_paid');
        }
    });

    it('offers 48 distinct category and tag labels and honors an explicit field before the table', () => {
        const categories = sampleCategoryLabels(field('name', 'TEXT', 'categories'));
        const tags = sampleCategoryLabels(field('name', 'TEXT', 'tags'));
        expect(categories).toHaveLength(48); expect(new Set(categories).size).toBe(48);
        expect(tags).toHaveLength(48); expect(new Set(tags).size).toBe(48);
        expect(sampleCategoryLabels(field('category_name', 'TEXT', 'tags'))).toBe(categories);
        expect(sampleCategoryLabels(field('tag_name', 'TEXT', 'categories'))).toBe(tags);
        const { tables } = fixture('CREATE TABLE tags(id INT PRIMARY KEY, category_name TEXT, tag_name TEXT, name TEXT);', { count: 48 });
        for (const row of tables.get('tags').rows) {
            expect(categories).toContain(row.category_name); expect(tags).toContain(row.tag_name); expect(tags).toContain(row.name);
        }
        expect(new Set(tables.get('tags').rows.map(row => row.category_name)).size).toBeGreaterThan(24);
    });

    it.each([
        ['display_name', 'products', 'product'], ['display_name', 'companies', 'company'],
        ['legal_name', 'organizations', 'company'], ['display_name', 'departments', 'department'],
        ['display_name', 'tags', 'label'], ['display_name', 'users', 'name'],
        ['business_name', 'records', 'company'], ['position_title', 'employees', 'jobTitle'],
        ['state', 'shipping_addresses', 'sentence'], ['state', 'locations', 'sentence'],
        ['invoice_state', 'records', 'status'], ['state', 'projects', 'status'],
        ['status_code', 'api.orders', 'integer'],
    ])('infers %s in %s as %s using clear context', (name, tableName, expected) => {
        const type = name === 'status_code' ? 'INT' : 'TEXT';
        expect(inferSampleGenerator(field(name, type, tableName))).toBe(expected);
        expect(inferSampleGenerator(field(`${name}_id`, 'UUID', tableName))).toBe('uuid');
    });

    it('keeps geographic state generic instead of claiming a workflow status is a region', () => {
        const { tables } = fixture('CREATE TABLE addresses(id INT PRIMARY KEY, state TEXT, status TEXT);');
        const vocabulary = sampleLocaleVocabulary();
        for (const row of tables.get('addresses').rows) expect(vocabulary.descriptions).toContain(row.state);
        expect(inferSampleGenerator(field('state', 'INT', 'addresses'))).toBe('integer');
        expect(inferSampleGenerator(field('state', 'TEXT', 'addresses', { isEnum: true }))).toBe('choice');
    });
});

describe('complete multilingual sample additions', () => {
    it.each(['en', 'vi'])('adds varied service/retail products and complete %s prose', locale => {
        const vocabulary = sampleLocaleVocabulary(locale);
        expect(vocabulary.products.length).toBeGreaterThanOrEqual(locale === 'vi' ? 36 : 375);
        expect(vocabulary.descriptions.length).toBeGreaterThanOrEqual(locale === 'vi' ? 36 : 104);
        expect(new Set(vocabulary.products).size).toBe(vocabulary.products.length);
        expect(new Set(vocabulary.descriptions).size).toBe(vocabulary.descriptions.length);
        expect(vocabulary.products).toContain(locale === 'vi' ? 'Dịch vụ tự động lập hóa đơn' : 'Invoice automation service');
        expect(vocabulary.descriptions).toContain(locale === 'vi' ? 'Lịch hẹn bao gồm thông báo xác nhận và lời nhắc.' : 'The appointment includes a confirmation and a reminder.');
    });

    it.each(SAMPLE_NAME_DICTIONARIES.map(item => item.id))('keeps enriched %s generation deterministic and inside its chosen vocabulary', locale => {
        const { generated, tables, options } = fixture('CREATE TABLE products(id INT PRIMARY KEY, display_name TEXT, description TEXT);', { locale, count: 12 });
        const vocabulary = sampleLocaleVocabulary(locale);
        expect(generateSampleData(options).sql).toBe(generated.sql);
        for (const row of tables.get('products').rows) {
            expect(vocabulary.products).toContain(row.display_name);
            expect(vocabulary.descriptions).toContain(row.description);
        }
    });
});

const dateColumn = (name, type = 'DATE', extra = {}) => ({ name, type, ...extra });
describe('automatic start/end chronology', () => {
    it.each([
        ['start_date', 'end_date', 'DATE'], ['starts_at', 'ends_at', 'TIMESTAMP'],
        ['started_at', 'ended_at', 'DATETIME2'], ['starts_on', 'ends_on', 'TEXT'],
        ['project_start_date', 'project_end_date', 'VARCHAR(10)'],
    ])('keeps automatic %s before %s without changing date shape', (start, end, type) => {
        const values = { [start]: type === 'TIMESTAMP' || type === 'DATETIME2' ? '2025-04-01 12:00:00' : '2025-04-01', [end]: type === 'TIMESTAMP' || type === 'DATETIME2' ? '2024-01-01 00:00:00' : '2024-01-01' };
        const columns = [dateColumn(start, type), dateColumn(end, type)];
        cohereSampleTemporalValues({ columns, values });
        expect(values[end]).toBe(values[start]);
    });

    it('keeps native timestamps authoritative even when names end in date/on', () => {
        const values = { start_date: '2025-04-01 12:00:00', end_date: '2024-01-01 00:00:00' };
        cohereSampleTemporalValues({ columns: [dateColumn('start_date', 'TIMESTAMP'), dateColumn('end_date', 'TIMESTAMP')], values });
        expect(values.end_date).toBe('2025-04-01 12:00:00');
    });

    it.each([
        { settings: { ends_at: { generator: 'datetime' } } },
        { settings: { starts_at: { startDate: '2025-01-01' } } },
        { end: { unique: true } }, { end: { fk: true } }, { end: { check: ['constraint'] } }, { end: { temporalConstrained: true } },
    ])('preserves explicit or constrained end values %j', ({ settings = {}, end = {} }) => {
        const values = { starts_at: '2025-04-01 12:00:00', ends_at: '2024-01-01 00:00:00' };
        cohereSampleTemporalValues({ columns: [dateColumn('starts_at', 'TIMESTAMP'), dateColumn('ends_at', 'TIMESTAMP', end)], values, settings });
        expect(values.ends_at).toBe('2024-01-01 00:00:00');
    });

    it('applies matching date pairs through full SQL replay while preserving constrained/manual opposite order', () => {
        const sql = 'CREATE TABLE events(id INT PRIMARY KEY, start_date TEXT, end_date TEXT, starts_at TIMESTAMP, ends_at TIMESTAMP);';
        const { tables } = fixture(sql);
        for (const row of tables.get('events').rows) { expect(row.end_date >= row.start_date).toBe(true); expect(row.ends_at >= row.starts_at).toBe(true); }
        const manual = fixture(sql, { columns: { events: { starts_at: { generator: 'choice', choices: ['2025-01-01 00:00:00'] }, ends_at: { generator: 'choice', choices: ['2024-01-01 00:00:00'] } } } });
        expect(manual.tables.get('events').rows.every(row => row.ends_at < row.starts_at)).toBe(true);
    });

    it('does not impose same-day ordering on time-of-day or unrelated date fields', () => {
        const values = { start_time: '22:00:00', end_time: '06:00:00', arrival_date: '2025-01-01', departure_date: '2024-01-01' };
        const before = { ...values };
        cohereSampleTemporalValues({ columns: [dateColumn('start_time', 'TIME'), dateColumn('end_time', 'TIME'), dateColumn('arrival_date'), dateColumn('departure_date')], values });
        expect(values).toEqual(before);
    });
});

describe.skipIf(!DatabaseSync)('enriched event fixtures in native SQLite', () => {
    it('independently verifies retained date shapes and automatic chronology', () => {
        const sql = 'CREATE TABLE events(id INTEGER PRIMARY KEY, start_date TEXT, end_date TEXT, starts_at TEXT, ends_at TEXT);';
        const { generated } = fixture(sql, { dialect: 'sqlite', count: 40 });
        const db = new DatabaseSync(':memory:');
        try {
            db.exec(sql); db.exec(generated.sql);
            expect(db.prepare('SELECT count(*) AS count FROM events WHERE end_date < start_date OR ends_at < starts_at OR length(end_date) != 10 OR length(ends_at) != 19').get().count).toBe(0);
            expect(db.prepare('SELECT count(*) AS count FROM events').get().count).toBe(40);
        } finally { db.close(); }
    });
});
