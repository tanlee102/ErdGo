/** Virtual folders organize existing SQL tabs without changing SQL, tab IDs, or execution order. */
export const SQL_EXPLORER_CONTEXT_KEY = 'sqlExplorer';
export const SQL_EXPLORER_LIMITS = Object.freeze({ folders: 100, depth: 8, name: 80, id: 120 });
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/; // eslint-disable-line no-control-regex -- Reject control characters in virtual names and IDs.
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= SQL_EXPLORER_LIMITS.id && id === id.trim() && !CONTROL.test(id);
// Saved tab IDs predate virtual folders and accept any nonempty string. New
// folder constraints must not rewrite or exclude those existing identities.
const tabIds = tabs => new Set((Array.isArray(tabs) ? tabs : []).filter(tab => typeof tab?.id === 'string' && tab.id.length > 0).map(tab => tab.id));
const nameKey = name => name.normalize('NFC').toLowerCase();
const fail = message => ({ ok: false, message });
const finish = (before, state) => ({ ok: true, state, changed: JSON.stringify(before) !== JSON.stringify(state) });
const byId = state => new Map(state.folders.map(folder => [folder.id, folder]));
const rootParent = parentId => parentId == null || parentId === '' ? null : parentId;

function folderName(value) {
    if (typeof value !== 'string') return null;
    const name = value.normalize('NFC').trim();
    return name && name.length <= SQL_EXPLORER_LIMITS.name && !/[\\/]/.test(name) && !CONTROL.test(name) ? name : null;
}

function uniqueName(name, used) {
    if (!used.has(nameKey(name))) return name;
    for (let index = 2; ; index++) {
        const suffix = ` (${index})`;
        const shortened = name.slice(0, SQL_EXPLORER_LIMITS.name - suffix.length).replace(/[\ud800-\udbff]$/, '').trimEnd();
        const candidate = shortened + suffix;
        if (!used.has(nameKey(candidate))) return candidate;
    }
}

function depth(folders, id) {
    let count = 0;
    while (id !== null && folders.has(id)) { count++; id = folders.get(id).parentId; }
    return count;
}

/** Missing/foreign versions reset only folder metadata. Tabs themselves are never normalized or rewritten. */
export function normalizeSqlExplorer(value, tabs = []) {
    const empty = { version: 1, folders: [], tabFolders: {} };
    if (!object(value) || value.version != null && value.version !== 1) return empty;
    const ids = tabIds(tabs);
    const folders = new Map();
    for (const raw of (Array.isArray(value.folders) ? value.folders : []).slice(0, SQL_EXPLORER_LIMITS.folders)) {
        const name = folderName(raw?.name);
        if (!object(raw) || !validId(raw.id) || ids.has(raw.id) || folders.has(raw.id) || !name) continue;
        folders.set(raw.id, { id: raw.id, name, parentId: validId(raw.parentId) && raw.parentId !== raw.id ? raw.parentId : null });
    }
    for (const folder of folders.values()) if (!folders.has(folder.parentId)) folder.parentId = null;
    // Find cycles before changing their edges so all cycle members recover as roots.
    const cyclic = new Set();
    for (const folder of folders.values()) {
        const path = []; const visited = new Map(); let current = folder.id;
        while (current !== null) {
            if (visited.has(current)) { path.slice(visited.get(current)).forEach(id => cyclic.add(id)); break; }
            visited.set(current, path.length); path.push(current); current = folders.get(current).parentId;
        }
    }
    for (const id of cyclic) folders.get(id).parentId = null;
    // Flatten only over-deep entries; valid ancestors and descendants retain identity.
    for (const folder of folders.values()) if (depth(folders, folder.id) > SQL_EXPLORER_LIMITS.depth) folder.parentId = null;
    const siblingNames = new Map();
    for (const folder of folders.values()) {
        if (!siblingNames.has(folder.parentId)) siblingNames.set(folder.parentId, new Set());
        const used = siblingNames.get(folder.parentId);
        folder.name = uniqueName(folder.name, used); used.add(nameKey(folder.name));
    }
    const assignments = object(value.tabFolders) ? [...ids].filter(id => Object.hasOwn(value.tabFolders, id) && folders.has(value.tabFolders[id])).map(id => [id, value.tabFolders[id]]) : [];
    return { version: 1, folders: [...folders.values()], tabFolders: Object.fromEntries(assignments) };
}

function validParent(state, parentId) {
    return parentId === null || state.folders.some(folder => folder.id === parentId);
}

export function createSqlExplorerFolder(value, { id, name, parentId = null } = {}, tabs = []) {
    const state = normalizeSqlExplorer(value, tabs);
    const normalizedName = folderName(name); parentId = rootParent(parentId);
    if (!validId(id) || tabIds(tabs).has(id) || state.folders.some(folder => folder.id === id)) return fail('Choose a unique folder ID.');
    if (!normalizedName) return fail('Use a folder name of 1–80 characters without slashes or control characters.');
    if (state.folders.length >= SQL_EXPLORER_LIMITS.folders) return fail('A SQL workspace supports up to 100 folders.');
    if (!validParent(state, parentId)) return fail('The destination folder no longer exists.');
    if (depth(byId(state), parentId) >= SQL_EXPLORER_LIMITS.depth) return fail('Folders can be nested up to 8 levels.');
    if (state.folders.some(folder => folder.parentId === parentId && nameKey(folder.name) === nameKey(normalizedName))) return fail('A folder with this name already exists here.');
    return finish(state, { ...state, folders: [...state.folders, { id, name: normalizedName, parentId }] });
}

