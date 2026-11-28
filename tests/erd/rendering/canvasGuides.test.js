import { describe, expect, it, vi } from 'vitest';
import { alignCanvasTable, createTableAlignmentIndex, drawCanvasGrid, drawTableAlignmentGuides, normalizeCanvasGridStyle } from '@/lib/erd-renderer/canvasGuides';

const moving = { name: 'orders', x: 0, y: 0, width: 100, height: 80 };
const target = { name: 'customers', x: 300, y: 200, width: 100, height: 80 };

describe('canvas alignment guides', () => {
    it('aligns both axes using displayed table edges and centers without mutating tables', () => {
        const index = createTableAlignmentIndex([moving, target], moving);
        const aligned = alignCanvasTable(index, moving, { x: 297, y: 195 });
        expect(aligned.position).toEqual({ x: 300, y: 200 });
        expect(aligned.guides.map(guide => guide.axis)).toEqual(['x', 'y']);
        expect(moving.x).toBe(0);
        expect(target.x).toBe(300);
    });

    it('keeps tolerance at six CSS pixels, including high zoom and nonmatching positions', () => {
        const index = createTableAlignmentIndex([moving, target], moving);
        expect(alignCanvasTable(index, moving, { x: 296, y: 20 }, 2).guides).toEqual([]);
        expect(alignCanvasTable(index, moving, { x: 298, y: 20 }, 2).position.x).toBe(300);
        expect(alignCanvasTable(index, moving, { x: 290, y: 20 }, 0.5).position.x).toBe(300);
    });

    it('uses the closest anchor and never guides against the moving table itself', () => {
        const closer = { ...target, name: 'items', x: 292 };
        const index = createTableAlignmentIndex([moving, target, closer], moving);
        expect(alignCanvasTable(index, moving, { x: 293, y: 17 }).position.x).toBe(292);
        expect(alignCanvasTable(createTableAlignmentIndex([moving], moving), moving, { x: 1, y: 1 }).guides).toEqual([]);
        expect(alignCanvasTable(null, moving, { x: 1, y: 1 })).toEqual({ position: { x: 1, y: 1 }, guides: [] });
    });
});

