/** Dictionary-free column/type inference shared by inspection and dialog hints. */
/** Word boundaries keep `storage` and `email_verified` out of unrelated profiles. */
export function sampleColumnName(value) {
    return String(value || '').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/[^A-Za-z\d]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
}

/** A schema/database qualifier never supplies a row's business meaning. */
export function sampleTableName(value) {
    return sampleColumnName(typeof value === 'string' ? value.split('.').at(-1) : '');
}

/** Suggestions are defaults only; explicit bounds and SQL CHECKs take priority. */
export function sampleNumericProfile(column) {
    const name = sampleColumnName(column.name);
    if (/(^|_)age(?:_years)?$/.test(name)) return { min: 18, max: 80 };
    if (/(^|_)(?:percent|percentage|pct)$/.test(name)) return { min: 0, max: 100 };
    if (/(^|_)rating$/.test(name)) return { min: 1, max: 5 };
    if (/(^|_)probability$/.test(name)) return { min: 0, max: 1 };
    if (/(^|_)price$/.test(name)) return { min: 0, max: 500 };
    if (/(^|_)cost$/.test(name)) return { min: 0, max: 250 };
    if (/(^|_)amount$/.test(name)) return { min: 0, max: 1000 };
    if (/(^|_)(?:quantity|qty|count|stock)(?:_|$)/.test(name)) return { min: 0, max: 100 };
    return { min: 0, max: 1000 };
}

/** HTTP meaning needs an explicit field prefix or a clear request/API table. */
export function isSampleHttpStatus(column) {
    const name = sampleColumnName(column.name);
    if (/^(?:http_status(?:_code)?|http_code|response_status(?:_code)?)$/.test(name)) return true;
    return name === 'status_code' && /(^|_)(?:https?|apis?|requests?|responses?|access_logs?|http_logs?)(_|$)/.test(sampleTableName(column.tableName));
}

