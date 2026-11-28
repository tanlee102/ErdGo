/** Worker-only value domains. UI and schema inspection must never import these pools. */
import { sampleColumnName, sampleTableName } from './sampleDataInference';

const HTTP_STATUS_CODES = Object.freeze([100, 101, 102, 103, 200, 201, 202, 204, 206, 301, 302, 303, 304, 307, 308, 400, 401, 403, 404, 405, 408, 409, 410, 413, 415, 422, 429, 500, 501, 502, 503, 504]);
const STATUS_CHOICES = Object.freeze({
    account: Object.freeze(['active', 'inactive', 'pending', 'suspended']),
    order: Object.freeze(['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled']),
    payment: Object.freeze(['pending', 'processing', 'completed', 'failed', 'refunded']),
    shipping: Object.freeze(['pending', 'processing', 'shipped', 'in_transit', 'delivered', 'returned']),
    task: Object.freeze(['todo', 'in_progress', 'blocked', 'completed', 'cancelled']),
    invoice: Object.freeze(['draft', 'issued', 'sent', 'partially_paid', 'paid', 'overdue', 'void']),
    subscription: Object.freeze(['trialing', 'active', 'paused', 'past_due', 'cancelled', 'expired']),
    project: Object.freeze(['planned', 'active', 'on_hold', 'completed', 'cancelled', 'archived']),
    support: Object.freeze(['open', 'pending', 'in_progress', 'waiting_on_customer', 'resolved', 'closed']),
    generic: Object.freeze(['pending', 'active', 'inactive', 'completed', 'cancelled']),
});
const CATEGORY_LABELS = Object.freeze(['Technology', 'Home and garden', 'Food and drink', 'Travel', 'Health', 'Books', 'Education', 'Sports', 'Arts and crafts', 'Music', 'Clothing', 'Office supplies', 'Outdoors', 'Pets', 'Photography', 'Games', 'Business', 'Science', 'Community', 'Lifestyle', 'Tools', 'Events', 'Services', 'Accessories',
    'Agriculture', 'Automotive', 'Beauty and care', 'Construction', 'Design', 'Electronics', 'Energy', 'Entertainment', 'Finance', 'Furniture', 'Hospitality', 'Manufacturing', 'Media', 'Nonprofit', 'Real estate', 'Retail', 'Safety', 'Software', 'Sustainability', 'Telecommunications', 'Transportation', 'Wellness', 'Wholesale', 'Workshops']);
const TAG_LABELS = Object.freeze(['Featured', 'New arrival', 'Popular', 'Recommended', 'Beginner friendly', 'Advanced', 'Essential', 'Seasonal', 'Limited edition', 'Community pick', 'Best seller', 'Practical', 'Creative', 'Everyday', 'Professional', 'Personal', 'Reusable', 'Durable', 'Compact', 'Flexible', 'Reliable', 'Convenient', 'Classic', 'Modern',
    'Accessible', 'Adjustable', 'Budget friendly', 'Easy care', 'Gift ready', 'Handmade', 'Lightweight', 'Local pickup', 'Low maintenance', 'Made to order', 'Modular', 'Online access', 'Portable', 'Ready to ship', 'Recycled materials', 'Refillable', 'Repairable', 'Space saving', 'Starter kit', 'Team ready', 'Travel ready', 'Versatile', 'Washable', 'Weather resistant']);

/** Finite native HTTP status domains; width and scalar validation remain authoritative. */
export function sampleHttpStatusChoices(column) {
    const type = String(column.type || '').toUpperCase();
    const maximum = /^(?:TINYINT)\b/.test(type) ? /UNSIGNED/.test(type) || column.dialect === 'mssql' ? 255 : 127 : Infinity;
    return HTTP_STATUS_CODES.filter(code => code <= maximum);
}

/** Status codes are stable machine values; they follow the nearest explicit context. */
export function sampleStatusChoices(column) {
    const length = String(column.type || '').match(/(?:VAR)?(?:N?CHAR|CHARACTER(?: VARYING)?)\s*\(\s*(\d+)\s*\)/i)?.[1];
    const fit = values => length ? values.filter(value => value.length <= Number(length)) : values;
    const name = sampleColumnName(column.name).replace(/(?:^|_)(?:status|state)$/, '');
    const contexts = [name, sampleTableName(column.tableName)];
    for (const context of contexts) {
        if (/(^|_)invoices?(_|$)/.test(context)) return fit(STATUS_CHOICES.invoice);
        if (/(^|_)subscriptions?(_|$)/.test(context)) return fit(STATUS_CHOICES.subscription);
        if (/(^|_)projects?(_|$)/.test(context)) return fit(STATUS_CHOICES.project);
        if (/(^|_)(?:support|tickets?|helpdesk)(_|$)/.test(context)) return fit(STATUS_CHOICES.support);
        if (/(^|_)(?:payments?|transactions?|refunds?)(_|$)/.test(context)) return fit(STATUS_CHOICES.payment);
        if (/(^|_)(?:shipping|shipments?|deliveries|delivery)(_|$)/.test(context)) return fit(STATUS_CHOICES.shipping);
        if (/(^|_)(?:orders?|purchases?)(_|$)/.test(context)) return fit(STATUS_CHOICES.order);
        if (/(^|_)(?:users?|accounts?|members?)(_|$)/.test(context)) return fit(STATUS_CHOICES.account);
        if (/(^|_)(?:tasks?|todos?|jobs?)(_|$)/.test(context)) return fit(STATUS_CHOICES.task);
    }
    return fit(STATUS_CHOICES.generic);
}

/** Shared English labels are descriptive names, separate from localized prose. */
export function sampleCategoryLabels(column) {
    const name = sampleColumnName(column.name);
    if (/(^|_)category(?:_name)?$/.test(name)) return CATEGORY_LABELS;
    if (/(^|_)tag(?:_name)?$/.test(name)) return TAG_LABELS;
    return /(^|_)tags?(_|$)/.test(sampleTableName(column.tableName)) ? TAG_LABELS : CATEGORY_LABELS;
}
