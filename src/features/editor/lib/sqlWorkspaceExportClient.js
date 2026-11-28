/** Dialog-owned worker: no compression code or worker is loaded at startup. */
export function startSqlWorkspaceArchive(entries, onProgress) {
    const worker = new Worker(new URL('../workers/sqlWorkspaceExport.worker.js', import.meta.url), { type: 'module' });
    let settle, finished = false;
    const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    const finish = (error, value) => {
        if (finished) return;
        finished = true; clearTimeout(timer); worker.terminate();
        if (error) settle.reject(error); else settle.resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('Archive preparation timed out')), 120000);
    worker.onmessage = ({ data }) => {
        if (finished) return;
        if (data?.type === 'progress') onProgress?.(data.done, data.total);
        else if (data?.type === 'complete' && data.result instanceof Uint8Array) finish(null, data.result);
        else finish(new Error('Archive preparation failed'));
    };
    worker.onerror = event => { event.preventDefault?.(); finish(new Error('Archive preparation failed')); };
    worker.onmessageerror = () => finish(new Error('Archive preparation failed'));
    try { worker.postMessage(entries.map(({ path, sql }) => ({ path, sql }))); }
    catch (error) { finish(error); }
    return { promise, cancel: () => finish(new DOMException('Export cancelled', 'AbortError')) };
}
