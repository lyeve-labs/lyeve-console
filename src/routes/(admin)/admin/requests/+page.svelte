<script lang="ts">
	import { Alert, Button, Card, DatePicker, Input, PageShell, SegmentedControl, Textarea } from '@lyeve-labs/ui-kit';
	import { untrack } from 'svelte';
	import type { ActionData } from './$types';
	import { enhance } from '#lib/enhance.ts';
	import { fieldErrors, tracked } from '#lib/forms.svelte.ts';
	import { guardUnsaved } from '#lib/unsaved.svelte.ts';
	import {
		REQUEST_FIELDS,
		REQUEST_TYPES,
		startingValues,
		type RequestType,
		type RequestValues,
	} from './request-types.ts';

	let { form }: { form: ActionData } = $props();

	/** Every type keeps what was typed into it, so a look at another type loses nothing. */
	function untouched(): Record<RequestType, RequestValues> {
		return {
			time_off_request: startingValues('time_off_request'),
			expense_request: startingValues('expense_request'),
			equipment_request: startingValues('equipment_request'),
			access_request: startingValues('access_request'),
		};
	}

	// A post made with scripts off draws the page again, so the form starts
	// from what the action kept.
	const kept = untrack(() => form);
	let type = $state<RequestType>(kept?.type ?? 'time_off_request');
	let values = $state({ ...untouched(), ...(kept?.type ? { [kept.type]: kept.values } : {}) });

	// Choosing a type edits nothing, so the guard reads what was typed rather
	// than the whole form.
	guardUnsaved({ dirty: () => JSON.stringify(values) !== JSON.stringify(untouched()) });

	const send = tracked(() => async ({ result, update }) => {
		await update({ reset: false });
		if (result.type === 'success') values = untouched();
	});

	const errors = $derived(form?.type === type ? fieldErrors(form) : {});
</script>

<PageShell title="Requests" description="Ask for time off, an expense, equipment or access." width="wide">
	{#key form}
		{#if form?.sent}
			<Alert tone="success" autoDismiss>Request sent. You will hear back by email.</Alert>
		{:else if form?.error}
			<Alert tone="danger">{form.error}</Alert>
		{/if}
	{/key}

	<Card class="w-full lg:max-w-3xl">
		<form method="POST" use:enhance={send.enhance} class="flex flex-col gap-5">
			<!-- Small, so four options stay on one row on a phone. A row that does
			     not fit stacks after the first paint and pushes the form down. -->
			<SegmentedControl
				size="sm"
				label="What you need"
				name="request_type"
				bind:value={type}
				options={[...REQUEST_TYPES]}
			/>

			{#key type}
				<div class="grid gap-5 sm:grid-cols-2">
					{#each REQUEST_FIELDS[type] as field (field.name)}
						{@const shared = {
							id: `request-${field.name}`,
							name: field.name,
							label: field.label,
							hint: field.hint,
							error: errors[field.name],
						}}
						{#if field.kind === 'date'}
							<DatePicker
								{...shared}
								required={field.required}
								min={field.name === 'ends_on' ? values[type].starts_on || undefined : undefined}
								bind:value={values[type][field.name]}
							/>
						{:else if field.kind === 'choice'}
							<SegmentedControl
								{...shared}
								size="sm"
								class="sm:col-span-2"
								options={field.options}
								bind:value={values[type][field.name]}
							/>
						{:else if field.kind === 'long'}
							<Textarea
								{...shared}
								class="sm:col-span-2"
								required={field.required}
								bind:value={values[type][field.name]}
							/>
						{:else}
							<Input
								{...shared}
								type={field.kind === 'link' ? 'url' : 'text'}
								inputmode={field.kind === 'money' ? 'decimal' : undefined}
								placeholder={field.kind === 'money' ? '0.00' : field.kind === 'link' ? 'https://' : undefined}
								required={field.required}
								autocomplete="off"
								bind:value={values[type][field.name]}
							/>
						{/if}
					{/each}
				</div>
			{/key}

			<div>
				<Button type="submit" loading={send.pending}>Send request</Button>
			</div>
		</form>
	</Card>
</PageShell>
