// @vitest-environment jsdom
/** Selection, snapshot fidelity and cancelled worker lifetimes stay local. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SqlExportDialog from '@/features/editor/components/SqlExportDialog';
import { renderWithProviders } from '../../utils/uiTestUtils.jsx';

const { start, downloadBlob, downloadFile } = vi.hoisted(() => ({ start: vi.fn(), downloadBlob: vi.fn(), downloadFile: vi.fn() }));
vi.mock('@/features/editor/lib/sqlWorkspaceExportClient', () => ({ startSqlWorkspaceArchive: start }));
vi.mock('@/features/editor/lib/sqlFileDownload', async importOriginal => ({ ...await importOriginal(), downloadSqlBlob: downloadBlob, downloadSqlFile: downloadFile }));
const tabs = [{ id: 'a', title: 'Schema', sql: '-- café\r\nselect 1;\r\n' }, { id: 'b', title: 'Draft', sql: '', isInactive: true }];
const explorer = { folders: [{ id: 'f', name: 'Database' }, { id: 'e', name: 'Empty', parentId: 'f' }], tabFolders: { b: 'f' } };
const props = { tabs, explorer, workspaceName: 'My project', activeTabId: 'a' };
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('SQL export preview', () => {
    it('previews exact SQL and selects folders with mixed parent and global checkboxes', async () => {
        const user = userEvent.setup();
        renderWithProviders(<SqlExportDialog {...props} onClose={vi.fn()} />);
        expect(screen.getByRole('region', { name: 'SQL preview' }).querySelector('pre code').textContent).toBe(tabs[0].sql);
        expect(start).not.toHaveBeenCalled();
        await user.click(screen.getByRole('checkbox', { name: 'Include file Draft.sql' }));
        expect(screen.getByRole('checkbox', { name: 'Include folder Database' }).indeterminate).toBe(true);
        expect(screen.getByRole('checkbox', { name: 'Select all' }).indeterminate).toBe(true);
        await user.click(screen.getByRole('checkbox', { name: 'Select all' }));
        expect(screen.getByRole('checkbox', { name: 'Include file Draft.sql' })).toBeChecked();
        await user.click(screen.getByRole('checkbox', { name: 'Select all' }));
        expect(screen.getByRole('button', { name: 'Download ZIP' })).toBeDisabled();
        await user.click(screen.getByRole('checkbox', { name: 'Include folder Database' }));
        expect(screen.getByRole('checkbox', { name: 'Include file Draft.sql' })).toBeChecked();
        expect(screen.getByRole('checkbox', { name: 'Include folder Empty' })).toBeChecked();
        await user.click(screen.getByRole('button', { name: 'Draft.sql', exact: true }));
        expect(screen.getByText('This file is empty.')).toBeInTheDocument();
    });
    it('downloads just the current file verbatim without creating a worker', async () => {
        const user = userEvent.setup(), onClose = vi.fn();
        renderWithProviders(<SqlExportDialog {...props} onClose={onClose} />);
        await user.click(screen.getByRole('button', { name: 'Current file', exact: true }));
        await user.click(screen.getByRole('button', { name: 'Download SQL' }));
        expect(downloadFile).toHaveBeenCalledExactlyOnceWith(tabs[0].sql, 'Schema.sql');
        expect(start).not.toHaveBeenCalled(); expect(onClose).toHaveBeenCalledOnce();
    });
    it('compresses only selected entries and stops a cancelled job before it can download', async () => {
        const user = userEvent.setup(), onClose = vi.fn(), cancel = vi.fn();
        let resolve;
        start.mockReturnValue({ promise: new Promise(done => { resolve = done; }), cancel });
        renderWithProviders(<SqlExportDialog {...props} onClose={onClose} />);
        await user.click(screen.getByRole('button', { name: 'Current file', exact: true }));
        await user.click(screen.getByRole('button', { name: 'Download ZIP' }));
        expect(start.mock.calls[0][0].map(entry => entry.path)).toEqual(['Schema.sql']);
        expect(screen.getByRole('checkbox', { name: 'Select all' })).toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
        resolve(new Uint8Array([1]));
        await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
        expect(cancel).toHaveBeenCalledOnce(); expect(downloadBlob).not.toHaveBeenCalled();
    });
    it('ends a pending worker when its document disappears', async () => {
        const user = userEvent.setup(), cancel = vi.fn(); let resolve;
        start.mockReturnValue({ promise: new Promise(done => { resolve = done; }), cancel });
        const view = renderWithProviders(<SqlExportDialog {...props} onClose={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: 'Download ZIP' }));
        view.unmount(); resolve(new Uint8Array([1]));
        await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
        expect(downloadBlob).not.toHaveBeenCalled();
    });
    it('retains selection after a compression failure and permits a retry', async () => {
        const user = userEvent.setup(), onClose = vi.fn();
        start.mockImplementationOnce(() => ({ promise: Promise.reject(new Error('offline')), cancel: vi.fn() }))
            .mockImplementationOnce(() => ({ promise: Promise.resolve(new Uint8Array([1, 2])), cancel: vi.fn() }));
        renderWithProviders(<SqlExportDialog {...props} onClose={onClose} />);
        await user.click(screen.getByRole('button', { name: 'Current file', exact: true }));
        await user.click(screen.getByRole('button', { name: 'Download ZIP' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Your workspace has not changed');
        expect(screen.getByRole('checkbox', { name: 'Include file Schema.sql' })).toBeChecked();
        await user.click(screen.getByRole('button', { name: 'Download ZIP' }));
        await waitFor(() => expect(downloadBlob).toHaveBeenCalledOnce());
        expect(downloadBlob.mock.calls[0][1]).toBe('My project.zip'); expect(onClose).toHaveBeenCalledOnce();
    });
});
