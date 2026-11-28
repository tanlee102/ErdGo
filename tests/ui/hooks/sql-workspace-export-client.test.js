// @vitest-environment jsdom
/** One short-lived worker per download; cancellation cannot produce a late ZIP. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startSqlWorkspaceArchive } from '@/features/editor/lib/sqlWorkspaceExportClient';
let worker;
beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', class { constructor() { worker = this; } postMessage = vi.fn(); terminate = vi.fn(); });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it('transfers only paths and SQL and terminates after success', async () => {
    const progress = vi.fn();
    const job = startSqlWorkspaceArchive([{ path: 'A.sql', sql: 'SELECT 1;', key: 'private-id' }], progress);
    expect(worker.postMessage).toHaveBeenCalledWith([{ path: 'A.sql', sql: 'SELECT 1;' }]);
    worker.onmessage({ data: { type: 'progress', done: 1, total: 2 } }); expect(progress).toHaveBeenCalledWith(1, 2);
    const bytes = new Uint8Array([1, 2]); worker.onmessage({ data: { type: 'complete', result: bytes } });
    await expect(job.promise).resolves.toBe(bytes); expect(worker.terminate).toHaveBeenCalledOnce();
    job.cancel(); expect(worker.terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
});
it('cancels immediately and ignores a late response', async () => {
    const job = startSqlWorkspaceArchive([]);
    const result = expect(job.promise).rejects.toMatchObject({ name: 'AbortError' });
    job.cancel(); worker.onmessage({ data: { type: 'complete', result: new Uint8Array([1]) } });
    await result; expect(worker.terminate).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
});
it.each(['error', 'messageerror', 'timeout'])('cleans up on %s', async reason => {
    const job = startSqlWorkspaceArchive([]), result = expect(job.promise).rejects.toThrow();
    if (reason === 'timeout') vi.advanceTimersByTime(120000);
    else if (reason === 'error') worker.onerror({ preventDefault: vi.fn() });
    else worker.onmessageerror();
    await result; expect(worker.terminate).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
});
