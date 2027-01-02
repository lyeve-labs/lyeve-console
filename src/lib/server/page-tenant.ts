import type { User } from '@lyeve-labs/client';
import { OTHER_TENANT } from '#lib/session.ts';

/**
 * Why a write from a kept page is refused, or null when it may go on.
 *
 * The session comes from the cookie, which every tab of a browser shares. A
 * page stays open while somebody signs in to another tenant in the next tab,
 * and its next write would then land in that tenant. So the page's forms send
 * the tenant the page was opened for, in a field named `tenant`, and an action
 * asks here before its first write. Both sides are the tenant the engine says
 * the session acts in, which is empty for a super admin with no tenant.
 *
 * This guards against a mistake. The engine decides what an account may do.
 */
export function tenantRefusal(user: User, data: FormData): string | null {
	const opened = data.get('tenant');
	if (typeof opened !== 'string') return 'This form is missing its tenant. Reload the page and try again.';
	return opened === (user.tenant_id ?? '') ? null : OTHER_TENANT;
}
