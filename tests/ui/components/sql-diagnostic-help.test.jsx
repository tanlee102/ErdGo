// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ParseErrorsDisplay from '@/features/editor/components/ParseErrorsDisplay';
import TableViewer from '@/features/data-view/components/TableViewer';
import QueryViewer from '@/features/query-view/components/QueryViewer';
import { renderWithProviders } from '../../utils/uiTestUtils.jsx';

vi.mock('@/components/CodeEditor', () => ({ default: () => <textarea aria-label="Query SQL" readOnly /> }));

describe('SQL help in existing error surfaces', () => {
    beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
    afterEach(() => vi.unstubAllGlobals());
    it('retains the existing diagnostic layout, severity counts and details for unfinished input', () => {
        const diagnostic = { id: 'draft', kind: 'unclosed_string', severity: 'error', message: 'Unclosed single-quoted string', line: 3 };
        const jump = vi.fn(() => true), dismiss = vi.fn();
        render(<ParseErrorsDisplay parseErrors={[diagnostic]} onDiagnosticJump={jump} onDismissDiagnostic={dismiss} />);
        expect(screen.getByText('1 error')).toBeVisible();
        expect(screen.getByText(diagnostic.message)).toBeVisible();
        expect(screen.queryByText('In progress')).not.toBeInTheDocument();
        expect(document.querySelector('.progress-item, .diagnostic-plain-summary, .parse-errors-editing-note')).toBeNull();
        fireEvent.keyDown(screen.getByRole('button', { name: 'Line 3: Unclosed single-quoted string' }), { key: 'Enter' });
        expect(jump).toHaveBeenCalledWith(diagnostic);
        fireEvent.click(screen.getByRole('button', { name: 'Dismiss diagnostic' }));
        expect(dismiss).toHaveBeenCalledWith(diagnostic);
        expect(diagnostic.severity).toBe('error');
    });

    it('keeps the original diagnostic and keyboard jump while describing a repair', () => {
        const diagnostic = { line: 4, column: 2, severity: 'warning', kind: 'relation_dropped_unknown_table', message: 'The referenced table is missing.' };
        const jump = vi.fn(() => true);
        render(<ParseErrorsDisplay parseErrors={[diagnostic]} onDiagnosticJump={jump} setParseErrors={vi.fn()} />);
        const button = screen.getByRole('button', { name: 'Line 4:2: The referenced table is missing.' });
        expect(button).toHaveAccessibleDescription(/active SQL tabs/);
        expect(screen.getByText(diagnostic.message)).toBeInTheDocument();
        fireEvent.keyDown(button, { key: 'Enter' });
        expect(jump).toHaveBeenCalledWith(diagnostic);
        expect(screen.getByText('1 warning')).toBeInTheDocument();
    });

    it('renders unknown diagnostic text safely without speculative advice', () => {
        render(<ParseErrorsDisplay parseErrors={[{ message: '<img src=x onerror=alert(1)>', severity: 'warning' }]} setParseErrors={vi.fn()} />);
        expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
        expect(document.querySelector('img')).toBeNull();
        expect(screen.queryByText(/Try this/)).not.toBeInTheDocument();
    });

    it('explains Data log constraint failures without changing their messages', async () => {
        renderWithProviders(<TableViewer tables={new Map()} types={new Map()} executionLog={[
            { type: 'error', message: 'INSERT INTO "users" row 1: NOT NULL column "name" got NULL' },
        ]} />);
        fireEvent.click(screen.getByRole('button', { name: 'Open execution log' }));
        expect(await screen.findByText(/NOT NULL column "name" got NULL/)).toBeInTheDocument();
        expect(screen.getByText(/Try this: Provide a value/)).toBeInTheDocument();
    });

    it('explains a Query binding failure in the existing alert', () => {
        renderWithProviders(<QueryViewer tables={new Map()} querySentence="SELECT missing" onQuerySentenceChange={vi.fn()}
            queryExecution={{ result: { columns: [], rows: [], errors: [{ type: 'error', message: 'Unknown column "missing".' }], meta: { rowCount: 0 } }, query: 'SELECT missing', elapsedMs: 1 }} />);
        expect(within(screen.getByRole('alert')).getByText(/Unknown column/)).toBeInTheDocument();
        expect(within(screen.getByRole('alert')).getByText(/Try this: Check the column spelling/)).toBeInTheDocument();
    });
});
