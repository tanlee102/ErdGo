// @vitest-environment jsdom
/** An export snapshot cannot migrate to another access/document or lazy load. */
import React from 'react';
import { expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SqlPanel from '@/features/editor/components/SqlPanel';
import { renderWithProviders } from '../../utils/uiTestUtils.jsx';

vi.mock('@/features/editor/components/ChatInput', () => ({ default: () => null }));
vi.mock('@/components/CodeEditor', () => ({ default: () => <div /> }));
vi.mock('@/features/editor/components/StatusBar', () => ({ default: () => null }));
vi.mock('@/features/editor/components/SqlExportDialog/SqlExportLoader', () => ({ default: props => <output data-testid="export-snapshot">{JSON.stringify(props)}</output> }));

function fixture() {
    const folders = [{ id: 'f', name: 'Before' }];
    const tabs = [{ id: 'a', title: 'Schema', sql: 'stale render' }];
    const erdData = { fileName: 'Workspace', isOwner: true, isNewFile: true, parseErrors: [], setFileName: vi.fn(), setParseErrors: vi.fn(), setIsEditorReady: vi.fn() };
    const sqlTabs = { tabs, activeTabId: 'a', activeSql: '', hydrationVersion: 1, getTabs: () => [{ ...tabs[0], sql: '-- latest\r\n' }], getActiveDiagnostics: () => [], getAllDiagnostics: () => [] };
    const explorer = { ready: true, folders, tabFolders: { a: 'f' } };
    const panel = (changes = {}) => <SqlPanel activeFileId="same-url" editorDocumentKey="access-a" splitter={{ getPanelStyle: () => ({}) }} aiDiff={{}} saveOrUpdate={vi.fn()}
        erdData={erdData} sqlTabs={sqlTabs} sqlExplorer={explorer} {...changes} />;
    return { folders, tabs, erdData, sqlTabs, explorer, panel };
}

it('captures live SQL and folder names without following later editor changes', async () => {
    const user = userEvent.setup(), data = fixture();
    const view = renderWithProviders(data.panel());
    // Export remains available for empty active SQL and all other workspace files.
    await user.click(screen.getByRole('button', { name: 'Export SQL', exact: true }));
    expect(screen.getByTestId('export-snapshot')).toHaveTextContent('latest');
    expect(screen.getByTestId('export-snapshot')).not.toHaveTextContent('stale render');
    data.folders[0].name = 'After'; data.tabs[0].sql = 'changed later';
    view.rerender(data.panel());
    const snapshot = JSON.parse(screen.getByTestId('export-snapshot').textContent);
    expect(snapshot.tabs[0].sql).toBe('-- latest\r\n');
    expect(snapshot.explorer.folders[0].name).toBe('Before');
});

it.each(['document', 'hydration', 'loading', 'AI review', 'Explorer readiness'])('revokes the export lifetime for %s and never resurrects it', async reason => {
    const user = userEvent.setup(), data = fixture();
    const view = renderWithProviders(data.panel());
    await user.click(screen.getByRole('button', { name: 'Export SQL', exact: true }));
    expect(screen.getByTestId('export-snapshot')).toBeInTheDocument();
    const changes = reason === 'document' ? { editorDocumentKey: 'access-b' }
        : reason === 'hydration' ? { sqlTabs: { ...data.sqlTabs, hydrationVersion: 2 } }
            : reason === 'loading' ? { erdData: { ...data.erdData, isLoading: true } }
                : reason === 'AI review' ? { erdData: { ...data.erdData, currentlyProcessingAi: true } }
                    : { sqlExplorer: { ...data.explorer, ready: false } };
    view.rerender(data.panel(changes));
    expect(screen.queryByTestId('export-snapshot')).not.toBeInTheDocument();
    view.rerender(data.panel());
    expect(screen.queryByTestId('export-snapshot')).not.toBeInTheDocument();
});
