/**
 * Validated, local-only edits for materialized Data View cells.
 *
 * SQL remains the document. This module stages DML against a fresh executor;
 * it never changes the displayed rows or calls a database service. The caller
 * must still guard the originating document/revision before appending the SQL.
 */
import { createSqlExecutor } from './sqlExecutor';
import { prepareSampleSchema } from './sampleDataSchema';
import { normalizeSampleValue } from './sampleDataTypes';
import { identifierPartsFromText } from '@/lib/sqlIdentifierIdentity';

const MAX_IMPORT_ROWS = 1000;
const MAX_CELL_CHARACTERS = 100_000;
const MAX_INPUT_CHARACTERS = 2_000_000;
const NUMBER_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const NUMERIC_TYPE = /^(?:TINYINT|SMALLINT|MEDIUMINT|INT(?:EGER)?|BIGINT|INT[248]|SERIAL|BIGSERIAL|SMALLSERIAL|DECIMAL|NUMERIC|NUMBER|FLOAT|REAL|DOUBLE(?: PRECISION)?|MONEY|SMALLMONEY)\b/i;
const INTEGER_TYPE = /^(?:TINYINT|SMALLINT|MEDIUMINT|INT(?:EGER)?|BIGINT|INT[248]|SERIAL|BIGSERIAL|SMALLSERIAL)\b/i;
const VOLATILE_DEFAULT = /\b(?:CURRENT_(?:DATE|TIME|TIMESTAMP)|NOW|GETDATE|SYSDATETIME|SYSDATE|RANDOM|RAND|UUID|GEN_RANDOM_UUID|UUID_GENERATE_\w+|NEWID|NEWSEQUENTIALID|SYS_GUID|NEXTVAL|CURRVAL)\b/i;
const reject = message => ({ ok: false, message });
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const findTable = (tables, name) => [...tables.values()].find(table => table.name.toLowerCase() === name.toLowerCase());
const firstError = result => result.log.find(entry => entry.type === 'error')?.message;

function quoteName(value, dialect) {
    if (dialect === 'mysql') return '`' + value.replace(/`/g, '``') + '`';
    if (dialect === 'mssql') return '[' + value.replace(/]/g, ']]') + ']';
    return '"' + value.replace(/"/g, '""') + '"';
}

function scalarLiteral(value, dialect) {
    if (value == null) return 'NULL';
    if (typeof value === 'boolean') return dialect === 'mssql' ? value ? '1' : '0' : String(value).toUpperCase();
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value)) throw new Error('This number cannot be represented safely. Edit its SQL source instead.');
        return String(value);
    }
    if (typeof value !== 'string') throw new Error('This value is not a scalar cell. Edit its SQL source instead.');
    if (value.includes('\0')) throw new Error('Cell values cannot contain a zero byte.');
    const text = dialect === 'mysql' ? value.replace(/\\/g, '\\\\') : value;
    return (dialect === 'mssql' ? 'N' : '') + "'" + text.replace(/'/g, "''") + "'";
}

function decimalIdentity(text) {
    const match = text.match(/^([+-]?)(\d*\.?\d*)(?:[eE]([+-]?\d+))?$/);
    const fraction = match[2].split('.')[1]?.length || 0;
    let digits = match[2].replace('.', '').replace(/^0+/, '');
    if (!digits) return '0';
    const trailing = digits.match(/0+$/)?.[0].length || 0;
    digits = trailing ? digits.slice(0, -trailing) : digits;
    return `${match[1] === '-' ? '-' : ''}${digits}e${Number(match[3] || 0) - fraction + trailing}`;
}

