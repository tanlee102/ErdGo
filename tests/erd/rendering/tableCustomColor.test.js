/** Native chooser values are a projection of existing colors, never a migration. */
import { describe, expect, it } from 'vitest';
import { getTableCustomColorValue } from '@/lib/erd-renderer/colorSystem.js';

describe('table native color chooser seeds', () => {
    it.each([
        ['#123ABC', '#123abc'],
        ['#abc', '#aabbcc'],
        ['#A1B2C380', '#a1b2c3'],
        ['rgb(12, 34, 56)', '#0c2238'],
        ['rgba(12, 34, 56, 0.4)', '#0c2238'],
        ['rgb(300, -10, 12.4)', '#ff000c'],
        ['gradient:#2563EB:#06B6D4', '#2563eb'],
    ])('projects %s to opaque %s', (color, expected) => {
        expect(getTableCustomColorValue(color, '#112233')).toBe(expected);
    });

    it('uses safe fallback values for missing or malformed saved colors', () => {
        for (const color of [null, undefined, '', 'bad', 'gradient:#bad:#123456']) {
            expect(getTableCustomColorValue(color, '#abc')).toBe('#aabbcc');
            expect(getTableCustomColorValue(color, 'bad')).toBe('#5983d0');
        }
    });
});