export function inferSampleGenerator(column) {
    const type = column.type.toUpperCase().trim();
    const name = sampleColumnName(column.name);
    const table = sampleTableName(column.tableName);
    if (column.generatedExpr?.length || column.autoIncrement) return 'default';
    if (column.isEnum) return 'choice';
    if (/^(?:UUID|UNIQUEIDENTIFIER)\b/.test(type)) return 'uuid';
    if (/^BOOL(?:EAN)?$/.test(type) || column.dialect === 'mssql' && type === 'BIT' || column.dialect === 'mysql' && /^BIT(?:\s*\(\s*1\s*\))?$/.test(type)) return 'boolean';
    // PostgreSQL's TIMESTAMPTZ alias has the same generator as TIMESTAMP.
    if (/^(?:TIMESTAMP(?:TZ)?|DATETIME|DATETIME2|SMALLDATETIME|DATETIMEOFFSET)\b/.test(type)) return 'datetime';
    if (/^DATE\b/.test(type)) return 'date';
    if (/^TIME\b/.test(type)) return 'time';
    if (/^JSONB?$/.test(type)) return 'json';
    if (/^(INET|CIDR)\b/.test(type)) return 'ip';
    if (/^(latitude|lat)$/.test(name) && /DECIMAL|NUMERIC|REAL|FLOAT|DOUBLE/.test(type)) return 'latitude';
    if (/^(longitude|lng|lon)$/.test(name) && /DECIMAL|NUMERIC|REAL|FLOAT|DOUBLE/.test(type)) return 'longitude';
    const integerType = /^(?:TINYINT|SMALLINT|MEDIUMINT|INT(?:EGER)?|BIGINT|INT[248]|SERIAL[248]?|BIGSERIAL|SMALLSERIAL)\b|^NUMBER\s*\(\s*\d+\s*,\s*0\s*\)/.test(type);
    const decimalType = /^(?:DECIMAL|NUMERIC|NUMBER|REAL|FLOAT[48]?|DOUBLE|MONEY|SMALLMONEY)\b/.test(type);
    const textType = /^(?:(?:N?VAR)?CHAR(?:ACTER)?(?: VARYING)?|N?TEXT|CLOB)\b/.test(type);
    if (!column.pk && !/(^|_)id$/.test(name) && isSampleHttpStatus(column) && (integerType || decimalType || textType)) return 'httpStatus';
    if (integerType) return column.pk || /(^|_)id$/.test(name) ? 'sequence' : 'integer';
    if (decimalType) return column.pk || /(^|_)id$/.test(name) ? 'sequence' : 'decimal';
    // Text identifiers must stay identifiers even when they also contain a
    // person's name or an email concept (`company_id`, `email_id`).
    if (/(^|_)id$/.test(name)) return 'sequence';
    // SQLite and imported schemas often store dates as TEXT. Recognize clear
    // date/time names after native types, without treating arbitrary *_at text as a timestamp.
    if (/^(?:date|dob|birthdate|date_of_birth)$|_date$|^(?:created|updated|deleted|archived|published|completed|started|finished|starts|ends|expires|expired|modified|joined|registered|cancelled|canceled)_on$/.test(name)) return 'date';
    if (/^(?:time|start_time|end_time|opening_time|closing_time)$/.test(name)) return 'time';
    if (/^(?:timestamp|(?:created|updated|deleted|archived|published|completed|started|finished|starts|ends|expires|expired|modified|last_seen|last_login|last_access|joined|registered|cancelled|canceled)_at)$/.test(name)) return 'datetime';
    if (/(^|_)(?:first_?name|given_?name)$/.test(name)) return 'firstName';
    if (/(^|_)(?:last_?name|family_?name|surname)$/.test(name)) return 'lastName';
    if (/(^|_)(?:email|email_address)$/.test(name)) return 'email';
    if (/(^|_)(?:user_?name|login|login_name|handle)$/.test(name)) return 'username';
    if (/(^|_)(?:phone|phone_number|mobile|mobile_number|telephone|telephone_number)$/.test(name)) return 'phone';
    if (/(^|_)(?:company|company_name|business_name|organization|organization_name|organisation|organisation_name)$/.test(name)) return 'company';
    if (/(^|_)(?:department|department_name)$/.test(name)) return 'department';
    if (/(^|_)(?:job_title|position_title|occupation)$/.test(name)) return 'jobTitle';
    if (/(^|_)(?:city|town)$/.test(name)) return 'city';
    if (/(^|_)country_?code$/.test(name)) return 'countryCode';
    if (/(^|_)country$/.test(name)) return 'country';
    if (/(^|_)(?:postal|postal_code|zip|zip_code)$/.test(name)) return 'postal';
    if (/(^|_)(?:address|street|street_address)$/.test(name)) return 'address';
    if (/(^|_)(?:website|url|homepage|avatar|avatar_url|image|image_url)$/.test(name)) return 'url';
    if (/(^|_)(?:sku|product_code|item_code)$/.test(name)) return 'sku';
    if (/(^|_)(?:product|product_name|item_name)$/.test(name)) return 'product';
    if (/(^|_)(?:category|category_name|tag|tag_name)$/.test(name)) return 'label';
    if (/(^|_)slug$/.test(name)) return 'slug';
    // Geographic state has no supported region generator. Keep it as ordinary
    // text rather than fabricate a workflow state such as pending or completed.
    if (name === 'state' && /(^|_)(?:addresses?|locations?|cities|countries|regions?|provinces?)(_|$)/.test(table)) return 'sentence';
    if (/(^|_)status$|^state$|^(?:order|payment|invoice|subscription|ticket|task|project|shipment)_state$/.test(name)) return 'status';
    if (/(^|_)colou?r$/.test(name)) return 'color';
    if (/(^|_)(?:ipv6|ipv6_address)$/.test(name)) return 'ipv6';
    if (/(^|_)(?:ip_address|ip|ipv4|ipv4_address)$/.test(name)) return 'ip';
    if (/(^|_)(?:currency|currency_code)$/.test(name)) return 'currency';
    if (name === 'name' || name === 'display_name' || name === 'legal_name' && /(^|_)(?:companies|company|organizations?|organisations?)$/.test(table)) {
        if (/(^|_)(?:products?|items?)$/.test(table)) return 'product';
        if (/(^|_)(?:companies|company|organizations?|organisations?)$/.test(table)) return 'company';
        if (/(^|_)departments?$/.test(table)) return 'department';
        if (/(^|_)(?:categories|category|tags?)$/.test(table)) return 'label';
        if (/(^|_)(?:files?|tables?|columns?|schemas?|databases?)$/.test(table)) return 'sentence';
        return 'name';
    }
    if (/(^|_)(?:full_name|display_name|person_name|customer_name|contact_name|employee_name|author_name|owner_name|nickname)$/.test(name)) return 'name';
    if (/(^|_)code$/.test(name)) return 'sequence';
    return 'sentence';
}
