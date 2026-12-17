<script lang="ts">
	import { untrack } from 'svelte';
	import { Input, Textarea } from '@lyeve-labs/ui-kit';
	import { parseError } from './JsonFieldEditor.svelte';

	/**
	 * A number or a JSON value inside a json field, edited as text. The text
	 * stays as typed, so 0.10 or a half-typed object is not rewritten under
	 * the caret, and the value changes only once the text reads as one. A
	 * number that does not read as one is sent as typed, so the refusal lands
	 * on this control.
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
	} = $props();

	const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

	function show(v: unknown): string {
		if (v === undefined || v === null) return '';
		if (kind === 'number') return String(v);
		return JSON.stringify(v, null, 2);
	}

	/** What the text reads as, or the value it leaves as it is. */
	function read(text: string): { ok: boolean; value?: unknown } {
		const t = text.trim();
		if (t === '') return { ok: true, value: undefined };
		if (kind === 'number') return { ok: true, value: NUMBER.test(t) ? Number(t) : t };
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
		class="[&_textarea]:text-xs"
		oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) => input(e.currentTarget.value)}
		mono
	/>
{/if}
