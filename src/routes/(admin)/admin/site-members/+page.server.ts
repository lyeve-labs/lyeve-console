import type { Actions, PageServerLoad } from './$types';
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { ApiError, type HttpClient } from '@lyeve-labs/client';
import { getSchemas } from '@lyeve-labs/client-rest';
import { BUILDER_URL, SITE_NOT_FOUND, listSites, showable } from '#lib/api/connected-editors.ts';
import { forbiddenText, isOutage, section, type Section } from '#lib/api/gate.ts';
import { bodyString, errorCodeOf } from '#lib/api/limits.ts';
import { pageNumber, pageOffset, pastEndOffset } from '#lib/api/list.ts';
import { allOrganizations, organizationsOf } from '#lib/api/organizations.ts';
import {
	getMemberTypes,
	getSignUp,
	listInvitations,
	listSiteMembers,
	revokeInvitation,
	saveMemberTypes,
	saveSignUp,
	sendInvitation,
	setMemberDisabled,
} from '#lib/api/site-members.ts';
import { refusalOf } from '#lib/api/refusal.ts';
import { couldNotLoad } from '#lib/outage.ts';
import { actionError, actionFailure, tagged } from '#lib/server/action-error.ts';
import { asked } from '#lib/server/asked.ts';
import { authedClient, loadUser, requireRole } from '#lib/server/authz.ts';
import { minutesPhrase, retryAfterMinutes } from '#lib/sign-in-refusal.ts';
import { DISABLE, MEMBERS_ABSENT, REVOKE, SIGN_UP } from './words';

/** The roles the engine lets read and change a site's members. */
const ADMINS = ['admin', 'super_admin'];

/** The rows of each list on one page. */
const PER_PAGE = 50;

const SITE_GONE = 'This site no longer exists.';

/** The page of one of the two lists that the address asks for. */
function askedPage(url: URL, list: string): number {
	const page = Number(url.searchParams.get(list));
	return Number.isInteger(page) && page > 0 && page < 1e6 ? page : 1;
}

/** One page of a list, or a redirect to its last page when the address asks for one past it. */
async function pageOf<T>(url: URL, list: string, read: (limit: number, offset: number) => Promise<{ rows: T[]; total: number }>, things: string) {
	const offset = pageOffset(askedPage(url, list), PER_PAGE);
	const found = await section(read(PER_PAGE, offset), couldNotLoad(things));
	const back = found.ok ? pastEndOffset(found.value.rows.length, PER_PAGE, offset, found.value.total) : null;
	if (back !== null) {
		const query = new URLSearchParams(url.searchParams);
		query.set(list, String(pageNumber(back, PER_PAGE)));
		redirect(307, `${url.pathname}?${query}`);
	}
	return { list: found, page: pageNumber(offset, PER_PAGE) };
}

/** The content types a site can open. An entry of one with no owner belongs to nobody. */
async function openableTypes(client: HttpClient) {
	const types = (await getSchemas(client)).filter((t) => showable([t.name]).length > 0);
	return types
		.map((t) => ({ name: t.name, label: t.display_name || t.name, owned: (t as { with_owner?: boolean }).with_owner === true }))
		.sort((a, b) => a.label.localeCompare(b.label));
}

