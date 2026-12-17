<script lang="ts">
	import { untrack } from 'svelte';
	import { Input, Textarea } from '@lyeve-labs/ui-kit';
	import { parseError } from './JsonFieldEditor.svelte';

	/**
	 * A number or a JSON value inside a json field, edited as text. The text
	 * stays as typed, so 0.10 or a half-typed object is not rewritten under
	 * the caret, and the value changes only once the text reads as one. A
	 * number that does not read as one is sent as typed, so the refusal lands
	 * on this control, and so is one a JSON number would round, such as an
	 * integer past 2^53 or a decimal with more digits than a double holds.
	 */
	let {
		kind,
		value,
		onchange,
		id,
		label,
		required = false,
		error = undefined,
		hint = undefined,
		class: klass = '',
	}: {
		kind: 'number' | 'json';
		value: unknown;
		/** The new value, or undefined once the text is empty. */
		onchange: (next: unknown) => void;
		id: string;
		label: string;
		required?: boolean;
		error?: string;
		hint?: string;
		class?: string;
	} = $props();

	const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

	/** The most significant digits a double holds for certain. */
	const MAX_DIGITS = 15;

	/** t as a JSON number when the number reads back as the value typed, else t itself. */
	function exactNumber(t: string): number | string {
		const n = Number(t);
		if (!Number.isFinite(n)) return t;
		if (/^-?\d+$/.test(t)) return BigInt(t) === BigInt(n) ? n : t;
		const digits = t.replace(/[eE].*$/, '').replace(/[-.]/g, '').replace(/^0+/, '').replace(/0+$/, '');
		return digits.length <= MAX_DIGITS ? n : t;
	}

	function show(v: unknown): string {
		if (v === undefined || v === null) return '';
		if (kind === 'number') return String(v);
		return JSON.stringify(v, null, 2);
	}

	/** What the text reads as, or the value it leaves as it is. */
	function read(text: string): { ok: boolean; value?: unknown } {
		const t = text.trim();
		if (t === '') return { ok: true, value: undefined };
		if (kind === 'number') return { ok: true, value: NUMBER.test(t) ? exactNumber(t) : t };
		return parseError(t) === null ? { ok: true, value: JSON.parse(t) } : { ok: false };
	}

	// svelte-ignore state_referenced_locally
	let text = $state(show(value));

	// A value set from outside, such as a suggestion the operator accepted,
	// replaces the text unless the text already reads as it.
	$effect(() => {
		const v = value;
		untrack(() => {
			const now = read(text);
			if (!now.ok || JSON.stringify(now.value) !== JSON.stringify(v)) text = show(v);
		});
	});

	function input(next: string) {
		text = next;
		const now = read(next);
		if (now.ok) onchange(now.value);
	}

	const invalid = $derived(kind === 'json' ? parseError(text) : null);
</script>

{#if kind === 'number'}
	<Input
		{id}
		{label}
		{required}
		{error}
		{hint}
		class={klass}
		type="text"
		inputmode="decimal"
		autocomplete="off"
		value={text}
		oninput={(e: Event & { currentTarget: HTMLInputElement }) => input(e.currentTarget.value)}
	/>
{:else}
	<Textarea
		{id}
		{label}
		{required}
		{hint}
		error={error ?? (invalid ? `Not valid JSON: ${invalid}` : undefined)}
		rows={4}
		value={text}
		class="[&_textarea]:text-xs {klass}"
		oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) => input(e.currentTarget.value)}
		mono
	/>
{/if}
