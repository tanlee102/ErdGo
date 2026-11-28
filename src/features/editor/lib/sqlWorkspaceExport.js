/** Read-only export projection. Workspace names/SQL/IDs are never rewritten. */
import { normalizeSqlExplorer } from './sqlExplorer';

const keyOf = name => name.normalize('NFC').toLowerCase();
function boundName(name, byteLimit = 240, unitLimit = 170) {
    let bytes = 0, bounded = '';
    for (const char of name) {
        const code = char.codePointAt(0), width = code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
        if (bytes + width > byteLimit || bounded.length + char.length > unitLimit) break;
        bounded += char; bytes += width;
    }
    return bounded.replace(/[. ]+$/, '');
}
function safeName(value, fallback) {
    const text = Array.from(String(value || fallback), char => /^[\ud800-\udfff]$/.test(char) ? '_' : char).join('');
    // Preserve ordinary 80-character Explorer names, including CJK, while
    // reserving room for portable extensions and any necessary collision suffix.
    let name = boundName(text.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').trim()) || fallback;
    if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) name = `_${name}`;
    return name;
}
function uniqueName(name, used, file = false) {
    const base = file ? name.slice(0, -4) : name;
    const extension = file ? name.slice(-4) : '';
    let candidate = name, index = 2;
    while (used.has(keyOf(candidate))) {
        const suffix = ` (${index++})`;
        candidate = `${boundName(base, 255 - suffix.length - extension.length, 180 - suffix.length - extension.length)}${suffix}${extension}`;
    }
    used.add(keyOf(candidate));
    return candidate;
}

export function sqlWorkspaceArchiveName(name) {
    return `${safeName(String(name || 'workspace').replace(/\.(?:sql|zip)$/i, ''), 'workspace')}.zip`;
}

/** Stable sibling collision allocation includes folders and files in one namespace.
 * Empty folders are selectable leaves, so a ZIP can reproduce an empty workspace. */
export function createSqlWorkspaceExportPlan(tabs, explorer) {
    const source = Array.isArray(tabs) ? tabs : [];
    const state = normalizeSqlExplorer(explorer, source);
    const children = new Map([[null, { folders: [], files: [] }]]);
    for (const folder of state.folders) children.set(folder.id, { folders: [], files: [] });
    for (const folder of state.folders) children.get(folder.parentId).folders.push(folder);
    const seen = new Set();
    for (const tab of source) {
        if (typeof tab?.id !== 'string' || !tab.id || seen.has(tab.id)) continue;
        seen.add(tab.id);
        children.get(Object.hasOwn(state.tabFolders, tab.id) ? state.tabFolders[tab.id] : null).files.push(tab);
    }
    const entries = [], leaves = [], files = [];
    let adjustedNames = 0;
    const walk = (parent, prefix) => {
        const group = children.get(parent), used = new Set(), nodes = [];
        // Allocate folder names first, even when a file has the same safe name.
        for (const folder of group.folders) {
            const name = uniqueName(safeName(folder.name, 'folder'), used);
            const path = `${prefix}${name}/`, key = `folder:${folder.id}`;
            if (name !== folder.name) adjustedNames++;
            const entry = { key, kind: 'folder', name, path, originalName: folder.name };
            entries.push(entry);
            const descendants = walk(folder.id, path);
            const leafKeys = descendants.flatMap(node => node.leafKeys);
            if (!leafKeys.length) { leafKeys.push(key); leaves.push(entry); }
            nodes.push({ ...entry, children: descendants, leafKeys });
        }
        for (const tab of group.files) {
            const safe = safeName(tab.title, 'untitled');
            const name = uniqueName(/\.sql$/i.test(safe) ? safe : `${safe}.sql`, used, true);
            if (name !== `${tab.title || 'untitled'}${/\.sql$/i.test(tab.title || '') ? '' : '.sql'}`) adjustedNames++;
            const sql = typeof tab.sql === 'string' ? tab.sql : '';
            const entry = { key: `file:${tab.id}`, tabId: tab.id, kind: 'file', name, originalName: tab.title, path: prefix + name, sql, bytes: new TextEncoder().encode(sql).length, inactive: tab.isInactive === true };
            files.push(entry); entries.push(entry); leaves.push(entry);
            nodes.push({ ...entry, leafKeys: [entry.key] });
        }
        return nodes;
    };
    const tree = walk(null, '');
    return { tree, files, leaves, entries, adjustedNames };
}

/** Only selected leaves and their real ancestors enter the archive; unselected
 * siblings never hitch a ride. Parent directory records keep empty folders. */
export function selectedSqlWorkspaceEntries(plan, selected) {
    const paths = new Set(plan.leaves.filter(entry => selected.has(entry.key)).map(entry => entry.path));
    for (const path of [...paths]) {
        const segments = path.replace(/\/$/, '').split('/');
        for (let count = 1; count < segments.length; count++) paths.add(`${segments.slice(0, count).join('/')}/`);
    }
    return plan.entries.filter(entry => paths.has(entry.path));
}
