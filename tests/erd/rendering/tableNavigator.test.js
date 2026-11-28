// @vitest-environment jsdom
/** Search is metadata-only, bounded in the DOM and safe for arbitrary SQL identifiers. */
import { afterEach, describe, expect, it } from 'vitest';
import { createTableNavigatorIndex, navigatorMatchRanges, searchTableNavigator } from '@/lib/erd-renderer/tableNavigator.js';
import { getTableNavigatorState, renderTableNavigatorView } from '@/lib/erd-renderer/tableNavigatorView.js';
import { formatMessage } from '@/utils/formatMessage';

const schema = { tables: [
    { name: 'public.users', columns: [{ name: 'id', type: 'UUID', pk: true }, { name: 'email', type: 'VARCHAR(255)', constraints: ['NN', 'UQ'] }, { name: 'display_name', type: 'TEXT' }] },
    { name: 'orders', columns: [{ name: 'id', type: 'INTEGER', pk: true }, { name: 'user_id', type: 'UUID', fk: true }] },
    { name: '__proto__', columns: [{ name: 'Người dùng', type: 'TEXT' }] },
], relations: [{ from: { table: 'orders', column: 'user_id' }, to: { table: 'public.users', column: 'id' } }, { from: { table: 'public.users', column: 'id' }, to: { table: 'public.users', column: 'id' } }, {}] };
const index = createTableNavigatorIndex(schema, { orders: { title: 'Billing schema' } });
const groups = [{ name: 'Identity', tableNames: ['public.users'] }];
afterEach(() => document.body.replaceChildren());

describe('prepared schema search', () => {
    it('keeps alphabetical defaults, counts a self relationship once and preserves input metadata', () => {
        const before = JSON.stringify(schema);
        expect(searchTableNavigator(index).map(result => result.table.name)).toEqual(['__proto__', 'orders', 'public.users']);
        expect(index.find(table => table.name === 'public.users')).toMatchObject({ relationCount: 2, primaryCount: 1 });
        expect(index.find(table => table.name === '__proto__').owner).toBeNull();
        expect(JSON.stringify(schema)).toBe(before);
        expect(createTableNavigatorIndex({}, null)).toEqual([]);
    });
    it.each([
        ['email', 'public.users', ['email']], ['USERS email', 'public.users', ['email']],
        ['uuid fk', 'orders', ['user_id']], ['primary key', 'orders', ['id']],
        ['varchar', 'public.users', ['email']], ['not null', 'public.users', ['email']],
        ['billing user_id', 'orders', ['user_id']], ['Identity email', 'public.users', ['email']],
        ['nguoi dung', '__proto__', ['Người dùng']],
        ['public.users.email', 'public.users', ['email']],
    ])('matches %s in table/column/type/key/owner/group context', (query, name, columns) => {
        const result = searchTableNavigator(index, query, groups).find(result => result.table.name === name);
        expect(result.columns.map(column => column.name)).toEqual(columns);
    });
    it('ranks exact table names first, returns all their columns and handles missing/literal punctuation matches', () => {
        const result = searchTableNavigator(index, 'orders');
        expect(result[0]).toMatchObject({ tableMatch: true, table: { name: 'orders' } });
        expect(result[0].columns).toHaveLength(2);
        expect(searchTableNavigator(index, '[')).toEqual([]);
        expect(searchTableNavigator(index, 'no such column')).toEqual([]);
        expect(navigatorMatchRanges('customer_id', 'customer id')).toEqual([[0, 8], [9, 11]]);
        expect(navigatorMatchRanges('aaaa', 'aa aaa')).toEqual([[0, 4]]);
        expect(navigatorMatchRanges('İ_email', 'email')).toEqual([]);
    });
    it('prefers an exact attribute to a generic source-tab title that contains the same word', () => {
        const prepared = createTableNavigatorIndex(schema, { orders: { title: 'Email service' }, 'public.users': { title: 'Email service' } });
        expect(searchTableNavigator(prepared, 'email')[0]).toMatchObject({ tableMatch: false, table: { name: 'public.users' }, columns: [{ name: 'email' }] });
    });
});

