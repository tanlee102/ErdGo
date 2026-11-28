/** Bounded grid measurements and display values; never changes materialized data. */
export const GRID_MIN_WIDTH = 80;
export const GRID_MAX_WIDTH = 640;
export const GRID_ROW_HEADER_WIDTH = 42;

export function gridCellText(value) {
    if (value == null) return 'NULL';
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
}

export function gridColumnWidth(column, rows, readValue, index) {
    // Sample across the whole result, rather than letting one huge JSON value
    // stretch the workbench or measuring every cell on every selection change.
    const measure = value => Math.max(...gridCellText(value).slice(0, 512).split(/\r?\n/).map(line =>
        Array.from(line).reduce((width, character) => width + (character.codePointAt(0) > 255 ? 14 : 7.4), 0)), 0);
    let width = Math.max(measure(column.label || column.key) + (column.pk ? 54 : 32), measure(column.type || '') + 28);
    const count = Math.min(rows.length, 100);
    for (let i = 0; i < count; i++) {
        const rowIndex = count < 2 ? 0 : Math.floor(i * (rows.length - 1) / (count - 1));
        width = Math.max(width, measure(readValue(rows[rowIndex], column, index)) + 28);
    }
    return Math.round(Math.min(360, Math.max(GRID_MIN_WIDTH, width)));
}

export function clampGridWidth(width) {
    return Math.round(Math.max(GRID_MIN_WIDTH, Math.min(GRID_MAX_WIDTH, width)));
}

export function gridValueDraft(value) {
    return { mode: value == null ? 'null' : 'value', text: value == null ? '' : gridCellText(value) };
}

/** Only declared logical types have a Boolean presentation; integers stay numbers. */
export function isGridBooleanColumn(column) {
    const type = String(column?.type || '').trim();
    return /^BOOL(?:EAN)?$/i.test(type) || column?.dialect === 'mssql' && /^BIT$/i.test(type)
        || column?.dialect === 'mysql' && /^BIT(?:\s*\(\s*1\s*\))?$/i.test(type);
}

export function gridDeclaredValue(value, column) {
    if (!isGridBooleanColumn(column)) return value;
    if ([true, 1, '1'].includes(value)) return true;
    if ([false, 0, '0'].includes(value)) return false;
    return value;
}

/** Schema hints describe untouched cells without inserting placeholder values. */
export function gridInputHint(column, mode = 'value') {
    if (mode === 'null') return 'NULL';
    const automatic = column.autoIncrement || column.sqliteRowidAlias || column.autoUuid;
    if (mode === 'default') {
        if (automatic) return 'Auto';
        if (column.defaultVal != null) return `Default: ${String(column.defaultVal).replace(/^'(.*)'$/, '$1')}`;
        if (!column.notNull && !column.pk) return 'NULL';
        return 'Required';
    }
    const type = column.type || '';
    if (/^DATE$/i.test(type)) return 'YYYY-MM-DD';
    if (/^(TIME|TIMESTAMP|DATETIME)/i.test(type)) return /^TIME(?:\(|$)/i.test(type) ? 'HH:MM:SS' : 'YYYY-MM-DD HH:MM:SS';
    if (isGridBooleanColumn(column)) return 'true / false';
    if (/^(UUID|UNIQUEIDENTIFIER)$/i.test(type)) return 'UUID';
    if (/^JSONB?$/i.test(type)) return '{"key": "value"}';
    if (/(?:INT|SERIAL|DECIMAL|NUMERIC|FLOAT|DOUBLE|REAL|MONEY)/i.test(type)) return 'Number';
    return column.notNull || column.pk ? 'Required' : 'Empty text';
}

export function gridInputMode(column) {
    if (/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|SERIAL|BIGSERIAL)\b/i.test(column.type || '')) return 'numeric';
    if (/^(?:DECIMAL|NUMERIC|REAL|FLOAT|DOUBLE|MONEY)\b/i.test(column.type || '')) return 'decimal';
    return undefined;
}

