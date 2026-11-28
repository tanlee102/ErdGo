import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** Commit pending grid input and live presentation before taking the local save snapshot. */
export default function useSqlWorkspaceSave({ lifetime, save, revealData, flushContext, syncQuery, syncTabs, syncExplorer, finalizeReview, getSql }) {
    const [hasPendingDataDraft, setHasPendingDataDraft] = useState(false);
    const gridSaveRef = useRef(null);
    const latestRef = useRef(null);
    useLayoutEffect(() => {
        latestRef.current = { lifetime, save, revealData, flushContext, syncQuery, syncTabs, syncExplorer, finalizeReview, getSql };
    }, [lifetime, save, revealData, flushContext, syncQuery, syncTabs, syncExplorer, finalizeReview, getSql]);
    useLayoutEffect(() => () => { latestRef.current = null; }, []);

    const registerDataGridSave = useCallback(callback => {
        gridSaveRef.current = callback;
        return () => {
            if (gridSaveRef.current === callback) gridSaveRef.current = null;
        };
    }, []);

    const saveWorkspace = useCallback(async () => {
        const start = latestRef.current;
        if (!start) return;
        const dataResult = await gridSaveRef.current?.();
        const current = latestRef.current;
        if (!current || current.lifetime !== start.lifetime) return;
        if (dataResult?.ok === false) {
            current.revealData();
            return;
        }

        current.flushContext?.();
        current.syncQuery();
        const reviewedSql = current.finalizeReview?.();
        current.syncTabs();
        current.syncExplorer();
        // A grid commit can update tab refs before the root SQL state rerenders.
        await current.save({ sqlOverride: typeof reviewedSql === 'string' ? reviewedSql : current.getSql() });
    }, []);

    return { hasPendingDataDraft, setHasPendingDataDraft, registerDataGridSave, saveWorkspace };
}
