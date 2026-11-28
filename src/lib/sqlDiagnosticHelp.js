// Presentation-only guidance. Never rewrites SQL, parser diagnostics or execution results.
const HELP_BY_KIND = new Map([
    ['unclosed_string', "Close the text with a single quote ('). Write two single quotes ('') for a quote inside the text."],
    ['unclosed_quoted_identifier', 'Close the table or column name with its matching quote, backtick, or bracket.'],
    ['unclosed_dollar_quote', 'Close this text with the same dollar-quote delimiter that opened it, such as $body$.'],
    ['unclosed_block_comment', 'Finish the comment with */ so the SQL after it can be read.'],
    ['unmatched_opening_paren', "Add the missing closing parenthesis ')'. Check the highlighted statement first."],
    ['unmatched_closing_paren', "Check for an extra ')' or an earlier missing '('."],
    ['suspicious_paren_matching', "Check the parentheses around this definition. A missing ')' can make the next statement look like part of it."],
    ['relation_dropped_unknown_table', "Check the referenced table's name and whether its CREATE TABLE definition is included in the active SQL tabs."],
    ['relation_dropped_unknown_column', 'Check the column names in FOREIGN KEY and REFERENCES, including any columns renamed by ALTER TABLE.'],
    ['relation_dropped_non_unique_target', 'Point REFERENCES to a complete PRIMARY KEY or UNIQUE key. A partial unique index cannot identify every parent row.'],
    ['relation_dropped_column_count_mismatch', 'Use the same number of columns on both sides of the foreign key, in matching order.'],
    ['relation_dropped_missing_target_columns', 'Name the referenced key columns explicitly, or define a PRIMARY KEY on the referenced table.'],
    ['relation_dropped_composite_group_partial', 'Check every column pair in this multi-column foreign key. Its connector can be drawn when all pairs are valid.'],
]);

const MESSAGE_HELP = [
    [/^(?:SQL syntax error: )?Unclosed single-quoted string/i, HELP_BY_KIND.get('unclosed_string')],
    [/^(?:SQL syntax error: )?Unclosed (?:quoted identifier|dollar-quoted string|block comment)/i, 'Finish the unfinished quote or comment using the same delimiter that opened it.'],
    [/^Unclosed parenthesis in table/i, "Close the unfinished table or expression with ')'. Readable definitions are still kept in the diagram."],
    [/^Unexpected (?:double comma|comma|trailing comma)/i, "Use one comma between column or constraint definitions, with no comma directly before ')'."],
    [/^Column .+ missing data type$/i, 'Consider adding a type, such as id INTEGER or title TEXT. SQLite also allows columns without a declared type.'],
    [/^(?:PRIMARY KEY|UNIQUE|FOREIGN KEY) constraint (?:missing|has empty) column list/i, 'List the key columns inside parentheses, for example PRIMARY KEY (id).'],
    [/^(?:ALTER TABLE ADD )?FOREIGN KEY.*missing (?:REFERENCES|referenced table)/i, 'Complete the foreign key with REFERENCES table_name (key_column).'],
    [/^Expected '\(' after table name/i, 'Start the column list with an opening parenthesis after the table name.'],
    [/^Unknown table or alias /i, 'Check FROM and JOIN. When a table has an alias, use that alias to qualify its columns, for example u.id.'],
    [/^Column .+ is ambiguous\./i, 'More than one source has this column. Add its table alias, for example users.id or u.id.'],
    [/^Unknown column |^Constraint references undefined column |: unknown column\(s\):/i, 'Check the column spelling against its table, or add the missing column definition.'],
    [/^Table .+ does not exist\.|: table does not exist$/i, 'Include the table definition in an active SQL tab, then check the name used by this statement.'],
    [/^IN subquery must return exactly one column/i, 'Select just the column you want to compare in the IN subquery.'],
    [/: NOT NULL column .+ got NULL$/i, 'Provide a value for the required column, or use its declared default when one is available.'],
    [/: duplicate (?:composite )?(?:PRIMARY KEY|UNIQUE)/i, 'Choose a different key value. For a multi-column key, the combination of values must be unique.'],
    [/: cannot store .+ value in .+ column /i, "Use a value that matches this column's declared type. The rejected statement has not been partially applied."],
    [/: CHECK.* constraint failed|: violates CHECK /i, 'Review the CHECK condition and adjust the row values so it is true or NULL.'],
    [/: value .+ is not valid for (?:ENUM|SET)\b/i, 'Use the values declared by this ENUM or SET column.'],
];

/** Return one specific next step, or null when the diagnostic is not recognized. */
export function getSqlDiagnosticHelp(diagnostic) {
    if (!diagnostic || typeof diagnostic !== 'object' && typeof diagnostic !== 'string') return null;
    if (diagnostic.type === 'success' || diagnostic.type === 'info') return null;
    const message = typeof diagnostic === 'string' ? diagnostic : diagnostic.message;
    if (typeof message !== 'string') return null;
    if (HELP_BY_KIND.has(diagnostic.kind)) return HELP_BY_KIND.get(diagnostic.kind);
    for (const [pattern, help] of MESSAGE_HELP) if (pattern.test(message)) return help;
    return null;
}
