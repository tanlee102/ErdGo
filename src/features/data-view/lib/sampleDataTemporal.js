/** Worker-only, conservative relationships between automatically generated dates. */
import { sampleColumnName } from './sampleDataInference';

export const SAMPLE_TEMPORAL_REFERENCE_DATE = '2026-01-01';
const DAY = 86400000;
const hasValue = value => value !== undefined && value !== null && value !== '';

function parseDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const time = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : null;
}

function minusYears(time, years) {
    const date = new Date(time);
    const year = date.getUTCFullYear() - years;
    const month = date.getUTCMonth();
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const day = Math.min(date.getUTCDate(), [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month]);
    const shifted = new Date(time);
    shifted.setUTCFullYear(year, month, day);
    return shifted.getTime();
}

function available(column, values, settings) {
    const setting = Object.hasOwn(settings, column.name) ? settings[column.name] || {} : {};
    if (!Object.hasOwn(values, column.name) || values[column.name] == null
        || column.pk || column.unique || column.fk || column.autoIncrement || column.generatedExpr?.length
        || column.temporalConstrained || column.check?.length || column.hints?.choices?.length || column.isEnum
        || setting.generator && setting.generator !== 'auto'
        || ['startDate', 'endDate', 'min', 'max'].some(key => hasValue(setting[key]))) return false;
    return /^(?:DATE|TIMESTAMP|DATETIME(?:2|OFFSET)?|SMALLDATETIME)\b/i.test(column.type || '')
        || /^(?:(?:N?VAR)?CHAR(?:ACTER)?(?: VARYING)?|N?TEXT|CLOB)\b/i.test(column.type || '');
}

function dateValue(column, time, suffix) {
    const date = new Date(time).toISOString().slice(0, 10);
    const dateOnly = /^DATE$/i.test(String(column.type || '').trim()) || suffix === 'on';
    return dateOnly ? date : `${date} 00:00:00`;
}

function temporalTime(value) {
    if (typeof value !== 'string') return null;
    const date = parseDate(value.slice(0, 10));
    if (date === null) return null;
    if (value.length === 10) return date;
    // Naive generated SQL timestamps are UTC for fixture ordering. Do not use
    // the browser/worker's local timezone, and do not repair malformed values.
    if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)) return null;
    const time = Date.parse(`${value.replace(' ', 'T')}Z`);
    return Number.isFinite(time) ? time : null;
}

/**
 * Mutates only the supplied candidate values and returns { values, changed, notes }.
 * settings is the owning table's column-override map. SQL constraints and
 * explicit settings remain authoritative; callers still validate the full row.
 */
export function cohereSampleTemporalValues({ columns = [], values, settings = {}, ordinal = 0, random, referenceDate = SAMPLE_TEMPORAL_REFERENCE_DATE }) {
    const reference = parseDate(referenceDate);
    if (reference === null) throw new Error('The sample-data reference date must be a valid YYYY-MM-DD date.');
    if (!values || typeof values !== 'object') throw new Error('Sample temporal coherence requires candidate values.');
    const names = new Map(columns.map(column => [sampleColumnName(column.name), column]));
    const notes = new Set();
    let changed = false;
    for (const column of columns) {
        if (!available(column, values, settings)) continue;
        const name = sampleColumnName(column.name);
        const birth = name.match(/^(?:(.*)_)?(?:birth_date|birthdate|dob|date_of_birth)$/);
        if (!birth) continue;
        const prefix = birth[1] ? `${birth[1]}_` : '';
        const ages = [`${prefix}age`, `${prefix}age_years`].map(key => names.get(key)).filter(Boolean)
            .filter(age => /^(?:TINYINT|SMALLINT|MEDIUMINT|INT(?:EGER)?|BIGINT|INT[248])\b/i.test(age.type || ''))
            .filter(age => !age.fk && !age.generatedExpr?.length)
            .map(age => values[age.name]).filter(value => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 125);
        const distinct = new Set(ages);
        // Two disagreeing age fields are ambiguous. Leave their date untouched
        // rather than choose one person's age for another person's birth date.
        if (distinct.size > 1) continue;
        const age = distinct.size === 1 ? ages[0] : null;
        const smallDateTime = /^SMALLDATETIME\b/i.test(column.type || '');
        const nativeStart = smallDateTime ? Date.parse('1900-01-01T00:00:00Z') : /^DATETIME$/i.test(String(column.type || '').trim()) && column.dialect === 'mssql' ? Date.parse('1753-01-01T00:00:00Z') : Date.parse('0001-01-01T00:00:00Z');
        const nativeEnd = smallDateTime ? Date.parse('2079-06-06T00:00:00Z') : Date.parse('9999-12-31T00:00:00Z');
        const first = Math.max(minusYears(reference, age === null ? 81 : age + 1) + DAY, nativeStart);
        const last = Math.min(minusYears(reference, age === null ? 18 : age), nativeEnd);
        if (first > last) continue;
        const days = Math.floor((last - first) / DAY) + 1;
        const draw = typeof random === 'function' ? random() : 0.5;
        const fraction = Number.isFinite(draw) ? Math.min(1 - Number.EPSILON, Math.max(0, draw)) : 0.5;
        const offset = ordinal % 10 === 0 ? 0 : ordinal % 10 === 1 ? days - 1 : Math.floor(fraction * days);
        const time = first + offset * DAY;
        const next = /^(?:TIMESTAMP|DATETIME(?:2|OFFSET)?|SMALLDATETIME)\b/i.test(column.type || '') ? dateValue(column, time) : new Date(time).toISOString().slice(0, 10);
        if (next !== values[column.name]) { values[column.name] = next; changed = true; }
        notes.add(`Automatic birth dates use ${referenceDate} as a fixed reference, match an unambiguous age when available, and otherwise cover ages 18–80. Explicit date settings and constrained fields are preserved.`);
    }
    for (const column of columns) {
        if (!available(column, values, settings)) continue;
        // Only explicit matching lifecycle pairs imply chronology. Generic
        // date/time columns and overnight time-of-day ranges stay independent.
        const name = sampleColumnName(column.name);
        const pair = name.match(/^(?:(.*)_)?(updated_at|updated_on|end_date|ends_at|ends_on|ended_at|ended_on)$/);
        if (!pair) continue;
        const startName = { updated_at: 'created_at', updated_on: 'created_on', end_date: 'start_date', ends_at: 'starts_at', ends_on: 'starts_on', ended_at: 'started_at', ended_on: 'started_on' }[pair[2]];
        const created = names.get(`${pair[1] ? `${pair[1]}_` : ''}${startName}`);
        if (!created || !available(created, values, settings)) continue;
        const before = temporalTime(values[created.name]);
        const after = temporalTime(values[column.name]);
        if (before === null || after === null || after >= before) continue;
        const type = String(column.type || '').trim();
        const nativeTimestamp = /^(?:TIMESTAMP|DATETIME(?:2|OFFSET)?|SMALLDATETIME)\b/i.test(type);
        const dateOnly = /^DATE$/i.test(type) || !nativeTimestamp && /(?:_date|_on)$/.test(name);
        // Rounding forward keeps native DATE, SMALLDATETIME's minute storage,
        // and seconds-only timestamps at or after a precise created_at.
        const unit = dateOnly ? DAY : /^SMALLDATETIME\b/i.test(column.type || '') ? 60000 : 1000;
        const rounded = new Date(Math.ceil(before / unit) * unit).toISOString();
        const next = dateOnly ? rounded.slice(0, 10) : rounded.slice(0, 19).replace('T', ' ');
        values[column.name] = next; changed = true;
    }
    return { values, changed, notes: [...notes] };
}
