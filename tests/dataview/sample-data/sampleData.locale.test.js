import { describe, expect, it } from 'vitest';
import { SAMPLE_NAME_DICTIONARIES } from '@/features/data-view/lib/sampleDataGenerators';
import { SAMPLE_DATA_CATALOG } from '@/features/data-view/lib/sampleDataCatalog';
import { sampleLocaleVocabulary } from '@/features/data-view/lib/sampleDataLocale';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

const LANGUAGES = ['en', 'vi', 'fr', 'de', 'es', 'pt', 'it', 'nl', 'pl', 'sv', 'tr', 'id', 'th', 'zh', 'ja', 'ko', 'ar'];
const FIELDS = ['words', 'adjectives', 'products', 'descriptions'];

describe('worker-only localized sample vocabulary', () => {
    it.each(LANGUAGES)('provides varied complete sample text for %s', language => {
        const vocabulary = sampleLocaleVocabulary(language);
        expect(Object.keys(vocabulary)).toEqual(FIELDS);
        for (const field of FIELDS) {
            expect(vocabulary[field].length).toBeGreaterThanOrEqual(['products', 'descriptions'].includes(field) ? 24 : 12);
            expect(new Set(vocabulary[field].map(value => value.toLowerCase())).size).toBe(vocabulary[field].length);
            expect(vocabulary[field].every(value => typeof value === 'string' && value.length >= 1 && value === value.trim())).toBe(true);
            expect(Object.isFrozen(vocabulary[field])).toBe(true);
        }
        expect(Object.isFrozen(vocabulary)).toBe(true);
        // Complete Chinese sentences naturally use fewer characters than their translations.
        expect(vocabulary.descriptions.every(text => text.length >= 6)).toBe(true);
        if (language !== 'en') expect(vocabulary).not.toBe(sampleLocaleVocabulary('en'));
    });
    it.each(SAMPLE_NAME_DICTIONARIES.map(({ id }) => [id]))('maps country name dictionary %s to its language', locale => {
        expect(sampleLocaleVocabulary(locale)).toBe(sampleLocaleVocabulary(locale.split('-')[0]));
    });
    it.each([undefined, null, '', 'unknown', 'xx-YY', 'constructor', '__proto__', 'toString', {}, 42])('falls back safely for %s', locale => {
        expect(sampleLocaleVocabulary(locale)).toBe(sampleLocaleVocabulary('en'));
    });
    it('normalizes case, surrounding whitespace, and underscore locale separators', () => {
        expect(sampleLocaleVocabulary('  VI-vn  ')).toBe(sampleLocaleVocabulary('vi'));
        expect(sampleLocaleVocabulary('zh_CN')).toBe(sampleLocaleVocabulary('zh'));
        expect(sampleLocaleVocabulary('EN-au')).toBe(sampleLocaleVocabulary('en'));
    });
    it.each([
        ['vi', 'Chuột không dây', 'Dành thời gian để học hỏi.'],
        ['zh-CN', '无线鼠标', '留出时间学习。'],
        ['ja-JP', 'ワイヤレスマウス', '学びの時間を確保しましょう。'],
        ['ko-KR', '무선 마우스', '학습할 시간을 마련하세요.'],
        ['th-TH', 'เมาส์ไร้สาย', 'จัดสรรเวลาสำหรับการเรียนรู้'],
        ['ar-EG', 'فأرة لاسلكية', 'خصص وقتًا للتعلم.'],
    ])('keeps native script intact for %s', (locale, product, sentence) => {
        const vocabulary = sampleLocaleVocabulary(locale);
        expect(vocabulary.products).toContain(product);
        expect(vocabulary.descriptions).toContain(sentence);
    });
    it('provides complete product names independently of adjectives and descriptions', () => {
        expect(sampleLocaleVocabulary('fr-FR').products).toContain('Bouteille en acier inoxydable');
        expect(sampleLocaleVocabulary('es-MX').products).toContain('Botella de acero inoxidable');
        expect(sampleLocaleVocabulary('de-DE').products).toContain('Trinkflasche aus Edelstahl');
        for (const language of LANGUAGES) {
            const vocabulary = sampleLocaleVocabulary(language);
            expect(vocabulary.products.some(product => vocabulary.adjectives.includes(product))).toBe(false);
        }
    });
    it('retains every original English product and description without case-duplicate additions', () => {
        const english = sampleLocaleVocabulary('en');
        for (const field of ['products', 'descriptions']) {
            const original = [...new Set(SAMPLE_DATA_CATALOG[field])];
            expect(english[field].length).toBeGreaterThanOrEqual(original.length);
            for (const value of original) expect(english[field]).toContain(value);
            expect(new Set(english[field].map(value => value.toLowerCase())).size).toBe(english[field].length);
            expect(SAMPLE_DATA_CATALOG[field]).toEqual(original);
        }
        expect(english.products).toContain('Inventory software');
        expect(english.descriptions).toContain('Keep project notes in one place.');
    });
    it('provides at least 24 natural Vietnamese products and complete descriptions across different contexts', () => {
        const vietnamese = sampleLocaleVocabulary('vi');
        expect(vietnamese.products.length).toBeGreaterThanOrEqual(24);
        expect(vietnamese.descriptions.length).toBeGreaterThanOrEqual(24);
        expect(vietnamese.products).toEqual(expect.arrayContaining(['Phần mềm quản lý kho', 'Bộ dụng cụ làm vườn', 'Dịch vụ sao lưu dữ liệu', 'Cân nhà bếp']));
        expect(vietnamese.descriptions).toContain('Danh sách công việc được chia theo mức độ ưu tiên.');
    });
    it.each(['sqlite', 'postgres', 'mysql', 'mssql'])('preserves all localized words, products, and descriptions through escaped %s SQL', dialect => {
        const executor = createSqlExecutor({ dialect });
        const source = [];
        // Exercise every country selector too, including language aliases and native scripts.
        for (const { id } of SAMPLE_NAME_DICTIONARIES) {
            const vocabulary = sampleLocaleVocabulary(id);
            for (const field of FIELDS) for (const value of vocabulary[field]) source.push(`${id}: ${value}`);
        }
        source.push("O'Brien's notebook", 'Line one\nLine two', 'Path \\notes\\draft');
        const quote = value => {
            const text = dialect === 'mysql' ? value.replace(/\\/g, '\\\\') : value;
            return `${dialect === 'mssql' ? 'N' : ''}'${text.replace(/'/g, "''")}'`;
        };
        const result = executor.execute(`CREATE TABLE localized_text(value ${dialect === 'mssql' ? 'NVARCHAR(MAX)' : 'TEXT'});\nINSERT INTO localized_text(value) VALUES\n${source.map(value => `(${quote(value)})`).join(',\n')};`);
        expect(result.log.filter(entry => entry.type === 'error')).toEqual([]);
        expect(result.tables.get('localized_text').rows.map(row => row.value)).toEqual(source);
    });
});
