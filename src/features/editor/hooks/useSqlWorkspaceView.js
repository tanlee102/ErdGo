import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { applySqlWorkspaceView, getSqlWorkspaceView, isSqlWorkspaceView } from '../lib/sqlWorkspaceView';

/** Hydrate once per document load, never from a replaceable save/profile object. */
export default function useSqlWorkspaceView({ documentKey, loadVersion, isLoading, savedContext, contextRef, onContextChange }) {
    const lifetime = JSON.stringify([documentKey, loadVersion]);
    const access = useMemo(() => ({ lifetime, isLoading }), [lifetime, isLoading]);
    const loadedRef = useRef(null);
    const [selection, setSelection] = useState({ access: null, view: 'erd' });
    useLayoutEffect(() => () => { loadedRef.current = null; }, []);
    useLayoutEffect(() => {
        if (isLoading) { loadedRef.current = null; return; }
        if (loadedRef.current === access) return;
        loadedRef.current = access;
        setSelection({ access, view: getSqlWorkspaceView(savedContext) });
    }, [isLoading, access, savedContext]);

    const selectView = useCallback(view => {
        if (!isSqlWorkspaceView(view) || isLoading || loadedRef.current !== access) return;
        setSelection({ access, view });
        // Write synchronously so a following Save snapshots this click, even
        // before React has committed the view's render.
        if (applySqlWorkspaceView(contextRef.current, view)) onContextChange?.();
    }, [isLoading, access, contextRef, onContextChange]);
    return [selection.access === access && !isLoading ? selection.view : 'erd', selectView];
}
