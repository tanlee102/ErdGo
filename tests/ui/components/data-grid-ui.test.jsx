// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DataGrid from '@/features/data-view/components/DataGrid';
import { gridAllowsEmptyText, gridColumnReadOnlyReason, gridDeclaredValue, gridTemporalInput, gridValueChoices } from '@/features/data-view/lib/dataGridPresentation';

const columns = [
    { key: 'id', label: 'id', type: 'INTEGER', pk: true },
    { key: 'name', label: 'name', type: 'TEXT' },
    { key: 'note', label: 'note', type: 'TEXT' },
];
const rows = [{ id: 1, name: 'Alice', note: null }, { id: 2, name: 'Bob', note: 'NULL' }];

function setup(overrides = {}) {
    const onEdit = vi.fn().mockResolvedValue({ ok: true, rowCount: 1 });
    const getEditContext = vi.fn(() => ({ sql: 'CREATE TABLE people(id INTEGER PRIMARY KEY, name TEXT, note TEXT);', revision: 'original-revision' }));
    const props = { columns, rows, label: 'People data', scopeKey: 'people', onEdit, getEditContext, ...overrides };
    return { ...render(<DataGrid {...props} />), props, onEdit: props.onEdit, getEditContext, user: userEvent.setup() };
}

function cell(row, col) {
    return screen.getByRole('grid').querySelector(`[data-dg-row="${row}"][data-dg-col="${col}"]`);
}

function saveRegistration() {
    let handler;
    return {
        registerSaveHandler: vi.fn((next) => { handler = next; return () => { if (handler === next) handler = null; }; }),
        save: () => handler(),
        get current() { return handler; },
    };
}

function pendingResult() {
    let resolve;
    const promise = new Promise((finish) => { resolve = finish; });
    return { promise, resolve };
}

beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (callback) => { callback(); return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('Data grid sizing and keyboard selection', () => {
    it('automatically bounds widths, resizes with keys and fits an individual column or all columns', async () => {
        const wideRows = [{ id: 1, name: 'Very long text '.repeat(70), note: 'short' }];
        const { user } = setup({ rows: wideRows });
        const separators = screen.getAllByRole('separator');
        expect(separators).toHaveLength(3);
        for (const separator of separators) {
            expect(Number(separator.getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(80);
            expect(Number(separator.getAttribute('aria-valuenow'))).toBeLessThanOrEqual(360);
        }
        const separator = screen.getByRole('separator', { name: 'Resize name column' });
        expect(separator).toHaveAttribute('aria-valuenow', '360');
        separator.focus();
        await user.keyboard('{End}');
        expect(separator).toHaveAttribute('aria-valuenow', '640');
        await user.keyboard('{ArrowRight}');
        expect(separator).toHaveAttribute('aria-valuenow', '640');
        await user.keyboard('{Home}{ArrowRight}{Shift>}{ArrowRight}{/Shift}');
        expect(separator).toHaveAttribute('aria-valuenow', '120');
        await user.dblClick(separator);
        expect(separator).toHaveAttribute('aria-valuenow', '360');
        separator.focus(); await user.keyboard('{Home}');
        await user.click(screen.getByRole('button', { name: 'Fit all columns' }));
        expect(separator).toHaveAttribute('aria-valuenow', '360');
    });

    it('uses one tab stop and navigates cells using arrows, Tab, Shift+Tab, Home and End', async () => {
        const { user } = setup();
        expect(screen.getAllByRole('gridcell').filter((element) => element.tabIndex === 0)).toHaveLength(1);
        await user.click(cell(0, 0));
        await user.keyboard('{ArrowRight}{ArrowDown}');
        expect(cell(1, 1)).toHaveFocus();
        expect(cell(1, 1)).toHaveAttribute('aria-selected', 'true');
        await user.keyboard('{Tab}'); expect(cell(1, 2)).toHaveFocus();
        await user.keyboard('{Shift>}{Tab}{/Shift}'); expect(cell(1, 1)).toHaveFocus();
        await user.keyboard('{Home}'); expect(cell(1, 0)).toHaveFocus();
        await user.keyboard('{Control>}{Home}{/Control}'); expect(cell(0, 0)).toHaveFocus();
        await user.keyboard('{Control>}{End}{/Control}'); expect(cell(1, 2)).toHaveFocus();
    });

    it('does not edit read-only query results while keeping navigation and width controls available', async () => {
        const { user } = setup({ onEdit: undefined, label: 'Query results' });
        expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
        expect(screen.queryByRole('button', { name: 'Add row', exact: true })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Delete selected row' })).not.toBeInTheDocument();
        await user.dblClick(cell(0, 1));
        await user.keyboard('{Enter}x{ArrowDown}');
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(cell(1, 1)).toHaveFocus();
        expect(screen.getByRole('button', { name: 'Fit all columns' })).toBeEnabled();
    });

    it('cancels pointer resizing on Escape and commits a completed drag once', async () => {
        setup();
        const separator = screen.getByRole('separator', { name: 'Resize name column' });
        const before = Number(separator.getAttribute('aria-valuenow'));
        const pointer = (target, type, x) => {
            const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
            Object.defineProperty(event, 'pointerId', { value: 7 });
            fireEvent(target, event);
        };
        pointer(separator, 'pointerdown', 100); pointer(window, 'pointermove', 200);
        expect(screen.getByRole('grid').style.getPropertyValue('--dg-col-1')).toBe(`${before + 100}px`);
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(separator).toHaveAttribute('aria-valuenow', String(before));
        expect(screen.getByRole('grid').style.getPropertyValue('--dg-col-1')).toBe(`${before}px`);
        pointer(separator, 'pointerdown', 100); pointer(window, 'pointermove', 140); pointer(window, 'pointerup', 140);
        expect(separator).toHaveAttribute('aria-valuenow', String(before + 40));
    });
});

describe('Data grid cell drafts and explicit value modes', () => {
    it('limits the empty-text shortcut to explicit writable text and SET domains', () => {
        for (const type of ['TEXT', 'VARCHAR(100)', 'NVARCHAR(MAX)', 'CHAR(5)', 'CHARACTER VARYING(60)', 'NCHAR(6)', 'VARCHAR2(50)', 'CLOB', 'CITEXT', 'LONGTEXT', 'SET']) expect(gridAllowsEmptyText({ type })).toBe(true);
        for (const type of ['INTEGER', 'NUMERIC(10,2)', 'DATE', 'TIME', 'TIMESTAMP', 'UUID', 'UNIQUEIDENTIFIER', 'JSON', 'JSONB', 'BINARY', 'BYTEA', 'GEOGRAPHY', 'TEXT[]', 'unknown_type', '']) expect(gridAllowsEmptyText({ type })).toBe(false);
        for (const column of [{ type: 'TEXT', computed: true }, { type: 'TEXT', isComposite: true }, { type: 'TEXT', isEnum: true }, { type: 'TEXT', allowedValues: ['first', 'second'] }]) expect(gridAllowsEmptyText(column)).toBe(false);
    });

    it.each([
        ['INTEGER', 1], ['DATE', '2025-01-01'], ['TIMESTAMP', '2025-01-01 12:00:00'],
        ['UUID', '11111111-1111-4111-8111-111111111111'], ['JSON', '{}'],
    ])('does not advertise an invalid empty-text action for %s', async (type, value) => {
        const { user } = setup({ columns: [{ key: 'value', label: 'value', type }], rows: [{ value }] });
        await user.dblClick(cell(0, 0));
        expect(screen.queryByRole('button', { name: 'Empty text', exact: true })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Use default', exact: true })).toBeVisible();
    });

    it('keeps empty SET text available without turning a multi-value set into an enum selector', async () => {
        const { user, onEdit } = setup({ columns: [{ key: 'flags', label: 'flags', type: 'SET', enumValues: ['one', 'two'] }], rows: [{ flags: 'one,two' }] });
        await user.dblClick(cell(0, 0));
        await user.click(screen.getByRole('button', { name: 'Empty text', exact: true }));
        expect(screen.getByRole('textbox')).toHaveValue('');
        await user.click(screen.getByRole('button', { name: 'Apply', exact: true }));
        expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ value: { mode: 'value', text: '' } }), 'original-revision');
    });
    it('presents numeric Boolean storage as logical values while preserving the original mutation identity', async () => {
        const originalRows = [{ id: 1, enabled: 0 }, { id: 0, enabled: 1 }];
        const { user, onEdit } = setup({ columns: [{ key: 'id', type: 'INTEGER' }, { key: 'enabled', type: 'BOOLEAN' }], rows: originalRows });
        expect(cell(0, 0)).toHaveTextContent('1'); expect(cell(1, 0)).toHaveTextContent('0');
        expect(cell(0, 1)).toHaveTextContent('false'); expect(cell(1, 1)).toHaveTextContent('true');
        await user.dblClick(cell(0, 1));
        const editor = screen.getByRole('combobox', { name: 'Edit enabled, row 1' });
        expect(editor).toHaveValue('1');
        await user.selectOptions(editor, '0'); await user.keyboard('{Enter}');
        expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ row: originalRows[0], value: { mode: 'value', text: 'true' } }), 'original-revision');
        expect(originalRows[0].enabled).toBe(0);
    });

    it('distinguishes native bit strings from SQL Server and MySQL logical bit types', () => {
        for (const column of [{ type: 'BIT(8)', dialect: 'mysql' }, { type: 'BIT(1)', dialect: 'postgres' }, { type: 'INTEGER', dialect: 'sqlite' }]) {
            expect(gridValueChoices(column)).toEqual([]); expect(gridDeclaredValue(1, column)).toBe(1);
        }
        for (const column of [{ type: 'BIT', dialect: 'mssql' }, { type: 'BIT(1)', dialect: 'mysql' }]) {
            expect(gridValueChoices(column)).toEqual(['true', 'false']); expect(gridDeclaredValue(0, column)).toBe(false);
        }
    });
    it('uses value selectors only for declared booleans and enums, including empty and literal NULL enum values', async () => {
        const schemaColumns = [
            { key: 'enabled', label: 'enabled', type: 'BOOLEAN' },
            { key: 'status', label: 'status', type: 'ENUM', isEnum: true, enumValues: ['new', 'active', '', 'NULL'] },
            { key: 'flags', label: 'flags', type: 'SET', enumValues: ['one', 'two'] },
        ];
        const { user, onEdit } = setup({ columns: schemaColumns, rows: [{ enabled: false, status: 'new', flags: 'one,two' }] });
        await user.dblClick(cell(0, 0));
        const boolean = screen.getByRole('combobox', { name: 'Edit enabled, row 1' });
        expect([...boolean.options].filter(option => !option.disabled).map(option => option.textContent)).toEqual(['true', 'false']);
        await user.selectOptions(boolean, '0');
        await user.click(screen.getByRole('button', { name: 'Apply', exact: true }));
        expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ value: { mode: 'value', text: 'true' } }), 'original-revision');
        await user.dblClick(cell(0, 1));
        await user.selectOptions(screen.getByRole('combobox'), '3');
        await user.click(screen.getByRole('button', { name: 'Apply', exact: true }));
        expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ value: { mode: 'value', text: 'NULL' } }), 'original-revision');
        await user.dblClick(cell(0, 2));
        expect(screen.getByRole('textbox')).toHaveValue('one,two');
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    });

    it('keeps a new row compact with schema-aware placeholders and selectors only for finite domains', async () => {
        const schemaColumns = [
            { key: 'id', label: 'id', type: 'INTEGER', pk: true, sqliteRowidAlias: true },
            { key: 'name', label: 'name', type: 'TEXT', notNull: true },
            { key: 'enabled', label: 'enabled', type: 'BOOLEAN', defaultVal: 'FALSE' },
            { key: 'status', label: 'status', type: 'ENUM', enumValues: ['draft', 'live'], defaultVal: "'draft'" },
        ];
        const { user, onEdit } = setup({ columns: schemaColumns });
        await user.click(screen.getByRole('button', { name: 'Add row', exact: true }));
        expect(screen.getByRole('textbox', { name: 'New id' })).toHaveAttribute('placeholder', 'Auto');
        expect(screen.getByRole('textbox', { name: 'New name' })).toHaveAttribute('placeholder', 'Required');
        expect(screen.getByRole('textbox', { name: 'New name' })).toHaveFocus();
        expect(screen.getAllByRole('combobox')).toHaveLength(2);
        await user.type(screen.getByRole('textbox', { name: 'New name' }), 'New person');
        await user.selectOptions(screen.getByRole('combobox', { name: 'New enabled' }), '0');
        await user.selectOptions(screen.getByRole('combobox', { name: 'New status' }), '1');
        await user.click(screen.getAllByRole('button', { name: 'Add row', exact: true }).at(-1));
        expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ values: {
            id: { mode: 'default', text: '' }, name: { mode: 'value', text: 'New person' },
            enabled: { mode: 'value', text: 'true' }, status: { mode: 'value', text: 'live' },
        } }), 'original-revision');
    });

    it('keeps all characters when typing replaces a selected cell or NULL', async () => {
        const { user } = setup();
        await user.click(cell(0, 1)); await user.keyboard('Hello');
        expect(screen.getByRole('textbox')).toHaveValue('Hello');
        await user.keyboard('{Escape}');
        await user.dblClick(cell(0, 2)); await user.type(screen.getByRole('textbox'), 'World');
        expect(screen.getByRole('textbox')).toHaveValue('World');
    });
    it('starts with Enter, retains unchanged values without generating SQL and cancels typing with Escape', async () => {
        const onPendingChange = vi.fn();
        const { user, onEdit } = setup({ onPendingChange });
        await user.click(cell(0, 1)); await user.keyboard('{Enter}');
        expect(screen.getByRole('textbox', { name: 'Edit name, row 1' })).toHaveValue('Alice');
        expect(screen.getByRole('textbox', { name: 'Edit name, row 1' })).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(onEdit).not.toHaveBeenCalled();
        expect(cell(1, 1)).toHaveFocus();
        fireEvent.keyDown(cell(1, 1), { key: 'x' });
        expect(screen.getByRole('textbox', { name: 'Edit name, row 2' })).toHaveValue('x');
        expect(onPendingChange).toHaveBeenLastCalledWith(true);
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(cell(1, 1)).toHaveFocus();
        expect(onPendingChange).toHaveBeenLastCalledWith(false);
        expect(onEdit).not.toHaveBeenCalled();
    });

    it('applies Enter and Tab edits with the captured row/revision and moves selection after success', async () => {
        const { user, onEdit, getEditContext } = setup();
        await user.dblClick(cell(0, 1));
        await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Changed');
        await user.keyboard('{Enter}');
        expect(onEdit).toHaveBeenLastCalledWith({ action: 'update', row: rows[0], columnName: 'name', value: { mode: 'value', text: 'Changed' } }, 'original-revision');
        expect(getEditContext).toHaveBeenCalledOnce();
        expect(cell(1, 1)).toHaveFocus();
        await user.keyboard('{Enter}'); await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Other');
        await user.keyboard('{Tab}');
        expect(onEdit).toHaveBeenCalledTimes(2);
        expect(cell(1, 2)).toHaveFocus();
        expect(screen.getByRole('status')).toHaveTextContent('Applied to SQL');
    });

    it('distinguishes a literal NULL string from explicit SQL NULL and Default', async () => {
        const { user, onEdit } = setup();
        expect(cell(0, 2).querySelector('.dg-null')).toHaveTextContent('NULL');
        expect(cell(1, 2).querySelector('.dg-null')).toBeNull();
        await user.dblClick(cell(0, 2));
        expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'NULL');
        await user.type(screen.getByRole('textbox'), 'NULL');
        await user.click(screen.getByRole('button', { name: 'Apply', exact: true }));
        expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ value: { mode: 'value', text: 'NULL' } }), 'original-revision');
        await user.dblClick(cell(1, 2));
        await user.click(screen.getByRole('button', { name: 'Set NULL', exact: true }));
        await user.click(screen.getByRole('button', { name: 'Apply', exact: true }));
        expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ value: expect.objectContaining({ mode: 'null' }) }), 'original-revision');
        await user.dblClick(cell(1, 2));
        await user.click(screen.getByRole('button', { name: 'Use default', exact: true }));
        await user.click(screen.getByRole('button', { name: 'Apply', exact: true }));
        expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ value: expect.objectContaining({ mode: 'default' }) }), 'original-revision');
    });

    it('retains a rejected draft and its context so users can correct it', async () => {
        const onEdit = vi.fn().mockResolvedValueOnce({ ok: false, message: 'name is required.' }).mockResolvedValue({ ok: true });
        const { user } = setup({ onEdit });
        await user.dblClick(cell(0, 1));
        await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Invalid'); await user.keyboard('{Enter}');
        expect(await screen.findByRole('alert')).toHaveTextContent('name is required.');
        expect(screen.getByRole('textbox')).toHaveValue('Invalid');
        await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Valid'); await user.keyboard('{Enter}');
        expect(onEdit).toHaveBeenCalledTimes(2);
        expect(onEdit.mock.calls[1][0].value.text).toBe('Valid');
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('does not discard an invalid draft when another cell is double-clicked', async () => {
        const onEdit = vi.fn().mockResolvedValue({ ok: false, message: 'Fix the current value first.' });
        const { user } = setup({ onEdit });
        await user.dblClick(cell(0, 1));
        await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Keep this draft');
        await user.dblClick(cell(1, 1));
        expect(screen.getByRole('textbox', { name: 'Edit name, row 1' })).toHaveValue('Keep this draft');
        expect(screen.queryByRole('textbox', { name: 'Edit name, row 2' })).not.toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent('Fix the current value first.');
    });

    it('cancels NULL and Default cell drafts with Escape from the focused-cell actions', async () => {
        const { user, onEdit } = setup();
        await user.dblClick(cell(0, 2));
        const mode = screen.getByRole('button', { name: 'Use default', exact: true });
        mode.focus(); await user.keyboard('{Escape}');
        expect(screen.queryByRole('group', { name: 'Focused cell value' })).not.toBeInTheDocument();
        expect(cell(0, 2)).toHaveFocus();
        expect(onEdit).not.toHaveBeenCalled();
    });

    it('keeps generated fields read-only and displays the reason when edits are disabled', async () => {
        const generated = [...columns, { key: 'computed', label: 'computed', type: 'INTEGER', generated: true }];
        const { user, onEdit, rerender, props } = setup({ columns: generated, rows: [{ ...rows[0], computed: 5 }] });
        expect(cell(0, 3)).toHaveAttribute('aria-readonly', 'true');
        await user.dblClick(cell(0, 3)); await user.keyboard('{Enter}');
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        rerender(<DataGrid {...props} editDisabledReason="Finish reviewing AI changes first." />);
        expect(screen.getByText('Finish reviewing AI changes first.')).toBeVisible();
        expect(screen.getByRole('button', { name: 'Add row', exact: true })).toBeDisabled();
        await user.dblClick(cell(0, 1));
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(onEdit).not.toHaveBeenCalled();
    });

    it('safely invalidates a draft when SQL removes its column under the same table', async () => {
        const { user, onEdit, props, rerender } = setup();
        await user.dblClick(cell(1, 2));
        await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Draft note');
        expect(() => rerender(<DataGrid {...props} columns={columns.slice(0, 2)} />)).not.toThrow();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(screen.getByRole('grid')).toBeVisible();
        expect(onEdit).not.toHaveBeenCalled();
    });
});

