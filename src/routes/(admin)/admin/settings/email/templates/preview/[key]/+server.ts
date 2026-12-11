import { error, isHttpError } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authedClient, requireUser } from '#lib/server/authz.ts';
import { readError } from '#lib/server/read-error.ts';
import { SAMPLE_VARS, previewTemplate } from '#lib/api/email-templates.ts';

/**
 * The policy the rendered mail is shown under. A mail carries its own style
 * element, which the console's policy refuses, so the preview is a document
 * of its own that allows inline styles and nothing else: no script, no
 * request for a stylesheet or font, and images only as the console's policy
 * allowed them. The sandbox directive holds even where the frame's own
 * attribute is missing, and form-action and base-uri are named because they
 * do not fall back to default-src. Only the console may frame it.
 */
const PREVIEW_POLICY =
	"default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'; sandbox; form-action 'none'; base-uri 'none'";

const PREVIEW_HEADERS = {
	'Content-Security-Policy': PREVIEW_POLICY,
	'X-Frame-Options': 'SAMEORIGIN',
	'Cache-Control': 'no-store',
};

/**
 * A template rendered with the sample values, as the mail it sends. The
 * templates page frames it in a sandboxed iframe, and nothing else may open
 * it: opened as a page, a template's markup would run under the console's
 * address. A request that does not say it loads a frame is refused, and so is
 * one that says nothing.
 */
export const GET: RequestHandler = async (event) => {
	if (event.request.headers.get('sec-fetch-dest') !== 'iframe') error(404, 'Not found');
	try {
		await requireUser(event);
		const { html } = await previewTemplate(authedClient(event), event.params.key, SAMPLE_VARS);
		return new Response(html, { headers: { ...PREVIEW_HEADERS, 'Content-Type': 'text/html; charset=utf-8' } });
	} catch (err) {
		// The failure is drawn inside the modal's frame, so it carries the
		// preview's own headers.
		try {
			readError(err, 'This template no longer exists.');
		} catch (failed) {
			if (!isHttpError(failed)) throw failed;
			return new Response(failed.body.message, {
				status: failed.status,
				headers: { ...PREVIEW_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
			});
		}
	}
};
