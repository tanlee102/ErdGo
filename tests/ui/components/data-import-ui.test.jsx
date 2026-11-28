// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DataImportDialog from '@/features/data-view/components/DataImportDialog';

const { parseSpreadsheetFile } = vi.hoisted(() => ({ parseSpreadsheetFile: vi.fn() }));
vi.mock('@/features/data-view/lib/readDataImportFile.js', () => ({ parseSpreadsheetFile }));
const table = { name: 'users', columns: [
    { name: 'id', type: 'INT', pk: true, autoIncrement: true },
    { name: 'name', type: 'TEXT', notNull: true },
    { name: 'note', type: 'TEXT' },
    { name: 'computed', type: 'TEXT', generatedExpr: ['name'] },
] };
const book = (rows = [['name', 'note'], ['Ada', '00123'], ['Grace', '']], fileName = 'users.csv') => ({ fileName, kind: 'csv', sheets: [{ name: 'Users', rows }] });
const choose = (name = 'users.csv') => fireEvent.change(screen.getByLabelText('Choose data file'), { target: { files: [new File(['example'], name, { type: 'text/csv' })] } });

describe('Data import dialog', () => {
    beforeEach(() => parseSpreadsheetFile.mockReset());
    it('keeps parsing lazy, previews mappings and only applies after an explicit import', async () => {
        const user = userEvent.setup();
        const onApply = vi.fn(async () => ({ ok: true })); const onClose = vi.fn();
        parseSpreadsheetFile.mockResolvedValue(book());
        render(<DataImportDialog table={table} onApply={onApply} onClose={onClose} />);
        expect(parseSpreadsheetFile).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Choose file' })).toHaveFocus();
        expect(screen.getByRole('button', { name: 'Import rows' })).toBeDisabled();
        choose();
        expect(await screen.findByRole('table', { name: 'Import preview' })).toBeVisible();
        expect(screen.getByText('00123')).toBeVisible();
        expect(screen.getByLabelText('Source column for name')).toHaveValue('0');
        expect(screen.queryByLabelText('Source column for computed')).not.toBeInTheDocument();
        expect(onApply).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Import 2 rows' }));
        expect(onApply).toHaveBeenCalledWith([
            { id: { mode: 'default', text: '' }, name: { mode: 'value', text: 'Ada' }, note: { mode: 'value', text: '00123' } },
            { id: { mode: 'default', text: '' }, name: { mode: 'value', text: 'Grace' }, note: { mode: 'value', text: '' } },
        ]);
        expect(onClose).toHaveBeenCalledOnce();
    });
    it('requires unmatched required columns to be mapped and disables sources already used elsewhere', async () => {
        const user = userEvent.setup();
        parseSpreadsheetFile.mockResolvedValue(book([['Full name', 'memo'], ['Ada', 'hello']]));
        render(<DataImportDialog table={table} onApply={vi.fn()} onClose={vi.fn()} />);
        choose();
        const name = await screen.findByLabelText('Source column for name');
        expect(screen.getByRole('button', { name: 'Import 1 row' })).toBeDisabled();
        expect(screen.getByText('Map required column: name.')).toBeVisible();
        await user.selectOptions(name, '0');
        expect(screen.getByRole('button', { name: 'Import 1 row' })).toBeEnabled();
        expect(screen.getByLabelText('Source column for note').querySelector('option[value="0"]')).toBeDisabled();
    });
    it('changes header interpretation and makes NULL versus empty text explicit', async () => {
        const user = userEvent.setup(); const onApply = vi.fn(async () => ({ ok: true }));
        parseSpreadsheetFile.mockResolvedValue(book([['1', 'Ada', 'NULL'], ['2', 'Grace', '']]));
        render(<DataImportDialog table={table} onApply={onApply} onClose={vi.fn()} />);
        choose();
        await user.click(await screen.findByLabelText('First row is column names'));
        await user.selectOptions(screen.getByLabelText('Empty cells'), 'null');
        await user.click(screen.getByRole('button', { name: 'Import 2 rows' }));
        expect(onApply.mock.calls[0][0][0].note).toEqual({ mode: 'value', text: 'NULL' });
        expect(onApply.mock.calls[0][0][1].note).toEqual({ mode: 'null', text: '' });
        expect(onApply.mock.calls[0][0][0].name.text).toBe('Ada');
    });
    it('recomputes mappings for a selected Excel worksheet', async () => {
        const user = userEvent.setup();
        const workbook = book();
        workbook.sheets.push({ name: 'Other', rows: [['note', 'name'], ['Second sheet', 'Lin']] });
        parseSpreadsheetFile.mockResolvedValue(workbook);
        render(<DataImportDialog table={table} onApply={vi.fn()} onClose={vi.fn()} />);
        choose('users.xlsx');
        await user.selectOptions(await screen.findByLabelText('Worksheet'), '1');
        expect(screen.getByLabelText('Source column for name')).toHaveValue('1');
        expect(screen.getByText('Lin')).toBeVisible();
        expect(screen.queryByText('Ada')).not.toBeInTheDocument();
    });
    it('keeps errors inline after an atomic rejection and permits a corrected retry', async () => {
        const user = userEvent.setup(); const onClose = vi.fn();
        const onApply = vi.fn().mockResolvedValueOnce({ ok: false, message: 'Row 2: duplicate primary key. No rows were added.' }).mockResolvedValueOnce({ ok: true });
        parseSpreadsheetFile.mockResolvedValue(book());
        render(<DataImportDialog table={table} onApply={onApply} onClose={onClose} />);
        choose();
        await user.click(await screen.findByRole('button', { name: 'Import 2 rows' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('duplicate primary key');
        expect(onClose).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Import 2 rows' }));
        expect(onClose).toHaveBeenCalledOnce();
    });
    it('prevents duplicate apply and closing while the atomic operation settles', async () => {
        const user = userEvent.setup(); const onClose = vi.fn(); let finish;
        const onApply = vi.fn(() => new Promise(resolve => { finish = resolve; }));
        parseSpreadsheetFile.mockResolvedValue(book());
        render(<DataImportDialog table={table} onApply={onApply} onClose={onClose} />);
        choose();
        await user.click(await screen.findByRole('button', { name: 'Import 2 rows' }));
        expect(screen.getByRole('button', { name: 'Importing…' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
        await user.keyboard('{Escape}');
        expect(onClose).not.toHaveBeenCalled();
        expect(onApply).toHaveBeenCalledOnce();
        await act(async () => finish({ ok: true }));
        expect(onClose).toHaveBeenCalledOnce();
    });
    it('ignores earlier file completions and reports only the latest selection', async () => {
        let firstResolve; let secondResolve;
        parseSpreadsheetFile.mockImplementationOnce(() => new Promise(resolve => { firstResolve = resolve; })).mockImplementationOnce(() => new Promise(resolve => { secondResolve = resolve; }));
        render(<DataImportDialog table={table} onApply={vi.fn()} onClose={vi.fn()} />);
        choose('old.csv'); await waitFor(() => expect(parseSpreadsheetFile).toHaveBeenCalledTimes(1));
        choose('new.csv'); await waitFor(() => expect(parseSpreadsheetFile).toHaveBeenCalledTimes(2));
        await act(async () => secondResolve(book([['name'], ['Newest']], 'new.csv')));
        expect(screen.getByText('Newest')).toBeVisible();
        await act(async () => firstResolve(book([['name'], ['Old']], 'old.csv')));
        expect(screen.getByText('Newest')).toBeVisible();
        expect(screen.queryByText('Old', { exact: true })).not.toBeInTheDocument();
    });
    it('never closes after an apply completion if the dialog was unmounted', async () => {
        let finish; const onClose = vi.fn();
        parseSpreadsheetFile.mockResolvedValue(book());
        const view = render(<DataImportDialog table={table} onApply={() => new Promise(resolve => { finish = resolve; })} onClose={onClose} />);
        choose();
        fireEvent.click(await screen.findByRole('button', { name: 'Import 2 rows' }));
        view.unmount();
        await act(async () => finish({ ok: true }));
        expect(onClose).not.toHaveBeenCalled();
    });
    it('ignores obsolete parser failures and unfinished reads after unmount', async () => {
        let rejectOld; let finishNew;
        parseSpreadsheetFile.mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject; })).mockImplementationOnce(() => new Promise(resolve => { finishNew = resolve; }));
        const onApply = vi.fn(); const onClose = vi.fn();
        const view = render(<DataImportDialog table={table} onApply={onApply} onClose={onClose} />);
        choose('old.csv'); await waitFor(() => expect(parseSpreadsheetFile).toHaveBeenCalledTimes(1));
        choose('new.csv'); await waitFor(() => expect(parseSpreadsheetFile).toHaveBeenCalledTimes(2));
        await act(async () => rejectOld(new Error('Old failure')));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        view.unmount();
        await act(async () => finishNew(book()));
        expect(onApply).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled();
    });
    it('rejects multi-file drops instead of importing an arbitrary first file', async () => {
        render(<DataImportDialog table={table} onApply={vi.fn()} onClose={vi.fn()} />);
        fireEvent.drop(screen.getByRole('region', { name: 'Import file drop area' }), { dataTransfer: { files: [new File(['a'], 'a.csv'), new File(['b'], 'b.csv')] } });
        expect(screen.getByRole('alert')).toHaveTextContent('Choose one file at a time.');
        expect(parseSpreadsheetFile).not.toHaveBeenCalled();
    });
    it('shows a readable parser error and accepts dropped files and pasted cells', async () => {
        const user = userEvent.setup();
        parseSpreadsheetFile.mockRejectedValueOnce(new Error('This CSV has an unclosed quoted field.')).mockResolvedValueOnce(book());
        render(<DataImportDialog table={table} onApply={vi.fn()} onClose={vi.fn()} />);
        fireEvent.drop(screen.getByRole('region', { name: 'Import file drop area' }), { dataTransfer: { files: [new File(['broken'], 'broken.csv')] } });
        expect(await screen.findByRole('alert')).toHaveTextContent('unclosed quoted field');
        await user.click(screen.getByText('Or paste CSV / spreadsheet cells'));
        await user.type(screen.getByLabelText('CSV or tab-separated data'), 'name,note{Enter}Ada,hello');
        await user.click(screen.getByRole('button', { name: 'Use pasted data' }));
        expect(await screen.findByRole('table', { name: 'Import preview' })).toBeVisible();
        const source = parseSpreadsheetFile.mock.calls[1][0];
        expect(await source.text()).toBe('name,note\nAda,hello');
    });
    it('rejects oversized row selections visibly rather than silently truncating them', async () => {
        parseSpreadsheetFile.mockResolvedValue(book([['name'], ...Array.from({ length: 1001 }, (_, index) => [`Name ${index}`])]));
        render(<DataImportDialog table={table} onApply={vi.fn()} onClose={vi.fn()} />);
        choose();
        expect(await screen.findByRole('alert')).toHaveTextContent('Import up to 1,000 rows');
        expect(screen.getByRole('button', { name: 'Import 1,001 rows' })).toBeDisabled();
    });
});
