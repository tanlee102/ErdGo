import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { getDataGridImportColumns, isRequiredDataGridImportColumn, mapDataGridImportRows, prepareDataGridImport, readDataGridImportFile, readDataGridImportText } from '@/features/data-view/lib/dataGridImport';
import { prepareDataGridEdit } from '@/features/data-view/lib/dataGridEdits';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

const table = { name: 'users', columns: [
    { name: 'id', type: 'INT', pk: true, autoIncrement: true },
    { name: 'name', type: 'TEXT', notNull: true },
    { name: 'note', type: 'TEXT' },
    { name: 'display', type: 'TEXT', generatedExpr: ['name'] },
] };

describe('Data grid import mapping', () => {
    it('keeps fractional Excel timestamps through mapping and validated SQL replay', async () => {
        const serial = 44927 + (12 * 3600 + 34 * 60 + 56.789) / 86400;
        const bytes = zipSync({
            'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Events" sheetId="1" r:id="rId1"/></sheets></workbook>'),
            'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
            'xl/styles.xml': strToU8('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="22"/></cellXfs></styleSheet>'),
            'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>happened</t></is></c></row><row r="2"><c r="A2" s="1"><v>${serial}</v></c></row></sheetData></worksheet>`),
        });
        const workbook = await readDataGridImportFile({ name: 'events.xlsx', size: bytes.length,
            arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
        const target = { name: 'events', columns: [{ name: 'happened', type: 'TIMESTAMP' }] };
        const rows = mapDataGridImportRows({ table: target, sheetRows: workbook.sheets[0].rows });
        expect(rows[0].happened).toEqual({ mode: 'value', text: '2023-01-01T12:34:56.789Z' });
        const sql = 'CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT, happened TIMESTAMP);';
        const edit = prepareDataGridEdit({ sql, tableName: 'events', action: 'import', rows });
        expect(edit.ok, edit.message).toBe(true);
        const replayed = createSqlExecutor().execute(sql + '\n' + edit.sql);
        expect(replayed.log.filter(entry => entry.type === 'error')).toEqual([]);
        expect(replayed.tables.get('events').rows[0].happened).toBe('2023-01-01T12:34:56.789Z');
    });

    it('matches exact column names without case sensitivity and leaves absent/default columns unmapped', () => {
        const result = prepareDataGridImport(table, [['NOTE', ' Name ', 'unused'], ['001', 'Ada', 'ignored']]);
        expect(result.mapping).toEqual({ id: -1, name: 1, note: 0 });
        expect(result.sourceColumns).toEqual([{ index: 0, name: 'NOTE', label: 'A · NOTE' }, { index: 1, name: 'Name', label: 'B · Name' }, { index: 2, name: 'unused', label: 'C · unused' }]);
        expect(result.columns.map(column => column.name)).toEqual(['id', 'name', 'note']);
        expect(mapDataGridImportRows({ table, sheetRows: [['NOTE', 'Name'], ['001', 'Ada']] })).toEqual([{
            id: { mode: 'default', text: '' }, name: { mode: 'value', text: 'Ada' }, note: { mode: 'value', text: '001' },
        }]);
    });
    it('uses positional mapping when the first row is data and does not discard that row', () => {
        const sheetRows = [['001', 'Ada', 'hello'], ['002', 'Grace', '']];
        const result = mapDataGridImportRows({ table, sheetRows, hasHeader: false });
        expect(result).toHaveLength(2);
        expect(result[0].id).toEqual({ mode: 'value', text: '001' });
        expect(result[0].name.text).toBe('Ada');
        expect(result[1].note).toEqual({ mode: 'value', text: '' });
    });
    it('only converts empty cells to NULL when chosen and never converts literal NULL or other markers', () => {
        const sheetRows = [['name', 'note'], ['Ada', 'NULL'], ['Grace', ''], ['Lin', 'N/A'], ['Bo', false]];
        const empty = mapDataGridImportRows({ table, sheetRows });
        const nullable = mapDataGridImportRows({ table, sheetRows, blankPolicy: 'null' });
        expect(empty[1].note).toEqual({ mode: 'value', text: '' });
        expect(nullable.map(row => row.note)).toEqual([
            { mode: 'value', text: 'NULL' }, { mode: 'null', text: '' }, { mode: 'value', text: 'N/A' }, { mode: 'value', text: 'false' },
        ]);
    });
    it('skips entirely blank rows while retaining zero and false cells', () => {
        const rows = [['name'], ['Ada'], [''], [null], [0], [false], ['  ']];
        const prepared = prepareDataGridImport(table, rows);
        expect(prepared.skippedBlankRows).toBe(2);
        expect(prepared.rows).toEqual([['Ada'], [0], [false], ['  ']]);
    });
    it('does not guess duplicate headers and rejects duplicate manual source assignments', () => {
        expect(prepareDataGridImport(table, [['name', 'NAME'], ['Ada', 'Grace']]).mapping.name).toBe(-1);
        expect(() => mapDataGridImportRows({ table, sheetRows: [['name'], ['Ada']], mapping: { id: -1, name: 0, note: 0 } })).toThrow('Each source column can be mapped once');
    });
    it('supports manual mapping and rejects invalid/out-of-range source indexes', () => {
        const options = { table, sheetRows: [['Full name'], ['Ada']] };
        expect(mapDataGridImportRows({ ...options, mapping: { name: 0 } })[0].name.text).toBe('Ada');
        for (const index of [1, -2, 0.5, '0', undefined]) {
            expect(() => mapDataGridImportRows({ ...options, mapping: { name: index } })).toThrow('Choose a valid source column');
        }
        expect(() => mapDataGridImportRows(options)).toThrow('Map at least one');
    });
    it('rejects more than 1,000 data rows without truncating or producing a partial batch', () => {
        const sheetRows = [['name'], ...Array.from({ length: 1001 }, (_, i) => [`Name ${i}`])];
        expect(() => mapDataGridImportRows({ table, sheetRows })).toThrow('This selection has 1,001');
        expect(mapDataGridImportRows({ table, sheetRows: sheetRows.slice(0, 1001) })).toHaveLength(1000);
    });
    it('handles prototype-like SQL identifiers as own data keys', () => {
        const special = { name: 'constructor', columns: [{ name: '__proto__' }, { name: 'constructor' }] };
        const rows = mapDataGridImportRows({ table: special, sheetRows: [['__proto__', 'constructor'], ['safe', 'also safe']] });
        expect(Object.hasOwn(rows[0], '__proto__')).toBe(true);
        expect(rows[0].__proto__).toEqual({ mode: 'value', text: 'safe' });
        expect(rows[0].constructor.text).toBe('also safe');
    });
    it('omits computed columns and marks only columns that need an explicit value as required', () => {
        expect(getDataGridImportColumns({ columns: [...table.columns, { name: 'otherComputed', computed: true }] }).map(column => column.name)).toEqual(['id', 'name', 'note']);
        expect(isRequiredDataGridImportColumn(table.columns[0])).toBe(false);
        expect(isRequiredDataGridImportColumn(table.columns[1])).toBe(true);
        for (const column of [{ notNull: true, defaultVal: '0' }, { pk: true, autoUuid: true }, { pk: true, sqliteRowidAlias: true }, { name: 'optional' }]) expect(isRequiredDataGridImportColumn(column)).toBe(false);
    });
    it('reports empty sheets and invalid blank policies', () => {
        expect(() => mapDataGridImportRows({ table, sheetRows: [['name']] })).toThrow('No data rows');
        expect(() => mapDataGridImportRows({ table, sheetRows: [['name'], ['Ada']], blankPolicy: 'infer' })).toThrow('Choose how empty cells');
    });
    it('parses pasted CSV/TSV with quotes, leading zeroes and multiline cells through the spreadsheet facade', async () => {
        const workbook = await readDataGridImportText('name\tnote\nAda\t00123\nGrace\t"first\nsecond"');
        const rows = mapDataGridImportRows({ table, sheetRows: workbook.sheets[0].rows });
        expect(rows[0].note.text).toBe('00123');
        expect(rows[1].note.text).toBe('first\nsecond');
        const csv = await readDataGridImportText('name,note\n"O\'Brien","hello, world"');
        expect(mapDataGridImportRows({ table, sheetRows: csv.sheets[0].rows })[0].note.text).toBe('hello, world');
    });
    it('preserves significant whitespace and whitespace-only values from files and paste', async () => {
        const workbook = await readDataGridImportText('name,note\n" Ada ","  "\nGrace,  leading and trailing  ');
        expect(workbook.sheets[0].rows[1]).toEqual([' Ada ', '  ']);
        expect(mapDataGridImportRows({ table, sheetRows: workbook.sheets[0].rows })[1].note.text).toBe('  leading and trailing  ');
    });
    it('bounds source and target columns before building mapping controls', async () => {
        expect(() => prepareDataGridImport(table, [Array(301).fill('column')])).toThrow('300 source and target');
        expect(() => prepareDataGridImport({ columns: Array.from({ length: 301 }, (_, i) => ({ name: String(i) })) }, [])).toThrow('300 source and target');
        await expect(readDataGridImportText(Array(301).fill('x').join(','))).rejects.toThrow('300 source and target');
    });
    it('rejects unsupported legacy Excel/XML and excessive bytes using existing parser limits', async () => {
        for (const name of ['legacy.xls', 'data.xml']) await expect(readDataGridImportFile({ name, text: async () => '' })).rejects.toThrow('Supported files are .csv, .tsv, .txt and .xlsx.');
        await expect(readDataGridImportFile({ name: 'big.csv', size: 26 * 1024 * 1024, text: async () => 'name\nAda' })).rejects.toThrow('too large to import safely');
    });
});
