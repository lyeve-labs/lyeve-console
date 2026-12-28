/**
 * The four requests an employee can send, and the fields each one asks for.
 *
 * The names are the content types and fields of the engine's requests
 * preset. Who asked and the state are fields of every type too. The server
 * action sets both, so neither is listed here.
 */

interface FieldBase {
	name: string;
	label: string;
	required?: boolean;
	hint?: string;
}

export type RequestField = FieldBase &
	(
		| { kind: 'date' | 'long' | 'money' | 'link' }
		| { kind: 'text'; start?: string }
		| { kind: 'choice'; options: { value: string; label: string }[] }
	);

export const REQUEST_TYPES = [
	{ value: 'time_off_request', label: 'Time off' },
	{ value: 'expense_request', label: 'Expense' },
	{ value: 'equipment_request', label: 'Equipment' },
	{ value: 'access_request', label: 'Access' },
] as const;

export type RequestType = (typeof REQUEST_TYPES)[number]['value'];

export const REQUEST_FIELDS: Record<RequestType, RequestField[]> = {
	time_off_request: [
		{ name: 'starts_on', label: 'Starts on', kind: 'date', required: true },
		{ name: 'ends_on', label: 'Ends on', kind: 'date', required: true },
		{
			name: 'kind',
			label: 'Kind of time off',
			kind: 'choice',
			options: [
				{ value: 'vacation', label: 'Vacation' },
				{ value: 'sick', label: 'Sick' },
				{ value: 'personal', label: 'Personal' },
				{ value: 'other', label: 'Other' },
			],
		},
		{ name: 'note', label: 'Note', kind: 'long' },
	],
	expense_request: [
		{ name: 'amount', label: 'Amount', kind: 'money', required: true },
		{ name: 'currency', label: 'Currency', kind: 'text', start: 'USD' },
		{ name: 'spent_on', label: 'Spent on', kind: 'date' },
		{ name: 'receipt_url', label: 'Receipt link', kind: 'link' },
		{ name: 'description', label: 'What it was for', kind: 'long', required: true },
	],
	equipment_request: [
		{ name: 'item', label: 'Item', kind: 'text', required: true },
		{ name: 'needed_by', label: 'Needed by', kind: 'date' },
		{ name: 'estimated_cost', label: 'Estimated cost', kind: 'money' },
		{ name: 'reason', label: 'Reason', kind: 'long' },
	],
	access_request: [
		{ name: 'system', label: 'System', kind: 'text', required: true, hint: 'The app or service you need to use.' },
		{ name: 'until', label: 'Needed until', kind: 'date', hint: 'Leave it empty if you need access with no end date.' },
		{
			name: 'access_level',
			label: 'Access level',
			kind: 'choice',
			options: [
				{ value: 'read', label: 'Read' },
				{ value: 'write', label: 'Write' },
				{ value: 'admin', label: 'Admin' },
			],
		},
		{ name: 'reason', label: 'Reason', kind: 'long', required: true },
	],
};

/** What each field of a form holds, as text, by field name. */
export type RequestValues = Record<string, string>;

export function isRequestType(value: unknown): value is RequestType {
	return REQUEST_TYPES.some((t) => t.value === value);
}

/** An untouched form of one type. A choice starts on the option it posts. */
export function startingValues(type: RequestType): RequestValues {
	return Object.fromEntries(
		REQUEST_FIELDS[type].map((f) => [
			f.name,
			f.kind === 'choice' ? f.options[0].value : f.kind === 'text' ? (f.start ?? '') : '',
		]),
	);
}

/** Whether the text is a day that exists, as YYYY-MM-DD. */
function isDay(text: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
	const day = new Date(`${text}T00:00:00Z`);
	return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text);
}

function isLink(text: string): boolean {
	return /^https?:\/\//i.test(text) && URL.canParse(text);
}

function problemOf(field: RequestField, value: string): string {
	if (!value) {
		if (!field.required) return '';
		return field.kind === 'date' ? 'Choose a date.' : 'Fill in this field.';
	}
	switch (field.kind) {
		case 'date':
			return isDay(value) ? '' : 'Choose a date.';
		// The engine keeps 12 digits before the point and 2 after it.
		case 'money':
			return /^\d{1,12}(\.\d{1,2})?$/.test(value) ? '' : 'Enter an amount such as 12.50.';
		case 'link':
			return isLink(value) ? '' : 'Enter a full link, such as https://example.com/receipt.pdf.';
		case 'choice':
			return field.options.some((o) => o.value === value) ? '' : 'Choose one of the options.';
		default:
			return '';
	}
}

/** What is wrong with each field of a form, by field name. Empty when nothing is. */
export function requestProblems(type: RequestType, values: RequestValues): Record<string, string> {
	const problems: Record<string, string> = {};
	for (const field of REQUEST_FIELDS[type]) {
		const problem = problemOf(field, values[field.name] ?? '');
		if (problem) problems[field.name] = problem;
	}
	if (type === 'time_off_request' && !problems.starts_on && !problems.ends_on && values.ends_on < values.starts_on) {
		problems.ends_on = 'Choose a day on or after the start.';
	}
	return problems;
}
