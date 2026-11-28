import { useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { ThemeContext } from '@/contexts/ThemeContext';
import { RootLayoutContext } from '@/contexts/RootLayoutContext';
import useSplitter from '@/features/editor/hooks/useSplitter';
import Splitter from '@/features/editor/components/Splitter';
import SqlPanel from '@/features/editor/components/SqlPanel';
import ErdPanel from '@/features/editor/components/ErdPanel';
import CreateNewFileDialog from '@/components/CreateNewFileDialog';
import { useErdData } from '@/features/editor/hooks/useErdData';
import { useErdRendering } from '@/features/editor/hooks/useErdRendering';
import { useChangeTracking } from '@/features/editor/hooks/useChangeTracking';
import { useSaveLogic } from '@/features/editor/hooks/useSaveLogic';
import useSqlWorkspaceSave from '@/features/editor/hooks/useSqlWorkspaceSave';
import { useAiTabDiff } from '@/features/editor/hooks/useAiTabDiff';
import { useSqlTabs } from '@/features/editor/hooks/useSqlTabs';
import useSqlWorkspaceView from '@/features/editor/hooks/useSqlWorkspaceView';
import useSqlDataSelection from '@/features/editor/hooks/useSqlDataSelection';
import useSqlDataExecution from '@/features/editor/hooks/useSqlDataExecution';
import useSqlExplorer from '@/features/editor/hooks/useSqlExplorer';
import { useUnsavedChangesWarning } from '@/features/files/hooks/useUnsavedChangesWarning';
import { sampleDataSQL, sampleSchemaSQL } from '@/features/editor/lib/sampleSQL';
import { createSqlTab } from '@/features/editor/lib/sqlTabs';
import { getAiWorkingWorkspace } from '@/features/editor/lib/aiWorkingWorkspace';
import TableViewer from '@/features/data-view/components/TableViewer';
import QueryViewer from '@/features/query-view/components/QueryViewer';
import { applyPersistedQueryToContext, getPersistedQueryFromContext, shouldPersistQueryValue } from '@/features/query-view/lib/persistedQuery';

function quoteQueryIdentifier(name) {
    const value = String(name || '').trim();
    if (!value) return '';
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) return value;
    return `"${value.replace(/"/g, '""')}"`;
}

function buildFirstTableSampleQuery(tables) {
    const firstTable = tables instanceof Map ? Array.from(tables.values())[0] : null;
    const tableName = firstTable?.name;
    const identifier = quoteQueryIdentifier(tableName);
    if (!identifier) return '';
    return `SELECT *\nFROM ${identifier}\nLIMIT 100;`;
}

const EMPTY_QUERY_EXECUTION_STATE = { query: '', result: null, elapsedMs: 0, schemaKey: null };

const BLANK_SCHEMA_STARTER = `-- Start your database schema here.
-- Add CREATE TABLE statements, then define relationships and indexes.
-- Project: https://github.com/tanlee102/ErdGo

`;

