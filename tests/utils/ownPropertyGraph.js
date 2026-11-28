/** Lossless test signature for output order, hidden descriptors and reference aliases. */
import { createHash } from 'node:crypto';

export function ownPropertyFingerprint(root) {
    const seen = new Map(), symbols = new Map();
    const symbol = value => {
        const global = Symbol.keyFor(value);
        if (global !== undefined) return ['global-symbol', global];
        if (!symbols.has(value)) symbols.set(value, symbols.size);
        return ['local-symbol', symbols.get(value), value.description];
    };
    function visit(value) {
        if (value === null) return ['null'];
        const type = typeof value;
        if (type === 'symbol') return symbol(value);
        if (type === 'undefined') return ['undefined'];
        if (type === 'bigint') return ['bigint', String(value)];
        if (type === 'number') return ['number', Object.is(value, -0) ? '-0' : Number.isFinite(value) ? value : String(value)];
        if (type !== 'object' && type !== 'function') return [type, value];
        if (seen.has(value)) return ['reference', seen.get(value)];
        const id = seen.size;
        seen.set(value, id);
        const prototype = Object.getPrototypeOf(value);
        const constructor = prototype && Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value;
        const result = ['object', id, prototype === null ? null : constructor?.name || 'unknown'];
        if (value instanceof Map) result.push(['entries', [...value].map(([key, entry]) => [visit(key), visit(entry)])]);
        if (value instanceof Set) result.push(['values', [...value].map(visit)]);
        if (value instanceof Date) result.push(['time', visit(value.getTime())]);
        if (value instanceof ArrayBuffer) result.push(['bytes', [...new Uint8Array(value)]]);
        if (type === 'function') result.push(['function-source', Function.prototype.toString.call(value)]);
        result.push(['properties', Reflect.ownKeys(value).map(key => {
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            return [typeof key === 'symbol' ? symbol(key) : ['key', key], descriptor.enumerable, descriptor.configurable,
                Object.hasOwn(descriptor, 'value') ? ['data', descriptor.writable, visit(descriptor.value)] : ['accessor', visit(descriptor.get), visit(descriptor.set)]];
        })]);
        return result;
    }
    return createHash('sha256').update(JSON.stringify(visit(root))).digest('hex');
}
