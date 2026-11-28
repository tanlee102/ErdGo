/** Native popup rows share one scroll region; metadata is always inserted as text. */
import { NAVIGATOR_COLUMN_BATCH, NAVIGATOR_TABLE_BATCH, navigatorMatchRanges } from './tableNavigator.js';
const states = new WeakMap();
export function getTableNavigatorState(list) {
    if (!states.has(list)) states.set(list, { expanded: new Map(), columnLimits: new Map(), tableLimit: NAVIGATOR_TABLE_BATCH, query: '' });
    return states.get(list);
}
const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 9v12"/></svg>';
const chevron = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
function element(tag, className, text) { const node = document.createElement(tag); node.className = className; if (text !== undefined) node.textContent = text; return node; }
function mark(node, text, query) {
    let offset = 0;
    for (const [start, end] of navigatorMatchRanges(text, query)) {
        node.append(document.createTextNode(text.slice(offset, start)), element('mark', '', text.slice(start, end))); offset = end;
    }
    node.append(document.createTextNode(text.slice(offset)));
}
function action(className, name, tableName, columnName) {
    const node = element('button', className); node.type = 'button'; node.dataset.navAction = name;
    if (tableName !== undefined) node.dataset.tableName = tableName;
    if (columnName !== undefined) node.dataset.columnName = columnName;
    return node;
}
export function navigatorFocusKey(node) {
    const target = node?.closest?.('[data-nav-action]');
    return target ? JSON.stringify([target.dataset.navAction, target.dataset.tableName ?? null, target.dataset.columnName ?? null]) : null;
}

export function renderTableNavigatorView({ list, results, total, query, selectedName, getColor, translate: t }) {
    const state = getTableNavigatorState(list);
    if (query !== state.query) {
        // A new search reveals its own matches. Preserve deliberate collapse
        // only while that query is unchanged, including schema refreshes.
        state.expanded.clear(); state.tableLimit = NAVIGATOR_TABLE_BATCH;
        state.columnLimits.clear(); state.query = query;
    }
    const focused = list.contains(document.activeElement) ? navigatorFocusKey(document.activeElement) : null;
    const scrollTop = list.scrollTop;
    const live = new Set(results.map(result => result.table.name));
    for (const name of state.expanded.keys()) if (!live.has(name) && !query) state.expanded.delete(name);
    const fragment = document.createDocumentFragment();
    const count = document.getElementById('table-nav-count');
    if (count) {
        count.textContent = query.trim() && results.length !== total ? `${results.length}/${total}` : String(total);
        count.setAttribute('aria-label', `${t('Tables')}: ${count.textContent}`);
    }
    if (!results.length) fragment.append(element('div', 'table-nav-empty', t(query.trim() ? 'No matching tables or columns.' : 'No tables found')));
    for (const { table, columns, groupNames, tableMatch } of results.slice(0, state.tableLimit)) {
        const expanded = state.expanded.get(table.name) ?? Boolean(query.trim());
        const result = element('section', 'table-nav-result'); result.dataset.tableName = table.name; result.dataset.columnMatch = String(!tableMatch);
        const header = element('div', 'table-nav-result-header');
        const item = action(`table-nav-item${selectedName === table.name ? ' active' : ''}`, 'table', table.name);
        const symbol = element('span', 'table-nav-item-icon'); symbol.innerHTML = icon; symbol.style.setProperty('--table-nav-color', getColor(table.name));
        const content = element('span', 'table-nav-item-content');
        const title = element('span', 'table-nav-name'); title.title = table.name; mark(title, table.name, query);
        const meta = element('span', 'table-nav-meta');
        meta.append(element('span', 'table-nav-meta-tag', t('Columns: {count}', { count: table.columns.length })));
        if (table.relationCount) meta.append(element('span', 'table-nav-meta-tag', `${t('Relationships')}: ${table.relationCount}`));
        if (table.primaryCount) meta.append(element('span', 'table-nav-meta-tag table-nav-key-count', `${table.primaryCount} PK`));
        const context = [...groupNames, table.owner?.title].filter(Boolean).join(' · ');
        if (context) {
            const scope = element('span', 'table-nav-scope');
            scope.title = [...groupNames, table.owner?.title && t('SQL tab: {value0}, line {value1}', { value0: table.owner.title, value1: table.owner.line })].filter(Boolean).join(' · ');
            mark(scope, context, query); content.append(scope);
        }
        content.prepend(title, meta); item.append(symbol, content); header.append(item);
        if (table.columns.length) {
            const toggle = action('table-nav-expand', 'expand', table.name); toggle.innerHTML = chevron;
            toggle.setAttribute('aria-label', `${t('Columns')}: ${table.name}`); toggle.setAttribute('aria-expanded', String(expanded));
            header.append(toggle);
        }
        result.append(header);
        if (expanded) {
            const rows = element('div', 'table-nav-columns'); rows.setAttribute('role', 'group'); rows.setAttribute('aria-label', `${t('Columns')}: ${table.name}`);
            const limit = state.columnLimits.get(table.name) || NAVIGATOR_COLUMN_BATCH;
            for (const column of columns.slice(0, limit)) {
                const row = action('table-nav-column', 'column', table.name, column.name);
                row.setAttribute('aria-label', `${table.name}.${column.name} · ${column.type}${column.badges.length ? ` · ${column.badges.join(', ')}` : ''}`);
                const name = element('span', 'table-nav-column-name'); name.title = column.name; mark(name, column.name, query);
                const type = element('span', 'table-nav-column-type'); type.title = column.type; mark(type, column.type, query);
                const badges = element('span', 'table-nav-column-badges');
                for (const badge of column.badges.slice(0, 4)) {
                    const tag = element('span', `table-nav-key${badge === 'PK' ? ' is-primary' : badge === 'FK' ? ' is-foreign' : ''}`, badge);
                    tag.title = badge === 'PK' ? t('Primary key') : badge === 'FK' ? t('Foreign key') : badge; badges.append(tag);
                }
                row.append(name, type, badges); rows.append(row);
            }
            if (columns.length > limit) { const more = action('table-nav-more', 'columns-more', table.name); more.textContent = `${t('More')} (${columns.length - limit})`; rows.append(more); }
            result.append(rows);
        }
        fragment.append(result);
    }
    if (results.length > state.tableLimit) { const more = action('table-nav-more', 'tables-more'); more.textContent = `${t('More')} (${results.length - state.tableLimit})`; fragment.append(more); }
    list.replaceChildren(fragment); list.scrollTop = scrollTop;
    if (focused) [...list.querySelectorAll('[data-nav-action]')].find(node => navigatorFocusKey(node) === focused)?.focus({ preventScroll: true });
}
