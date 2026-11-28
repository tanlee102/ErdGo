// @vitest-environment jsdom
/** Explorer edits organization through owner callbacks and preserves existing tab identity. */
import React, { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SqlExplorer from '@/features/editor/components/SqlExplorer';

const tabs = [
    { id: 'schema', title: 'Schema.sql' },
    { id: 'seed', title: 'Seed.sql', isInactive: true },
    { id: 'queries', title: 'Queries.sql' },
];
const folders = [
    { id: 'app', name: 'App', parentId: null },
    { id: 'reports', name: 'Reports', parentId: 'app' },
    { id: 'archive', name: 'Archive', parentId: null },
];
const tabFolders = { seed: 'app', queries: 'reports' };

function setup(overrides = {}) {
    let props = {
        tabs, folders, tabFolders, activeTabId: 'schema', width: 220,
        onSelectTab: vi.fn(), onCreateTab: vi.fn(() => ({ ok: true, id: 'new-tab' })),
        onCreateFolder: vi.fn(() => ({ ok: true, id: 'new-folder' })),
        onRenameFolder: vi.fn(() => ({ ok: true })), onRenameTab: vi.fn(() => ({ ok: true })),
        onMoveItem: vi.fn(() => ({ ok: true })), onDeleteTab: vi.fn(() => ({ ok: true })), onDeleteFolder: vi.fn(() => ({ ok: true })),
        onClose: vi.fn(), onWidthChange: vi.fn(), ...overrides,
    };
    const view = render(<SqlExplorer {...props} />);
    return { ...view, props, user: userEvent.setup(), update(next) { props = { ...props, ...next }; view.rerender(<SqlExplorer {...props} />); } };
}

function dataTransfer(types = []) {
    const values = new Map();
    return { types, setData(type, value) { values.set(type, value); if (!this.types.includes(type)) this.types.push(type); }, getData: type => values.get(type) || '', effectAllowed: '', dropEffect: '' };
}

afterEach(() => {
    vi.restoreAllMocks();
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
});

describe('SQL Explorer', () => {
    it('opens file actions in a floating portal with keyboard navigation and a linked trigger', async () => {
        const { user, container } = setup();
        const folder = screen.getByRole('treeitem', { name: 'Reports' });
        const trigger = screen.getByRole('button', { name: 'Actions for Reports' });
        await user.click(trigger);
        const popup = screen.getByRole('menu', { name: 'Actions for Reports' });
        expect(document.body).toContainElement(popup);
        expect(container).not.toContainElement(popup);
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
        expect(trigger).toHaveAttribute('aria-controls', popup.id);
        expect(screen.getByRole('menuitem', { name: 'Rename', exact: true })).toHaveFocus();
        await user.keyboard('{ArrowDown}');
        expect(screen.getByRole('menuitem', { name: 'New SQL file here', exact: true })).toHaveFocus();
        await user.keyboard('{End}');
        expect(screen.getByRole('menuitem', { name: 'Remove folder…', exact: true })).toHaveFocus();
        await user.keyboard('{Home}');
        expect(screen.getByRole('menuitem', { name: 'Rename', exact: true })).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(popup).not.toBeInTheDocument();
        expect(folder).toHaveFocus();
        await user.click(trigger);
        await user.click(screen.getByRole('button', { name: 'SQL files', exact: true }));
        expect(screen.queryByRole('menu', { name: 'Actions for Reports' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'SQL files', exact: true })).toHaveFocus();
    });

    it('opens the existing file identity and exposes inactive/unsaved state', async () => {
        const { user, props } = setup({ dirtyTabIds: new Set(['seed']) });
        expect(screen.getAllByRole('treeitem').map(row => row.getAttribute('aria-label'))).toEqual([
            'App', 'Reports', 'Queries.sql', 'Seed.sql, inactive, unsaved changes', 'Archive', 'Schema.sql',
        ]);
        await user.click(screen.getByRole('treeitem', { name: 'Queries.sql' }));
        expect(props.onSelectTab).toHaveBeenCalledExactlyOnceWith('queries');
        expect(props.onCreateTab).not.toHaveBeenCalled();
        expect(props.onMoveItem).not.toHaveBeenCalled();
        expect(screen.getByRole('tree', { name: 'SQL files and folders' })).toHaveAccessibleDescription('Folders organize files. Tabs set run order.');
        await user.click(screen.getByRole('button', { name: 'Close SQL Explorer' }));
        expect(props.onClose).toHaveBeenCalledOnce();
    });

    it('creates nested folders inline and uses the new folder for new SQL files', async () => {
        const { user, props, update } = setup();
        await user.click(screen.getByRole('treeitem', { name: 'App' }));
        await user.click(screen.getByRole('button', { name: 'New folder', exact: true }));
        const input = screen.getByRole('textbox', { name: 'New folder name' });
        expect(input).toHaveFocus();
        await user.type(input, 'Models{Enter}');
        expect(props.onCreateFolder).toHaveBeenCalledExactlyOnceWith('app', 'Models');
        update({ folders: [...folders, { id: 'new-folder', name: 'Models', parentId: 'app' }] });
        expect(screen.getByRole('treeitem', { name: 'Models' })).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('treeitem', { name: 'Models' })).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'New SQL file', exact: true }));
        expect(props.onCreateTab).toHaveBeenCalledExactlyOnceWith('new-folder');
        await user.click(screen.getByRole('button', { name: 'SQL files', exact: true }));
        await user.click(screen.getByRole('button', { name: 'New SQL file', exact: true }));
        expect(props.onCreateTab).toHaveBeenLastCalledWith(null);
    });

    it('keeps failed folder names editable and cancels drafts with Escape', async () => {
        const onCreateFolder = vi.fn(() => ({ ok: false, message: 'A folder with this name already exists.' }));
        const { user, props } = setup({ onCreateFolder });
        await user.click(screen.getByRole('button', { name: 'New folder', exact: true }));
        await user.click(screen.getByRole('button', { name: 'Create folder', exact: true }));
        expect(screen.getByRole('alert')).toHaveTextContent('Enter a name.');
        expect(onCreateFolder).not.toHaveBeenCalled();
        await user.type(screen.getByRole('textbox', { name: 'New folder name' }), 'App{Enter}');
        expect(screen.getByRole('alert')).toHaveTextContent('A folder with this name already exists.');
        expect(screen.getByRole('textbox', { name: 'New folder name' })).toHaveValue('App');
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(props.onRenameFolder).not.toHaveBeenCalled();
    });

    it('renames files through F2 and retains the name after a rejected change', async () => {
        const onRenameTab = vi.fn(() => ({ ok: false, message: 'Choose a different file name.' }));
        const { user } = setup({ onRenameTab });
        screen.getByRole('treeitem', { name: 'Schema.sql' }).focus();
        await user.keyboard('{F2}');
        const input = screen.getByRole('textbox', { name: 'Rename Schema.sql' });
        await user.clear(input);
        await user.type(input, 'Next.sql{Enter}');
        expect(onRenameTab).toHaveBeenCalledExactlyOnceWith('schema', 'Next.sql');
        expect(screen.getByRole('alert')).toHaveTextContent('Choose a different file name.');
        expect(input).toHaveValue('Next.sql');
        await user.keyboard('{Escape}');
        expect(screen.getByRole('treeitem', { name: 'Schema.sql' })).toBeInTheDocument();
        expect(onRenameTab).toHaveBeenCalledTimes(1);
    });

    it('keeps the popup limited to commands and confirms file deletion', async () => {
        const { user, props } = setup();
        await user.click(screen.getByRole('button', { name: 'Actions for Queries.sql' }));
        const popup = screen.getByRole('menu', { name: 'Actions for Queries.sql' });
        expect(within(popup).queryByRole('combobox')).not.toBeInTheDocument();
        expect(within(popup).queryByRole('heading')).not.toBeInTheDocument();
        expect(within(popup).queryByRole('button', { name: 'Close file actions' })).not.toBeInTheDocument();
        await user.click(within(popup).getByRole('menuitem', { name: 'Delete file…' }));
        const confirm = screen.getByRole('dialog', { name: 'Delete “Queries.sql”?' });
        expect(confirm).toHaveTextContent('Its SQL will be removed from the combined diagram.');
        expect(props.onDeleteTab).not.toHaveBeenCalled();
        await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
        expect(screen.getByRole('treeitem', { name: 'Queries.sql' })).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'Actions for Queries.sql' }));
        await user.click(screen.getByRole('menuitem', { name: 'Delete file…' }));
        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete file', exact: true }));
        expect(props.onDeleteTab).toHaveBeenCalledExactlyOnceWith('queries', tabs[2]);
        expect(screen.getByRole('button', { name: 'SQL files', exact: true })).toHaveFocus();
    });

    it('shows the creation destination and acknowledges choosing the root folder', async () => {
        const { user, container, props } = setup();
        const hint = () => container.querySelector('.sql-explorer-create-target');
        expect(hint()).toHaveTextContent('Create in SQL files');
        await user.click(screen.getByRole('button', { name: 'Actions for Reports' }));
        expect(hint()).toHaveTextContent('Create in App / Reports');
        await user.keyboard('{Escape}');
        expect(screen.getByRole('treeitem', { name: 'Reports' })).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'SQL files', exact: true }));
        expect(screen.getByRole('button', { name: 'SQL files', exact: true })).toHaveAttribute('aria-pressed', 'true');
        expect(hint()).toHaveTextContent('Create in SQL files');
        await user.click(screen.getByRole('button', { name: 'New SQL file', exact: true }));
        expect(props.onCreateTab).toHaveBeenLastCalledWith(null);
    });

    it('focuses the new SQL file after creating it from a folder action', async () => {
        function Harness() {
            const [files, setFiles] = useState(tabs);
            const [assignments, setAssignments] = useState(tabFolders);
            const [active, setActive] = useState('schema');
            return <SqlExplorer tabs={files} folders={folders} tabFolders={assignments} activeTabId={active} onCreateTab={parentId => {
                setFiles(current => [...current, { id: 'new-file', title: 'New file.sql' }]);
                setAssignments(current => ({ ...current, 'new-file': parentId }));
                setActive('new-file');
                return { ok: true, id: 'new-file' };
            }} />;
        }
        render(<Harness />);
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Actions for Reports' }));
        await user.click(screen.getByRole('menuitem', { name: 'New SQL file here' }));
        expect(screen.queryByRole('menuitem', { name: 'New SQL file here' })).not.toBeInTheDocument();
        expect(screen.getByRole('treeitem', { name: 'New file.sql' })).toHaveFocus();
        expect(screen.getByRole('treeitem', { name: 'New file.sql' })).toHaveAttribute('aria-level', '3');
    });

    it('preserves a folder rename draft and native text context menu during text selection', async () => {
        const { user, props } = setup();
        const app = screen.getByRole('treeitem', { name: 'App' });
        app.focus();
        await user.keyboard('{F2}');
        const input = screen.getByRole('textbox', { name: 'Rename App' });
        await user.clear(input);
        await user.type(input, 'Application draft');
        fireEvent.doubleClick(input);
        expect(input).toHaveValue('Application draft');
        const context = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        fireEvent(input, context);
        expect(context.defaultPrevented).toBe(false);
        expect(screen.queryByRole('menuitem', { name: 'Rename', exact: true })).not.toBeInTheDocument();
        expect(props.onRenameFolder).not.toHaveBeenCalled();
        await user.keyboard('{Tab}');
        expect(screen.getByRole('button', { name: 'Save name' })).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(app).toHaveFocus();
    });

    it('confirms folder removal with file preservation and lets Escape cancel', async () => {
        const { user, props } = setup();
        await user.click(screen.getByRole('button', { name: 'Actions for App' }));
        await user.click(screen.getByRole('menuitem', { name: 'Remove folder…' }));
        const dialog = screen.getByRole('dialog', { name: 'Remove “App”?' });
        expect(dialog).toHaveTextContent('Its files and subfolders move to the parent. SQL files are kept.');
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(props.onDeleteFolder).not.toHaveBeenCalled();
        expect(screen.getByRole('treeitem', { name: 'App' })).toHaveFocus();
        expect(screen.queryByRole('menu', { name: 'Actions for App' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Actions for App' }));
        await user.click(screen.getByRole('menuitem', { name: 'Remove folder…' }));
        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove folder', exact: true }));
        expect(props.onDeleteFolder).toHaveBeenCalledExactlyOnceWith('app');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'SQL files', exact: true })).toHaveFocus();
    });

    it('navigates visible rows without opening files until Enter and reveals active ancestors', async () => {
        const { user, props, update } = setup();
        const app = screen.getByRole('treeitem', { name: 'App' });
        app.focus();
        await user.keyboard('{ArrowLeft}');
        expect(app).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByRole('treeitem', { name: 'Queries.sql' })).not.toBeInTheDocument();
        await user.keyboard('{ArrowRight}{ArrowRight}');
        expect(screen.getByRole('treeitem', { name: 'Reports' })).toHaveFocus();
        await user.keyboard('{ArrowRight}');
        expect(screen.getByRole('treeitem', { name: 'Queries.sql' })).toHaveFocus();
        expect(props.onSelectTab).not.toHaveBeenCalled();
        await user.keyboard('{Enter}');
        expect(props.onSelectTab).toHaveBeenCalledExactlyOnceWith('queries');
        await user.keyboard('{Home}');
        expect(app).toHaveFocus();
        await user.keyboard('{ArrowLeft}');
        update({ activeTabId: 'queries' });
        expect(screen.getByRole('treeitem', { name: 'Queries.sql' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getAllByRole('treeitem').filter(row => row.tabIndex === 0)).toHaveLength(1);
    });

    it('keeps manually collapsed active ancestors through unrelated metadata updates and reveals actual moves', async () => {
        const { user, update } = setup({ activeTabId: 'seed' });
        await user.click(screen.getByRole('treeitem', { name: 'App' }));
        expect(screen.queryByRole('treeitem', { name: 'Seed.sql, inactive' })).not.toBeInTheDocument();
        update({ folders: folders.map(folder => folder.id === 'archive' ? { ...folder, name: 'Past work' } : { ...folder }), tabFolders: { ...tabFolders } });
        expect(screen.getByRole('treeitem', { name: 'App' })).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByRole('treeitem', { name: 'Seed.sql, inactive' })).not.toBeInTheDocument();
        update({ tabFolders: { ...tabFolders, seed: 'reports' } });
        expect(screen.getByRole('treeitem', { name: 'App' })).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('treeitem', { name: 'Seed.sql, inactive' })).toHaveAttribute('aria-level', '3');
    });

    it('moves internal drag items once, cancels Escape, and leaves external file imports alone', () => {
        const { props } = setup();
        const file = screen.getByRole('treeitem', { name: 'Schema.sql' });
        const archive = screen.getByRole('treeitem', { name: 'Archive' });
        const internal = dataTransfer();
        fireEvent.dragStart(file, { dataTransfer: internal });
        fireEvent.dragOver(archive, { dataTransfer: internal });
        expect(archive).toHaveClass('is-drop-target');
        fireEvent.keyDown(window, { key: 'Escape' });
        fireEvent.drop(archive, { dataTransfer: internal });
        expect(props.onMoveItem).not.toHaveBeenCalled();
        expect(archive).not.toHaveClass('is-drop-target');
        fireEvent.dragStart(file, { dataTransfer: internal });
        fireEvent.drop(archive, { dataTransfer: internal });
        expect(props.onMoveItem).toHaveBeenCalledExactlyOnceWith({ kind: 'tab', id: 'schema' }, 'archive');
        const external = new Event('dragover', { bubbles: true, cancelable: true });
        Object.defineProperty(external, 'dataTransfer', { value: dataTransfer(['Files']) });
        fireEvent(archive, external);
        expect(external.defaultPrevented).toBe(false);
        fireEvent.drop(archive, { dataTransfer: dataTransfer(['Files']) });
        expect(props.onMoveItem).toHaveBeenCalledTimes(1);
    });

    it('blocks structural changes during review while still allowing file selection', async () => {
        const { user, props } = setup({ disabled: true });
        expect(screen.getByRole('button', { name: 'New SQL file', exact: true })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'New folder', exact: true })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Actions for Schema.sql' })).toBeDisabled();
        await user.click(screen.getByRole('treeitem', { name: 'Queries.sql' }));
        expect(props.onSelectTab).toHaveBeenCalledExactlyOnceWith('queries');
        await user.keyboard('{F2}');
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('reads only own file assignments and safely owns groups with whitespace in persisted IDs', () => {
        const unusualId = 'folder with\tspaces😀';
        const assignments = Object.assign(Object.create({ schema: 'app', queries: unusualId }), { seed: unusualId });
        setup({ folders: [...folders, { id: unusualId, name: 'Portable folder', parentId: null }], tabFolders: assignments });
        expect(screen.getByRole('treeitem', { name: 'Schema.sql' })).toHaveAttribute('aria-level', '1');
        expect(screen.getByRole('treeitem', { name: 'Queries.sql' })).toHaveAttribute('aria-level', '1');
        expect(screen.getByRole('treeitem', { name: 'Seed.sql, inactive' })).toHaveAttribute('aria-level', '2');
        const owner = screen.getByRole('treeitem', { name: 'Portable folder' });
        const ownedId = owner.getAttribute('aria-owns');
        expect(ownedId).not.toMatch(/\s/);
        expect(document.getElementById(ownedId)).toHaveAttribute('role', 'group');
        expect(document.getElementById(ownedId)).toContainElement(screen.getByRole('treeitem', { name: 'Seed.sql, inactive' }));
    });

    it('clears drag highlights when relatedTarget is Window on a row or its scroll container', () => {
        const { container, props } = setup();
        const file = screen.getByRole('treeitem', { name: 'Schema.sql' });
        const archive = screen.getByRole('treeitem', { name: 'Archive' });
        const transfer = dataTransfer();
        const leave = target => {
            const event = new Event('dragleave', { bubbles: true });
            Object.defineProperty(event, 'relatedTarget', { value: window });
            fireEvent(target, event);
        };
        fireEvent.dragStart(file, { dataTransfer: transfer });
        fireEvent.dragOver(archive, { dataTransfer: transfer });
        expect(archive).toHaveClass('is-drop-target');
        leave(archive);
        expect(archive).not.toHaveClass('is-drop-target');
        const content = container.querySelector('.sql-explorer-content');
        fireEvent.dragOver(content, { dataTransfer: transfer });
        expect(content).toHaveClass('is-drop-target');
        leave(content);
        expect(content).not.toHaveClass('is-drop-target');
        expect(props.onMoveItem).not.toHaveBeenCalled();
    });

    it('rejects a folder’s descendant as a drop target without falling through to root', () => {
        const { container, props } = setup();
        const transfer = dataTransfer();
        fireEvent.dragStart(screen.getByRole('treeitem', { name: 'App' }), { dataTransfer: transfer });
        const reports = screen.getByRole('treeitem', { name: 'Reports' });
        fireEvent.dragOver(reports, { dataTransfer: transfer });
        expect(transfer.dropEffect).toBe('none');
        expect(reports).not.toHaveClass('is-drop-target');
        expect(container.querySelector('.sql-explorer-content')).not.toHaveClass('is-drop-target');
        fireEvent.drop(reports, { dataTransfer: transfer });
        expect(props.onMoveItem).not.toHaveBeenCalled();
    });

    it('focuses keyboard context actions and returns to the originating file on Escape', async () => {
        const { user } = setup();
        const file = screen.getByRole('treeitem', { name: 'Schema.sql' });
        file.focus();
        fireEvent.keyDown(file, { key: 'ContextMenu' });
        expect(screen.getByRole('menuitem', { name: 'Rename', exact: true })).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
        expect(file).toHaveFocus();
        await user.keyboard('{F2}{Escape}');
        expect(file).toHaveFocus();
    });
});