export default function EditorPage() {
    // Get index from params
    const { index } = useParams();
    const location = useLocation();
    const newDocumentKey = index === 'new' ? location.key : null;

    // Contexts
    const { theme, toggleTheme } = useContext(ThemeContext);
    const { sqlInput, setSqlInput, registerSqlTabOperations } = useContext(RootLayoutContext);

    // State for Create New File Dialog
    const [showCreateDialog, setShowCreateDialog] = useState(false);
    const starterEntryRef = useRef(null);
    const [sqlImportRequestVersion, setSqlImportRequestVersion] = useState(0);
    const [querySentence, setQuerySentence] = useState('');
    const [queryExecutionState, setQueryExecutionState] = useState(EMPTY_QUERY_EXECUTION_STATE);
    const generatedQueryRef = useRef('');
    const queryUserEditedRef = useRef(false);
    const loadedQueryKeyRef = useRef(null);
    const suppressNextQueryContextSyncRef = useRef(false);
    const aiReviewViewStateCaptureRef = useRef(null);
    const wasAiWorkingPreviewRef = useRef(false);

    const erdData = useErdData(index, newDocumentKey);
    // Creating the first local save adopts its ID without replacing the live
    // workspace, so edits/drafts and editor state keep their logical lifetime.
    const workspaceDocumentKey = erdData.workspaceDocumentKey ?? (newDocumentKey ?? index);
    const workspaceKey = JSON.stringify([workspaceDocumentKey, erdData.loadVersion]);
    useEffect(() => {
        document.title = `${erdData.fileName || 'Untitled'} — ERD Go`;
    }, [erdData.fileName]);

    useEffect(() => {
        if (index === 'new' && starterEntryRef.current !== newDocumentKey) {
            setShowCreateDialog(true);
            starterEntryRef.current = newDocumentKey;
        } else if (index !== 'new') {
            setShowCreateDialog(false);
            starterEntryRef.current = null;
        }
    }, [index, newDocumentKey]);

    // ERD Rendering - must be before splitter to use setErdContextVersion
    const erdRendering = useErdRendering({
        theme,
        erdContextRef: erdData.erdContextRef,
        isLoading: erdData.isLoading,
        isAiPreview: erdData.showAiSuggestions || erdData.currentlyProcessingAi,
        contextLoadVersion: erdData.loadVersion,
        schemaVersion: erdData.schemaVersion,
    });
    const { setErdContextVersion, setFlag, jumpToTableCallbackRef, flushContext } = erdRendering;
    const onWorkspaceViewChange = useCallback(() => setErdContextVersion(version => version + 1), [setErdContextVersion]);
    const [viewMode, setViewMode] = useSqlWorkspaceView({
        documentKey: workspaceDocumentKey, loadVersion: erdData.loadVersion,
        isLoading: erdData.isLoading, savedContext: index === 'new' ? null : erdData.originalData?.context,
        contextRef: erdData.erdContextRef, onContextChange: onWorkspaceViewChange,
    });
    const { showAiSuggestions, setLineMapping, aiWorkingSql, setAiWorkingSql, erdContextRef } = erdData;
    const [selectedDataTable, selectDataTable] = useSqlDataSelection({
        documentKey: workspaceDocumentKey, loadVersion: erdData.loadVersion,
        isLoading: erdData.isLoading, savedContext: index === 'new' ? null : erdData.originalData?.context,
        contextRef: erdContextRef, onContextChange: onWorkspaceViewChange,
    });
    const dataGridAccessKey = JSON.stringify([workspaceKey, erdData.currentlyProcessingAi || erdData.showAiSuggestions]);

    const handleSqlTabsContextChange = useCallback((reason) => {
        setErdContextVersion((version) => version + 1);
        if (reason === 'tab-title') {
            setFlag((flag) => flag + 1);
        }
    }, [setErdContextVersion, setFlag]);

    const sqlTabs = useSqlTabs({
        sqlInput,
        setSqlInput,
        loadVersion: erdData.loadVersion,
        savedSql: erdData.originalData?.sql,
        savedContext: erdData.originalData?.context,
        erdContextRef: erdData.erdContextRef,
        onContextChange: handleSqlTabsContextChange,
        isLoading: erdData.isLoading,
        dataGridAccessKey,
    });
    const { jumpToTable: jumpToSqlTabTable, getTableOwner: getSqlTableOwner, replaceWithSingleTab, applyTabs, syncContext: syncSqlTabsContext } = sqlTabs;
    const sqlExplorer = useSqlExplorer({
        documentKey: workspaceDocumentKey, loadVersion: erdData.loadVersion,
        isLoading: erdData.isLoading, savedContext: index === 'new' ? null : erdData.originalData?.context,
        contextRef: erdData.erdContextRef, sqlTabs, onContextChange: handleSqlTabsContextChange,
        disabled: erdData.currentlyProcessingAi || erdData.showAiSuggestions,
    });
    const syncSqlExplorerContext = sqlExplorer.syncContext;

    useEffect(() => {
        if (typeof registerSqlTabOperations !== 'function') return undefined;
        // Expose tab-aware operations to older cross-cutting features that only
        // know about the root SQL context: Add Table, direct canvas edits, ERD reconnect/delete, and ERD owner
        // labels all come through this narrow bridge.
        const unregister = registerSqlTabOperations({
            appendSqlToActiveTab: sqlTabs.appendSqlToActiveTab,
            getSqlDialectDetection: sqlTabs.getSqlDialectDetection,
            getAddTableContext: sqlTabs.getAddTableContext,
            editCanvasSchema: sqlTabs.editCanvasSchema,
            getRelationshipReconnectTargets: sqlTabs.getRelationshipReconnectTargets,
            reconnectRelationship: sqlTabs.reconnectRelationship,
            applyNewTableDefaults: erdRendering.applyNewTableDefaults,
            deleteTableFromTabs: sqlTabs.deleteTableFromTabs,
            getTableOwner: sqlTabs.getTableOwner,
            getTableOwners: sqlTabs.getTableOwners,
            getTableDeletionPreview: sqlTabs.getTableDeletionPreview,
        });
        setFlag((flag) => flag + 1);
        return unregister;
    }, [registerSqlTabOperations, setFlag, erdRendering.applyNewTableDefaults, sqlTabs.appendSqlToActiveTab, sqlTabs.getSqlDialectDetection, sqlTabs.getAddTableContext, sqlTabs.editCanvasSchema, sqlTabs.getRelationshipReconnectTargets, sqlTabs.reconnectRelationship, sqlTabs.deleteTableFromTabs, sqlTabs.getTableOwner, sqlTabs.getTableOwners, sqlTabs.getTableDeletionPreview]);

    // Connect ERD jump-to-table to Monaco editor
    useEffect(() => {
        jumpToTableCallbackRef.current = (tableName) => {
            jumpToSqlTabTable(tableName);
        };
        return () => {
            jumpToTableCallbackRef.current = null;
        };
    }, [jumpToTableCallbackRef, jumpToSqlTabTable]);

    // State for splitter size - initialized from saved context when data loads
    const [splitterSizeFromContext, setSplitterSizeFromContext] = useState(35);

    // Version counter that increments each time a new file is successfully loaded
    // This is the KEY to ensuring splitter size re-applies on every file switch
    const [fileLoadVersion, setFileLoadVersion] = useState(0);

    // Apply saved splitter size once per logical document load.
    const processedDataRef = useRef(null);

    useEffect(() => {
        if (erdData.isLoading || !erdData.originalData) return;

        // A saved baseline refresh is not a document load. In-flight saves may
        // have older panel sizes than the live workspace they are preserving.
        if (processedDataRef.current === workspaceKey) return;
        processedDataRef.current = workspaceKey;

        const savedSize = erdData.originalData.context?.splitterSize;
        const targetSize = typeof savedSize === 'number' && savedSize >= 0 && savedSize <= 100 ? savedSize : 35;

        setSplitterSizeFromContext(targetSize);
        setFileLoadVersion((v) => v + 1);
    }, [erdData.isLoading, erdData.originalData, workspaceKey]);

    // Callback to update erdContextRef when splitter size changes
    // Also trigger erdContextVersion to notify change tracking
    const handleSplitterSizeChange = useCallback(
        (newSize) => {
            if (erdContextRef.current) {
                erdContextRef.current.splitterSize = newSize;
                // Trigger change tracking by incrementing erdContextVersion
                setErdContextVersion((prev) => prev + 1);
            }
        },
        [erdContextRef, setErdContextVersion],
    );

    // Splitter - pass fileLoadVersion to force size re-application on file change
    const splitter = useSplitter({
        initialSize: splitterSizeFromContext,
        minThreshold: { desktop: 12, mobile: 15 },
        maxThreshold: { desktop: 88, mobile: 85 },
        defaultRestoreSize: 35,
        onSizeChange: handleSplitterSizeChange,
        forceUpdateVersion: fileLoadVersion, // Force re-apply when new file loads
    });
    const restoredMobileViewRef = useRef(null);
    const { setShowEditor, panelSize: sqlPanelSize, toggleCollapse: toggleSourcePanel } = splitter;
    useEffect(() => {
        if (erdData.isLoading) return;
        const lifetime = workspaceKey;
        if (restoredMobileViewRef.current === lifetime) return;
        restoredMobileViewRef.current = lifetime;
        const savedView = erdData.originalData?.context?.workspaceView;
        if (window.innerWidth <= 768 && index !== 'new' && (savedView === 'data' || savedView === 'query')) setShowEditor(false);
    }, [index, workspaceKey, erdData.isLoading, erdData.originalData?.context, setShowEditor]);

    const sqlDefinitionDisabledReason = erdData.isLoading ? 'Wait for the SQL file to finish loading.'
        : erdData.currentlyProcessingAi || erdData.showAiSuggestions ? 'Finish the AI review before opening the SQL definition.'
            : !erdData.isEditorReady ? 'The SQL editor is still loading.' : '';
    // Local Data interactions reuse resolved provenance. A tab/source/title
    // revision refreshes it even when materialized rows are unchanged.
    const getDataSqlDefinition = useMemo(() => {
        const tabIds = new Set(sqlTabs.tabs.map(tab => tab.id));
        return tableName => {
            const owner = getSqlTableOwner(tableName);
            return owner && tabIds.has(owner.tabId) ? owner : null;
        };
    }, [sqlTabs.tabs, getSqlTableOwner]);
    const handleGoToDataSqlDefinition = useCallback(tableName => {
        if (sqlDefinitionDisabledReason || !getSqlTableOwner(tableName)) return;
        // Reveal the source surface before reusing the same tab-local jump as
        // the ERD canvas. Data stays selected and its drafts remain mounted.
        if (window.innerWidth <= 768) setShowEditor(true);
        else if (sqlPanelSize === 0) toggleSourcePanel();
        jumpToSqlTabTable(tableName);
    }, [sqlDefinitionDisabledReason, getSqlTableOwner, setShowEditor, sqlPanelSize, toggleSourcePanel, jumpToSqlTabTable]);

    // Canvas resize

    // AI Diff logic
    const aiDiff = useAiTabDiff({
        // Use the request-time snapshot when present. The live tab workspace may
        // already include accepted blocks, but the incoming AI response must be
        // reviewed against the exact tabs that were sent to the provider.
        tabs: erdData.aiReviewSource?.tabs || sqlTabs.tabs,
        preferredTabId: erdData.aiReviewSource?.activeTabId || sqlTabs.activeTabId,
        showAiSuggestions: erdData.showAiSuggestions,
        setShowAiSuggestions: erdData.setShowAiSuggestions,
        aiSuggestedCode: erdData.aiSuggestedCode,
        tabChanges: erdData.aiTabChanges,
        acceptedBlocks: erdData.acceptedBlocks,
        setAcceptedBlocks: erdData.setAcceptedBlocks,
        rejectedBlocks: erdData.rejectedBlocks,
        setRejectedBlocks: erdData.setRejectedBlocks,
        setOriginalSqlInput: erdData.setOriginalSqlInput,
        // AI receives active tabs only. Merge its accepted result back into the
        // complete workspace so inactive private drafts are never discarded.
        onApplyTabs: (nextTabs) =>
            sqlTabs.applyActiveTabs(nextTabs, {
                protectedInactiveTabIds: erdData.aiReviewSource?.protectedInactiveTabIds,
            }),
        onClearReview: () => erdData.setAiReviewSource(null),
        onBeforeFinalize: () => aiReviewViewStateCaptureRef.current?.(),
    });

    const aiWorkingWorkspace = useMemo(
        () =>
            getAiWorkingWorkspace({
                tabs: sqlTabs.tabs,
                activeTabId: sqlTabs.activeTabId,
                showAiSuggestions: erdData.showAiSuggestions,
                reviewMode: aiDiff.reviewMode,
                previewTabs: aiDiff.previewTabs,
                previewSql: aiDiff.previewSql,
                requestSource: erdData.aiReviewSource,
                isProcessingAi: erdData.currentlyProcessingAi,
            }),
        [aiDiff.previewSql, aiDiff.previewTabs, aiDiff.reviewMode, erdData.aiReviewSource, erdData.currentlyProcessingAi, erdData.showAiSuggestions, sqlTabs.activeTabId, sqlTabs.tabs],
    );
    // Execution identity must be collision-free and document-scoped. A short
    // source hash could leave old rows marked Ready after a real SQL edit.
    const querySchemaKey = useMemo(() => JSON.stringify([workspaceKey, aiWorkingWorkspace.sql]), [workspaceKey, aiWorkingWorkspace.sql]);

    // Publish the non-persisted AI candidate to useErdData so parse, ERD, data,
    // and query views reflect what the user currently sees in green.
    useEffect(() => {
        setAiWorkingSql(aiWorkingWorkspace.isPreview ? aiWorkingWorkspace.sql : null);
    }, [aiWorkingWorkspace.isPreview, aiWorkingWorkspace.sql, setAiWorkingSql]);

    // useErdData parses the working workspace first; this redraw keeps the
    // canvas synchronized with pending green AI changes without persisting them.
    useEffect(() => {
        const isPreview = typeof aiWorkingSql === 'string';
        if (!erdData.isLoading && (isPreview || wasAiWorkingPreviewRef.current)) {
            setFlag((flag) => flag + 1);
        }
        wasAiWorkingPreviewRef.current = isPreview;
    }, [aiWorkingSql, erdData.isLoading, setFlag]);

    // A review preview owns its own line mapping, while accepted blocks update
    // the real tab workspace immediately.
    useEffect(() => {
        setLineMapping(null);
    }, [setLineMapping, showAiSuggestions]);

    // Change tracking
    useChangeTracking({
        sqlInput: sqlInput,
        fileName: erdData.fileName,
        originalData: erdData.originalData,
        isNewFile: erdData.isNewFile,
        erdContextRef: erdData.erdContextRef,
        erdContextVersion: erdRendering.erdContextVersion,
        setHasUnsavedChanges: erdData.setHasUnsavedChanges,
    });

    // Query View auto-generates a starter SELECT from the first table. Only
    // persist the query once the user has actually edited it, so saved files do
    // not accumulate disposable generated text.
    const syncQuerySentenceToContext = useCallback(
        (nextQuery) => {
            if (
                !shouldPersistQueryValue({
                    query: nextQuery,
                    generatedQuery: generatedQueryRef.current,
                    userEdited: queryUserEditedRef.current,
                })
            ) {
                return false;
            }
            return applyPersistedQueryToContext(erdData.erdContextRef.current, nextQuery);
        },
        [erdData.erdContextRef],
    );

    useEffect(() => {
        if (erdData.isLoading) return;

        const loadKey = workspaceKey;
        if (loadedQueryKeyRef.current === loadKey) return;
        loadedQueryKeyRef.current = loadKey;

        const savedQuery = getPersistedQueryFromContext(erdData.originalData?.context);
        queryUserEditedRef.current = false;
        suppressNextQueryContextSyncRef.current = true;
        generatedQueryRef.current = '';
        setQuerySentence(savedQuery);
        setQueryExecutionState({ ...EMPTY_QUERY_EXECUTION_STATE, schemaKey: querySchemaKey });
    }, [workspaceKey, erdData.isLoading, erdData.originalData?.context, querySchemaKey]);

    useEffect(() => {
        if (suppressNextQueryContextSyncRef.current) {
            suppressNextQueryContextSyncRef.current = false;
            return;
        }
        if (syncQuerySentenceToContext(querySentence)) {
            erdRendering.setErdContextVersion((v) => v + 1);
        }
    }, [querySentence, syncQuerySentenceToContext, erdRendering]);

    const handleQuerySentenceChange = useCallback((nextQuery, meta = {}) => {
        if (meta.source === 'user') {
            queryUserEditedRef.current = true;
        }
        setQuerySentence(nextQuery);
    }, []);

    const canSave = erdData.isNewFile || erdData.isOwner;

    // Save logic
    const { saveOrUpdate, isSaving } = useSaveLogic({
        index,
        documentKey: newDocumentKey ?? index,
        isLoading: erdData.isLoading,
        isNewFile: erdData.isNewFile,
        setIsNewFile: erdData.setIsNewFile,
        fileName: erdData.fileName,
        originalData: erdData.originalData,
        setOriginalData: erdData.setOriginalData,
        setHasUnsavedChanges: erdData.setHasUnsavedChanges,
        erdContextRef: erdData.erdContextRef,
        setErdContextVersion: erdRendering.setErdContextVersion,
        onCreatedFile: erdData.adoptCreatedFile,
    });

    const { hasPendingDataDraft, setHasPendingDataDraft, registerDataGridSave, saveWorkspace } = useSqlWorkspaceSave({
        lifetime: dataGridAccessKey,
        save: saveOrUpdate,
        revealData: () => setViewMode('data'),
        flushContext,
        syncQuery: () => syncQuerySentenceToContext(querySentence),
        syncTabs: syncSqlTabsContext,
        syncExplorer: syncSqlExplorerContext,
        finalizeReview: erdData.showAiSuggestions ? aiDiff?.acceptAllRemainAndFinalize : undefined,
        getSql: () => sqlTabs.getSampleDataContext().sql,
    });
    useUnsavedChangesWarning(erdData.hasUnsavedChanges || hasPendingDataDraft, canSave);

    // Handle Create New File Dialog selections
    const handleSelectSample = () => {
        erdRendering.triggerAutoColor();
        // Starter files are born tab-aware: schema and sample data are separate
        // tabs from the first save, so later AI/data actions have clear owners.
        const schemaTab = createSqlTab({ title: 'Schema', sql: sampleSchemaSQL.trimStart() });
        const sampleDataTab = createSqlTab({ title: 'Sample Data', sql: sampleDataSQL.trimStart() });
        applyTabs([schemaTab, sampleDataTab], schemaTab.id);
        setShowCreateDialog(false);
    };

    const handleSelectBlank = () => {
        replaceWithSingleTab(BLANK_SCHEMA_STARTER, 'Schema');
        setShowCreateDialog(false);
    };

    const handleSelectImport = () => {
        setShowCreateDialog(false);
        setSqlImportRequestVersion((version) => version + 1);
    };

    // Materialize lazily, then reuse unchanged rows across workbench switches.
    const isTableBackedView = viewMode === 'data' || viewMode === 'query';
    const dataViewResult = useSqlDataExecution({ sql: aiWorkingWorkspace.sql, documentKey: workspaceKey, enabled: isTableBackedView });

    useEffect(() => {
        setQueryExecutionState({ ...EMPTY_QUERY_EXECUTION_STATE, schemaKey: querySchemaKey });
    }, [querySchemaKey]);

    useEffect(() => {
        if (viewMode !== 'query' || !dataViewResult) return;
        const nextGeneratedQuery = buildFirstTableSampleQuery(dataViewResult.tables);
        const currentGeneratedQuery = generatedQueryRef.current;
        const queryIsStillGenerated = querySentence === currentGeneratedQuery;

        if (!queryIsStillGenerated || nextGeneratedQuery === currentGeneratedQuery) return;

        generatedQueryRef.current = nextGeneratedQuery;
        setQuerySentence(nextGeneratedQuery);
    }, [viewMode, aiWorkingWorkspace.sql, dataViewResult, querySentence]);

    const dataContent = useMemo(() => {
        if (!dataViewResult) return null;
        return <TableViewer key={workspaceKey} tables={new Map(dataViewResult.tables)} types={new Map(dataViewResult.types)} executionLog={dataViewResult.log}
            selectedTableName={selectedDataTable} onSelectTable={selectDataTable}
            getSqlDefinition={getDataSqlDefinition} onGoToSqlDefinition={handleGoToDataSqlDefinition}
            sqlDefinitionDisabledReason={sqlDefinitionDisabledReason}
            getSampleDataContext={sqlTabs.getSampleDataContext} onInsertSampleData={sqlTabs.insertSampleDataTab}
            onDataGridEdit={sqlTabs.applyDataGridEdit} onUndoDataGridEdit={sqlTabs.undoDataGridEdit} onRedoDataGridEdit={sqlTabs.redoDataGridEdit}
            canUndoDataGridEdit={sqlTabs.canUndoDataGridEdit} canRedoDataGridEdit={sqlTabs.canRedoDataGridEdit}
            dataGridDisabledReason={erdData.currentlyProcessingAi || erdData.showAiSuggestions ? 'Finish the AI review before editing data.' : ''}
            registerDataGridSave={registerDataGridSave} onDataGridPendingChange={setHasPendingDataDraft}
            sampleDataDisabledReason={erdData.currentlyProcessingAi || erdData.showAiSuggestions ? 'Finish the AI review before generating sample data.' : ''} />;
    }, [dataViewResult, workspaceKey, selectedDataTable, selectDataTable, getDataSqlDefinition, handleGoToDataSqlDefinition, sqlDefinitionDisabledReason, sqlTabs.getSampleDataContext, sqlTabs.insertSampleDataTab, sqlTabs.applyDataGridEdit, sqlTabs.undoDataGridEdit, sqlTabs.redoDataGridEdit, sqlTabs.canUndoDataGridEdit, sqlTabs.canRedoDataGridEdit, erdData.currentlyProcessingAi, erdData.showAiSuggestions, registerDataGridSave, setHasPendingDataDraft]);

    const queryContent = useMemo(
        () => (
            <QueryViewer
                documentKey={workspaceKey}
                querySentence={querySentence}
                onQuerySentenceChange={handleQuerySentenceChange}
                tables={dataViewResult?.tables}
                queryExecution={queryExecutionState}
                executionSchemaKey={querySchemaKey}
                onExecuteQuery={setQueryExecutionState}
            />
        ),
        [workspaceKey, querySentence, handleQuerySentenceChange, dataViewResult?.tables, queryExecutionState, querySchemaKey],
    );

    // Re-render canvas when switching back to ERD view
    useEffect(() => {
        if (viewMode === 'erd') {
            erdRendering.setFlag((f) => f + 1);
        }
    }, [viewMode]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <>
            <CreateNewFileDialog isDisplay={showCreateDialog} onSelectSample={handleSelectSample} onSelectBlank={handleSelectBlank} onSelectImport={handleSelectImport} />

            <div className={`sql-editor-container ${splitter.containerClassName}`} role="application" aria-label="SQL to ERD Editor">
                <SqlPanel
                    sqlExplorer={sqlExplorer}
                    splitter={splitter}
                    erdData={{ ...erdData, hasUnsavedChanges: erdData.hasUnsavedChanges || hasPendingDataDraft }}
                    aiDiff={aiDiff}
                    sqlTabs={sqlTabs}
                    saveOrUpdate={saveWorkspace}
                    isSaving={isSaving}
                    activeFileId={index}
                    editorDocumentKey={workspaceDocumentKey}
                    aiReviewViewStateCaptureRef={aiReviewViewStateCaptureRef}
                    schemaQuality={erdRendering.schemaQuality}
                    sqlImportRequestVersion={sqlImportRequestVersion}
                />

                <Splitter onMouseDown={splitter.handleSplitterMouseDown} toggleButtonText={splitter.toggleButtonText} toggleButtonTitle={splitter.toggleButtonTitle} onToggleClick={splitter.toggleCollapse} splitterRef={splitter.splitterRef} />

                <ErdPanel
                    workspaceKey={workspaceKey}
                    readOnly={erdData.isLoading || !canSave || erdData.currentlyProcessingAi || erdData.showAiSuggestions}
                    splitter={splitter}
                    erdRendering={erdRendering}
                    toggleTheme={toggleTheme}
                    viewMode={viewMode}
                    onViewModeChange={setViewMode}
                    showTableOwnerLabels={erdRendering.showTableOwnerLabels}
                    onShowTableOwnerLabelsChange={erdRendering.setShowTableOwnerLabels}
                    dataContent={dataContent}
                    queryContent={queryContent}
                />
            </div>
        </>
    );
}
