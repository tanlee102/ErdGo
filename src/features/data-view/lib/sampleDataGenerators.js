/** Dialog metadata only. Value dictionaries stay behind the worker Generate import. */
export { SAMPLE_DATA_LIMITS } from './sampleDataLimits';
export { inferSampleGenerator, sampleColumnName, sampleNumericProfile, isSampleHttpStatus } from './sampleDataInference';

// Country labels are UI metadata; the actual name pools stay in the worker catalog.
export const SAMPLE_NAME_DICTIONARIES = [
    ['en', 'English (general)'],
    ['en-AU', 'Australia'], ['pt-BR', 'Brazil'], ['en-CA', 'Canada'], ['zh-CN', 'China'],
    ['ar-EG', 'Egypt'], ['fr-FR', 'France'], ['de-DE', 'Germany'], ['en-IN', 'India'],
    ['id-ID', 'Indonesia'], ['it-IT', 'Italy'], ['ja-JP', 'Japan'], ['es-MX', 'Mexico'],
    ['nl-NL', 'Netherlands'], ['en-NG', 'Nigeria'], ['en-PH', 'Philippines'], ['pl-PL', 'Poland'],
    ['pt-PT', 'Portugal'], ['ar-SA', 'Saudi Arabia'], ['ko-KR', 'South Korea'], ['es-ES', 'Spain'],
    ['sv-SE', 'Sweden'], ['th-TH', 'Thailand'], ['tr-TR', 'Turkey'], ['en-GB', 'United Kingdom'],
    ['en-US', 'United States'], ['vi', 'Vietnam'],
].map(([id, label]) => ({ id, label }));

export const SAMPLE_GENERATORS = [
    ['auto', 'Auto detect'], ['sequence', 'Sequential ID'], ['uuid', 'UUID'], ['name', 'Full name'],
    ['firstName', 'First name'], ['lastName', 'Last name'], ['username', 'Username'], ['email', 'Email'],
    ['phone', 'Phone'], ['company', 'Company'], ['jobTitle', 'Job title'], ['department', 'Department'],
    ['address', 'Street address'], ['city', 'City'], ['country', 'Country'], ['postal', 'Postal code'],
    ['countryCode', 'Country code'], ['currency', 'Currency code'], ['latitude', 'Latitude'], ['longitude', 'Longitude'],
    ['product', 'Product name'], ['label', 'Category / tag label'], ['url', 'Website URL'], ['sentence', 'Description'], ['integer', 'Integer'],
    ['sku', 'Product SKU'], ['slug', 'URL slug'], ['status', 'Status'], ['color', 'Hex color'], ['ip', 'IPv4 address'], ['ipv6', 'IPv6 address'],
    ['decimal', 'Decimal'], ['httpStatus', 'HTTP status code'], ['boolean', 'Boolean'], ['date', 'Date'], ['time', 'Time'], ['datetime', 'Date and time'],
    ['json', 'JSON object'], ['choice', 'Custom list'], ['default', 'Database default'], ['null', 'NULL'],
].map(([id, label]) => ({ id, label }));
