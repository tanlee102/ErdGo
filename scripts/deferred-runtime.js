/** Emit an optional implementation URL without making it a static dependency. */
import path from 'node:path';

export default function deferredRuntime({ name, manifestPath, entryPath }) {
    let config;
    return {
        name: `deferred-runtime:${name}`,
        enforce: 'post',
        configResolved(value) { config = value; },
        load(id) {
            if (config.command !== 'build' || id !== path.resolve(config.root, manifestPath)) return;
            const reference = this.emitFile({
                type: 'chunk',
                id: path.resolve(config.root, entryPath),
                name,
                preserveSignature: 'strict',
            });
            return `export default import.meta.ROLLUP_FILE_URL_${reference};`;
        },
    };
}
