/** Search schema metadata once per renderer; never parse SQL or mutate the document. */
export const NAVIGATOR_TABLE_BATCH = 60;
export const NAVIGATOR_COLUMN_BATCH = 8;
const fold = value => String(value ?? '').normalize('NFKD').replace(/\p{Mark}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
const tokens = query => [...new Set(fold(query).trim().slice(0, 256).split(/\s+/).filter(Boolean))].slice(0, 32);
const containsAll = (text, terms) => terms.every(term => text.includes(term));
const keyWords = { PK: 'primary key', FK: 'foreign key', UQ: 'unique', NN: 'not null', IDX: 'index indexed' };

export function createTableNavigatorIndex(schema = {}, owners = {}) {
    const counts = new Map();
    for (const relation of schema.relations || []) {
        if (!relation?.from?.table || !relation?.to?.table) continue;
        // A self-reference is one attached relationship, not two.
        for (const name of new Set([relation.from.table, relation.to.table])) counts.set(name, (counts.get(name) || 0) + 1);
    }
    return (schema.tables || []).filter(table => typeof table?.name === 'string' && table.name).map(table => {
        const owner = owners && Object.hasOwn(owners, table.name) ? owners[table.name] : null;
        const columns = (table.columns || []).filter(column => typeof column?.name === 'string').map(column => {
            const badges = [...new Set([...(column.pk ? ['PK'] : []), ...(column.fk ? ['FK'] : []), ...(Array.isArray(column.constraints) ? column.constraints : [])].filter(value => typeof value === 'string'))];
            const type = typeof column.type === 'string' ? column.type : '';
            return { name: column.name, nameSearch: fold(column.name), type, badges, search: fold([column.name, type, ...badges, ...badges.map(badge => keyWords[badge] || '')].join(' ')) };
        });
        return { name: table.name, owner, columns, relationCount: counts.get(table.name) || 0,
            primaryCount: columns.filter(column => column.badges.includes('PK')).length,
            search: fold([table.name, owner?.title || ''].join(' ')), nameSearch: fold(table.name) };
    }).sort((a, b) => a.name.localeCompare(b.name));
}

export function searchTableNavigator(index, query = '', groups = []) {
    const terms = tokens(query), phrase = fold(query).trim();
    const memberships = new Map();
    for (const group of groups || []) for (const name of group?.tableNames || []) {
        if (typeof group.name === 'string') memberships.set(name, [...(memberships.get(name) || []), group.name]);
    }
    const results = [];
    for (const table of index) {
        const groupNames = memberships.get(table.name) || [];
        const scope = `${table.search} ${fold(groupNames.join(' '))}`;
        let tableMatch = containsAll(scope, terms);
        let columns = tableMatch ? table.columns : table.columns.filter(column => containsAll(`${scope} ${table.nameSearch}.${column.nameSearch} ${column.search}`, terms));
        const exactColumns = terms.length ? columns.filter(column => column.nameSearch === phrase) : [];
        // A generic owner/group title must not bury an exact attribute hit.
        if (tableMatch && exactColumns.length && !containsAll(table.nameSearch, terms)) { columns = exactColumns; tableMatch = false; }
        if (!tableMatch && !columns.length) continue;
        const score = !terms.length ? 0 : table.nameSearch === phrase ? 100 : exactColumns.length ? 90 : table.nameSearch.startsWith(phrase) ? 80
            : containsAll(table.nameSearch, terms) ? 60 : tableMatch ? 30 : 50;
        results.push({ table, columns, groupNames, score, tableMatch });
    }
    return results.sort((a, b) => b.score - a.score); // Stable alphabetical ties from the prepared index.
}

/** Match ranges use original text offsets; accent-folded matches can remain unmarked. */
export function navigatorMatchRanges(text, query) {
    const source = String(text).toLowerCase(), ranges = [];
    // Some Unicode lowercasing expands characters (e.g. İ). Avoid incorrect
    // offsets into user text; the matching row remains visible without marks.
    if (source.length !== String(text).length) return ranges;
    for (const term of [...new Set(String(query).trim().toLowerCase().slice(0, 256).split(/\s+/).filter(Boolean))]) {
        let start = 0;
        while ((start = source.indexOf(term, start)) !== -1) { ranges.push([start, start + term.length]); start += term.length; }
    }
    ranges.sort((a, b) => a[0] - b[0]);
    return ranges.reduce((merged, range) => {
        const previous = merged.at(-1);
        if (previous && previous[1] >= range[0]) previous[1] = Math.max(previous[1], range[1]);
        else merged.push([...range]);
        return merged;
    }, []);
}
