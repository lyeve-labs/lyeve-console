/**
 * A relation picker's search as the reader types.
 *
 * A component never calls the API, and this is one of the documented
 * exceptions: the picker sits inside the entry form, where a search on every
 * keystroke cannot re-run the editor's load. It reads the console's own
 * search route, which holds the session and signs the engine call, so the
 * browser never holds a token. The route answers a GET, which needs no CSRF
 * token. A failure is a state, never the route's text.
 */
import { entryLabel } from '#lib/utils/entry-identity.ts';

/** How long the typing pauses before the picker searches, in milliseconds. */
export const SEARCH_DELAY = 250;

const SEARCH_URL = '/admin/content/relation-search';

export type Match = { value: string; label: string };

interface Deps {
	fetch?: typeof fetch;
	delay?: number;
}

/** The matches in a route answer, or null when it holds none in the expected shape. */
function readMatches(answer: unknown): Match[] | null {
	const items = (answer as { items?: unknown } | null)?.items;
	if (!Array.isArray(items)) return null;
	return items
		.filter((item): item is { id: string; title?: unknown } => typeof item?.id === 'string')
		.map((item) => ({
			value: item.id,
			label: entryLabel({ id: item.id, data: { title: typeof item.title === 'string' ? item.title : '' } }),
		}));
}

export class RelationSearch {
	/** The matches of the last query, or null while the picker shows its first page. */
	results = $state<Match[] | null>(null);
	loading = $state(false);
	/** The last search failed, so the picker shows its first page and says so. */
	failed = $state(false);
	/** The label of every match seen, by id, so a chosen match keeps its title once the query is put away. */
	labels = $state<Record<string, string>>({});

	readonly #type: () => string;
	readonly #fetch: typeof fetch;
	readonly #delay: number;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#abort: AbortController | null = null;
	/** Counts the queries, so an answer to one that a newer query replaced is dropped. */
	#latest = 0;

	constructor(type: () => string, deps: Deps = {}) {
		this.#type = type;
		this.#fetch = deps.fetch ?? ((input, init) => fetch(input, init));
		this.#delay = deps.delay ?? SEARCH_DELAY;
	}

	/** Takes the text in the field. An empty one goes back to the first page at once. */
	query(text: string): void {
		this.#cancel();
		const ticket = this.#latest;
		const q = text.trim();
		if (q === '') {
			this.results = null;
			this.loading = false;
			this.failed = false;
			return;
		}
		// Marked running from the keystroke, so the last answer's rows cannot be
		// chosen while the typing pauses.
		this.loading = true;
		this.#timer = setTimeout(() => void this.#run(ticket, q), this.#delay);
	}

	/** Drops the waiting search and the one in flight. */
	stop(): void {
		this.#cancel();
		this.loading = false;
	}

	#cancel(): void {
		clearTimeout(this.#timer);
		this.#abort?.abort();
		this.#abort = null;
		this.#latest++;
	}

	async #run(ticket: number, q: string): Promise<void> {
		const abort = new AbortController();
		this.#abort = abort;
		let matches: Match[] | null = null;
		try {
			const res = await this.#fetch(`${SEARCH_URL}?${new URLSearchParams({ type: this.#type(), q })}`, {
				headers: { Accept: 'application/json' },
				signal: abort.signal,
			});
			if (res.ok) matches = readMatches(await res.json().catch(() => null));
		} catch {
			matches = null;
		}
		if (ticket !== this.#latest) return;
		this.#abort = null;
		this.loading = false;
		this.failed = matches === null;
		this.results = matches;
		if (matches) this.labels = { ...this.labels, ...Object.fromEntries(matches.map((m) => [m.value, m.label])) };
	}
}
