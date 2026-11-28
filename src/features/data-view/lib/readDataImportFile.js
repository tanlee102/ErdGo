import { strFromU8, unzipSync } from 'fflate';
import { DATA_GRID_IMPORT_LIMITS } from './dataGridImportLimits';

/** Decode local Data View imports into worksheet rows. */
const SUPPORTED_EXTENSIONS = new Set(['csv', 'tsv', 'txt', 'xlsx']);
const DATE_NUM_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const CLOCK_NUM_FORMAT_IDS = new Set([18, 19, 20, 21, 45, 47]);
const SPREADSHEET_IMPORT_LIMITS = Object.freeze({
    maxFileBytes: 25 * 1024 * 1024,
    maxArchiveEntries: 2048,
    maxUncompressedBytes: 100 * 1024 * 1024,
});
function getExtension(fileName = '') {
    const dot = fileName.lastIndexOf('.');
    return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

function normalizeCellValue(value, preserveTextWhitespace = false) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return preserveTextWhitespace ? value : value.trim();
    return value;
}

function isBlankValue(value) {
    return value === null || value === undefined || String(value).trim() === '';
}

function rowHasValue(row, preserveTextWhitespace = false) {
    return Array.isArray(row) && row.some((cell) => preserveTextWhitespace ? cell != null && String(cell) !== '' : !isBlankValue(cell));
}

function trimEmptyRows(rows, preserveTextWhitespace = false) {
    let lastRow = rows.length - 1;
    while (lastRow >= 0 && !rowHasValue(rows[lastRow], preserveTextWhitespace)) {
        lastRow -= 1;
    }
    return rows.slice(0, lastRow + 1);
}

function assertWorksheetSize(rowCount, columnCount) {
    if (columnCount > DATA_GRID_IMPORT_LIMITS.columns) {
        throw spreadsheetLimitError('Import up to 300 source and target columns at a time. Choose a smaller worksheet.');
    }
    if (rowCount > DATA_GRID_IMPORT_LIMITS.rows + 1) {
        throw spreadsheetLimitError('Choose a worksheet with up to 1,000 data rows.');
    }
}

function normalizeRows(rows, { preserveTextWhitespace = false } = {}) {
    const cleanRows = trimEmptyRows(
        rows.map((row) => {
            const sourceRow = Array.isArray(row) ? row : [];
            return sourceRow.map(value => normalizeCellValue(value, preserveTextWhitespace));
        }),
        preserveTextWhitespace,
    );

    const columnCount = cleanRows.reduce((max, row) => Math.max(max, row.length), 0);
    assertWorksheetSize(cleanRows.length, columnCount);
    return cleanRows.map((row) => Array.from({ length: columnCount }, (_, index) => row[index] ?? ''));
}

