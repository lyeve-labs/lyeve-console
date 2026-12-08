import { refreshAll } from '$app/navigation';
import { SESSION_ENDED } from '#lib/session.ts';

/** What the reader is told when the export cannot reach the console at all. */
export const EXPORT_OFFLINE = "You're offline. Export again once you reconnect.";

/**
 * Saves a file from one of the console's download routes, or returns the
 * sentence to show when it fails.
 *
 * A link with `download` hands a failed answer to the browser's download
 * list, so the page never says why. Fetching first keeps the reader on the
 * page with the route's own sentence. A 401 reruns the loads, which send an
 * ended session to sign in, and the sentence covers a reader who stays.
 */
export async function saveDownload(href: string, failed: string): Promise<string | null> {
	let file: Blob;
	let res: Response;
	try {
		res = await fetch(href, { headers: { accept: 'application/json' } });
		if (res.status === 401) {
			await refreshAll().catch(() => undefined);
			return SESSION_ENDED;
		}
		// A redirect followed to a page, such as setup or a sign-in proxy, is not the file.
		if (!res.ok || res.redirected) return (await routeSentence(res)) ?? failed;
		file = await res.blob();
	} catch {
		return navigator.onLine === false ? EXPORT_OFFLINE : failed;
	}
	save(file, /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? '');
	return null;
}

/**
 * The sentence a download route wrote into its refusal. Only a 4xx carries
 * one: a 5xx may be the framework's words or a gateway's, and a proxy answers
 * with a page of its own, so none of them reaches the reader.
 */
async function routeSentence(res: Response): Promise<string | null> {
	if (res.status < 400 || res.status >= 500 || !res.headers.get('content-type')?.includes('application/json')) return null;
	try {
		const message = ((await res.json()) as { message?: unknown } | null)?.message;
		return typeof message === 'string' && message ? message : null;
	} catch {
		return null;
	}
}

function save(file: Blob, name: string) {
	const url = URL.createObjectURL(file);
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	document.body.append(a);
	a.click();
	a.remove();
	// A browser may read the address after the click returns, so it is released later.
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
