/** Optional saved Data selection; exact table names never share Types/Log IDs. */
export const SQL_DATA_VIEW_KEY = 'dataView';
export const isSqlDataTableName = value => typeof value === 'string' && value.length > 0 && value.length <= 1024;

export function getSqlDataTableName(context) {
    if (!context || typeof context !== 'object' || Array.isArray(context) || !Object.hasOwn(context, SQL_DATA_VIEW_KEY)) return null;
    const value = context[SQL_DATA_VIEW_KEY];
    return value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'version') && value.version === 1
        && Object.hasOwn(value, 'tableName') && isSqlDataTableName(value.tableName) ? value.tableName : null;
}

export function applySqlDataTableName(context, tableName) {
    if (!context || typeof context !== 'object' || Array.isArray(context) || !isSqlDataTableName(tableName)
        || getSqlDataTableName(context) === tableName) return false;
    context[SQL_DATA_VIEW_KEY] = { version: 1, tableName };
    return true;
}