/** Native temporal controls are used only when every stored character is representable. */
export function gridTemporalInput(column, draft) {
    const type = String(column?.type || '').trim().toUpperCase();
    const text = draft?.mode === 'value' ? String(draft.text ?? '') : '';
    const date = /^DATE$/.test(type);
    const time = /^TIME(?:\s*\(\s*\d+\s*\))?(?:\s+WITHOUT\s+TIME\s+ZONE)?$/.test(type);
    const timestamp = /^(?:TIMESTAMP(?:\s*\(\s*\d+\s*\))?(?:\s+WITHOUT\s+TIME\s+ZONE)?|DATETIME2?(?:\s*\(\s*\d+\s*\))?|SMALLDATETIME)$/.test(type)
        && !(column?.dialect === 'mssql' && /^TIMESTAMP\b/.test(type));
    if (!date && !time && !timestamp) return null;
    const validDate = value => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
        const time = Date.parse(`${value}T00:00:00Z`);
        return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
    };
    const clock = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
    // Native time inputs can normalize fractions or offsets. Preserve those
    // cells in the ordinary text editor, even if the declaration is unzoned.
    if (text && (date ? !validDate(text) : time ? !clock.test(text)
        : !/^\d{4}-\d{2}-\d{2}[ T](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(text) || !validDate(text.slice(0, 10)))) return null;
    const inputType = date ? 'date' : time ? 'time' : 'datetime-local';
    const separator = text.includes('T') ? 'T' : ' ';
    return {
        type: inputType,
        value: timestamp ? text.replace(' ', 'T') : text,
        ...(date ? {} : { step: '1' }),
        toText: next => {
            if (!next || date) return next;
            // Some native controls append a zero millisecond fraction. It is
            // lossless to remove those zeros; nonzero precision stays intact.
            const normalized = next.replace(/\.0+$/, '');
            const withSeconds = time ? /^\d{2}:\d{2}$/.test(normalized) ? `${normalized}:00` : normalized
                : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized) ? `${normalized}:00` : normalized;
            return timestamp ? withSeconds.replace('T', separator) : withSeconds;
        },
    };
}

/** Read-only native fields must be omitted/defaulted when adding a row. */
export function gridColumnReadOnlyReason(column) {
    if (column?.generatedExpr?.length || column?.generated || column?.computed) return 'Generated values are calculated by the database.';
    const type = String(column?.type || '').trim();
    if (column?.dialect === 'mssql' && /^(?:TIMESTAMP|ROWVERSION)\b/i.test(type)) return 'Row-version values are generated by the database.';
    if (column?.autoIncrement && (column?.dialect === 'mssql' || column?.dialect === 'auto' || column?.dialect === 'postgres' && !/^(?:SMALLSERIAL|SERIAL|BIGSERIAL|SERIAL[248])$/i.test(type))) return 'Identity values are generated by the database. Use Default when adding a row.';
    return '';
}

export function gridValueChoices(column) {
    if (isGridBooleanColumn(column)) return ['true', 'false'];
    // SET permits combinations; treating it as a single enum would discard
    // valid combinations such as 'newsletter,beta'. It remains a text editor.
    if (/^SET\b/i.test(column?.type || '')) return [];
    const values = Array.isArray(column?.enumValues) && column.enumValues.length ? column.enumValues : column?.allowedValues;
    // A large or malformed metadata domain keeps its free-form editor. Never
    // guess a CHECK domain or render arbitrary objects as selectable literals.
    if (!Array.isArray(values) || values.length > 500 || values.some(value => value != null && !['string', 'number', 'boolean'].includes(typeof value)
        || typeof value === 'number' && !Number.isFinite(value))) return [];
    return [...new Set(values.filter(value => value != null).map(String))];
}

/** Offer an empty-string shortcut only for writable textual scalar domains. */
export function gridAllowsEmptyText(column) {
    if (gridColumnReadOnlyReason(column) || gridValueChoices(column).length || column?.isComposite || column?.isEnum) return false;
    const type = String(column?.type || '').trim();
    if (/\[\]/.test(type)) return false;
    // Native MySQL SET supports its empty set as empty text; ordinary enum
    // values (including a declared empty entry) stay in their value selector.
    return /^(?:N?(?:VAR)?CHAR(?:ACTER)?(?:\s+VARYING)?|N?VARCHAR2|(?:TINY|MEDIUM|LONG)?TEXT|NTEXT|N?CLOB|CITEXT|STRING|SET)\b/i.test(type);
}
