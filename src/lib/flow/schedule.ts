/**
 * A schedule trigger's cron expression in plain words, and when it runs next.
 *
 * The expression is read the way the flow plugin reads it: five fields
 * (minute, hour, day of month, month, day of week) with an optional leading
 * seconds field, or a descriptor such as @daily or @every 5m. Names of months
 * and weekdays, ranges, steps and lists are accepted. When both day fields
 * are set, a day matching either one runs, and when one of them is `*` both
 * must match, as the engine does. Nothing here touches the network.
 */

interface Field {
	values: number[];
	/** Written as `*` or `?`, which decides how the two day fields combine. */
	star: boolean;
}

interface Spec {
	second: Field;
	minute: Field;
	hour: Field;
	dom: Field;
	month: Field;
	dow: Field;
}

type Parsed = { kind: 'spec'; spec: Spec } | { kind: 'every'; duration: string };

const BOUNDS = {
	second: [0, 59],
	minute: [0, 59],
	hour: [0, 23],
	dom: [1, 31],
	month: [1, 12],
	dow: [0, 6],
} as const;

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const MONTH_KEYS: Record<string, number> = Object.fromEntries(MONTH_NAMES.map((m, i) => [m.slice(0, 3).toLowerCase(), i + 1]));
const DAY_KEYS: Record<string, number> = Object.fromEntries(DAY_NAMES.map((d, i) => [d.slice(0, 3).toLowerCase(), i]));

const DESCRIPTORS: Record<string, string> = {
	'@yearly': '0 0 0 1 1 *',
	'@annually': '0 0 0 1 1 *',
	'@monthly': '0 0 0 1 * *',
	'@weekly': '0 0 0 * * 0',
	'@daily': '0 0 0 * * *',
	'@midnight': '0 0 0 * * *',
	'@hourly': '0 0 * * * *',
};

function parseValue(token: string, names?: Record<string, number>): number | null {
	if (/^\d+$/.test(token)) return Number(token);
	const named = names?.[token.toLowerCase()];
	return named === undefined ? null : named;
}

function parseField(text: string, [min, max]: readonly [number, number], names?: Record<string, number>): Field | null {
	const values = new Set<number>();
	let star = false;
	for (const part of text.split(',')) {
		const pieces = part.split('/');
		if (pieces.length > 2) return null;
		const [range, stepText] = pieces;
		const step = stepText === undefined ? 1 : /^\d+$/.test(stepText) ? Number(stepText) : 0;
		if (step < 1) return null;
		let lo: number | null;
		let hi: number | null;
		if (range === '*' || range === '?') {
			lo = min;
			hi = max;
			if (step === 1) star = true;
		} else if (range.includes('-')) {
			const [a, b, ...rest] = range.split('-');
			if (rest.length > 0) return null;
			lo = parseValue(a, names);
			hi = parseValue(b, names);
		} else {
			lo = parseValue(range, names);
			// "N/step" runs from N to the top of the range.
			hi = stepText === undefined ? lo : max;
		}
		if (lo === null || hi === null || lo < min || hi > max || lo > hi) return null;
		for (let v = lo; v <= hi; v += step) values.add(v);
	}
	return { values: [...values].sort((a, b) => a - b), star };
}

function parse(expr: string): Parsed | null {
	const text = expr.trim();
	if (!text || text.includes('{{')) return null;
	if (text.startsWith('@every ')) {
		const duration = text.slice('@every '.length).trim();
		return /^(\d+h)?(\d+m)?(\d+s)?$/.test(duration) && duration !== '' ? { kind: 'every', duration } : null;
	}
	// The engine matches a descriptor in lower case only, so @DAILY is refused.
	const fields = (DESCRIPTORS[text] ?? text).split(/\s+/);
	if (fields.length !== 5 && fields.length !== 6) return null;
	const [sec, min, hour, dom, month, dow] = fields.length === 6 ? fields : ['0', ...fields];
	const spec = {
		second: parseField(sec, BOUNDS.second),
		minute: parseField(min, BOUNDS.minute),
		hour: parseField(hour, BOUNDS.hour),
		dom: parseField(dom, BOUNDS.dom),
		month: parseField(month, BOUNDS.month, MONTH_KEYS),
		dow: parseField(dow, BOUNDS.dow, DAY_KEYS),
	};
	if (Object.values(spec).some((f) => f === null)) return null;
	return { kind: 'spec', spec: spec as Spec };
}

