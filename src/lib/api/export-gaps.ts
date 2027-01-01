/**
 * Why an export of one person's data is incomplete.
 *
 * The engine lists every gap in `errors`. An exporter that failed has its
 * position as the index. Every other gap has the index -1: a plugin that is
 * not running names itself in `section`, and the rest are told apart by their
 * sentence alone. Engines up to 0.70.0 report only exporters that failed.
 */
import type { DsarExportResult } from '@lyeve-labs/client-rest';

/** The parts of the engine's answer the client's type does not carry yet. */
export interface ExportAnswer extends Omit<DsarExportResult, 'errors'> {
	errors: { index: number; error: string; section?: string }[];
	scope?: { tenants_requested: number; tenants_covered: number };
}

export interface ExportGaps {
	/** How many plugins failed while they exported. */
	failed: number;
	/** The export read no tenant, because the reader's session is in none. */
	noTenant: boolean;
	/** A tenant the person belongs to was not read, or may not have been. */
	tenantsUnread: boolean;
	/** The unread tenants the engine named. */
	tenants: string[];
	/** Records were left out because another account has the same address. */
	shared: boolean;
	/** The plugins that are not running and still store records. */
	stopped: string[];
	/** A gap this console has no words for. */
	other: boolean;
}

const UNREAD_TENANT = /^the subject (?:has an account in|is a member of) a tenant this export did not read: (.+)$/;
const UNREAD_MEMBERSHIPS = 'the tenants the subject is a member of could not be read';
const SHARED_ROWS = "some rows were left out because they cannot be told apart from another account's data";

/** The gaps of an export, or null when it is complete. */
export function exportGaps({ errors, scope }: ExportAnswer): ExportGaps | null {
	const gaps: ExportGaps = {
		failed: 0,
		// This gap has no error beside it.
		noTenant: scope?.tenants_covered === 0,
		tenantsUnread: scope !== undefined && scope.tenants_covered < scope.tenants_requested,
		tenants: [],
		shared: false,
		stopped: [],
		other: false,
	};
	for (const { index, error, section } of errors) {
		const tenant = UNREAD_TENANT.exec(error)?.[1];
		if (index >= 0) gaps.failed++;
		else if (section) gaps.stopped.push(section);
		else if (tenant) gaps.tenants.push(tenant);
		else if (error.startsWith(UNREAD_MEMBERSHIPS)) gaps.tenantsUnread = true;
		else if (error === SHARED_ROWS) gaps.shared = true;
		else gaps.other = true;
	}
	if (gaps.tenants.length > 0) gaps.tenantsUnread = true;
	return errors.length > 0 || gaps.tenantsUnread ? gaps : null;
}
