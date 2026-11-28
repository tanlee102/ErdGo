/** Worker-only compression. One file is encoded at a time, off the UI thread. */
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

export function createSqlWorkspaceArchive(entries, onProgress = () => {}) {
    const chunks = [], paths = new Set();
    let size = 0, failure;
    const archive = new Zip((error, chunk) => {
        if (error) { failure = error; return; }
        chunks.push(chunk); size += chunk.length;
    });
    const encoder = new TextEncoder();
    for (const [index, entry] of entries.entries()) {
        const path = entry.path;
        if (typeof path !== 'string' || !path || /[\\\p{Cc}]/u.test(path) || path.startsWith('/') || /^[A-Za-z]:/.test(path)
            || path.replace(/\/$/, '').split('/').some(segment => !segment || segment === '.' || segment === '..') || paths.has(path)) throw new Error('Invalid archive path');
        paths.add(path);
        const file = path.endsWith('/') ? new ZipPassThrough(path) : new ZipDeflate(path, { level: 6 });
        archive.add(file);
        file.push(path.endsWith('/') ? new Uint8Array() : encoder.encode(entry.sql), true);
        if (failure) throw failure;
        onProgress(index + 1, entries.length);
    }
    archive.end();
    if (failure) throw failure;
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
    return result;
}