function normalizeCell(cell, column, dialect) {
    if (!plainObject(cell) || !['value', 'null', 'default'].includes(cell.mode)) throw new Error(`${column.name}: choose a value, NULL, or Default.`);
    if (Object.hasOwn(cell, 'text') && typeof cell.text !== 'string') throw new Error(`${column.name}: enter a text value.`);
    if (cell.mode !== 'value') return { mode: cell.mode };
    if (typeof cell.text !== 'string' || cell.text.length > MAX_CELL_CHARACTERS) throw new Error(`${column.name}: enter text up to ${MAX_CELL_CHARACTERS.toLocaleString('en-US')} characters.`);
    if (cell.text.includes('\0')) throw new Error(`${column.name}: zero bytes are not supported.`);
    const type = column.type.toUpperCase().trim();
    if (column.isComposite || /\[\]|^(?:BLOB|BYTEA|BINARY|VARBINARY|IMAGE|GEOMETRY|GEOGRAPHY)\b/.test(type)) throw new Error(`${column.name}: edit this structured or binary value in the SQL source.`);
    if (NUMERIC_TYPE.test(type)) {
        const text = cell.text.trim();
        if (!NUMBER_TEXT.test(text)) throw new Error(`${column.name}: enter a valid number. Empty text is not NULL.`);
        const number = Number(text);
        const significant = text.replace(/^[+-]/, '').split(/[eE]/)[0].replace('.', '').replace(/^0+/, '').replace(/0+$/, '');
        if (!Number.isFinite(number) || Number.isInteger(number) && !Number.isSafeInteger(number) || !Number.isInteger(number) && significant.length > 15 || decimalIdentity(text) !== decimalIdentity(String(number))) throw new Error(`${column.name}: this number exceeds safe numeric precision. Edit its SQL source instead.`);
        if (INTEGER_TYPE.test(type) && !Number.isInteger(number)) throw new Error(`${column.name}: enter a whole number.`);
    }
    // SQLite integer declarations share its 64-bit affinity; the grid stays
    // within JavaScript's exact integer range instead of imposing INT32.
    const nativeColumn = dialect === 'sqlite' && INTEGER_TYPE.test(type) ? { ...column, type: 'BIGINT' } : column;
    let normalized;
    try { normalized = normalizeSampleValue(cell.text, nativeColumn, dialect); }
    catch (error) { throw new Error(error.message.replace(/choose a Boolean generator or values true\/false\./, 'enter true or false.').replace(/ Change the generator or range\./, '').replace(/choose a numeric generator or numeric custom values\./, 'enter a number.').replace(/choose the UUID generator or valid UUID custom values\./, 'enter a valid UUID.').replace(/choose the JSON generator or valid JSON custom values\./, 'enter valid JSON.').replace(/ Choose shorter custom values or a different generator\./, ' Enter a shorter value.')); }
    if (typeof normalized === 'number' && normalized !== Number(cell.text.trim())) throw new Error(`${column.name}: this value would be rounded for ${column.type}. Enter the value at the declared precision.`);
    return { mode: 'value', value: normalized };
}

function writable(column, dialect) {
    if (column.generatedExpr?.length) throw new Error(`${column.name}: generated columns are calculated from other values and cannot be edited.`);
    // The materializer intentionally accepts explicit identity values for
    // imported dumps. Grid edits must not emit SQL that needs IDENTITY_INSERT
    // or OVERRIDING SYSTEM VALUE in the real database.
    if (column.autoIncrement && (['mssql', 'auto'].includes(dialect) || dialect === 'postgres' && !/^(?:SMALLSERIAL|SERIAL|BIGSERIAL|SERIAL[248])$/i.test(column.type.trim()))) throw new Error(`${column.name}: identity values are generated by the database. Use Default when adding a row.`);
    if (dialect === 'mssql' && /^(?:TIMESTAMP|ROWVERSION)\b/i.test(column.type)) throw new Error(`${column.name}: row-version values are generated by the database.`);
}

function cellSql(cell, column, dialect, update = false) {
    if (cell.mode === 'value') return scalarLiteral(cell.value, dialect);
    if (cell.mode === 'null') return 'NULL';
    // SQLite has no UPDATE SET column = DEFAULT syntax. Its stored default
    // expression is already parsed from the user's SQL, never from cell text.
    if (update && dialect === 'sqlite') return column.defaultVal == null ? 'NULL' : column.defaultVal;
    return 'DEFAULT';
}

function columnSql(column, dialect) { return quoteName(column.sqlColumnName || column.name, dialect); }

