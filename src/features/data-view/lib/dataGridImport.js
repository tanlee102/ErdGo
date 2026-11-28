/** Local spreadsheet-to-grid mapping. SQL values and constraints belong to the grid mutation boundary. */
import { DATA_GRID_IMPORT_LIMITS } from './dataGridImportLimits';
export { DATA_GRID_IMPORT_LIMITS } from './dataGridImportLimits';

export function getDataGridImportColumns(table) {
    return (table?.columns || []).filter(column => !column.computed && !column.generatedExpr?.length);
}

export function isRequiredDataGridImportColumn(column) {
    return Boolean((column.pk || column.notNull) && !column.autoIncrement && !column.autoUuid
        && !column.sqliteRowidAlias && column.defaultVal == null);
}

function columnLetter(index) {
    let value = index + 1;
    let result = '';
    while (value > 0) {
        value--;
        result = String.fromCharCode(65 + value % 26) + result;
        value = Math.floor(value / 26);
    }
    return result;
}

/** Header names are hints only: duplicate names deliberately require a manual choice. */
export function prepareDataGridImport(table, sheetRows, { hasHeader = true } = {}) {
    const rows = Array.isArray(sheetRows) ? sheetRows.filter(Array.isArray) : [];
    const columns = getDataGridImportColumns(table);
    const width = rows.reduce((count, row) => Math.max(count, row.length), 0);
    if (width > DATA_GRID_IMPORT_LIMITS.columns || columns.length > DATA_GRID_IMPORT_LIMITS.columns) throw new Error('Import up to 300 source and target columns at a time. Choose a smaller worksheet.');
    const sourceColumns = Array.from({ length: width }, (_, index) => {
        const name = hasHeader ? String(rows[0]?.[index] ?? '').trim() : '';
        return { index, name, label: `${columnLetter(index)}${name ? ` · ${name}` : ''}` };
    });
    const dataRows = (hasHeader ? rows.slice(1) : rows).filter(row => row.some(cell => cell != null && String(cell) !== ''));
    const skippedBlankRows = rows.length - (hasHeader && rows.length ? 1 : 0) - dataRows.length;
    const mapping = Object.fromEntries(columns.map((column, index) => {
        if (!hasHeader) return [column.name, index < width ? index : -1];
        const candidates = sourceColumns.filter(source => source.name && source.name.toLowerCase() === column.name.toLowerCase());
        return [column.name, candidates.length === 1 ? candidates[0].index : -1];
    }));
    return { columns, sourceColumns, rows: dataRows, mapping, skippedBlankRows };
}

/** Preserve leading zeroes, booleans, and literal "NULL". Only an empty cell follows the explicit blank policy. */
export function mapDataGridImportRows({ table, sheetRows, hasHeader = true, mapping, blankPolicy = 'empty' }) {
    const prepared = prepareDataGridImport(table, sheetRows, { hasHeader });
    if (!prepared.rows.length) throw new Error('No data rows to import. Check the worksheet and header setting.');
    if (prepared.rows.length > DATA_GRID_IMPORT_LIMITS.rows) {
        throw new Error(`Import up to ${DATA_GRID_IMPORT_LIMITS.rows.toLocaleString()} rows at a time. This selection has ${prepared.rows.length.toLocaleString()}.`);
    }
    if (!['empty', 'null'].includes(blankPolicy)) throw new Error('Choose how empty cells should be imported.');
    const selected = mapping || prepared.mapping;
    const used = new Set();
    let mappedCount = 0;
    for (const column of prepared.columns) {
        const index = Object.hasOwn(selected, column.name) ? selected[column.name] : -1;
        if (index === -1) continue;
        if (!Number.isInteger(index) || index < 0 || index >= prepared.sourceColumns.length) throw new Error(`Choose a valid source column for ${column.name}.`);
        if (used.has(index)) throw new Error('Each source column can be mapped once. Choose a different source or leave the target column unmapped.');
        used.add(index);
        mappedCount++;
    }
    if (!mappedCount) throw new Error('Map at least one source column before importing.');
    return prepared.rows.map(row => Object.fromEntries(prepared.columns.map(column => {
        const index = Object.hasOwn(selected, column.name) ? selected[column.name] : -1;
        if (index === -1) return [column.name, { mode: 'default', text: '' }];
        const value = row[index];
        const text = value == null ? '' : String(value);
        return [column.name, { mode: text === '' && blankPolicy === 'null' ? 'null' : 'value', text }];
    })));
}

// The local reader owns byte/archive limits and Excel decoding.
// Load it only after a deliberate file/paste action, keeping ordinary Data startup small.
export async function readDataGridImportFile(file) {
    const { parseSpreadsheetFile } = await import('./readDataImportFile.js');
    const workbook = await parseSpreadsheetFile(file);
    // Check every worksheet before mounting its mapping controls.
    for (const sheet of workbook.sheets) prepareDataGridImport(null, sheet.rows);
    return workbook;
}

export function readDataGridImportText(text) {
    return readDataGridImportFile({
        name: 'Pasted data.csv',
        size: new TextEncoder().encode(text).byteLength,
        text: async () => text,
    });
}