export const load: PageServerLoad = async (event) => {
	const { url } = event;
	const user = await loadUser(event);
	if (!ADMINS.some((role) => user.roles.includes(role))) error(403, forbiddenText('this page', ADMINS));
	const client = authedClient(event);

	const sites = await section(listSites(client), couldNotLoad('your sites'));
	const wanted = url.searchParams.get('site');
	const site = sites.ok ? (wanted ? sites.value.find((s) => s.id === wanted) : sites.value[0]) : undefined;
	if (!site) {
		if (sites.ok && wanted) error(404, SITE_GONE);
		return { sites, open: null };
	}

	const [members, invitations, signUp, types, openable, organizations] = await Promise.all([
		pageOf(url, 'members', (limit, offset) => listSiteMembers(client, site.id, limit, offset), "this site's members"),
		pageOf(url, 'invitations', (limit, offset) => listInvitations(client, site.id, limit, offset), "this site's invitations"),
		section(getSignUp(client, site.id), couldNotLoad('the sign-up setting')),
		section(getMemberTypes(client, site.id), couldNotLoad("this site's content types")),
		section(openableTypes(client), couldNotLoad('the content types')),
		section(allOrganizations(client), couldNotLoad('the organizations')),
	]);

	// The list of members names no organization, and finding each one can take
	// many reads, so the page does not wait for it.
	const names = organizations.ok ? new Map(organizations.value.map((o) => [o.id, o.name])) : new Map<string, string>();
	const rows = members.list.ok ? members.list.value.rows : [];
	const memberOrganizations: Promise<Section<{ of: Record<string, string>; complete: boolean }>> | null =
		organizations.ok && organizations.value.length > 0 && rows.length > 0
			? section(organizationsOf(client, organizations.value, rows.map((m) => m.id)), couldNotLoad('the organizations'))
			: null;

	const now = Date.now();
	return {
		sites,
		open: {
			site,
			perPage: PER_PAGE,
			members,
			memberOrganizations,
			invitations: {
				page: invitations.page,
				list: invitations.list.ok
					? {
							...invitations.list,
							value: {
								total: invitations.list.value.total,
								rows: invitations.list.value.rows.map((i) => ({
									...i,
									// The engine names no address for an account of another tenant, and a super admin's can be one.
									invited_by_address: i.invited_by_address || (i.invited_by === user.id ? user.email : ''),
									expired: Date.parse(i.expires_at) <= now,
									organization: i.organization_id ? (names.get(i.organization_id) ?? null) : null,
								})),
							},
						}
					: invitations.list,
			},
			signUp,
			types,
			openable,
			// An engine without organizations has none to offer. A failed read says so.
			organizations: organizations.ok ? organizations.value.map(({ id, name }) => ({ id, name })) : [],
			organizationsFailed: !organizations.ok && organizations.gate.state !== 'absent',
		},
	};
};

/** What a form of this page posts, once the engine's roles for it are met. */
async function posted(event: RequestEvent) {
	await requireRole(event, ADMINS);
	const form = await event.request.formData();
	const field = (name: string) => String(form.get(name) ?? '').trim();
	return { client: authedClient(event), form, field, site: field('site') };
}

/** What each 404 of the member routes says, by its code. Any other 404 is an engine without the route. */
const GONE: Readonly<Record<string, string>> = {
	[SITE_NOT_FOUND]: SITE_GONE,
	member_not_found: 'This person is no longer a member of this site.',
	invitation_not_found: 'This invitation no longer exists.',
};

/**
 * The failure of a write. An outage can come after the change landed, so
 * `check` says how to find out and claims nothing.
 */
function refused(action: string, err: unknown, failed: string, check: string) {
	if (err instanceof ApiError && err.status === 404) return fail(404, { action, error: GONE[errorCodeOf(err)] ?? MEMBERS_ABSENT });
	if (isOutage(err)) return fail(503, { action, error: check });
	return tagged(action, actionFailure(err, failed));
}

const INVITE_FAILED = 'Could not send the invitation. Try again.';
const RESEND_FAILED = 'Could not send the invitation again, and its earlier link no longer works. Invite the person again.';
const ORGANIZATION_LOST =
	"This invitation's organization was deleted or is not included in your license. Revoke the invitation, then invite the person again.";

/** The codes of a refusal that is about the address the person typed. */
const ADDRESS_REFUSED = ['address_taken', 'already_member'];

