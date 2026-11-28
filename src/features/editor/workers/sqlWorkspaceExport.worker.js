/** Created only after Download ZIP. Termination cancels compression immediately. */
import { createSqlWorkspaceArchive } from '../lib/sqlWorkspaceArchive';

self.onmessage = event => {
    try {
        const result = createSqlWorkspaceArchive(event.data, (done, total) => self.postMessage({ type: 'progress', done, total }));
        self.postMessage({ type: 'complete', result }, [result.buffer]);
    } catch {
        self.postMessage({ type: 'error' });
    }
};
