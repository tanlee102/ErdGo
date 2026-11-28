// @vitest-environment jsdom
/** File commands cannot reach another tab through a delayed confirmation. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SqlFileToolbar from '@/features/editor/components/SqlFileToolbar';
import { sqlDownloadName, downloadSqlFile } from '@/features/editor/lib/sqlFileDownload';
import { renderWithProviders } from '../../utils/uiTestUtils.jsx';

afterEach(() => { delete window.formatSqlCode; vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('SQL file actions', () => {
    it('opens Find/Replace and controls word wrap without changing source', async () => {
        const user = userEvent.setup(), onFindReplace = vi.fn(), onWordWrapChange = vi.fn(), onClear = vi.fn();
        const view = renderWithProviders(<SqlFileToolbar title="Orders" sql="select 1;" onClear={onClear} onFindReplace={onFindReplace} onWordWrapChange={onWordWrapChange} />);
        await user.click(screen.getByRole('button', { name: 'Find / Replace', exact: true }));
        expect(onFindReplace).toHaveBeenCalledOnce();
        await user.click(screen.getByRole('button', { name: 'Word wrap', exact: true }));
        expect(onWordWrapChange).toHaveBeenCalledExactlyOnceWith(true);
        view.rerender(<SqlFileToolbar title="Orders" sql="select 1;" onClear={onClear} wordWrap onWordWrapChange={onWordWrapChange} findDisabled />);
        expect(screen.getByRole('button', { name: 'Word wrap', exact: true })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: 'Find / Replace', exact: true })).toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'Word wrap', exact: true }));
        expect(onWordWrapChange).toHaveBeenLastCalledWith(false);
        expect(onClear).not.toHaveBeenCalled(); expect(view.layoutValue.setSqlInput).not.toHaveBeenCalled();
    });
    it('formats the active model and clears only through the tab callback after confirmation', async () => {
        const user = userEvent.setup(), onClear = vi.fn();
        window.formatSqlCode = vi.fn();
        const view = renderWithProviders(<SqlFileToolbar title="Orders" sql="select 1;" onClear={onClear} />);
        await user.click(screen.getByRole('button', { name: 'Format SQL', exact: true }));
        expect(window.formatSqlCode).toHaveBeenCalledOnce();
        await user.click(screen.getByRole('button', { name: 'Clear SQL editor', exact: true }));
        expect(onClear).not.toHaveBeenCalled();
        expect(screen.getByRole('dialog', { name: 'Clear SQL file?', exact: true })).toHaveTextContent('Only this file will be cleared. Other SQL files will stay unchanged.');
        await user.click(screen.getByRole('button', { name: 'Clear file', exact: true }));
        expect(onClear).toHaveBeenCalledExactlyOnceWith('');
        expect(view.layoutValue.setSqlInput).not.toHaveBeenCalled();
    });

    it('a confirmation from a previous tab cannot clear the newly active tab', async () => {
        const user = userEvent.setup(), first = vi.fn(), second = vi.fn();
        const view = renderWithProviders(<SqlFileToolbar key="first" title="First" sql="select 1;" onClear={first} />);
        await user.click(screen.getByRole('button', { name: 'Clear SQL editor', exact: true }));
        view.rerender(<SqlFileToolbar key="second" title="Second" sql="select 2;" onClear={second} />);
        await user.click(screen.getByRole('button', { name: 'Clear file', exact: true }));
        expect(first).not.toHaveBeenCalled(); expect(second).not.toHaveBeenCalled();
    });

    it('preserves SQL changed or locked while confirmation is open', async () => {
        const user = userEvent.setup(), onClear = vi.fn();
        const view = renderWithProviders(<SqlFileToolbar title="First" sql="select 1;" onClear={onClear} />);
        await user.click(screen.getByRole('button', { name: 'Clear SQL editor', exact: true }));
        view.rerender(<SqlFileToolbar title="First" sql="select 2;" onClear={onClear} />);
        await user.click(screen.getByRole('button', { name: 'Clear file', exact: true }));
        expect(onClear).not.toHaveBeenCalled();
        view.rerender(<SqlFileToolbar title="First" sql="select 2;" disabled onClear={onClear} />);
        expect(screen.getByRole('button', { name: 'Clear SQL editor', exact: true })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Format SQL', exact: true })).toBeDisabled();
    });

    it('cancelling clear and empty files preserve source', async () => {
        const user = userEvent.setup(), onClear = vi.fn();
        const view = renderWithProviders(<SqlFileToolbar title="First" sql="select 1;" onClear={onClear} />);
        await user.click(screen.getByRole('button', { name: 'Clear SQL editor', exact: true }));
        await user.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
        expect(onClear).not.toHaveBeenCalled();
        view.rerender(<SqlFileToolbar title="First" sql="   " onClear={onClear} />);
        expect(screen.getByRole('button', { name: 'Clear SQL editor', exact: true })).toBeDisabled();
    });

    it.each([['Orders', 'Orders.sql'], ['schema.SQL', 'schema.SQL'], ['../private\\orders', '.._private_orders.sql'], ['', 'untitled.sql'], ['日本語', '日本語.sql']])('exports a safe filename for %s', (title, expected) => {
        expect(sqlDownloadName(title)).toBe(expected);
    });

    it('downloads exact SQL text and releases the download URL', async () => {
        const createObjectURL = vi.fn(() => 'blob:sql-download'), revokeObjectURL = vi.fn();
        vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
            expect(this.download).toBe('Orders.sql'); expect(this.href).toBe('blob:sql-download'); expect(this.isConnected).toBe(true);
        });
        const sql = '-- café\nselect 1;\n';
        downloadSqlFile(sql, 'Orders');
        expect(click).toHaveBeenCalledOnce(); expect(document.querySelector('a[download]')).toBeNull();
        const reader = new FileReader();
        const text = new Promise(resolve => { reader.onload = () => resolve(reader.result); });
        reader.readAsText(createObjectURL.mock.calls[0][0]);
        await expect(text).resolves.toBe(sql);
        await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:sql-download'), { timeout: 1500 });
    });
});
