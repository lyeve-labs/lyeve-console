/**
 * The release notes this console was built with, and which of them the
 * reader has already seen.
 *
 * The notes are a copy of the published changelog taken when the console is
 * released, imported at build time. The console never asks a server for them:
 * an engine often runs where nothing outside can be reached, and a console
 * that called home to say what shipped would leak that it exists.
 *
 * What the reader has seen is the newest entry they opened the panel on, kept
 * in this browser the way the console keeps its other view choices. Storage
 * can be absent, full or refused, and each of those reads as nothing seen
 * rather than as an error.
 */
import notes from './notes.json';

export type ReleaseProduct = 'engine' | 'console';
export type ReleaseItemKind = 'new' | 'improved' | 'fixed' | 'security';

export interface ReleaseItem {
	kind: ReleaseItemKind;
	text: string;
	/** A path on lyeve.com, such as `/docs/flows`. */
	docs?: string;
}

export interface Release {
	product: ReleaseProduct;
	version: string;
	/** `YYYY-MM-DD`. */
	date: string;
	summary: string;
	items: ReleaseItem[];
	upgrade?: string[];
}

/** Newest first, as the changelog lists them. */
export const RELEASES: Release[] = (notes as { releases: Release[] }).releases;

export const WHATS_NEW_KEY = 'lyeve-whats-new-seen';

const SITE = 'https://lyeve.com';

export const CHANGELOG_URL = `${SITE}/changelog`;

export const PRODUCT_LABEL: Record<ReleaseProduct, string> = {
	engine: 'Engine',
	console: 'Console',
};

export const KIND_LABEL: Record<ReleaseItemKind, string> = {
	new: 'New',
	improved: 'Improved',
	fixed: 'Fixed',
	security: 'Security',
};

/** The notes name a docs page by its path, and the console links to the site. */
export function docsUrl(path: string): string {
	return new URL(path, SITE).href;
}

export function releaseKey(release: Release): string {
	return `${release.product}@${release.version}`;
}

export function newestKey(releases: readonly Release[]): string | null {
	return releases.length > 0 ? releaseKey(releases[0]) : null;
}

/** Whether the newest release is one the reader has not opened the panel on. */
export function hasUnseen(releases: readonly Release[], seen: string | null): boolean {
	const newest = newestKey(releases);
	return newest !== null && newest !== seen;
}

export function readSeen(): string | null {
	try {
		return localStorage.getItem(WHATS_NEW_KEY);
	} catch {
		return null;
	}
}

export function writeSeen(key: string): void {
	try {
		localStorage.setItem(WHATS_NEW_KEY, key);
	} catch {
		// Private mode or a full quota. The dot clears for this visit only.
	}
}