describe('SQL Explorer resizing', () => {
    function resizeSetup() {
        const result = setup();
        const panel = screen.getByRole('complementary', { name: 'SQL Explorer' });
        panel.getBoundingClientRect = () => ({ width: 220 });
        const divider = screen.getByRole('separator', { name: 'Resize SQL Explorer' });
        const frames = new Map();
        let frameId = 0;
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.set(++frameId, callback); return frameId; });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => frames.delete(id));
        const pointer = (target, type, x, extra = {}) => {
            const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, button: 0, buttons: type === 'pointerup' ? 0 : 1, ...extra });
            Object.defineProperty(event, 'pointerId', { value: 1 });
            fireEvent(target, event);
        };
        const start = () => pointer(divider, 'pointerdown', 220);
        const move = x => pointer(window, 'pointermove', x);
        const finish = x => pointer(window, 'pointerup', x);
        const flush = () => act(() => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback()); });
        return { ...result, panel, divider, frames, pointer, start, move, finish, flush };
    }

    it('previews once per frame, commits once on release, and clamps pointer and keyboard sizes', () => {
        const { props, panel, divider, frames, start, move, finish, flush } = resizeSetup();
        start(); move(270); move(800);
        expect(frames.size).toBe(1);
        expect(props.onWidthChange).not.toHaveBeenCalled();
        flush();
        expect(panel.style.getPropertyValue('--sql-explorer-width')).toBe('360px');
        finish(800);
        expect(props.onWidthChange).toHaveBeenCalledExactlyOnceWith(360);
        expect(document.body.style.cursor).toBe('');
        fireEvent.keyDown(divider, { key: 'Home' });
        expect(props.onWidthChange).toHaveBeenLastCalledWith(160);
        fireEvent.keyDown(divider, { key: 'ArrowRight' });
        expect(props.onWidthChange).toHaveBeenLastCalledWith(230);
    });

    it('steps keyboard resizing from the displayed width when the pane caps the requested width', () => {
        const { props } = setup({ width: 360 });
        screen.getByRole('complementary', { name: 'SQL Explorer' }).getBoundingClientRect = () => ({ width: 240 });
        const divider = screen.getByRole('separator', { name: 'Resize SQL Explorer' });
        fireEvent.keyDown(divider, { key: 'ArrowLeft' });
        expect(props.onWidthChange).toHaveBeenLastCalledWith(230);
        fireEvent.keyDown(divider, { key: 'ArrowRight' });
        expect(props.onWidthChange).toHaveBeenLastCalledWith(250);
    });

    it.each(['Escape', 'blur', 'pointercancel', 'unmount'])('cancels %s without saving a preview or leaking listeners', reason => {
        const { props, panel, frames, pointer, start, move, finish, flush, unmount } = resizeSetup();
        document.body.style.cursor = 'crosshair';
        document.body.style.userSelect = 'text';
        start(); move(310); flush(); move(340);
        if (reason === 'Escape') fireEvent.keyDown(window, { key: 'Escape' });
        else if (reason === 'blur') fireEvent(window, new Event('blur'));
        else if (reason === 'pointercancel') pointer(window, 'pointercancel', 340);
        else unmount();
        finish(350); move(360); flush();
        expect(props.onWidthChange).not.toHaveBeenCalled();
        expect(frames.size).toBe(0);
        expect(panel.style.getPropertyValue('--sql-explorer-width')).toBe('220px');
        expect(document.body.style.cursor).toBe('crosshair');
        expect(document.body.style.userSelect).toBe('text');
    });
});
