import type { Actions, PageServerLoad } from './$types';
import { error, fail } from '@sveltejs/kit';
import { ApiError } from '@lyeve-labs/client';
import { createContent } from '@lyeve-labs/client-rest';
import { authedClient, loadUser, requireUser } from '#lib/server/authz.ts';
import { actionFailure } from '#lib/server/action-error.ts';
import { fieldRefusalOf } from '#lib/server/content-validation.ts';
import { bodyString, errorCodeOf } from '#lib/api/limits.ts';
import { rolesInWords } from '#lib/roles.ts';
import { REQUEST_FIELDS, isRequestType, requestProblems, type RequestField, type RequestType, type RequestValues } from './request-types.ts';

/** The roles the content API admits to a write. */
const SENDERS = ['editor', 'admin', 'super_admin'];

const CHECK_FIELDS = 'Check the highlighted fields.';
const CHECK_VALUE = 'Check this value.';
const NOT_SENT = 'Could not send your request. Try again.';
const REFUSED = 'Your role cannot send this request. Ask an administrator.';
const NOT_SET_UP = 'This kind of request is not set up yet. Ask an administrator.';
// The write may have landed before the connection dropped, and the sender
// cannot read requests, so only somebody who can is able to check.
const UNCONFIRMED =
	'Could not confirm that your request was sent. Ask an administrator whether it arrived, or try again in a moment.';

/** What a request that was not sent answers with, the reader's input included. */
interface NotSent {
	error: string;
	type?: RequestType;
	values?: RequestValues;
	fields?: Record<string, string>;
}

const notSent = (status: number, answer: NotSent) => fail(status, answer);

export const load: PageServerLoad = async (event) => {
	const user = await loadUser(event);
	if (!user.roles.some((role) => SENDERS.includes(role))) {
		error(403, `Only ${rolesInWords(SENDERS)} can open this page.`);
	}
	return {};
};

/**
 * The engine's message for each field on the form it refused, or null when it
 * named none. A message opens with the field's own name, which the reader
 * never sees, so the label takes its place. A 400 with no API error code may
 * be any server's text, so its field gets the console's own sentence.
 */
function refusedFields(err: unknown, fields: RequestField[]): Record<string, string> | null {
	const named = { ...fieldRefusalOf(err, fields.map((f) => f.name))?.fieldErrors };
	const one = bodyString(err, 'field');
	if (err instanceof ApiError && err.status === 400 && one) named[one] ??= errorCodeOf(err) ? err.message : CHECK_VALUE;
	const shown = fields
		.filter((f) => named[f.name])
		.map((f) => {
			const message = named[f.name];
			return [f.name, message.startsWith(`${f.name} `) ? f.label + message.slice(f.name.length) : message];
		});
	return shown.length > 0 ? Object.fromEntries(shown) : null;
}

export const actions: Actions = {
	default: async (event) => {
		const user = await requireUser(event);
		const form = await event.request.formData();
		const type = form.get('request_type');
		if (!isRequestType(type)) return notSent(400, { error: 'Choose what you need.' });

		const fields = REQUEST_FIELDS[type];
		const values: RequestValues = Object.fromEntries(
			fields.map((f) => [f.name, String(form.get(f.name) ?? '').trim()]),
		);
		const kept = { type, values };

		const problems = requestProblems(type, values);
		if (Object.keys(problems).length > 0) return notSent(400, { ...kept, error: CHECK_FIELDS, fields: problems });

		// Only the type's own fields are read from the form. Who asked is the
		// signed-in account, whatever else the form carried.
		const entry = {
			...Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '')),
			requester_email: user.email,
			request_state: 'submitted',
		};
		try {
			await createContent(type, entry, authedClient(event));
		} catch (err) {
			const refused = refusedFields(err, fields);
			if (refused) return notSent(422, { ...kept, error: CHECK_FIELDS, fields: refused });
			if (!(err instanceof ApiError) || err.status >= 500) return notSent(503, { ...kept, error: UNCONFIRMED });
			if (err.status === 403) return notSent(403, { ...kept, error: REFUSED });
			if (err.status === 404) return notSent(404, { ...kept, error: NOT_SET_UP });
			const failure = actionFailure(err, NOT_SENT);
			return notSent(failure.status, { ...kept, error: failure.data.error });
		}
		return { sent: true };
	},
};
