import { describe, expect, it } from 'vitest';
import { canMoveSqlExplorerItems, createSqlExplorerFolder, deleteSqlExplorerFolder, moveSqlExplorerFolder, moveSqlExplorerItems, normalizeSqlExplorer, renameSqlExplorerFolder } from '@/features/editor/lib/sqlExplorer';

const tabs = [{ id: 'schema', title: 'Schema', sql: 'CREATE TABLE users(id INT);' }, { id: 'data', title: 'Data', sql: 'INSERT INTO users VALUES(1);', isInactive: true }];
const folder = (id, name = id, parentId = null) => ({ id, name, parentId });
const model = (folders = [], tabFolders = {}) => ({ version: 1, folders, tabFolders });
const chain = count => Array.from({ length: count }, (_, index) => folder(`f${index}`, `Folder ${index}`, index ? `f${index - 1}` : null));

describe('SQL Explorer folder metadata', () => {
    it.each([undefined, null, [], 42, 'broken', { version: 2 }])('safely resets malformed or foreign-version metadata %s', value => {
        expect(normalizeSqlExplorer(value, tabs)).toEqual(model());
    });
    it('normalizes names, preserves empty folders and drops absent-tab/folder assignments', () => {
        const state = normalizeSqlExplorer({ folders: [folder('a', '  Schema files  '), folder('b', 'Empty', 'missing')], tabFolders: { schema: 'a', data: 'missing', removed: 'a' }, width: 9999 }, tabs);
        expect(state).toEqual(model([folder('a', 'Schema files'), folder('b', 'Empty')], { schema: 'a' }));
    });
    it('drops invalid folder IDs/names and keeps namespaces distinct from tab IDs', () => {
        const input = model([folder('schema'), folder('valid'), folder('valid', 'duplicate'), folder(''), folder('x'.repeat(121)), folder('bad/name', 'a/b'), folder('bad-control', 'a\0b'), folder('bad-slash', 'a\\b'), folder('bad-name', 'x'.repeat(81))]);
        expect(normalizeSqlExplorer(input, tabs).folders).toEqual([folder('valid')]);
    });
    it('repairs self/cyclic parents and limits folder depth without changing tab assignments', () => {
        const input = model([folder('self', 'Self', 'self'), folder('a', 'A', 'b'), folder('b', 'B', 'a'), ...chain(10)], { schema: 'f9' });
        const result = normalizeSqlExplorer(input, tabs);
        expect(result.folders.slice(0, 3).every(item => item.parentId === null)).toBe(true);
        const lookup = new Map(result.folders.map(item => [item.id, item]));
        for (const item of result.folders) {
            const seen = new Set(); let current = item;
            while (current) { expect(seen.has(current.id)).toBe(false); seen.add(current.id); current = lookup.get(current.parentId); }
            expect(seen.size).toBeLessThanOrEqual(8);
        }
        expect(result.tabFolders.schema).toBe('f9');
    });
    it('bounds the total folder count and resolves imported sibling name collisions', () => {
        const result = normalizeSqlExplorer(model(Array.from({ length: 150 }, (_, index) => folder(`f${index}`, 'Sources'))), tabs);
        expect(result.folders).toHaveLength(100);
        expect(new Set(result.folders.map(item => item.name.toLowerCase())).size).toBe(100);
        expect(result.folders[1].name).toBe('Sources (2)');
    });
    it('handles prototype-like names/IDs as data without inherited assignments', () => {
        const specialTabs = [{ id: '__proto__' }, { id: 'constructor' }];
        const state = normalizeSqlExplorer(model([folder('toString', '__proto__')], Object.fromEntries([['__proto__', 'toString'], ['constructor', 'toString']])), specialTabs);
        expect(Object.hasOwn(state.tabFolders, '__proto__')).toBe(true);
        expect(state.tabFolders.__proto__).toBe('toString');
        expect(state.tabFolders.constructor).toBe('toString');
        expect(normalizeSqlExplorer(model([folder('toString')], Object.create({ constructor: 'toString' })), specialTabs).tabFolders).toEqual({});
    });
    it('creates and renames folders with sibling uniqueness and immutable source data', () => {
        const original = model([folder('a', 'Sources'), folder('b', 'Archive')]);
        const before = JSON.stringify(original); const beforeTabs = JSON.stringify(tabs);
        const created = createSqlExplorerFolder(original, { id: 'nested', name: '  Sources  ', parentId: 'b' }, tabs);
        expect(created.ok).toBe(true); expect(created.state.folders.at(-1)).toEqual(folder('nested', 'Sources', 'b'));
        expect(createSqlExplorerFolder(original, { id: 'other', name: 'SOURCES' }, tabs).ok).toBe(false);
        expect(renameSqlExplorerFolder(original, 'b', 'sources', tabs).ok).toBe(false);
        const renamed = renameSqlExplorerFolder(original, 'a', '__proto__', tabs);
        expect(renamed.state.folders[0].name).toBe('__proto__');
        expect(JSON.stringify(original)).toBe(before); expect(JSON.stringify(tabs)).toBe(beforeTabs);
    });
    it('rejects invalid create/rename requests, missing destinations and exceeded limits', () => {
        const state = model(chain(8));
        for (const name of ['', '  ', 'a/b', 'a\\b', 'a\nb', 'x'.repeat(81)]) {
            expect(createSqlExplorerFolder(state, { id: 'new', name }, tabs).ok).toBe(false);
            expect(renameSqlExplorerFolder(state, 'f0', name, tabs).ok).toBe(false);
        }
        expect(createSqlExplorerFolder(state, { id: 'schema', name: 'Collision' }, tabs).ok).toBe(false);
        expect(createSqlExplorerFolder(state, { id: 'new', name: 'New', parentId: 'f7' }, tabs).message).toContain('8 levels');
        expect(createSqlExplorerFolder(state, { id: 'new', name: 'New', parentId: 'gone' }, tabs).ok).toBe(false);
        expect(createSqlExplorerFolder(model(chain(100)), { id: 'new', name: 'New' }, tabs).message).toContain('100 folders');
        expect(renameSqlExplorerFolder(state, 'gone', 'New', tabs).ok).toBe(false);
    });
    it.each(['legacy-tab-'.repeat(15), ' saved tab id ', 'saved\nidentifier'])('preserves and organizes existing SQL tab identity %j beyond new folder-ID rules', id => {
        const legacyTabs = [{ id, title: 'Legacy SQL', sql: 'CREATE TABLE legacy(id INT);', isInactive: true }];
        const original = JSON.stringify(legacyTabs);
        const saved = model([folder('a'), folder('b')], Object.fromEntries([[id, 'a']]));
        const normalized = normalizeSqlExplorer(JSON.parse(JSON.stringify(saved)), legacyTabs);
        expect(Object.hasOwn(normalized.tabFolders, id)).toBe(true);
        expect(normalized.tabFolders[id]).toBe('a');
        const moved = moveSqlExplorerItems(normalized, [{ kind: 'tab', id }], 'b', legacyTabs);
        expect(moved.ok).toBe(true);
        expect(moved.state.tabFolders[id]).toBe('b');
        expect(moveSqlExplorerItems(moved.state, [{ kind: 'tab', id }], null, legacyTabs).state.tabFolders).toEqual({});
        expect(JSON.stringify(legacyTabs)).toBe(original);
    });
    it('moves tabs between folders/root without changing SQL or execution order', () => {
        const state = model([folder('a'), folder('b')], { schema: 'a' }); const before = JSON.stringify(tabs);
        const moved = moveSqlExplorerItems(state, [{ kind: 'tab', id: 'schema' }, { kind: 'tab', id: 'data' }], 'b', tabs);
        expect(moved.state.tabFolders).toEqual({ schema: 'b', data: 'b' });
        expect(moveSqlExplorerItems(moved.state, [{ kind: 'tab', id: 'schema' }], null, tabs).state.tabFolders).toEqual({ data: 'b' });
        expect(JSON.stringify(tabs)).toBe(before);
    });
    it('rejects self/descendant moves and subtree depth overflow', () => {
        const state = model([...chain(8), folder('other'), folder('child', 'Child', 'other')]);
        expect(canMoveSqlExplorerItems(state, [{ kind: 'folder', id: 'f0' }], 'f0', tabs).message).toContain('itself');
        expect(moveSqlExplorerFolder(state, 'f0', 'f7', tabs).ok).toBe(false);
        expect(moveSqlExplorerFolder(state, 'other', 'f6', tabs).message).toContain('8-level');
        expect(moveSqlExplorerFolder(state, 'child', 'f6', tabs).ok).toBe(true);
    });
    it('rejects sibling conflicts, unknown items and unknown destinations', () => {
        const state = model([folder('a', 'Sources'), folder('b', 'Sources', 'c'), folder('c', 'Archive')]);
        expect(moveSqlExplorerFolder(state, 'b', null, tabs).message).toContain('name already exists');
        expect(moveSqlExplorerFolder(state, 'a', 'gone', tabs).ok).toBe(false);
        for (const items of [[], [{ kind: 'file', id: 'schema' }], [{ kind: 'tab', id: 'gone' }], [{ kind: 'folder', id: 'gone' }]]) expect(canMoveSqlExplorerItems(state, items, null, tabs).ok).toBe(false);
    });
    it('moves selected parent folders as a unit while preserving selected descendants', () => {
        const state = model([folder('a'), folder('b', 'B', 'a'), folder('c')], { schema: 'b', data: 'a' });
        const moved = moveSqlExplorerItems(state, [{ kind: 'folder', id: 'a' }, { kind: 'folder', id: 'b' }, { kind: 'tab', id: 'schema' }, { kind: 'tab', id: 'data' }], 'c', tabs);
        expect(moved.state.folders).toEqual([folder('a', 'a', 'c'), folder('b', 'B', 'a'), folder('c')]);
        expect(moved.state.tabFolders).toEqual(state.tabFolders);
    });
    it('deletes only the folder and promotes direct members, preserving nested members and automatic unique names', () => {
        const state = model([folder('keep', 'Sources'), folder('remove', 'Archive'), folder('child', 'Sources', 'remove'), folder('nested', 'Nested', 'child')], { schema: 'remove', data: 'nested' });
        const removed = deleteSqlExplorerFolder(state, 'remove', tabs);
        expect(removed.ok).toBe(true);
        expect(removed.state.folders).toEqual([folder('keep', 'Sources'), folder('child', 'Sources (2)'), folder('nested', 'Nested', 'child')]);
        expect(removed.state.tabFolders).toEqual({ data: 'nested' });
        const inner = deleteSqlExplorerFolder(model([folder('a'), folder('b', 'B', 'a'), folder('c', 'C', 'b')], { schema: 'b' }), 'b', tabs);
        expect(inner.state.folders).toEqual([folder('a'), folder('c', 'C', 'a')]);
        expect(inner.state.tabFolders).toEqual({ schema: 'a' });
        expect(deleteSqlExplorerFolder(state, 'gone', tabs).ok).toBe(false);
    });
    it('reports no-op moves/renames without mutating metadata', () => {
        const state = model([folder('a')], { schema: 'a' });
        expect(renameSqlExplorerFolder(state, 'a', 'a', tabs).changed).toBe(false);
        expect(moveSqlExplorerFolder(state, 'a', null, tabs).changed).toBe(false);
        expect(moveSqlExplorerItems(state, [{ kind: 'tab', id: 'schema' }], 'a', tabs).changed).toBe(false);
    });
    it('keeps existing sibling names when promoted children appear earlier in stored order', () => {
        const state = model([folder('remove'), folder('child', 'Sources', 'remove'), folder('keep', 'Sources')]);
        const result = deleteSqlExplorerFolder(state, 'remove', tabs);
        expect(result.state.folders).toEqual([folder('child', 'Sources (2)'), folder('keep', 'Sources')]);
    });
    it('keeps bounded Unicode names intact when automatic suffixes require truncation', () => {
        const name = '📁'.repeat(40);
        const state = normalizeSqlExplorer(model(Array.from({ length: 12 }, (_, index) => folder(`f${index}`, name))), tabs);
        for (const item of state.folders) {
            expect(item.name.length).toBeLessThanOrEqual(80);
            expect(item.name.isWellFormed()).toBe(true);
        }
    });
    it('round trips folders/assignments through JSON and normalizes deleted tabs without changing surviving IDs', () => {
        const state = model([folder('a'), folder('b', 'Child', 'a')], { schema: 'a', data: 'b' });
        expect(normalizeSqlExplorer(JSON.parse(JSON.stringify(state)), tabs)).toEqual(state);
        expect(normalizeSqlExplorer(state, [tabs[0]])).toEqual(model(state.folders, { schema: 'a' }));
    });
});
