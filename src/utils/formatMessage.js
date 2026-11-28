/** Fill named placeholders in a browser UI label. */
export function formatMessage(message, values = {}) {
    return message.replace(/\{(\w+)\}/g, (token, name) => Object.hasOwn(values, name) ? String(values[name]) : token);
}
