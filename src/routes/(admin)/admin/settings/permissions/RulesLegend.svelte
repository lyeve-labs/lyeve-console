<script lang="ts">
	import { Card } from '@lyeve-labs/ui-kit';
	import { DEFAULT_ROLE, ENTRY_WRITERS_ONLY, EXEMPT_ROLE } from './rules.svelte';

	/**
	 * The notes under the matrix: how the engine reads a rule. The key above
	 * the matrix says what each mark stands for.
	 */
</script>

<Card title="How these rules work">
	<ul class="list-disc space-y-2 pl-5 text-sm text-muted">
		<li>
			A role with no rule for a content type, neither its own nor the wildcard rule,
			is denied every action on it, except {DEFAULT_ROLE}, which may take every action there until a rule
			for {DEFAULT_ROLE} applies. A request is allowed when any of the caller's roles grants the
			action, and refused with 403 when none does.
		</li>
		<li>
			A content type rule replaces the wildcard rule on that content type. Only the content type rule's actions apply
			there, so clearing an action denies it on that content type while the wildcard rule still grants it
			everywhere else. A content type rule with no action blocks the role from that content type.
		</li>
		<li>{ENTRY_WRITERS_ONLY} Those actions have no effect in a rule for a custom role.</li>
		<li>
			A site member is a person who signs in to one of your sites. Rules for this role apply only to accounts
			with no other role, and each rule names one content type. Those rules can also allow creating, updating
			and deleting entries.
		</li>
		<li>
			{DEFAULT_ROLE} keeps the same default on a flow until the flow's own rule or the All flows rule names
			{DEFAULT_ROLE}.
		</li>
		<li>
			{EXEMPT_ROLE} is never limited by these rules. Rules stored for it have no effect, and they stay
			listed so you can find and remove them.
		</li>
		<li>
			A field mask removes the named fields from read responses. Masks add up across the two rules,
			unlike actions, so a wildcard mask applies to every content type.
		</li>
		<li>
			Flows work the same way. A rule for one flow replaces the All flows rule on that flow. Activate
			applies only to flows and covers publish, disable, rollback, run and test. The wildcard rule
			does not apply to flows.
		</li>
	</ul>
</Card>