export function renameSqlExplorerFolder(value, id, name, tabs = []) {
    const state = normalizeSqlExplorer(value, tabs);
    const folder = state.folders.find(folder => folder.id === id); const normalizedName = folderName(name);
    if (!folder) return fail('This folder no longer exists.');
    if (!normalizedName) return fail('Use a folder name of 1–80 characters without slashes or control characters.');
    if (state.folders.some(other => other.id !== id && other.parentId === folder.parentId && nameKey(other.name) === nameKey(normalizedName))) return fail('A folder with this name already exists here.');
    return finish(state, { ...state, folders: state.folders.map(other => other.id === id ? { ...other, name: normalizedName } : other) });
}

function parseItems(items, state, tabs) {
    if (!Array.isArray(items) || !items.length) return null;
    const folders = byId(state); const ids = tabIds(tabs); const seen = new Set(); const selected = [];
    for (const item of items) {
        if (!object(item) || !['tab', 'folder'].includes(item.kind)
            || (item.kind === 'folder' ? !folders.has(item.id) : !ids.has(item.id))) return null;
        const key = `${item.kind}:${item.id}`;
        if (!seen.has(key)) { seen.add(key); selected.push({ kind: item.kind, id: item.id }); }
    }
    return selected;
}

function selectedRoots(items, state) {
    const folders = byId(state); const selectedFolders = new Set(items.filter(item => item.kind === 'folder').map(item => item.id));
    return items.filter(item => {
        let parent = item.kind === 'folder' ? folders.get(item.id).parentId : Object.hasOwn(state.tabFolders, item.id) ? state.tabFolders[item.id] : null;
        while (parent !== null) { if (selectedFolders.has(parent)) return false; parent = folders.get(parent).parentId; }
        return true;
    });
}

export function canMoveSqlExplorerItems(value, items, destination, tabs = []) {
    const state = normalizeSqlExplorer(value, tabs); const folders = byId(state); const parentId = rootParent(destination);
    const selected = parseItems(items, state, tabs);
    if (!selected) return fail('Select existing SQL files or folders to move.');
    if (!validParent(state, parentId)) return fail('The destination folder no longer exists.');
    for (const item of selected.filter(item => item.kind === 'folder')) {
        let parent = parentId;
        while (parent !== null) {
            if (parent === item.id) return fail('A folder cannot be moved into itself or one of its descendants.');
            parent = folders.get(parent).parentId;
        }
    }
    const roots = selectedRoots(selected, state);
    const movingFolders = new Set(roots.filter(item => item.kind === 'folder').map(item => item.id));
    const names = new Set(state.folders.filter(folder => folder.parentId === parentId && !movingFolders.has(folder.id)).map(folder => nameKey(folder.name)));
    for (const item of roots.filter(item => item.kind === 'folder')) {
        const folder = folders.get(item.id); const key = nameKey(folder.name);
        if (names.has(key)) return fail('A folder with this name already exists in the destination. Rename it before moving.');
        names.add(key);
        const relativeDepth = depth(folders, folder.id);
        let height = 1;
        for (const other of state.folders) {
            let parent = other.id;
            while (parent !== null && parent !== folder.id) parent = folders.get(parent).parentId;
            if (parent === folder.id) height = Math.max(height, depth(folders, other.id) - relativeDepth + 1);
        }
        if (depth(folders, parentId) + height > SQL_EXPLORER_LIMITS.depth) return fail('This move would exceed the 8-level folder limit.');
    }
    return { ok: true };
}

export function moveSqlExplorerItems(value, items, destination, tabs = []) {
    const state = normalizeSqlExplorer(value, tabs); const parentId = rootParent(destination);
    const permitted = canMoveSqlExplorerItems(state, items, parentId, tabs);
    if (!permitted.ok) return permitted;
    const roots = selectedRoots(parseItems(items, state, tabs), state);
    const movedFolders = new Set(roots.filter(item => item.kind === 'folder').map(item => item.id));
    const assignments = new Map(Object.entries(state.tabFolders));
    for (const item of roots.filter(item => item.kind === 'tab')) {
        if (parentId === null) assignments.delete(item.id); else assignments.set(item.id, parentId);
    }
    return finish(state, { ...state, folders: state.folders.map(folder => movedFolders.has(folder.id) ? { ...folder, parentId } : folder), tabFolders: Object.fromEntries(assignments) });
}

export function moveSqlExplorerFolder(value, id, parentId, tabs = []) {
    return moveSqlExplorerItems(value, [{ kind: 'folder', id }], parentId, tabs);
}

/** Deleting a folder keeps every file and descendant, promoting direct members one level. */
export function deleteSqlExplorerFolder(value, id, tabs = []) {
    const state = normalizeSqlExplorer(value, tabs); const folder = state.folders.find(folder => folder.id === id);
    if (!folder) return fail('This folder no longer exists.');
    const assignments = new Map(Object.entries(state.tabFolders));
    for (const [tabId, parentId] of assignments) if (parentId === id) {
        if (folder.parentId === null) assignments.delete(tabId); else assignments.set(tabId, folder.parentId);
    }
    // Reserve existing destination names before naming promoted children,
    // irrespective of array order. Deleting a folder must not rename a neighbor.
    const used = new Set(state.folders.filter(other => other.id !== id && other.parentId === folder.parentId).map(other => nameKey(other.name)));
    const nextFolders = state.folders.filter(other => other.id !== id).map(other => {
        if (other.parentId !== id) return other;
        const name = uniqueName(other.name, used); used.add(nameKey(name));
        return { ...other, name, parentId: folder.parentId };
    });
    return finish(state, normalizeSqlExplorer({ version: 1,
        folders: nextFolders,
        tabFolders: Object.fromEntries(assignments),
    }, tabs));
}