describe('Data grid row operations', () => {
    it('focuses the inserted row after its draft controls are removed', async () => {
        const user = userEvent.setup();
        function LiveGrid() {
            const [current, setCurrent] = useState([]);
            return <DataGrid columns={columns} rows={current} label="People data" scopeKey="people" getEditContext={() => ({ revision: 'current' })} onEdit={async () => {
                setCurrent([{ id: 1, name: 'Added', note: null }]); return { ok: true };
            }} />;
        }
        render(<LiveGrid />);
        await user.click(screen.getByRole('button', { name: 'Add your first row' }));
        await user.type(screen.getByRole('textbox', { name: 'New id' }), '1');
        await user.click(screen.getAllByRole('button', { name: 'Add row', exact: true }).at(-1));
        expect(cell(0, 0)).toHaveFocus();
        expect(screen.queryByRole('textbox', { name: 'New id' })).not.toBeInTheDocument();
        const copy = screen.getByRole('button', { name: 'Copy selected cell' });
        copy.focus();
        // An unrelated rerender does not replay the completed focus request.
        await user.click(screen.getByRole('button', { name: 'Fit all columns' }));
        expect(screen.getByRole('button', { name: 'Fit all columns' })).toHaveFocus();
    });

    it('restores the first-row action when cancelling the only draft in an empty table', async () => {
        const { user } = setup({ rows: [] });
        await user.click(screen.getByRole('button', { name: 'Add your first row' }));
        await user.type(screen.getByRole('textbox', { name: 'New id' }), '1');
        await user.keyboard('{Escape}');
        expect(screen.getByRole('button', { name: 'Add your first row' })).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(screen.getByRole('textbox', { name: 'New id' })).toHaveFocus();
    });

    it('returns focus to the selected cell after cancelling deletion by button or Escape', async () => {
        const { user } = setup();
        await user.click(cell(1, 1));
        await user.click(screen.getByRole('button', { name: 'Delete selected row' }));
        await user.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
        expect(cell(1, 1)).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'Delete selected row' }));
        screen.getByRole('button', { name: 'Delete row', exact: true }).focus();
        await user.keyboard('{Escape}');
        expect(screen.queryByText('Delete row 2?')).not.toBeInTheDocument();
        expect(cell(1, 1)).toHaveFocus();
    });

    it('focuses a surviving row or the first-row action after confirmed deletion', async () => {
        const user = userEvent.setup();
        function LiveGrid() {
            const [current, setCurrent] = useState(rows);
            return <DataGrid columns={columns} rows={current} label="People data" scopeKey="people" getEditContext={() => ({ revision: 'current' })} onEdit={async request => {
                setCurrent(list => list.filter(row => row.id !== request.row.id)); return { ok: true };
            }} />;
        }
        render(<LiveGrid />);
        await user.click(cell(1, 1));
        await user.click(screen.getByRole('button', { name: 'Delete selected row' }));
        await user.click(screen.getByRole('button', { name: 'Delete row', exact: true }));
        expect(cell(0, 1)).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'Delete selected row' }));
        await user.click(screen.getByRole('button', { name: 'Delete row', exact: true }));
        expect(screen.getByRole('button', { name: 'Add your first row' })).toHaveFocus();
    });

    it('restores an invalid cell or new-row field after asynchronous validation re-enables it', async () => {
        const onEdit = vi.fn().mockResolvedValue({ ok: false, message: 'Choose another value.' });
        const { user } = setup({ onEdit });
        await user.dblClick(cell(0, 1));
        const editor = screen.getByRole('textbox', { name: 'Edit name, row 1' });
        await user.clear(editor); await user.type(editor, 'Invalid'); await user.keyboard('{Enter}');
        expect(await screen.findByRole('alert')).toHaveTextContent('Choose another value.');
        expect(editor).toHaveFocus();
        await user.keyboard('{Escape}');
        await user.click(screen.getByRole('button', { name: 'Add row', exact: true }));
        const input = screen.getByRole('textbox', { name: 'New name' });
        await user.type(input, 'Invalid new row'); await user.keyboard('{Enter}');
        expect(await screen.findByRole('alert')).toHaveTextContent('Choose another value.');
        expect(input).toHaveFocus();
    });

    it('keeps the Import trigger focusable with stable text while its dialog downloads', async () => {
        const onImport = vi.fn();
        const { user } = setup({ onImport, importOpening: true });
        const trigger = screen.getByRole('button', { name: 'Import', exact: true });
        expect(trigger).toBeEnabled(); expect(trigger).toHaveAttribute('aria-disabled', 'true'); expect(trigger).toHaveAttribute('aria-busy', 'true');
        expect(screen.getByText('Opening data import… Press Escape to cancel.')).toHaveAttribute('role', 'status');
        await user.click(trigger);
        expect(trigger).toHaveFocus(); expect(onImport).not.toHaveBeenCalled();
    });

    it('inserts one row with explicit Value, NULL and Default modes while excluding generated fields', async () => {
        const generated = [...columns, { key: 'computed', label: 'computed', generated: true }];
        const { user, onEdit } = setup({ columns: generated });
        await user.click(screen.getByRole('button', { name: 'Add row', exact: true }));
        expect(screen.getByRole('textbox', { name: 'New id' })).toBeEnabled();
        expect(screen.getByRole('textbox', { name: 'New id' })).toHaveFocus();
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'New id' })).toHaveAttribute('data-value-mode', 'default');
        await user.click(screen.getByRole('button', { name: 'Use default', exact: true }));
        expect(screen.getByRole('textbox', { name: 'New id' })).toBeEnabled();
        await user.type(screen.getByRole('textbox', { name: 'New name' }), 'New person');
        await user.click(screen.getByRole('textbox', { name: 'New note' }));
        await user.click(screen.getByRole('button', { name: 'Set NULL', exact: true }));
        expect(screen.queryByRole('textbox', { name: 'New computed' })).not.toBeInTheDocument();
        await user.click(screen.getAllByRole('button', { name: 'Add row', exact: true }).at(-1));
        expect(onEdit).toHaveBeenCalledWith({ action: 'insert', values: { id: { mode: 'default', text: '' }, name: { mode: 'value', text: 'New person' }, note: { mode: 'null', text: '' } } }, 'original-revision');
        expect(screen.queryByRole('textbox', { name: 'New name' })).not.toBeInTheDocument();
    });

    it('leaves required fields unset until typed and shows schema defaults and generated identities', async () => {
        const schemaColumns = [
            { key: 'id', label: 'id', type: 'INTEGER', pk: true, autoIncrement: true },
            { key: 'name', label: 'name', type: 'TEXT', notNull: true },
            { key: 'status', label: 'status', type: 'TEXT', notNull: true, defaultVal: "'active'" },
            { key: 'note', label: 'note', type: 'TEXT' },
        ];
        const { user } = setup({ columns: schemaColumns });
        await user.click(screen.getByRole('button', { name: 'Add row', exact: true }));
        expect(screen.getByRole('textbox', { name: 'New id' })).toHaveAttribute('data-value-mode', 'default');
        expect(screen.getByRole('textbox', { name: 'New name' })).toHaveAttribute('data-value-mode', 'default');
        expect(screen.getByRole('textbox', { name: 'New name' })).toHaveAttribute('placeholder', 'Required');
        expect(screen.getByRole('textbox', { name: 'New status' })).toHaveAttribute('data-value-mode', 'default');
        expect(screen.getByRole('textbox', { name: 'New id' })).toBeEnabled();
        expect(screen.getByRole('textbox', { name: 'New name' })).toBeEnabled();
        expect(screen.getByRole('textbox', { name: 'New status' })).toHaveAttribute('placeholder', 'Default: active');
    });

    it('keeps an untouched required text field distinct from intentional empty text', async () => {
        const { user, onEdit } = setup({ columns: [{ key: 'name', label: 'name', type: 'TEXT', notNull: true }] });
        await user.click(screen.getByRole('button', { name: 'Add row', exact: true }));
        await user.click(screen.getAllByRole('button', { name: 'Add row', exact: true }).at(-1));
        expect(onEdit).toHaveBeenLastCalledWith({ action: 'insert', values: { name: { mode: 'default', text: '' } } }, 'original-revision');
        await user.click(screen.getByRole('button', { name: 'Add row', exact: true }));
        await user.click(screen.getByRole('button', { name: 'Empty text', exact: true }));
        await user.click(screen.getAllByRole('button', { name: 'Add row', exact: true }).at(-1));
        expect(onEdit).toHaveBeenLastCalledWith({ action: 'insert', values: { name: { mode: 'value', text: '' } } }, 'original-revision');
    });

    it('keeps a failed new row available and allows Escape to cancel it', async () => {
        const onEdit = vi.fn().mockResolvedValue({ ok: false, message: 'id already exists.' });
        const { user } = setup({ onEdit });
        await user.click(screen.getByRole('button', { name: 'Add row', exact: true }));
        await user.type(screen.getByRole('textbox', { name: 'New id' }), '1'); await user.keyboard('{Enter}');
        expect(await screen.findByRole('alert')).toHaveTextContent('id already exists.');
        expect(screen.getByRole('textbox', { name: 'New id' })).toHaveValue('1');
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('textbox', { name: 'New id' })).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('requires confirmation to delete exactly the selected row and preserves a rejected confirmation', async () => {
        const onEdit = vi.fn().mockResolvedValueOnce({ ok: false, message: 'This row is referenced.' }).mockResolvedValue({ ok: true });
        const { user } = setup({ onEdit });
        await user.click(cell(1, 1));
        await user.click(screen.getByRole('button', { name: 'Delete selected row' }));
        expect(screen.getByText('Delete row 2?')).toBeVisible(); expect(onEdit).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
        expect(screen.queryByText('Delete row 2?')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Delete selected row' }));
        await user.click(screen.getByRole('button', { name: 'Delete row', exact: true }));
        expect(await screen.findByRole('alert')).toHaveTextContent('This row is referenced.');
        expect(screen.getByText('Delete row 2?')).toBeVisible();
        expect(onEdit).toHaveBeenLastCalledWith({ action: 'delete', row: rows[1] }, 'original-revision');
        await user.click(screen.getByRole('button', { name: 'Delete row', exact: true }));
        expect(screen.queryByText('Delete row 2?')).not.toBeInTheDocument();
    });

    it('flushes pending cell edits before opening Import and does not import after rejection', async () => {
        const onImport = vi.fn();
        const onEdit = vi.fn().mockResolvedValueOnce({ ok: false, message: 'Fix this value first.' }).mockResolvedValue({ ok: true });
        const { user } = setup({ onImport, onEdit });
        await user.dblClick(cell(0, 1)); await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Changed');
        await user.click(screen.getByRole('button', { name: 'Import', exact: true }));
        expect(onImport).not.toHaveBeenCalled();
        expect(screen.getByRole('textbox')).toHaveValue('Changed');
        await user.click(screen.getByRole('button', { name: 'Import', exact: true }));
        expect(onImport).toHaveBeenCalledOnce();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('exposes guarded Undo and Redo and disables them while a draft is open', async () => {
        const onUndo = vi.fn(() => ({ ok: true })); const onRedo = vi.fn(() => ({ ok: true }));
        const { user } = setup({ onUndo, onRedo, canUndo: true, canRedo: true });
        await user.click(screen.getByRole('button', { name: 'Undo data edit' }));
        await user.click(screen.getByRole('button', { name: 'Redo data edit' }));
        expect(onUndo).toHaveBeenCalledOnce(); expect(onRedo).toHaveBeenCalledOnce();
        await user.dblClick(cell(0, 1));
        expect(screen.getByRole('button', { name: 'Undo data edit' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Redo data edit' })).toBeDisabled();
    });
});

describe('Data grid Save and asynchronous document lifetimes', () => {
    it.each(['unmount', 'scope replacement'])('rejects a captured draft Save handler after %s before invoking any edit', async kind => {
        const registration = saveRegistration();
        const { user, onEdit, props, rerender, unmount } = setup({ registerSaveHandler: registration.registerSaveHandler });
        await user.click(screen.getByRole('button', { name: 'Add row', exact: true }));
        await user.type(screen.getByRole('textbox', { name: 'New name' }), 'Old draft');
        const oldSave = registration.current;
        if (kind === 'unmount') unmount();
        else rerender(<DataGrid {...props} scopeKey="replacement" />);
        let response;
        await act(async () => { response = await oldSave(); });
        expect(response.ok).toBe(false);
        expect(onEdit).not.toHaveBeenCalled();
        if (kind === 'scope replacement') {
            await act(async () => { response = await registration.save(); });
            expect(response.ok).toBe(true);
        }
    });
    it('flushes a cell draft through Save and returns a failure without dropping an invalid draft', async () => {
        const registration = saveRegistration();
        const onEdit = vi.fn().mockResolvedValueOnce({ ok: false, message: 'Duplicate value.' }).mockResolvedValue({ ok: true });
        const { user, unmount } = setup({ onEdit, registerSaveHandler: registration.registerSaveHandler });
        await user.dblClick(cell(0, 1)); await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Working');
        let response;
        await act(async () => { response = await registration.save(); });
        expect(response.ok).toBe(false);
        expect(screen.getByRole('textbox')).toHaveValue('Working');
        await act(async () => { response = await registration.save(); });
        expect(response.ok).toBe(true);
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(onEdit).toHaveBeenCalledTimes(2);
        unmount(); expect(registration.current).toBeNull();
    });

    it('flushes a new-row draft through Save with its original context', async () => {
        const registration = saveRegistration();
        const { user, onEdit } = setup({ registerSaveHandler: registration.registerSaveHandler });
        await user.click(screen.getByRole('button', { name: 'Add row', exact: true }));
        await user.type(screen.getByRole('textbox', { name: 'New name' }), 'Unsaved row');
        let response; await act(async () => { response = await registration.save(); });
        expect(response.ok).toBe(true);
        expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ action: 'insert', values: expect.objectContaining({ name: { mode: 'value', text: 'Unsaved row' } }) }), 'original-revision');
        expect(screen.queryByRole('textbox', { name: 'New name' })).not.toBeInTheDocument();
    });

    it('waits for an in-flight successful edit and lets the same Save finish', async () => {
        const registration = saveRegistration(); const pending = pendingResult();
        const onEdit = vi.fn(() => pending.promise);
        const { user } = setup({ onEdit, registerSaveHandler: registration.registerSaveHandler });
        await user.dblClick(cell(0, 1)); await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Pending'); await user.keyboard('{Enter}');
        expect(onEdit).toHaveBeenCalledOnce();
        let response;
        let save;
        await act(async () => { save = registration.save().then((result) => { response = result; }); });
        expect(response).toBeUndefined();
        await act(async () => { pending.resolve({ ok: true }); await save; });
        expect(response.ok).toBe(true);
        expect(onEdit).toHaveBeenCalledOnce();
    });

    it('does not allow a Save awaiting an old scope to report success for its replacement', async () => {
        const registration = saveRegistration(); const pending = pendingResult();
        const { user, props, rerender } = setup({ onEdit: () => pending.promise, registerSaveHandler: registration.registerSaveHandler });
        await user.dblClick(cell(0, 1)); await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Pending'); await user.keyboard('{Enter}');
        let response;
        let saving;
        await act(async () => { saving = registration.save().then((result) => { response = result; }); });
        rerender(<DataGrid {...props} scopeKey="replacement" />);
        await act(async () => { pending.resolve({ ok: true }); await saving; });
        expect(response.ok).toBe(false);
    });

    it('releases busy state on scope replacement and ignores an old completion', async () => {
        const pending = pendingResult(); const onEdit = vi.fn(() => pending.promise); const onPendingChange = vi.fn();
        const { user, rerender, props } = setup({ onEdit, onPendingChange });
        await user.dblClick(cell(0, 1)); await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Old table'); await user.keyboard('{Enter}');
        expect(screen.getByRole('grid').closest('.dg')).toHaveAttribute('aria-busy', 'true');
        rerender(<DataGrid {...props} scopeKey="another-table" label="Other data" />);
        expect(screen.getByRole('button', { name: 'Add row', exact: true })).toBeEnabled();
        expect(screen.getByRole('grid').closest('.dg')).not.toHaveAttribute('aria-busy', 'true');
        await act(async () => { pending.resolve({ ok: true }); });
        expect(screen.getByRole('status')).not.toHaveTextContent('Applied to SQL');
        expect(onPendingChange).toHaveBeenLastCalledWith(false);
        await user.dblClick(cell(0, 1));
        expect(screen.getByRole('textbox')).toHaveValue('Alice');
    });

    it('does not publish a late success or leave the owner dirty after unmount', async () => {
        const pending = pendingResult(); const onPendingChange = vi.fn();
        const { user, unmount } = setup({ onEdit: () => pending.promise, onPendingChange });
        await user.dblClick(cell(0, 1)); await user.clear(screen.getByRole('textbox')); await user.type(screen.getByRole('textbox'), 'Pending'); await user.keyboard('{Enter}');
        unmount(); expect(onPendingChange).toHaveBeenLastCalledWith(false);
        await act(async () => { pending.resolve({ ok: true }); });
        expect(onPendingChange).toHaveBeenLastCalledWith(false);
    });
});

describe('Data grid declared temporal editors and finite choices', () => {
    it.each([
        ['DATE', '2025-01-02', '2025-08-09', 'date', '2025-08-09'],
        ['TIME', '12:34:56', '15:45', 'time', '15:45:00'],
        ['TIME(6) WITHOUT TIME ZONE', '12:34:56', '15:45:12', 'time', '15:45:12'],
        ['TIMESTAMP', '2025-01-02 12:34:56', '2025-08-09T15:45', 'datetime-local', '2025-08-09 15:45:00'],
        ['TIMESTAMP WITHOUT TIME ZONE', '2025-01-02T12:34:56', '2025-08-09T15:45:12', 'datetime-local', '2025-08-09T15:45:12'],
        ['DATETIME2', '2025-01-02 12:34:56', '2025-08-09T15:45:12', 'datetime-local', '2025-08-09 15:45:12'],
    ])('edits native %s with seconds and unchanged timestamp separators', async (type, original, input, inputType, output) => {
        const temporalColumns = [{ key: 'moment', label: 'moment', type }];
        const { user, onEdit } = setup({ columns: temporalColumns, rows: [{ moment: original }] });
        await user.dblClick(cell(0, 0));
        const editor = screen.getByLabelText('Edit moment, row 1');
        expect(editor).toHaveAttribute('type', inputType);
        expect(editor).toHaveFocus();
        if (inputType !== 'date') expect(editor).toHaveAttribute('step', '1');
        fireEvent.change(editor, { target: { value: input } });
        fireEvent.keyDown(editor, { key: 'Enter' });
        await waitFor(() => expect(onEdit).toHaveBeenCalledWith({ action: 'update', row: { moment: original }, columnName: 'moment', value: { mode: 'value', text: output } }, 'original-revision'));
        expect(screen.queryByLabelText('Edit moment, row 1')).not.toBeInTheDocument();
    });

    it.each([
        ['DATE', '2024-02-30'],
        ['TIME', '12:34:56.123456'],
        ['TIME WITH TIME ZONE', '12:34:56+05:30'],
        ['TIMESTAMP', '2025-01-02 12:34:56.123'],
        ['TIMESTAMP', '2025-01-02 12:34:56.123456'],
        ['TIMESTAMP', '2025-01-02T12:34:56Z'],
        ['TIMESTAMP WITH TIME ZONE', '2025-01-02 12:34:56+05:30'],
        ['DATETIMEOFFSET', '2025-01-02 12:34:56+05:30'],
    ])('retains %s values with unsupported calendars, fractions or zones in the text editor', async (type, original) => {
        const { user, onEdit } = setup({ columns: [{ key: 'moment', label: 'moment', type }], rows: [{ moment: original }] });
        await user.dblClick(cell(0, 0));
        const editor = screen.getByRole('textbox', { name: 'Edit moment, row 1' });
        expect(editor).toHaveValue(original);
        await user.keyboard('{Enter}');
        expect(onEdit).not.toHaveBeenCalled();
        expect(screen.queryByRole('textbox', { name: 'Edit moment, row 1' })).not.toBeInTheDocument();
    });

    it('retains native date drafts on range rejection and cancels with Escape', async () => {
        const onEdit = vi.fn().mockResolvedValue({ ok: false, message: 'Date must be in 2025.' });
        const { user } = setup({ columns: [{ key: 'day', label: 'day', type: 'DATE' }], rows: [{ day: '2025-01-01' }], onEdit });
        await user.dblClick(cell(0, 0));
        const editor = screen.getByLabelText('Edit day, row 1');
        fireEvent.change(editor, { target: { value: '2026-01-01' } }); fireEvent.keyDown(editor, { key: 'Enter' });
        expect(await screen.findByRole('alert')).toHaveTextContent('Date must be in 2025.');
        expect(editor).toHaveValue('2026-01-01');
        fireEvent.keyDown(editor, { key: 'Escape' });
        expect(screen.queryByLabelText('Edit day, row 1')).not.toBeInTheDocument();
        expect(cell(0, 0)).toHaveFocus();
    });

    it('uses declared allowed values without guessing a CHECK expression', async () => {
        const allowedColumns = [{ key: 'state', label: 'state', type: 'TEXT', allowedValues: ['open', 'closed', '', null] }];
        const { user, onEdit } = setup({ columns: allowedColumns, rows: [{ state: 'open' }] });
        await user.dblClick(cell(0, 0));
        const editor = screen.getByRole('combobox', { name: 'Edit state, row 1' });
        expect(Array.from(editor.options).map(option => option.textContent)).toEqual(['open', 'closed', '(empty text)']);
        await user.selectOptions(editor, '1');
        fireEvent.keyDown(editor, { key: 'Enter' });
        await waitFor(() => expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ value: { mode: 'value', text: 'closed' } }), 'original-revision'));
        expect(gridValueChoices({ type: 'TEXT', check: "state IN ('open','closed')" })).toEqual([]);
        expect(gridValueChoices({ type: 'TEXT', allowedValues: ['open', { value: 'closed' }] })).toEqual([]);
        expect(gridValueChoices({ type: 'INT', allowedValues: [1, 1, 2, null] })).toEqual(['1', '2']);
        expect(gridValueChoices({ type: 'INT', allowedValues: [Number.NaN] })).toEqual([]);
    });

    it('only restricts identities/row versions generated by their declared native database', () => {
        expect(gridColumnReadOnlyReason({ dialect: 'mssql', type: 'INT', autoIncrement: true })).toMatch(/Identity/);
        expect(gridColumnReadOnlyReason({ dialect: 'postgres', type: 'INTEGER', autoIncrement: true })).toMatch(/Identity/);
        expect(gridColumnReadOnlyReason({ dialect: 'auto', type: 'INT', autoIncrement: true })).toMatch(/Identity/);
        expect(gridColumnReadOnlyReason({ dialect: 'mssql', type: 'TIMESTAMP' })).toMatch(/Row-version/);
        expect(gridColumnReadOnlyReason({ dialect: 'mssql', type: 'ROWVERSION' })).toMatch(/Row-version/);
        expect(gridColumnReadOnlyReason({ type: 'INT', generatedExpr: ['id', '+', '1'] })).toMatch(/calculated/);
        for (const type of ['SERIAL', 'SMALLSERIAL', 'BIGSERIAL', 'SERIAL4']) expect(gridColumnReadOnlyReason({ dialect: 'postgres', type, autoIncrement: true })).toBe('');
        expect(gridColumnReadOnlyReason({ dialect: 'mysql', type: 'INT', autoIncrement: true })).toBe('');
        expect(gridColumnReadOnlyReason({ dialect: 'sqlite', type: 'INTEGER', sqliteRowidAlias: true })).toBe('');
        expect(gridTemporalInput({ dialect: 'mssql', type: 'TIMESTAMP' }, { mode: 'value', text: '2025-01-01 00:00:00' })).toBeNull();
    });
});