function stableColumn(column) {
    return !column.generatedExpr?.length && !column.autoUuid && !VOLATILE_DEFAULT.test(String(column.defaultVal || ''));
}

function rowPredicates(table, row, dialect) {
    if (!plainObject(row)) throw new Error('Select a current row before editing it.');
    const columns = table.columns;
    const unknown = Object.keys(row).find(name => !columns.some(column => column.name === name));
    if (unknown) throw new Error('The row no longer matches this table. Select it again.');
    if (columns.some(column => !Object.hasOwn(row, column.name))) throw new Error('The row is incomplete. Select a current row again.');
    const byName = name => columns.find(column => column.name.toLowerCase() === name.toLowerCase());
    const primary = table.compositePk?.length ? table.compositePk : columns.filter(column => column.pk).map(column => column.name);
    const unique = [primary, ...columns.filter(column => column.unique).map(column => [column.name]), ...(table.compositeUniques || []).map(item => item.cols)];
    const candidates = unique.filter(names => names?.length && names.every(name => {
        const column = byName(name);
        return column && stableColumn(column) && row[column.name] != null;
    })).map(names => names.map(byName));
    // A complete stable tuple can identify a row in tables with no declared
    // key. SQL replay, rather than JavaScript equality, proves it matches one.
    const stable = columns.filter(stableColumn);
    if (stable.length) candidates.push(stable);
    const seen = new Set();
    return candidates.map(group => {
        try { return group.map(column => {
            const value = row[column.name];
            return `${columnSql(column, dialect)} ${value == null ? 'IS NULL' : '= ' + scalarLiteral(value, dialect)}`;
        }).join(' AND '); }
        catch { return null; }
    }).filter(predicate => {
        if (!predicate) return false;
        if (seen.has(predicate)) return false;
        seen.add(predicate); return true;
    });
}

function mutationCount(log, action, tableName) {
    const label = action === 'update' ? 'Updated' : action === 'delete' ? 'Deleted' : 'Inserted';
    return log.filter(entry => entry.type === 'success' && entry.message.startsWith(label + ' '))
        .filter(entry => entry.message.includes(`"${tableName}"`))
        .reduce((sum, entry) => sum + Number(entry.message.match(/^(?:Updated|Deleted|Inserted) (\d+) row\(s\)/)?.[1] || 0), 0);
}

function validateReplay(sql, dml, dialect, action, tableName, expected) {
    const executor = createSqlExecutor({ dialect, cacheInsertConstraints: true });
    const baseline = executor.execute(sql);
    if (firstError(baseline)) return reject(firstError(baseline));
    const start = baseline.log.length;
    const result = executor.execute(dml);
    const error = firstError({ log: result.log.slice(start) });
    if (error) return reject(error);
    const count = mutationCount(result.log.slice(start), action, tableName);
    if (count !== expected) return reject('This row cannot be identified safely and reproducibly. Add a stable primary or unique key, or edit its SQL source.');
    // Validate pending deferred foreign keys without adding COMMIT to the
    // emitted SQL or changing the user's transaction boundaries.
    const commitStart = result.log.length;
    const committed = executor.execute('COMMIT;');
    const deferredError = firstError({ log: committed.log.slice(commitStart) });
    if (deferredError) return reject(deferredError);
    return { ok: true };
}

function insertStatements(table, inputs, dialect) {
    let characters = 0;
    return inputs.map((input, rowIndex) => {
        if (!plainObject(input)) throw new Error(`Row ${rowIndex + 1}: enter a map of column values.`);
        const unknown = Object.keys(input).find(name => !table.columns.some(column => column.name === name));
        if (unknown) throw new Error(`Row ${rowIndex + 1}: column "${unknown}" does not exist.`);
        const entries = table.columns.filter(column => Object.hasOwn(input, column.name)).map(column => {
            const cell = normalizeCell(input[column.name], column, dialect);
            // Default on a generated field is omission, preserving native
            // expressions without allowing explicit writes to that field.
            if (cell.mode === 'default') return null;
            writable(column, dialect);
            characters += input[column.name].text?.length || 0;
            if (characters > MAX_INPUT_CHARACTERS) throw new Error('The imported cells are too large. Import a smaller batch.');
            return { column, cell };
        }).filter(Boolean);
        if (!entries.length) return dialect === 'mysql' ? `INSERT INTO ${table.sqlName} () VALUES ();` : `INSERT INTO ${table.sqlName} DEFAULT VALUES;`;
        return `INSERT INTO ${table.sqlName} (${entries.map(({ column }) => columnSql(column, dialect)).join(', ')}) VALUES (${entries.map(({ column, cell }) => cellSql(cell, column, dialect)).join(', ')});`;
    }).join('\n');
}

