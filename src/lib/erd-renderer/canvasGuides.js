/** Presentation grid and transient alignment feedback; neither changes schema or capture bounds. */
export const CANVAS_GRID_STYLES = Object.freeze(['dots', 'lines', 'crosses']);
export const normalizeCanvasGridStyle = style => CANVAS_GRID_STYLES.includes(style) ? style : 'lines';

export function drawCanvasGrid(ctx, { width, height, zoom, offsetX, offsetY, dpr = 1, darkMode = false, style = 'lines' }) {
    if (![width, height, zoom, offsetX, offsetY, dpr].every(Number.isFinite) || width <= 0 || height <= 0 || zoom <= 0 || dpr <= 0) return;
    const gridStyle = normalizeCanvasGridStyle(style);
    const dense = gridStyle !== 'lines';
    // A very large full-diagram export can shrink below one output pixel per
    // world unit. Keep marks legible and avoid millions of subpixel paths.
    const pixelRatio = Math.max(1, dpr);
    let step = (dense ? 16 : 24) * zoom;
    const minimumStep = (dense ? 10 : 16) * pixelRatio;
    if (!Number.isFinite(step) || !Number.isFinite(minimumStep)) return;
    // Keep zoomed-out grids legible and bound paint work to the visible viewport.
    while (step < minimumStep) step *= 2;
    if (!Number.isFinite(step)) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = darkMode ? 'rgba(255,255,255,0.065)' : 'rgba(15,23,42,0.065)';
    ctx.fillStyle = darkMode ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.13)';
    // `dpr` is the target pixel ratio, including export scaling. Align both
    // cross arms to one center so fractional pan cannot make them asymmetric.
    ctx.lineWidth = pixelRatio;
    const alignStroke = value => Math.round(value - pixelRatio / 2) + pixelRatio / 2;
    ctx.beginPath();
    const startX = ((offsetX % step) + step) % step;
    const startY = ((offsetY % step) + step) % step;
    if (gridStyle !== 'lines') {
        const radius = pixelRatio;
        for (let x = startX; x < width; x += step) for (let y = startY; y < height; y += step) {
            if (gridStyle === 'dots') {
                ctx.moveTo(x + radius, y);
                ctx.arc(x, y, radius, 0, Math.PI * 2);
            } else {
                const centerX = alignStroke(x), centerY = alignStroke(y), arm = 2 * pixelRatio;
                ctx.moveTo(centerX - arm, centerY); ctx.lineTo(centerX + arm, centerY);
                ctx.moveTo(centerX, centerY - arm); ctx.lineTo(centerX, centerY + arm);
            }
        }
        if (gridStyle === 'dots') ctx.fill();
        else ctx.stroke();
        ctx.restore();
        return;
    }
    for (let x = startX; x < width; x += step) {
        const pixel = alignStroke(x);
        ctx.moveTo(pixel, 0); ctx.lineTo(pixel, height);
    }
    for (let y = startY; y < height; y += step) {
        const pixel = alignStroke(y);
        ctx.moveTo(0, pixel); ctx.lineTo(width, pixel);
    }
    ctx.stroke();
    ctx.restore();
}

const validTable = table => table && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(table[key])) && table.width > 0 && table.height > 0;

/** Build once per drag; nearest-edge lookups stay logarithmic as the diagram grows. */
export function createTableAlignmentIndex(tables, moving) {
    const index = { x: [], y: [] };
    for (const table of tables) {
        if (table === moving || !validTable(table)) continue;
        for (const [axis, size, cross, crossSize] of [['x', 'width', 'y', 'height'], ['y', 'height', 'x', 'width']]) {
            for (const fraction of [-0.5, 0, 0.5]) index[axis].push({
                coordinate: table[axis] + table[size] * fraction,
                from: table[cross] - table[crossSize] / 2,
                to: table[cross] + table[crossSize] / 2,
            });
        }
    }
    for (const entries of Object.values(index)) entries.sort((a, b) => a.coordinate - b.coordinate);
    return index;
}

export function alignCanvasTable(index, moving, proposed, cssZoom = 1) {
    if (!index || !validTable(moving) || !Number.isFinite(proposed.x) || !Number.isFinite(proposed.y)) return { position: proposed, guides: [] };
    const threshold = 6 / Math.max(0.01, Number.isFinite(cssZoom) ? cssZoom : 1);
    const position = { ...proposed }, matches = [];
    for (const [axis, size, cross, crossSize] of [['x', 'width', 'y', 'height'], ['y', 'height', 'x', 'width']]) {
        const entries = index[axis];
        let best = null;
        for (const fraction of [-0.5, 0, 0.5]) {
            const coordinate = proposed[axis] + moving[size] * fraction;
            let low = 0, high = entries.length;
            while (low < high) {
                const mid = (low + high) >>> 1;
                if (entries[mid].coordinate < coordinate) low = mid + 1;
                else high = mid;
            }
            for (const target of [entries[low - 1], entries[low]]) {
                if (!target) continue;
                const delta = target.coordinate - coordinate;
                if (Math.abs(delta) > threshold || best && Math.abs(delta) >= Math.abs(best.delta)) continue;
                best = { ...target, delta, axis, cross, crossSize };
            }
        }
        if (best) { position[axis] += best.delta; matches.push(best); }
    }
    return { position, guides: matches.map(match => ({
        axis: match.axis, coordinate: match.coordinate,
        from: Math.min(match.from, position[match.cross] - moving[match.crossSize] / 2) - 12,
        to: Math.max(match.to, position[match.cross] + moving[match.crossSize] / 2) + 12,
    })) };
}

export function drawTableAlignmentGuides(ctx, guides, zoom, darkMode) {
    if (!guides.length || !Number.isFinite(zoom) || zoom <= 0) return;
    ctx.save();
    ctx.strokeStyle = darkMode ? '#93b4ff' : '#4c75e6';
    ctx.lineWidth = (globalThis.devicePixelRatio || 1) / zoom;
    ctx.setLineDash([4 * ctx.lineWidth, 3 * ctx.lineWidth]);
    ctx.beginPath();
    for (const guide of guides) {
        const vertical = guide.axis === 'x';
        ctx.moveTo(vertical ? guide.coordinate : guide.from, vertical ? guide.from : guide.coordinate);
        ctx.lineTo(vertical ? guide.coordinate : guide.to, vertical ? guide.to : guide.coordinate);
    }
    ctx.stroke();
    ctx.restore();
}