function countDelimiter(line, delimiter) {
    let count = 0;
    let inQuotes = false;

    for (let index = 0; index < line.length; index += 1) {
        const char = line[index];
        if (char === '"') {
            if (inQuotes && line[index + 1] === '"') {
                index += 1;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (char === delimiter && !inQuotes) {
            count += 1;
        }
    }

    return count;
}

function detectCsvDelimiter(text) {
    const candidates = [',', ';', '\t', '|'];
    const lines = text
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .slice(0, 8);

    let bestDelimiter = ',';
    let bestScore = -1;

    candidates.forEach((delimiter) => {
        const counts = lines.map((line) => countDelimiter(line, delimiter)).filter((count) => count > 0);
        if (!counts.length) return;

        const score = counts.reduce((sum, count) => sum + count, 0) - new Set(counts).size;
        if (score > bestScore) {
            bestScore = score;
            bestDelimiter = delimiter;
        }
    });

    return bestDelimiter;
}

function parseDelimitedText(text, delimiter = ',', options = {}) {
    const source = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let index = 0; index < source.length; index += 1) {
        const char = source[index];

        if (inQuotes) {
            if (char === '"') {
                if (source[index + 1] === '"') {
                    cell += '"';
                    index += 1;
                } else {
                    inQuotes = false;
                }
            } else {
                cell += char;
            }
            continue;
        }

        if (char === '"') {
            if (cell.trim() === '') {
                cell = '';
                inQuotes = true;
            } else {
                cell += char;
            }
        } else if (char === delimiter) {
            row.push(cell);
            cell = '';
        } else if (char === '\n') {
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
        } else if (char === '\r') {
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
            if (source[index + 1] === '\n') index += 1;
        } else {
            cell += char;
        }
    }

    if (inQuotes) {
        throw new Error('This CSV has an unclosed quoted field. Check for a missing closing double quote.');
    }

    row.push(cell);
    rows.push(row);

    return normalizeRows(rows, options);
}

function decodeXmlText(value = '') {
    return String(value)
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
}

function createSimpleXmlNode(name, attributes = {}) {
    return {
        nodeName: name,
        localName: name.includes(':') ? name.split(':').pop() : name,
        attributes,
        children: [],
        text: '',
        getAttribute(attributeName) {
            return this.attributes[attributeName] ?? null;
        },
        get textContent() {
            return this.text + this.children.map((child) => child.textContent).join('');
        },
        getElementsByTagName(tagName) {
            const matches = [];
            const visit = (node) => {
                node.children.forEach((child) => {
                    if (child.nodeName === tagName || child.localName === tagName) {
                        matches.push(child);
                    }
                    visit(child);
                });
            };
            visit(this);
            return matches;
        },
    };
}

function parseXmlAttributes(source = '') {
    const attributes = {};
    const attrRegex = /([A-Za-z_][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let match;

    while ((match = attrRegex.exec(source))) {
        attributes[match[1]] = decodeXmlText(match[3] ?? match[4] ?? '');
    }

    return attributes;
}

function parseSimpleSpreadsheetXml(xml) {
    const root = createSimpleXmlNode('__root__');
    const stack = [root];
    const tokenRegex = /<!\[CDATA\[([\s\S]*?)]]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<([^>]+)>|([^<]+)/g;
    let match;

    while ((match = tokenRegex.exec(xml))) {
        if (match[1] !== undefined) {
            stack[stack.length - 1].text += match[1];
            continue;
        }

        if (match[3] !== undefined) {
            stack[stack.length - 1].text += decodeXmlText(match[3]);
            continue;
        }

        const rawTag = match[2]?.trim();
        if (!rawTag || rawTag.startsWith('!')) continue;

        if (rawTag.startsWith('/')) {
            const closingName = rawTag.slice(1).trim().split(/\s+/)[0];
            const openNode = stack[stack.length - 1];
            if (stack.length === 1 || openNode.nodeName !== closingName) {
                throw new Error(`Could not read Excel XML content: mismatched closing tag </${closingName}>`);
            }
            stack.pop();
            continue;
        }

        const selfClosing = rawTag.endsWith('/');
        const tagContent = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
        const nameMatch = /^([^\s/>]+)/.exec(tagContent);
        if (!nameMatch) continue;

        const node = createSimpleXmlNode(nameMatch[1], parseXmlAttributes(tagContent.slice(nameMatch[0].length)));
        stack[stack.length - 1].children.push(node);

        if (!selfClosing) {
            stack.push(node);
        }
    }

    if (stack.length !== 1) {
        throw new Error(`Could not read Excel XML content: unclosed <${stack[stack.length - 1].nodeName}> tag`);
    }

    return root;
}

function xmlToDoc(xml) {
    if (typeof DOMParser !== 'undefined') {
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        const parseError = doc.getElementsByTagName('parsererror')[0];
        if (parseError) {
            throw new Error('Could not read Excel XML content');
        }
        return doc;
    }

    return parseSimpleSpreadsheetXml(xml);
}

function directChildren(element, localName) {
    return Array.from(element?.children || []).filter((child) => child.localName === localName);
}

function getZipText(zip, path) {
    const entry = zip[path];
    return entry ? strFromU8(entry) : '';
}

function resolveWorkbookTarget(target) {
    if (!target) return '';
    if (target.startsWith('/')) return target.slice(1);
    if (target.startsWith('xl/')) return target;
    return `xl/${target.replace(/^\.\//, '')}`;
}

function readWorkbookRelationships(zip) {
    const relXml = getZipText(zip, 'xl/_rels/workbook.xml.rels');
    if (!relXml) return {};

    const relDoc = xmlToDoc(relXml);
    const relationships = {};
    Array.from(relDoc.getElementsByTagName('Relationship')).forEach((relationship) => {
        const id = relationship.getAttribute('Id');
        const target = relationship.getAttribute('Target');
        if (id && target) {
            relationships[id] = resolveWorkbookTarget(target);
        }
    });
    return relationships;
}

function readWorkbookSheets(zip) {
    const workbookXml = getZipText(zip, 'xl/workbook.xml');
    if (!workbookXml) {
        throw new Error('This Excel file is missing workbook metadata');
    }

    const workbookDoc = xmlToDoc(workbookXml);
    const relationships = readWorkbookRelationships(zip);

    return Array.from(workbookDoc.getElementsByTagName('sheet'))
        .map((sheet, index) => {
            const relId = sheet.getAttribute('r:id') || sheet.getAttribute('id');
            return {
                name: sheet.getAttribute('name') || `Sheet ${index + 1}`,
                path: relationships[relId] || `xl/worksheets/sheet${index + 1}.xml`,
            };
        })
        .filter((sheet) => sheet.path);
}

function uses1904DateSystem(zip) {
    const workbook = xmlToDoc(getZipText(zip, 'xl/workbook.xml'));
    return /^(?:1|true)$/i.test(workbook.getElementsByTagName('workbookPr')[0]?.getAttribute('date1904') || '');
}

function readSharedStrings(zip) {
    const sharedStringsXml = getZipText(zip, 'xl/sharedStrings.xml');
    if (!sharedStringsXml) return [];

    const doc = xmlToDoc(sharedStringsXml);
    return Array.from(doc.getElementsByTagName('si')).map((item) => {
        const textNodes = Array.from(item.getElementsByTagName('t'));
        if (textNodes.length) {
            return textNodes.map((node) => node.textContent || '').join('');
        }
        return item.textContent || '';
    });
}

function isDateFormat(formatCode = '') {
    const stripped = formatCode
        .replace(/"[^"]*"/g, '')
        .replace(/\[[^\]]*]/g, '')
        .replace(/\\./g, '')
        .toLowerCase();

    return /[ymdhs]/.test(stripped) && (/[dy]/.test(stripped) || /h/.test(stripped));
}

function readDateStyleIndexes(zip, options) {
    const stylesXml = getZipText(zip, 'xl/styles.xml');
    if (!stylesXml) return new Map();

    const doc = xmlToDoc(stylesXml);
    const customDateFormats = new Set();
    const customFormats = new Map();

    Array.from(doc.getElementsByTagName('numFmt')).forEach((numFmt) => {
        const id = Number.parseInt(numFmt.getAttribute('numFmtId'), 10);
        const code = numFmt.getAttribute('formatCode') || '';
        if (Number.isInteger(id)) customFormats.set(id, code);
        if (Number.isInteger(id) && isDateFormat(code)) {
            customDateFormats.add(id);
        }
    });

    const cellXfs = doc.getElementsByTagName('cellXfs')[0];
    const dateStyleIndexes = new Map();
    directChildren(cellXfs, 'xf').forEach((xf, index) => {
        const numFmtId = Number.parseInt(xf.getAttribute('numFmtId'), 10);
        const code = (customFormats.get(numFmtId) || '').replace(/"[^"]*"/g, '').replace(/\\./g, '').toLowerCase();
        // Bracketed clock units represent durations, not a civil time of day.
        // Keep the converter's established formatting unless grid fidelity is requested.
        const elapsed = numFmtId === 46 || /\[(?:h+|m+|s+)\]/.test(code);
        const units = code.replace(/\[[^\]]*]/g, '');
        const clock = CLOCK_NUM_FORMAT_IDS.has(numFmtId) || /[hs]/.test(units) && !/[yd]/.test(units);
        if (DATE_NUM_FORMAT_IDS.has(numFmtId) || customDateFormats.has(numFmtId) || options?.preserveTemporalPrecision === true && (elapsed || clock)) {
            dateStyleIndexes.set(index, options?.preserveTemporalPrecision === true && elapsed ? 'elapsed' : options?.preserveTemporalPrecision === true && clock ? 'clock' : 'datetime');
        }
    });

    return dateStyleIndexes;
}

function columnLettersToIndex(letters) {
    return String(letters || '')
        .toUpperCase()
        .split('')
        .reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

function parseCellRef(ref, fallbackRow, fallbackColumn) {
    const match = /^([A-Z]+)(\d+)$/i.exec(ref || '');
    if (!match) {
        return { rowIndex: fallbackRow, columnIndex: fallbackColumn };
    }
    return {
        rowIndex: Number.parseInt(match[2], 10) - 1,
        columnIndex: columnLettersToIndex(match[1]),
    };
}

function excelSerialToIso(serial, preserveTemporalPrecision = false, date1904 = false) {
    const dayMs = 24 * 60 * 60 * 1000;
    const wholeDays = Math.floor(serial);
    const dayFraction = serial - wholeDays;
    // Excel's 1900 system includes the nonexistent 1900-02-29 (serial 60).
    // Grid fidelity cannot silently turn it into another real calendar date.
    // https://learn.microsoft.com/office/troubleshoot/excel/wrongly-assumes-1900-is-leap-year
    if (preserveTemporalPrecision && !date1904 && wholeDays === 60) throw new Error('Excel contains the nonexistent date 1900-02-29. Correct that date or export it as text before importing.');
    const early1900 = preserveTemporalPrecision && !date1904 && wholeDays >= 1 && wholeDays < 60;
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, early1900 ? 31 : 30);
    const date = new Date(epoch + wholeDays * dayMs + Math.round(dayFraction * dayMs));
    const iso = date.toISOString();
    // Grid edits preserve the workbook's subsecond time rather than silently
    // truncating it before the target column validates the imported value.
    return dayFraction === 0 ? iso.slice(0, 10) : iso.replace(preserveTemporalPrecision ? /\.000Z$/ : /\.\d{3}Z$/, 'Z');
}

function excelSerialToClock(serial) {
    const milliseconds = Math.round(serial * 86400_000);
    if (serial < 0 || serial >= 1 || milliseconds >= 86400_000) {
        throw new Error('An Excel time contains a date or exceeds one day. Export it as text to import the complete value.');
    }
    return new Date(milliseconds).toISOString().slice(11).replace(/\.000Z$/, '').replace(/Z$/, '');
}

function getFirstText(element, tagName) {
    const node = element.getElementsByTagName(tagName)[0];
    return node ? node.textContent || '' : '';
}

function readCellValue(cell, sharedStrings, dateStyleIndexes, options) {
    const type = cell.getAttribute('t');
    const valueText = getFirstText(cell, 'v');

    if (type === 'inlineStr') {
        const inlineTextNodes = Array.from(cell.getElementsByTagName('t'));
        return inlineTextNodes.map((node) => node.textContent || '').join('');
    }

    if (type === 's') {
        const stringIndex = Number.parseInt(valueText, 10);
        return sharedStrings[stringIndex] ?? '';
    }

    if (type === 'b') {
        return valueText === '1';
    }

    if (type === 'str') {
        return valueText;
    }

    if (!valueText) return '';

    const styleIndex = Number.parseInt(cell.getAttribute('s'), 10);
    const numericValue = Number(valueText);
    if (Number.isFinite(numericValue) && dateStyleIndexes.has(styleIndex)) {
        if (dateStyleIndexes.get(styleIndex) === 'elapsed') throw new Error('Excel elapsed-time values need an explicit duration format. Export them as text to import the complete values.');
        if (dateStyleIndexes.get(styleIndex) === 'clock') return excelSerialToClock(numericValue);
        return excelSerialToIso(numericValue, options?.preserveTemporalPrecision === true, options?.excelDate1904 === true);
    }

    return valueText;
}

function readWorksheetRows(zip, sheetPath, sharedStrings, dateStyleIndexes, options) {
    const sheetXml = getZipText(zip, sheetPath);
    if (!sheetXml) return [];

    const doc = xmlToDoc(sheetXml);
    const rows = [];

    Array.from(doc.getElementsByTagName('row')).forEach((rowElement, fallbackRowIndex) => {
        const rowNumber = Number.parseInt(rowElement.getAttribute('r'), 10);
        const rowIndex = rowNumber > 0 ? rowNumber - 1 : fallbackRowIndex;
        assertWorksheetSize(rowIndex + 1, 0);
        if (!rows[rowIndex]) rows[rowIndex] = [];

        directChildren(rowElement, 'c').forEach((cell, fallbackColumnIndex) => {
            const { columnIndex } = parseCellRef(cell.getAttribute('r'), rowIndex, fallbackColumnIndex);
            assertWorksheetSize(rowIndex + 1, columnIndex + 1);
            rows[rowIndex][columnIndex] = readCellValue(cell, sharedStrings, dateStyleIndexes, options);
        });
    });

    return normalizeRows(Array.from({ length: rows.length }, (_, index) => rows[index] || []), options);
}

function spreadsheetLimitError(message) {
    const error = new Error(message);
    error.code = 'SPREADSHEET_IMPORT_LIMIT';
    return error;
}

/**
 * Unzip only XML parts used by the importer and enforce declared ZIP sizes
 * before fflate allocates output buffers.
 */
function unzipSpreadsheetArchive(bytes) {
    const limits = SPREADSHEET_IMPORT_LIMITS;
    const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (source.byteLength > limits.maxFileBytes) {
        throw spreadsheetLimitError('This spreadsheet is too large to import safely. Use a file smaller than 25 MB.');
    }

    let entryCount = 0;
    let uncompressedBytes = 0;
    return unzipSync(source, {
        filter(entry) {
            entryCount += 1;
            if (entryCount > limits.maxArchiveEntries) {
                throw spreadsheetLimitError('This Excel archive contains too many files to import safely.');
            }
            const requiredXml = entry.name === 'xl/workbook.xml'
                || entry.name === 'xl/_rels/workbook.xml.rels'
                || entry.name === 'xl/sharedStrings.xml'
                || entry.name === 'xl/styles.xml'
                || /^xl\/worksheets\/.*\.xml$/i.test(entry.name);
            if (!requiredXml) return false;

            uncompressedBytes += entry.originalSize;
            if (uncompressedBytes > limits.maxUncompressedBytes) {
                throw spreadsheetLimitError('This Excel archive expands beyond the safe import limit.');
            }
            return true;
        },
    });
}

async function parseXlsxFile(file, options) {
    let zip;
    try {
        zip = unzipSpreadsheetArchive(new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
        if (error?.code === 'SPREADSHEET_IMPORT_LIMIT') throw error;
        throw new Error('Could not unzip this Excel file. Please use a valid .xlsx workbook.');
    }

    const sheets = readWorkbookSheets(zip);
    if (!sheets.length) {
        throw new Error('No worksheets were found in this Excel file.');
    }

    const sharedStrings = readSharedStrings(zip);
    const readOptions = options?.preserveTemporalPrecision === true ? { ...options, excelDate1904: uses1904DateSystem(zip) } : options;
    const dateStyleIndexes = readDateStyleIndexes(zip, readOptions);

    return {
        kind: 'xlsx',
        fileName: file.name,
        sheets: sheets.map((sheet) => ({
            name: sheet.name,
            rows: readWorksheetRows(zip, sheet.path, sharedStrings, dateStyleIndexes, readOptions),
        })),
    };
}

async function readTextFile(file) {
    if (typeof file.text === 'function') {
        return file.text();
    }

    if (typeof file.arrayBuffer === 'function') {
        return new TextDecoder('utf-8').decode(await file.arrayBuffer());
    }

    throw new Error('Could not read this text file. Please try a different CSV export.');
}

async function parseCsvFile(file, extension, options) {
    const text = await readTextFile(file);
    const delimiter = extension === 'tsv' ? '\t' : detectCsvDelimiter(text);

    return {
        kind: delimiter === '\t' ? 'tsv' : 'csv',
        fileName: file.name,
        delimiter,
        sheets: [
            {
                name: file.name.replace(/\.[^.]+$/, '') || 'Uploaded data',
                rows: parseDelimitedText(text, delimiter, options),
            },
        ],
    };
}

export async function parseSpreadsheetFile(file) {
    const options = { preserveTextWhitespace: true, preserveTemporalPrecision: true };
    if (!file) {
        throw new Error('Please choose a CSV or Excel file.');
    }

    const extension = getExtension(file.name);
    if (!SUPPORTED_EXTENSIONS.has(extension)) {
        throw new Error('Supported files are .csv, .tsv, .txt and .xlsx.');
    }
    if (Number.isFinite(file.size) && file.size > SPREADSHEET_IMPORT_LIMITS.maxFileBytes) {
        throw spreadsheetLimitError('This spreadsheet is too large to import safely. Use a file smaller than 25 MB.');
    }

    if (extension === 'xlsx') {
        return parseXlsxFile(file, options);
    }

    return parseCsvFile(file, extension, options);
}