/** Prepare one atomic edit/import; the caller appends sql only after ok. */
export function prepareDataGridEdit({ sql, tableName, action, row, columnName, value, values, rows } = {}) {
    try {
        if (typeof sql !== 'string' || !sql.trim() || typeof tableName !== 'string' || !tableName.trim()) return reject('Open a valid SQL table before editing data.');
        if (!['update', 'delete', 'insert', 'import'].includes(action)) return reject('Choose a supported data edit.');
        if (action === 'import' && (!Array.isArray(rows) || !rows.length || rows.length > MAX_IMPORT_ROWS)) return reject(`Import between 1 and ${MAX_IMPORT_ROWS.toLocaleString('en-US')} rows at a time.`);
        const prepared = prepareSampleSchema(sql);
        const leaf = identifierPartsFromText(tableName).at(-1)?.value || tableName;
        const runtimeTable = findTable(prepared.executor.tables, leaf);
        if (runtimeTable?.isView) return reject('Views are read-only. Edit the underlying table instead.');
        if (prepared.model.errors.length) return reject(prepared.model.errors[0].replace(/Sample generation/g, 'Data editing').replace(/sample data/g, 'data'));
        const table = prepared.model.tables.find(item => item.name.toLowerCase() === leaf.toLowerCase());
        if (!table || !runtimeTable) return reject('This table has no unambiguous SQL definition. Edit its SQL source instead.');
        if (table.columns.some(column => column.name === '__proto__')) return reject('This table contains a column that Data View cannot validate safely. Edit its SQL source instead.');
        const dialect = prepared.model.dialect;
        // Preserve runtime constraints omitted by the lightweight dialog model.
        const editable = { ...runtimeTable, ...table };
        let dml; let count = 1;
        if (action === 'insert' || action === 'import') {
            const inputs = action === 'insert' ? [values] : rows;
            count = inputs.length;
            dml = insertStatements(editable, inputs, dialect);
        } else {
            let assignment = '';
            if (action === 'update') {
                const column = table.columns.find(item => item.name === columnName);
                if (!column) return reject('This column no longer exists. Select a current cell again.');
                writable(column, dialect);
                assignment = `${columnSql(column, dialect)} = ${cellSql(normalizeCell(value, column, dialect), column, dialect, true)}`;
            }
            const predicates = rowPredicates(editable, row, dialect);
            let failure;
            for (const predicate of predicates) {
                const candidate = action === 'update' ? `UPDATE ${table.sqlName} SET ${assignment} WHERE ${predicate};` : `DELETE FROM ${table.sqlName} WHERE ${predicate};`;
                const validation = validateReplay(sql, candidate, dialect, action, table.name, 1);
                if (validation.ok) { dml = candidate; break; }
                failure = validation;
                // Constraint/type errors are not an invitation to try a wider
                // predicate; only identity failures can use another candidate.
                if (!validation.message.includes('identified safely')) return validation;
            }
            if (!dml) return failure || reject('This row has no reproducible scalar identity. Add a stable key or edit its SQL source.');
        }
        const validation = validateReplay(sql, dml, dialect, action, table.name, count);
        if (!validation.ok) return validation;
        // SQL tabs join with newlines, not statement delimiters. A leading
        // empty statement makes this safe after a source tab without `;`.
        return { ok: true, sql: `;\n${dml}`, rowCount: count };
    } catch (error) {
        return reject(error instanceof Error ? error.message : 'The data edit could not be validated.');
    }
}
