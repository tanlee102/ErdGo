/** Share one optional download and retry failed production module URLs. */
export function createDeferredRuntimeLoader(runtimeUrl, importSource) {
    let loaded;
    let pending;
    let attempt = 0;

    return {
        peek: () => loaded,
        load() {
            if (!pending) {
                const entry = runtimeUrl && new URL(runtimeUrl, window.location.href);
                // Browsers cache failed module URLs as well as successful ones.
                if (entry && attempt > 0) entry.searchParams.set('retry', String(attempt));
                attempt += 1;
                const download = entry ? import(/* @vite-ignore */ entry.href) : importSource();
                pending = download.then(module => {
                    loaded = module;
                    return module;
                }).catch(error => {
                    pending = null;
                    throw error;
                });
            }
            return pending;
        },
    };
}