/** Mails an invitation. `action` says which form asked, a new one from the drawer or a row's "Send again". */
const mails = (action: 'invite' | 'resend') => async (event: RequestEvent) => {
	// The client's error keeps only the body, and a refusal for too many
	// invitations states its wait in a header.
	let wait: string | null = null;
	const listening: typeof event.fetch = async (input, init) => {
		const res = await event.fetch(input, init);
		wait = res.headers.get('retry-after');
		return res;
	};
	const { client, field, site } = await posted({ ...event, fetch: listening });
	const address = field('address');
	const marked = (status: number, fields: Record<string, string>) => fail(status, { action, error: 'Check the highlighted fields.', fields });
	if (!address) return marked(400, { address: 'Enter an email address.' });
	try {
		await sendInvitation(client, site, address, field('organization'));
	} catch (err) {
		if (action === 'invite') {
			const at = ADDRESS_REFUSED.includes(errorCodeOf(err)) ? 'address' : bodyString(err, 'field');
			const said = actionError(err, INVITE_FAILED);
			if (at === 'address') return marked(422, { address: said });
			if (at === 'organization_id') return marked(422, { organization: said });
		} else if (bodyString(err, 'field') === 'organization_id' || (field('organization') && refusalOf(err)?.kind === 'feature')) {
			return fail(422, { action, error: ORGANIZATION_LOST });
		}
		const minutes = errorCodeOf(err) === 'rate_limited' ? retryAfterMinutes(wait) : null;
		if (minutes !== null) return fail(429, { action, error: `Too many invitations were sent. Try again in ${minutesPhrase(minutes)}.` });
		// The engine ended the link it could not mail, and the earlier one before it.
		if (errorCodeOf(err) === 'mail_failed') return fail(503, { action, error: action === 'invite' ? INVITE_FAILED : RESEND_FAILED });
		const failure = refused(action, err, INVITE_FAILED, 'Could not confirm the invitation was sent. Check whether it is in the list, then try again.');
		// Inviting itself needs no license, so the drawer says which choice the refusal is about.
		if (action === 'invite' && field('organization') && refusalOf(err)?.kind === 'feature') {
			return fail(402, { ...failure.data, fields: { organization: 'Choose No organization to invite this person without one.' } });
		}
		// The address is set in the builder, so the page links to where.
		if (errorCodeOf(err) === 'site_address_missing') return fail(409, { ...failure.data, siteSettings: `${BUILDER_URL}/sites/${encodeURIComponent(site)}/settings` });
		return failure;
	}
};

async function changeState(event: RequestEvent, action: 'disable' | 'enable') {
	const { client, field, site } = await posted(event);
	try {
		await setMemberDisabled(client, site, field('member'), action === 'disable');
	} catch (err) {
		return refused(
			action,
			err,
			`Could not ${action} the member. Try again.`,
			`Could not confirm the member was ${action}d. Check the list, then try again.`,
		);
	}
}

export const actions: Actions = {
	invite: mails('invite'),
	resend: mails('resend'),

	revoke: asked(REVOKE, async (event) => {
		const { client, field, site } = await posted(event);
		try {
			await revokeInvitation(client, site, field('id'));
		} catch (err) {
			return refused('revoke', err, 'Could not revoke the invitation. Try again.', 'Could not confirm the invitation was revoked. Check the list, then try again.');
		}
	}),

	disable: asked(DISABLE, (event) => changeState(event, 'disable')),
	enable: (event) => changeState(event, 'enable'),

	// Only turning sign-up on asks first.
	signUp: asked(
		SIGN_UP,
		async (event) => {
			const { client, field, site } = await posted(event);
			try {
				await saveSignUp(client, site, field('sign_up') === 'on');
			} catch (err) {
				return refused('signUp', err, 'Could not save the setting. Try again.', 'Could not confirm the setting was saved. Reload the page to check it, then try again.');
			}
		},
		(form) => form.get('sign_up') === 'on',
	),

	types: async (event) => {
		const { client, form, site } = await posted(event);
		try {
			await saveMemberTypes(client, site, form.getAll('types').map(String).filter(Boolean));
		} catch (err) {
			if (bodyString(err, 'field') === 'types') {
				return fail(422, { action: 'types', error: '', fields: { types: actionError(err, 'Choose other content types.') } });
			}
			return refused('types', err, 'Could not save the content types. Try again.', 'Could not confirm the content types were saved. Reload the page to check them, then try again.');
		}
	},
};