function view(prepared = index, query = '', list = null) {
    if (!list) { list = document.createElement('div'); list.id = 'table-nav-list'; document.body.append(list); }
    renderTableNavigatorView({ list, results: searchTableNavigator(prepared, query, groups), total: prepared.length, query, selectedName: 'orders', getColor: () => '#2c70ed', translate: formatMessage });
    return list;
}

describe('table/attribute result cards', () => {
    it('reveals a new attribute query after a previous result was deliberately collapsed', () => {
        const list = view(index, 'email');
        getTableNavigatorState(list).expanded.set('public.users', false);
        view(index, 'email', list);
        expect(list.querySelectorAll('.table-nav-column')).toHaveLength(0);
        view(index, 'display_name', list);
        expect(list.querySelector('.table-nav-column-name')).toHaveTextContent('display_name');
        expect(list.querySelector('.table-nav-expand')).toHaveAttribute('aria-expanded', 'true');
    });
    it('keeps the legacy total badge when every table matches, including an empty schema', () => {
        const badge = document.createElement('div'); badge.id = 'table-nav-count'; document.body.append(badge);
        let list = view([], 'email'); expect(badge.textContent).toBe('0');
        list = view(index, 'email', list); expect(badge.textContent).toBe('1/3');
        view(index, '', list); expect(badge.textContent).toBe('3');
    });
    it('opens matching attributes automatically, shows types/badges and keeps table navigation separate', () => {
        const list = view(index, 'email');
        expect(list.querySelector('.table-nav-item').dataset.tableName).toBe('public.users');
        expect(list.querySelector('.table-nav-column')).toHaveAccessibleName('public.users.email · VARCHAR(255) · NN, UQ');
        expect(list.querySelector('.table-nav-column-name mark')).toHaveTextContent('email');
        expect(list.querySelector('.table-nav-expand')).toHaveAttribute('aria-expanded', 'true');
        expect(list.querySelector('button button')).toBeNull();
        expect(list.querySelector('.table-nav-item.active')).toBeNull();
    });
    it('never treats hostile identifiers, types or owner titles as HTML', () => {
        const name = '<img src=x onerror=alert(1)>', type = '<svg onload=alert(1)>', column = '<b>name</b>';
        const hostile = createTableNavigatorIndex({ tables: [{ name, columns: [{ name: column, type }] }] }, { [name]: { title: '<script>alert(1)</script>' } });
        const list = view(hostile, 'name');
        expect(list.querySelector('.table-nav-name').textContent).toBe(name);
        expect(list.querySelector('.table-nav-column-name').textContent).toBe(column);
        expect(list.querySelector('img, script, b, svg[onload]')).toBeNull();
    });
    it('bounds large result sets, reveals more on demand and restores exact column focus across rerenders', () => {
        const many = createTableNavigatorIndex({ tables: Array.from({ length: 200 }, (_, table) => ({ name: `t${table}`, columns: Array.from({ length: 100 }, (_, column) => ({ name: `c${column}`, type: 'TEXT' })) })) });
        const list = view(many);
        expect(list.querySelectorAll('.table-nav-item')).toHaveLength(60);
        expect(list.querySelectorAll('.table-nav-column')).toHaveLength(0);
        getTableNavigatorState(list).expanded.set('t0', true); view(many, '', list);
        expect(list.querySelectorAll('.table-nav-column')).toHaveLength(8);
        getTableNavigatorState(list).columnLimits.set('t0', 28); view(many, '', list);
        expect(list.querySelectorAll('.table-nav-column')).toHaveLength(28);
        const target = list.querySelector('[data-column-name="c9"]'); target.focus();
        view(many, '', list);
        expect(document.activeElement).toHaveAttribute('data-column-name', 'c9');
        view(many, 'c99', list);
        expect(list.querySelectorAll('.table-nav-column')).toHaveLength(60);
        expect(getTableNavigatorState(list).columnLimits.size).toBe(0);
    });
});
