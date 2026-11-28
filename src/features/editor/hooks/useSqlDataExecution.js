import { useState } from 'react';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

/** One lazy materialization per exact source in this document's active workspace. */
export default function useSqlDataExecution({ sql, documentKey, enabled }) {
    const [snapshot, setSnapshot] = useState(null);
    // React owns this single entry so an aborted/suspended render cannot
    // replace the committed materialization. Conditional render-state updates
    // settle before children commit, without an effect showing stale rows.
    if (!enabled) {
        if (snapshot && snapshot.documentKey !== documentKey) setSnapshot(null);
        return null;
    }
    if (snapshot?.documentKey === documentKey && snapshot.sql === sql) return snapshot.result;
    const result = createSqlExecutor().execute(sql);
    setSnapshot({ documentKey, sql, result });
    return result;
}
