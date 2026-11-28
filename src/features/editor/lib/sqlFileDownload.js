/** Downloads one SQL tab verbatim, without mixing in other workspace files. */
export function sqlDownloadName(title) {
    const name = String(title || 'untitled').replace(/[<>:"/\\|?*]/g, '_').replace(/\p{Cc}/gu, '_').trim().replace(/[. ]+$/, '').slice(0, 180) || 'untitled';
    return /\.sql$/i.test(name) ? name : `${name}.sql`;
}

export function downloadSqlFile(sql, title) {
    downloadSqlBlob(new Blob([sql], { type: 'text/sql;charset=utf-8' }), sqlDownloadName(title));
}

/** Shared download lifetime for direct SQL and the optional workspace archive. */
export function downloadSqlBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    try {
        link.href = url; link.download = name;
        document.body.append(link); link.click();
    } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}
