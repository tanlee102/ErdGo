import { useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import MonacoEditor from '@/components/CodeEditor';
import { ThemeContext } from '@/contexts/ThemeContext';
import { languageConfiguration } from '@/config/languageConfiguration';
import { monacoOptions } from '@/config/monacoOptions';
import { executeSelectQuery } from '@/features/query-view/lib/queryExecutor';
import SendIcon from '@/icons/SendIcon';
import ClearIcon from '@/icons/ClearIcon';
import { Download } from 'lucide-react';
import PaneDivider from '@/components/PaneDivider';
import usePaneSplit from '@/components/PaneDivider/usePaneSplit';
import DataGrid from '@/features/data-view/components/DataGrid';
import SqlDiagnosticHelp from '@/components/SqlDiagnosticHelp';
import { buildQueryCsvDownload } from '@/features/data-view/lib/exportTableData';
import './index.css';

function getNowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

function executeTimedQuery(tables, query) {
    const startedAt = getNowMs();
    const result = executeSelectQuery({ tables, query });
    const elapsedMs = Math.max(0, getNowMs() - startedAt);
    return { result, elapsedMs };
}

function formatElapsedMs(value) {
    if (value < 1) return '<1 ms';
    if (value < 100) return `${value.toFixed(1)} ms`;
    return `${Math.round(value)} ms`;
}

const readQueryValue = (row, _column, index) => row[index];

export default function QueryViewer({ querySentence = '', onQuerySentenceChange, tables, queryExecution, executionSchemaKey, onExecuteQuery, documentKey = 'query' }) {
    const { theme } = useContext(ThemeContext);
    const editorRef = useRef(null);
    const rootRef = useRef(null);
    const toolbarRef = useRef(null);
    const split = usePaneSplit({ containerRef: rootRef, leadingRef: toolbarRef, scopeKey: documentKey, defaultSize: () => Math.min(360, Math.max(180, window.innerHeight * .34)) });
    // Monaco commands are registered once on mount. Refs keep Cmd/Ctrl+Enter
    // executing against the latest query, schema key, tables, and callback.
    const queryRef = useRef(querySentence);
    const tablesRef = useRef(tables);
    const executionSchemaKeyRef = useRef(executionSchemaKey);
    const onExecuteQueryRef = useRef(onExecuteQuery);

    const activeExecution = queryExecution?.schemaKey === executionSchemaKey ? queryExecution : null;
    const executedQuery = activeExecution?.query || '';
    const queryResult = activeExecution?.result || null;
    const queryError = queryResult?.errors?.find((entry) => entry.type === 'error');
    const elapsedMs = activeExecution?.elapsedMs || 0;
    const gridColumns = useMemo(() => queryResult?.columns.map((column, index) => ({ key: `result-${index}`, label: column.label })) || [], [queryResult?.columns]);
    const gridScope = JSON.stringify(gridColumns.map(column => column.label));
    const downloadResults = () => {
        const { csv, fileName } = buildQueryCsvDownload(queryResult);
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a'); link.href = url; link.download = fileName;
        document.body.appendChild(link); link.click(); link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 100);
    };

    useEffect(() => {
        queryRef.current = querySentence;
    }, [querySentence]);

    useEffect(() => {
        tablesRef.current = tables;
    }, [tables]);

    useEffect(() => {
        executionSchemaKeyRef.current = executionSchemaKey;
    }, [executionSchemaKey]);

    useEffect(() => {
        onExecuteQueryRef.current = onExecuteQuery;
    }, [onExecuteQuery]);

    const hasExecutedQuery = executedQuery.trim().length > 0;
    const hasDraftChanges = querySentence !== executedQuery;
    const statusLabel = hasDraftChanges ? 'Edited' : queryError ? 'Error' : hasExecutedQuery ? 'Ready' : 'Idle';

    const runQuery = useCallback(() => {
        const nextQuery = queryRef.current;
        onExecuteQueryRef.current?.({
            query: nextQuery,
            schemaKey: executionSchemaKeyRef.current,
            ...executeTimedQuery(tablesRef.current, nextQuery),
        });
    }, []);

    const handleQueryChange = useCallback(
        (value) => {
            const nextQuery = value || '';
            queryRef.current = nextQuery;
            onQuerySentenceChange?.(nextQuery, { source: 'user' });
        },
        [onQuerySentenceChange],
    );

    const clearQuery = useCallback(() => {
        onQuerySentenceChange?.('', { source: 'user' });
        queryRef.current = '';
        onExecuteQueryRef.current?.({ query: '', result: null, elapsedMs: 0, schemaKey: executionSchemaKeyRef.current });
        editorRef.current?.focus();
    }, [onQuerySentenceChange]);

    const queryEditorOptions = useMemo(
        () => ({
            ...monacoOptions,
            ariaLabel: 'Query SQL editor',
            fontSize: 13,
            lineHeight: 20,
            lineNumbersMinChars: 4,
            lineDecorationsWidth: 12,
            folding: true,
            glyphMargin: false,
            minimap: { enabled: false },
            overviewRulerBorder: false,
            padding: { top: 10, bottom: 10 },
            placeholder: 'SELECT *\nFROM users\nWHERE active = true;',
            scrollBeyondLastLine: false,
            wordWrap: 'on',
        }),
        [],
    );

    const handleEditorMount = useCallback((editor, monaco) => {
        monaco.languages.setLanguageConfiguration('sql', languageConfiguration);
        editorRef.current = editor;
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, runQuery);
        editor.focus();
    }, [runQuery]);

    return (
        <div className="qv" ref={rootRef}>
            <div className="qv-toolbar" ref={toolbarRef}>
                <div className="qv-toolbar-main">
                    <span className="qv-toolbar-title">{'Query'}</span>
                    <span className={`qv-status qv-status-${statusLabel.toLowerCase()}`}>
                        <span className="qv-status-dot" />
                        {statusLabel}
                    </span>
                </div>
                <div className="qv-toolbar-actions">
                    <button className="qv-action-btn" type="button" onClick={clearQuery} disabled={!querySentence && !executedQuery} title={'Clear query'}>
                        <ClearIcon width="14px" height="14px" />
                        {'Clear'}
                    </button>
                    <button className="qv-action-btn qv-action-primary" type="button" onClick={runQuery} disabled={!querySentence.trim()} title={`${'Run query'} · Ctrl+Enter / ⌘Enter`}>
                        <SendIcon width="14px" height="14px" />
                        {'Run'}
                    </button>
                </div>
            </div>

            <div className="qv-input-bar" style={split.firstStyle}>
                <div className="qv-editor-shell" dir="ltr">
                    <MonacoEditor height="100%" language="sql" theme={theme === 'dark' ? 'vs-dark' : 'vs'} value={querySentence} onChange={handleQueryChange} onMount={handleEditorMount} options={queryEditorOptions} />
                </div>
            </div>

            <PaneDivider label="Resize query editor and results" split={split} />
            <div className="qv-result">
                {queryError ? (
                    <>
                        <div className="qv-result-meta qv-result-meta-error">
                            <span className="qv-result-title">{'Query error'}</span>
                            <span className="qv-result-stat">{formatElapsedMs(elapsedMs)}</span>
                        </div>
                        <div className="qv-message qv-message-error" role="alert">{queryError.message}<SqlDiagnosticHelp diagnostic={queryError} /></div>
                    </>
                ) : !queryResult || queryResult.columns.length === 0 ? (
                    <div className="qv-empty">{'No query result'}</div>
                ) : (
                    <>
                        {hasDraftChanges && <p className="qv-result-stale" role="status">Results from the previous run. Run your edited query to refresh.</p>}
                        <DataGrid columns={gridColumns} rows={queryResult.rows} readValue={readQueryValue} label={'Query result table'} scopeKey={gridScope} tableClassName="qv-table" emptyMessage={'No rows returned'}
                            toolbarSummary={<div className="qv-result-summary">
                                <span className="qv-result-title">{'Results'}</span>
                                <span className="qv-result-stat">{`${queryResult.meta.rowCount} ${queryResult.meta.rowCount === 1 ? 'row' : 'rows'}`}</span>
                                <span className="qv-result-stat">{`${queryResult.columns.length} ${queryResult.columns.length === 1 ? 'column' : 'columns'}`}</span>
                                <span className="qv-result-stat">{formatElapsedMs(elapsedMs)}</span>
                            </div>}
                            toolbarActions={<button type="button" className="qv-export" onClick={downloadResults} disabled={!queryResult.rows.length} aria-label={'Download query results as CSV'}><Download size={13} />CSV</button>}
                        />
                    </>
                )}
            </div>
        </div>
    );
}
