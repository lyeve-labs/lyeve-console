import { hasUnseen, newestKey, readSeen, writeSeen, type Release } from './notes.ts';

/**
 * Whether the release notes panel is open and whether this reader has seen
 * the newest release.
 *
 * One state for every control that opens the panel. A wide header carries
 * its own button, and a phone's header has no room for it, so there the
 * account menu opens the panel and the avatar carries the dot. Both have to
 * agree on the dot and clear it together.
 */
export class WhatsNewReader {
	open = $state(false);
	// Undefined until the browser has read storage, so the server draws no dot.
	#seen = $state<string | null | undefined>(undefined);
	readonly releases: Release[];

	/** Newest first. */
	constructor(releases: Release[]) {
		this.releases = releases;
	}

	get unseen(): boolean {
		return this.#seen !== undefined && hasUnseen(this.releases, this.#seen);
	}

	/** Reads what this browser has seen. Only the browser can, so call it on mount. */
	load(): void {
		this.#seen = readSeen();
	}

	/** Opens the panel and counts the newest release as seen. */
	show(): void {
		this.open = true;
		const newest = newestKey(this.releases);
		if (newest) {
			writeSeen(newest);
			this.#seen = newest;
		}
	}
}