describe('canvas grid painting', () => {
    const context = () => Object.fromEntries(['save', 'restore', 'setTransform', 'beginPath', 'moveTo', 'lineTo', 'arc', 'fill', 'stroke', 'setLineDash'].map(key => [key, vi.fn()]));

    it('supports dots and crosses while keeping old visible grids as lines', () => {
        expect(normalizeCanvasGridStyle(undefined)).toBe('lines');
        expect(normalizeCanvasGridStyle('invalid')).toBe('lines');
        const options = { width: 100, height: 100, zoom: 1, offsetX: 0, offsetY: 0 };
        const dots = context(); drawCanvasGrid(dots, { ...options, style: 'dots' });
        expect(dots.arc).toHaveBeenCalled(); expect(dots.fill).toHaveBeenCalledOnce();
        const crosses = context(); drawCanvasGrid(crosses, { ...options, style: 'crosses' });
        expect(crosses.arc).not.toHaveBeenCalled(); expect(crosses.stroke).toHaveBeenCalledOnce();
    });

    it('anchors lines to the panned world origin, and restores the painting state', () => {
        const ctx = context();
        drawCanvasGrid(ctx, { width: 100, height: 100, zoom: 1, offsetX: -5, offsetY: 7 });
        expect(ctx.moveTo).toHaveBeenCalledWith(19.5, 0);
        expect(ctx.moveTo).toHaveBeenCalledWith(0, 7.5);
        expect(ctx.restore).toHaveBeenCalledOnce();
    });

    it('bounds grid density at extreme overview zoom and skips invalid cameras', () => {
        const ctx = context();
        drawCanvasGrid(ctx, { width: 1000, height: 1000, zoom: 0.00001, offsetX: 0, offsetY: 0 });
        expect(ctx.moveTo.mock.calls.length).toBeLessThan(130);
        const invalid = context();
        drawCanvasGrid(invalid, { width: 100, height: 100, zoom: 0, offsetX: 0, offsetY: 0 });
        drawTableAlignmentGuides(invalid, [], 1, false);
        expect(invalid.save).not.toHaveBeenCalled();
    });

    it.each(['dots', 'crosses'])('%s keeps the same world phase through negative and fractional pans', style => {
        const options = { width: 100, height: 80, zoom: 1.25, offsetX: -23.75, offsetY: 6.25, dpr: 1.25, style };
        const first = context(), shifted = context();
        drawCanvasGrid(first, options);
        drawCanvasGrid(shifted, { ...options, offsetX: options.offsetX + 40, offsetY: options.offsetY - 60 });
        expect(shifted.moveTo.mock.calls).toEqual(first.moveTo.mock.calls);
        expect(shifted.arc.mock.calls).toEqual(first.arc.mock.calls);
        expect(shifted.lineTo.mock.calls).toEqual(first.lineTo.mock.calls);
        const centers = style === 'dots' ? first.arc.mock.calls.map(([x, y]) => [x, y])
            : first.moveTo.mock.calls.filter((_, i) => i % 2 === 1).map(([x, y]) => [x, y + 2 * options.dpr]);
        for (const [x, y] of centers) {
            // Stroke alignment can move a cross center by at most half a target pixel.
            for (const [value, origin] of [[x, options.offsetX], [y, options.offsetY]]) {
                const cycles = (value - origin) / 20;
                expect(Math.abs(cycles - Math.round(cycles)) * 20).toBeLessThanOrEqual(style === 'dots' ? 1e-10 : 0.500001);
            }
        }
    });

    it.each([1, 1.25, 2, 3])('keeps cross arms centered and equally thick at pixel ratio %s', dpr => {
        const ctx = context();
        drawCanvasGrid(ctx, { width: 70 * dpr, height: 60 * dpr, zoom: dpr, offsetX: 3.9 * dpr, offsetY: -7.2 * dpr, dpr, style: 'crosses' });
        expect(ctx.lineWidth).toBe(dpr);
        expect(ctx.moveTo.mock.calls.length).toBeGreaterThan(0);
        for (let i = 0; i < ctx.moveTo.mock.calls.length; i += 2) {
            const [left, right, top, bottom] = [ctx.moveTo.mock.calls[i], ctx.lineTo.mock.calls[i], ctx.moveTo.mock.calls[i + 1], ctx.lineTo.mock.calls[i + 1]];
            expect(left[1]).toBe(right[1]); expect(top[0]).toBe(bottom[0]);
            expect((left[0] + right[0]) / 2).toBeCloseTo(top[0], 10);
            expect((top[1] + bottom[1]) / 2).toBeCloseTo(left[1], 10);
            expect(right[0] - left[0]).toBeCloseTo(4 * dpr, 10);
            expect(bottom[1] - top[1]).toBeCloseTo(4 * dpr, 10);
        }
    });

    it.each([0.01, 0.3, 0.625, 1, 2, 8])('preserves dot density and size across screen/export pixel ratios at CSS zoom %s', cssZoom => {
        let expected;
        for (const dpr of [1, 1.25, 2, 3, 6]) {
            const ctx = context();
            drawCanvasGrid(ctx, { width: 240 * dpr, height: 160 * dpr, zoom: cssZoom * dpr,
                offsetX: -13.25 * dpr, offsetY: 5.5 * dpr, dpr, style: 'dots' });
            const points = ctx.arc.mock.calls.map(([x, y, radius]) => [x / dpr, y / dpr, radius / dpr]);
            expected ??= points;
            expect(points).toHaveLength(expected.length);
            expect(points.length).toBeLessThanOrEqual(24 * 16);
            points.forEach((point, i) => point.forEach((value, axis) => expect(value).toBeCloseTo(expected[i][axis], 8)));
        }
    });

    it.each(['dots', 'crosses', 'lines'])('%s switches theme inks and restores the transform after a single path', style => {
        const options = { width: 100, height: 80, zoom: 2, offsetX: -13, offsetY: 17, dpr: 2, style };
        const light = context(), dark = context();
        drawCanvasGrid(light, options); drawCanvasGrid(dark, { ...options, darkMode: true });
        expect(light.fillStyle).toBe('rgba(15,23,42,0.13)'); expect(dark.fillStyle).toBe('rgba(255,255,255,0.16)');
        expect(light.strokeStyle).toBe('rgba(15,23,42,0.065)'); expect(dark.strokeStyle).toBe('rgba(255,255,255,0.065)');
        for (const ctx of [light, dark]) {
            expect(ctx.save).toHaveBeenCalledOnce(); expect(ctx.restore).toHaveBeenCalledOnce();
            expect(ctx.setTransform).toHaveBeenCalledExactlyOnceWith(1, 0, 0, 1, 0, 0);
            expect(ctx.beginPath).toHaveBeenCalledOnce();
            expect(ctx[style === 'dots' ? 'fill' : 'stroke']).toHaveBeenCalledOnce();
            expect(ctx[style === 'dots' ? 'stroke' : 'fill']).not.toHaveBeenCalled();
        }
    });

    it.each(['dots', 'crosses', 'lines'])('%s stays visible and bounded when a large diagram is downscaled for export', style => {
        const ctx = context();
        drawCanvasGrid(ctx, { width: 1000, height: 800, zoom: 0.001, offsetX: -17.2, offsetY: 11.8, dpr: 0.001, style });
        expect(ctx.lineWidth).toBe(1);
        expect(ctx.moveTo.mock.calls.length).toBeLessThanOrEqual(style === 'crosses' ? 2 * 100 * 80 : style === 'dots' ? 100 * 80 : 114);
        if (style === 'dots') {
            expect(ctx.arc).toHaveBeenCalled();
            expect(ctx.arc.mock.calls.every(([, , radius]) => radius === 1)).toBe(true);
        } else expect(ctx.stroke).toHaveBeenCalledOnce();
    });

    it.each([{ width: 0 }, { height: -1 }, { width: Infinity }, { zoom: NaN }, { zoom: -1 }, { zoom: Number.MAX_VALUE },
        { dpr: 0 }, { dpr: Infinity }, { dpr: Number.MAX_VALUE }, { offsetX: NaN }, { offsetY: Infinity }])('rejects invalid or overflowing grid geometry %j', change => {
        const ctx = context();
        drawCanvasGrid(ctx, { width: 100, height: 100, zoom: 1, offsetX: 0, offsetY: 0, ...change });
        expect(ctx.save).not.toHaveBeenCalled();
    });
});
