/**
 * What a flow template expects the tenant to have set up, in the gallery's
 * words. The flow plugin sends each need as kind:name. Only a datasource, a
 * variable and a secret variable are worded, each with the page that sets it
 * up. A capability shows as the card's license badge instead, and any other
 * kind is left out, so a newer plugin never shows a raw entry.
 */
export interface TemplateNeed {
	text: string;
	/** The page where the reader sets it up. */
	href: string;
}

const DATASOURCES = '/admin/flows/datasources';
const VARIABLES = '/admin/flows/variables';

export function templateNeeds(needs: readonly string[] | undefined): TemplateNeed[] {
	const out: TemplateNeed[] = [];
	for (const entry of needs ?? []) {
		const at = entry.indexOf(':');
		const kind = entry.slice(0, at);
		const name = entry.slice(at + 1).trim();
		if (at < 0 || !name) continue;
		if (kind === 'datasource') out.push({ text: `a datasource named ${name}`, href: DATASOURCES });
		else if (kind === 'variable') out.push({ text: `a variable named ${name}`, href: VARIABLES });
		else if (kind === 'secret') out.push({ text: `a secret variable named ${name}`, href: VARIABLES });
	}
	return out;
}
