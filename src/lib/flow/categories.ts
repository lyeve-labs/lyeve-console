/**
 * One paint per node category, shared by the palette, the canvas and the
 * inspector so a data node is the same color and icon everywhere it shows.
 * Six categories, six paints. A contributed type carries its plugin's
 * name as its category, and every plugin shares one neutral paint: the puzzle
 * piece in the muted tone, so a contributed node reads as one at a glance and
 * no plugin competes with the built-in colors.
 */

import Database from '@lucide/svelte/icons/database';
import GitBranch from '@lucide/svelte/icons/git-branch';
import Plug from '@lucide/svelte/icons/plug';
import Puzzle from '@lucide/svelte/icons/puzzle';
import Send from '@lucide/svelte/icons/send';
import Shuffle from '@lucide/svelte/icons/shuffle';
import Zap from '@lucide/svelte/icons/zap';
import type { Component } from 'svelte';

export type CategoryIcon = Component<{ size?: number; class?: string }>;

/** The engine's order for the palette: integration sits between data and transform. */
export const CATEGORY_ORDER = ['data', 'integration', 'transform', 'control', 'output'];

export const CATEGORY_LABEL: Record<string, string> = {
	trigger: 'Trigger',
	data: 'Data',
	integration: 'Integration',
	transform: 'Transform',
	control: 'Control',
	output: 'Output',
};

const ICON: Record<string, CategoryIcon> = {
	trigger: Zap,
	data: Database,
	integration: Plug,
	transform: Shuffle,
	control: GitBranch,
	output: Send,
};

/** Text color for a category's icon and label. */
const TEXT: Record<string, string> = {
	trigger: 'text-brand',
	data: 'text-violet',
	integration: 'text-brand-deep',
	transform: 'text-success',
	control: 'text-warn',
	output: 'text-fg',
};

/** The solid stripe down a node card's left edge. */
const STRIPE: Record<string, string> = {
	trigger: 'bg-brand',
	data: 'bg-violet',
	integration: 'bg-brand-deep',
	transform: 'bg-success',
	control: 'bg-warn',
	output: 'bg-muted',
};

export function categoryIcon(category: string | undefined): CategoryIcon {
	return ICON[category ?? ''] ?? Puzzle;
}

export function categoryText(category: string | undefined): string {
	return TEXT[category ?? ''] ?? 'text-muted';
}

// The visual editors the image build checks out beside the admin import this.
export function categoryStripe(category: string | undefined): string {
	return STRIPE[category ?? ''] ?? 'bg-muted';
}

export function categoryLabel(category: string): string {
	return CATEGORY_LABEL[category] ?? pluginLabel(category);
}

/**
 * The words of a registered plugin name that sentence case would misspell:
 * acronyms, and names registered as one word. The palette read "Ai plugin",
 * "Graphql plugin" and "Messagebroker plugin" without it.
 */
const PLUGIN_WORDS: Record<string, string> = {
	ab: 'A/B',
	ai: 'AI',
	apianalytics: 'API analytics',
	apikey: 'API key',
	graphql: 'GraphQL',
	grpc: 'gRPC',
	mcp: 'MCP',
	messagebroker: 'Message broker',
	mfa: 'MFA',
	oauth: 'OAuth',
	pii: 'PII',
	saml: 'SAML',
	scim: 'SCIM',
};

/**
 * A plugin's display name from its registered name, in sentence case:
 * "device-fingerprint" reads "Device fingerprint" and "graphql" reads
 * "GraphQL". The plugins page shows the raw name, so this is the one place
 * the admin humanizes it.
 */
export function pluginLabel(name: string): string {
	const words = name
		.split(/[\s_-]+/)
		.filter(Boolean)
		.map((w) => w.toLowerCase());
	if (words.length === 0) return name;
	const known = (w: string) => Object.hasOwn(PLUGIN_WORDS, w);
	const text = words.map((w) => (known(w) ? PLUGIN_WORDS[w] : w)).join(' ');
	return known(words[0]) ? text : text.charAt(0).toUpperCase() + text.slice(1);
}
