import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { applySqlDataTableName, getSqlDataTableName, isSqlDataTableName } from '../lib/sqlDataSelection';

/** Saved baseline refreshes cannot replace a newer selection in the live file. */
export default function useSqlDataSelection({ documentKey, loadVersion, isLoading, savedContext, contextRef, onContextChange }) {
    const lifetime = JSON.stringify([documentKey, loadVersion]);
    const access = useMemo(() => ({ lifetime, isLoading }), [lifetime, isLoading]);
    const loadedRef = useRef(null);
    const [selection, setSelection] = useState({ access: null, tableName: null });
    useLayoutEffect(() => () => { loadedRef.current = null; }, []);
    useLayoutEffect(() => {
        if (isLoading) { loadedRef.current = null; return; }
        if (loadedRef.current === access) return;
        loadedRef.current = access;
        setSelection({ access, tableName: getSqlDataTableName(savedContext) });
    }, [access, isLoading, savedContext]);

    const selectTable = useCallback(tableName => {
        if (!isSqlDataTableName(tableName) || isLoading || loadedRef.current !== access) return;
        setSelection({ access, tableName });
        // Save may follow the click before React commits its next render.
        if (applySqlDataTableName(contextRef.current, tableName)) onContextChange?.();
    }, [access, isLoading, contextRef, onContextChange]);
    return [selection.access === access && !isLoading ? selection.tableName : null, selectTable];
}