function isAll(f: Field, [min, max]: readonly [number, number]): boolean {
	return f.values.length === max - min + 1;
}

/** The step of a field written as every nth value from the bottom of its range, or 0. */
function stepOf(f: Field, [min, max]: readonly [number, number]): number {
	if (f.values.length < 2 || f.values[0] !== min) return 0;
	const n = f.values[1] - f.values[0];
	const evenly = f.values.every((v, i) => v === min + i * n);
	return n > 1 && evenly && f.values[f.values.length - 1] + n > max ? n : 0;
}

/** Whether the values run without a gap, such as Monday to Friday. */
function isRun(values: number[]): boolean {
	return values.length >= 3 && values.every((v, i) => i === 0 || v === values[i - 1] + 1);
}

function listOf(words: string[]): string {
	return words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

function everyDuration(duration: string): string {
	const single = /^(\d+)([hms])$/.exec(duration);
	if (!single) return `Every ${duration}`;
	const n = Number(single[1]);
	const unit = { h: 'hour', m: 'minute', s: 'second' }[single[2] as 'h' | 'm' | 's'];
	return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
}

/**
 * The schedule as one sentence, such as "Every day at 02:00" or "At 09:00,
 * Monday to Friday". Null for an expression the engine would refuse, and
 * for a shape that does not fit in one plain sentence.
 */
export function describeSchedule(expr: string): string | null {
	const parsed = parse(expr);
	if (!parsed) return null;
	if (parsed.kind === 'every') return everyDuration(parsed.duration);
	const { second, minute, hour, dom, month, dow } = parsed.spec;
	if (second.values.length !== 1 || second.values[0] !== 0) return null;

	const days = dayPhrase(dom, dow);
	if (days === null) return null;
	const months = isAll(month, BOUNDS.month)
		? ''
		: isRun(month.values)
			? `, from ${MONTH_NAMES[month.values[0] - 1]} to ${MONTH_NAMES[month.values[month.values.length - 1] - 1]}`
			: `, in ${listOf(month.values.map((m) => MONTH_NAMES[m - 1]))}`;

	const allMinutes = isAll(minute, BOUNDS.minute);
	const allHours = isAll(hour, BOUNDS.hour);
	const minuteStep = stepOf(minute, BOUNDS.minute);
	const hourStep = stepOf(hour, BOUNDS.hour);
	const oneMinute = minute.values.length === 1 ? minute.values[0] : null;

	let recurring: string | null = null;
	if (allMinutes && allHours) recurring = 'every minute';
	else if (minuteStep && allHours) recurring = `every ${minuteStep} minutes`;
	else if (oneMinute !== null && allHours) recurring = oneMinute === 0 ? 'every hour, on the hour' : `every hour at minute ${oneMinute}`;
	else if (oneMinute !== null && hourStep) recurring = `every ${hourStep} hours, ${oneMinute === 0 ? 'on the hour' : `at minute ${oneMinute}`}`;

	let sentence: string;
	if (recurring !== null) {
		sentence = `${recurring}${days.text ? `${days.joined}${days.text}` : ''}${months}`;
	} else {
		if (allMinutes || allHours || minute.values.length * hour.values.length > 4) return null;
		const times = hour.values.flatMap((h) => minute.values.map((m) => `${pad(h)}:${pad(m)}`));
		sentence = days.text ? `at ${listOf(times)}${days.joined}${days.text}${months}` : `every day at ${listOf(times)}${months}`;
	}
	return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

/**
 * The days a schedule runs on, joined to the time before it. As in nextRun,
 * when either day field is written `*` a day must match both, and otherwise a
 * day matching either one runs, so `0 9 1 * 0-6` runs every day. Null when
 * the two fields restrict the days in a way one phrase cannot say.
 */
function dayPhrase(dom: Field, dow: Field): { text: string; joined: string } | null {
	const allDom = isAll(dom, BOUNDS.dom);
	const allDow = isAll(dow, BOUNDS.dow);
	const everyDay = { text: '', joined: '' };
	if (!dom.star && !dow.star) {
		// Either field matching is enough, so one that matches every day wins.
		if (allDom || allDow) return everyDay;
		return null;
	}
	if (allDom && allDow) return everyDay;
	if (!allDom && !allDow) return null;
	if (!allDow) {
		if (isRun(dow.values)) return { text: `${DAY_NAMES[dow.values[0]]} to ${DAY_NAMES[dow.values[dow.values.length - 1]]}`, joined: ', ' };
		return { text: listOf(dow.values.map((d) => DAY_NAMES[d])), joined: ' on ' };
	}
	if (dom.values.length > 4) return null;
	const word = dom.values.length === 1 ? 'day' : 'days';
	return { text: `${word} ${listOf(dom.values.map(String))} of the month`, joined: ' on ' };
}

/** A formatter that reads an instant as the wall clock in a timezone, or null for a zone this browser does not know. */
function wallClock(timeZone: string): Intl.DateTimeFormat | null {
	try {
		return new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
			second: 'numeric',
		});
	} catch {
		return null;
	}
}

