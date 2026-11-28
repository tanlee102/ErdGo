/** Archives retain SQL bytes and the selected hierarchy without unsafe paths. */
import { describe, it, expect, vi } from 'vitest';
import { unzipSync } from 'fflate';
import { createSqlWorkspaceExportPlan, selectedSqlWorkspaceEntries, sqlWorkspaceArchiveName } from '@/features/editor/lib/sqlWorkspaceExport';
import { createSqlWorkspaceArchive } from '@/features/editor/lib/sqlWorkspaceArchive';
import { sqlDownloadName } from '@/features/editor/lib/sqlFileDownload';

const tabs = [
    { id: 'schema', title: 'Schema', sql: '\ufeff-- café\r\nCREATE TABLE café(id INT);\r\n' },
    { id: 'draft', title: 'Draft', sql: '-- inactive\nSELECT \'完成\';\n', isInactive: true },
    { id: 'blank', title: 'Blank.sql', sql: '' },
];
const explorer = { version: 1, folders: [
    { id: 'db', name: 'Database', parentId: null }, { id: 'nested', name: 'Migrations', parentId: 'db' },
    { id: 'empty', name: 'Empty', parentId: 'db' },
], tabFolders: { draft: 'nested', blank: 'db' } };

describe('SQL workspace export', () => {
    it('preserves nested and empty folders, inactive and empty SQL, and every original UTF-8 byte', () => {
        const before = JSON.stringify({ tabs, explorer });
        const plan = createSqlWorkspaceExportPlan(tabs, explorer), progress = vi.fn();
        const entries = selectedSqlWorkspaceEntries(plan, new Set(plan.leaves.map(entry => entry.key)));
        const files = unzipSync(createSqlWorkspaceArchive(entries, progress));
        expect(Object.keys(files)).toEqual(['Database/', 'Database/Migrations/', 'Database/Migrations/Draft.sql', 'Database/Empty/', 'Database/Blank.sql', 'Schema.sql']);
        for (const [path, sql] of [['Schema.sql', tabs[0].sql], ['Database/Migrations/Draft.sql', tabs[1].sql], ['Database/Blank.sql', '']]) expect(files[path]).toEqual(new TextEncoder().encode(sql));
        expect(progress).toHaveBeenLastCalledWith(entries.length, entries.length);
        expect(JSON.stringify({ tabs, explorer })).toBe(before);
    });
    it('exports selected files with ancestors only, without empty or unselected siblings', () => {
        const plan = createSqlWorkspaceExportPlan(tabs, explorer);
        expect(selectedSqlWorkspaceEntries(plan, new Set(['file:draft'])).map(entry => entry.path)).toEqual(['Database/', 'Database/Migrations/', 'Database/Migrations/Draft.sql']);
        expect(selectedSqlWorkspaceEntries(plan, new Set(['folder:empty'])).map(entry => entry.path)).toEqual(['Database/', 'Database/Empty/']);
        expect(selectedSqlWorkspaceEntries(plan, new Set())).toEqual([]);
    });
    it('uses stable, case-insensitively unique names across folders and files without traversal', () => {
        const source = ['foo', 'FOO.sql', 'foo (2).sql', '../data', 'CON', 'NUL.sql', '日本語', '💾'].map((title, index) => ({ id: String(index), title, sql: 'select 1;' }));
        const plan = createSqlWorkspaceExportPlan(source, { folders: [{ id: 'f', name: 'foo.sql' }, { id: 'g', name: '..' }, { id: 'h', name: 'FOO:SQL' }] });
        const paths = plan.entries.map(entry => entry.path.toLowerCase().replace(/\/$/, ''));
        expect(new Set(paths).size).toBe(paths.length);
        expect(plan.files.map(entry => entry.name)).toEqual(['foo (2).sql', 'FOO (3).sql', 'foo (2) (2).sql', '.._data.sql', '_CON.sql', '_NUL.sql', '日本語.sql', '💾.sql']);
        expect(plan.entries.some(entry => entry.path.split('/').includes('..'))).toBe(false);
        expect(plan.adjustedNames).toBeGreaterThan(0);
        expect(createSqlWorkspaceExportPlan(source, { folders: [{ id: 'f', name: 'foo.sql' }, { id: 'g', name: '..' }, { id: 'h', name: 'FOO:SQL' }] })).toEqual(plan);
    });
    it('accepts legacy/prototype-like IDs and recovers malformed folder cycles without changing tabs', () => {
        const source = ['__proto__', 'constructor', 'toString', 'old / id'].map(id => ({ id, title: id, sql: id }));
        const plan = createSqlWorkspaceExportPlan(source, { folders: [{ id: 'a', name: 'A', parentId: 'b' }, { id: 'b', name: 'B', parentId: 'a' }], tabFolders: JSON.parse('{"__proto__":"a","old / id":"missing"}') });
        expect(plan.files).toHaveLength(4);
        expect(plan.files.find(entry => entry.tabId === '__proto__').path).toBe('A/__proto__.sql');
        expect(plan.files.find(entry => entry.tabId === 'constructor').path).toBe('constructor.sql');
        expect(plan.files.find(entry => entry.tabId === 'old / id').path).toBe('old _ id.sql');
    });
    it.each(['../bad.sql', '/absolute.sql', 'C:/bad.sql', 'dir/../bad.sql', 'dir\\bad.sql', 'dir//bad.sql'])('rejects unsafe ZIP path %s', path => {
        expect(() => createSqlWorkspaceArchive([{ path, sql: 'select 1;' }])).toThrow('Invalid archive path');
    });
    it('rejects duplicate ZIP entries rather than silently overwriting SQL', () => {
        expect(() => createSqlWorkspaceArchive([{ path: 'A.sql', sql: '1' }, { path: 'A.sql', sql: '2' }])).toThrow('Invalid archive path');
    });
    it('creates a portable archive name without changing Unicode names', () => {
        expect(sqlWorkspaceArchiveName('My workspace.sql')).toBe('My workspace.zip');
        expect(sqlWorkspaceArchiveName('日本語')).toBe('日本語.zip');
        expect(sqlWorkspaceArchiveName('../CON')).toBe('.._CON.zip');
        expect(sqlWorkspaceArchiveName('')).toBe('workspace.zip');
    });
    it('keeps long Unicode names within portable byte limits without splitting emoji', () => {
        const plan = createSqlWorkspaceExportPlan(['💾'.repeat(150), '日'.repeat(200), 'a'.repeat(200), 'a'.repeat(200)].map((title, index) => ({ id: String(index), title, sql: '' })));
        for (const file of plan.files) { expect(new TextEncoder().encode(file.name).length).toBeLessThanOrEqual(255); expect(file.name).not.toContain('�'); expect(sqlDownloadName(file.name)).toBe(file.name); }
        expect(plan.files[0].name).toBe('💾'.repeat(60) + '.sql');
        const name = '日'.repeat(80);
        expect(createSqlWorkspaceExportPlan([], { folders: [{ id: 'f', name }] }).tree[0].name).toBe(name);
    });
});
