import { error } from '@sveltejs/kit';
import { ApiError } from '@lyeve-labs/client';
import type { RequestHandler } from './$types';
import { authedClient, requireUser } from '#lib/server/authz.ts';
import { SESSION_ENDED } from '#lib/session.ts';
import { SAMPLE_VARS, previewTemplate } from '#lib/api/email-templates.ts';

/**
 * The policy the rendered mail is shown under. A mail carries its own style
 * element, which the console's policy refuses, so the preview is a document
 * of its own that allows inline styles and nothing else: no script, no
 * request for a stylesheet or font, and images only as the console's policy
 * allowed them. Only the console may frame it.
 */
const PREVIEW_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'";

/**
 * A template rendered with the sample values, as the mail it sends. The
 * templates page frames it in a sandboxed iframe.
 */
export const GET: RequestHandler = async (event) => {
	await requireUser(event);
	let html: string;
	try {
		({ html } = await previewTemplate(authedClient(event), event.params.key, SAMPLE_VARS));
	} catch (err) {
		if (err instanceof ApiError && err.status === 401) error(401, SESSION_ENDED);
		if (err instanceof ApiError && err.status === 404) error(404, 'This template no longer exists.');
		error(502, 'Could not render the template. Try again.');
	}
	return new Response(html, {
		headers: {
			'Content-Type': 'text/html; charset=utf-8',
			'Content-Security-Policy': PREVIEW_POLICY,
			'X-Frame-Options': 'SAMEORIGIN',
			'Cache-Control': 'no-store',
		},
	});
};
