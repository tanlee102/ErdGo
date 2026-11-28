// @vitest-environment jsdom
/** Data-to-source navigation is explicit, accessible and does not submit grid drafts. */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TableViewer from '@/features/data-view/components/TableViewer';

const tables = new Map([
    ['sales.Order Items', { name: 'sales.Order Items', columns: [{ name: 'id', type: 'INTEGER', pk: true }, { name: 'label', type: 'TEXT' }], rows: [{ id: 1, label: 'Original' }] }],
    ['users', { name: 'users', columns: [{ name: 'id', type: 'INTEGER' }], rows: [{ id: 2 }] }],
]);
const definition = { tabId: 'orders', title: 'Orders schema', line: 3, column: 1 };

beforeEach(() => {
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
});
afterEach(() => { delete globalThis.ResizeObserver; vi.restoreAllMocks(); });

describe('Data SQL definition action', () => {
    it('opens the displayed table definition by keyboard without toggling its schema or table', async () => {
        const user = userEvent.setup();
        const getSqlDefinition = vi.fn(() => definition);
        const onGoToSqlDefinition = vi.fn();
        const onSelectTable = vi.fn();
        render(<TableViewer tables={tables} types={new Map()} getSqlDefinition={getSqlDefinition} onGoToSqlDefinition={onGoToSqlDefinition} onSelectTable={onSelectTable} />);
        const button = screen.getByRole('button', { name: 'Go to SQL definition for sales.Order Items', exact: true });
        expect(button).toHaveTextContent('Go to SQL');
        expect(button).toHaveAttribute('title', 'Go to SQL definition · Orders schema, line 3');
        button.focus();
        await user.keyboard('{Enter}');
        expect(onGoToSqlDefinition).toHaveBeenCalledWith('sales.Order Items');
        expect(onSelectTable).not.toHaveBeenCalled();
        expect(screen.getByRole('grid', { name: 'sales.Order Items data' })).toBeVisible();
        expect(screen.getByRole('button', { name: 'sales.Order Items 2', exact: true })).toHaveAttribute('aria-expanded', 'true');
    });

    it('uses the actual displayed fallback table, hides unresolved targets and explains disabled navigation', () => {
        const getSqlDefinition = vi.fn(() => definition);
        const onGoToSqlDefinition = vi.fn();
        const props = { tables, types: new Map(), selectedTableName: 'absent', getSqlDefinition, onGoToSqlDefinition };
        const view = render(<TableViewer {...props} sqlDefinitionDisabledReason="Finish the AI review before opening the SQL definition." />);
        const button = screen.getByRole('button', { name: 'Go to SQL definition for sales.Order Items', exact: true });
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('title', 'Finish the AI review before opening the SQL definition.');
        expect(getSqlDefinition).toHaveBeenLastCalledWith('sales.Order Items');
        view.rerender(<TableViewer {...props} getSqlDefinition={() => null} />);
        expect(screen.queryByRole('button', { name: /^Go to SQL definition/ })).not.toBeInTheDocument();
        view.rerender(<TableViewer {...props} onGoToSqlDefinition={undefined} />);
        expect(screen.queryByRole('button', { name: /^Go to SQL definition/ })).not.toBeInTheDocument();
    });

    it('rechecks live provenance and does not navigate a removed target', async () => {
        const user = userEvent.setup();
        let target = definition;
        const onGoToSqlDefinition = vi.fn();
        render(<TableViewer tables={tables} types={new Map()} getSqlDefinition={() => target} onGoToSqlDefinition={onGoToSqlDefinition} />);
        target = null;
        await user.click(screen.getByRole('button', { name: 'Go to SQL definition for sales.Order Items', exact: true }));
        expect(onGoToSqlDefinition).not.toHaveBeenCalled();
    });

    it('keeps a pending grid cell intact without applying it to SQL when opening a definition', async () => {
        const user = userEvent.setup();
        const onDataGridEdit = vi.fn(() => ({ ok: true }));
        const onGoToSqlDefinition = vi.fn();
        render(<TableViewer tables={tables} types={new Map()} getSqlDefinition={() => definition} onGoToSqlDefinition={onGoToSqlDefinition}
            onDataGridEdit={onDataGridEdit} getSampleDataContext={() => ({ revision: 'current' })} />);
        const cell = screen.getByRole('grid', { name: 'sales.Order Items data' }).querySelector('[data-dg-row="0"][data-dg-col="1"]');
        await user.dblClick(cell);
        const input = screen.getByRole('textbox', { name: 'Edit label, row 1', exact: true });
        await user.clear(input);
        await user.type(input, 'Pending edit');
        await user.click(screen.getByRole('button', { name: 'Go to SQL definition for sales.Order Items', exact: true }));
        expect(input).toHaveValue('Pending edit');
        expect(onDataGridEdit).not.toHaveBeenCalled();
        expect(onGoToSqlDefinition).toHaveBeenCalledOnce();
        expect(tables.get('sales.Order Items').rows[0].label).toBe('Original');
    });
});
