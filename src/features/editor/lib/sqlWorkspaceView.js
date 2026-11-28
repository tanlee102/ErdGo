/** Additive file context; older and malformed files keep the ERD starting view. */
export const SQL_WORKSPACE_VIEW_KEY = 'workspaceView';
const VIEWS = new Set(['erd', 'data', 'query']);

export const isSqlWorkspaceView = value => typeof value === 'string' && VIEWS.has(value);

export function getSqlWorkspaceView(context) {
    return context && typeof context === 'object' && !Array.isArray(context)
        && Object.hasOwn(context, SQL_WORKSPACE_VIEW_KEY) && isSqlWorkspaceView(context[SQL_WORKSPACE_VIEW_KEY])
        ? context[SQL_WORKSPACE_VIEW_KEY] : 'erd';
}

export function applySqlWorkspaceView(context, view) {
    if (!context || typeof context !== 'object' || Array.isArray(context) || !isSqlWorkspaceView(view)
        || context[SQL_WORKSPACE_VIEW_KEY] === view) return false;
    context[SQL_WORKSPACE_VIEW_KEY] = view;
    return true;
}