/** The wall clock at an instant, written as if it were UTC, in milliseconds. */
function wallOf(fmt: Intl.DateTimeFormat, ms: number): number {
	const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
	return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

const DAY = 86_400_000;

/**
 * Every instant that reads as this wall clock time in the formatter's zone,
 * earliest first. A time the clocks skip in spring has none, and a time they
 * repeat in autumn has two. The candidates come from the offsets a day before
 * and a day after, which straddle any one change of the clocks.
 */
function instantsOf(fmt: Intl.DateTimeFormat, wall: number): number[] {
	const found = new Set<number>();
	for (const probe of [wall - DAY, wall + DAY]) {
		const at = wall - (wallOf(fmt, probe) - probe);
		if (wallOf(fmt, at) === wall) found.add(at);
	}
	return [...found].sort((a, b) => a - b);
}

/** The longest gap between two runs: a 29 February comes within eight years. */
const SEARCH_DAYS = 366 * 8;

/**
 * When the schedule runs next after `from`, read in the trigger's timezone
 * (UTC when empty). Null for an interval, whose start the editor does not
 * know, for an unknown timezone, and for an expression with no next run.
 */
export function nextRun(expr: string, timezone: string, from: Date): Date | null {
	const parsed = parse(expr);
	if (!parsed || parsed.kind !== 'spec') return null;
	const fmt = wallClock(timezone || 'UTC');
	if (!fmt) return null;
	const { second, minute, hour, dom, month, dow } = parsed.spec;
	const after = from.getTime();
	const start = Math.floor(wallOf(fmt, after) / 1000) * 1000 + 1000;
	const firstDay = Math.floor(start / DAY) * DAY;
	const months = new Set(month.values);
	const doms = new Set(dom.values);
	const dows = new Set(dow.values);
	for (let i = 0; i < SEARCH_DAYS; i++) {
		const day = firstDay + i * DAY;
		const date = new Date(day);
		if (!months.has(date.getUTCMonth() + 1)) continue;
		const domMatch = doms.has(date.getUTCDate());
		const dowMatch = dows.has(date.getUTCDay());
		if (dom.star || dow.star ? !(domMatch && dowMatch) : !(domMatch || dowMatch)) continue;
		for (const h of hour.values) {
			for (const m of minute.values) {
				for (const s of second.values) {
					const wall = day + h * 3_600_000 + m * 60_000 + s * 1000;
					// The clocks repeat an hour in autumn, and the engine runs its
					// times at both instants, so a time up to an hour behind the
					// wall clock may still come. One the clocks skip has no
					// instant, and the engine skips that day.
					if (wall < start - 3_600_000) continue;
					const at = instantsOf(fmt, wall).find((t) => t > after);
					if (at !== undefined) return new Date(at);
				}
			}
		}
	}
	return null;
}

/** A next run as the reader reads it, in the trigger's timezone: "Mon, Dec 14, 2026, 02:00 UTC". */
export function formatNextRun(at: Date, timezone: string): string {
	const fmt = new Intl.DateTimeFormat('en-US', {
		timeZone: timezone || 'UTC',
		hourCycle: 'h23',
		weekday: 'short',
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		timeZoneName: 'short',
	});
	const p = Object.fromEntries(fmt.formatToParts(at).map((x) => [x.type, x.value]));
	return `${p.weekday}, ${p.month} ${p.day}, ${p.year}, ${p.hour}:${p.minute} ${p.timeZoneName}`;
}
