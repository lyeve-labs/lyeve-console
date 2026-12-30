// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FlowInspector from './FlowInspector.svelte';
import InspectorHost from './inspector-host.test.svelte';
import { tick } from 'svelte';
import { fixtureCatalog, fixtureEventTypes, fixtureGroupedEventTypes, fixtureSchemas, joinFlow, respondingFlow, withLocked } from '#lib/flow/fixtures.ts';
import type { ValidationError } from '#lib/api/flows.ts';
import type { NodeSpec, SchemaOption, Selection } from '#lib/flow/types.ts';
import { playMotion } from '#lib/transitions.test-support.ts';

vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/admin/flows/f1') } }));

afterEach(cleanup);

function setup(selected: Selection, errors: ValidationError[]) {
	return render(FlowInspector, {
		props: { definition: joinFlow, catalog: fixtureCatalog, selected, errors, onchange: vi.fn(), onselect: vi.fn() },
	});
}

describe('FlowInspector node header', () => {
	it('shows the node id and what the node does as text, not only on hover', () => {
		const { getByTestId } = setup({ kind: 'node', id: 'orders' }, []);
		const header = getByTestId('inspector-header');
		expect(header.querySelector('[data-testid="node-id"]')?.textContent).toBe('orders');
		const spec = fixtureCatalog.find((s) => s.type === 'content.query');
		expect(getByTestId('node-description').textContent).toBe(spec?.description);
		expect(header.querySelector('[title]')).toBeNull();
	});
});

describe('FlowInspector description', () => {
	const long =
		'Starts the flow when a caller reaches it. With the flow-pro capability a GraphQL mutation may start it too. The payload carries the method.';

	it('shows the first sentence of a node\'s description and leaves the rest to the guide', () => {
		const catalog = fixtureCatalog.map((s) => (s.type === 'content.query' ? { ...s, description: long } : s));
		const { getByTestId } = render(FlowInspector, {
			props: { definition: joinFlow, catalog, selected: { kind: 'node', id: 'orders' }, errors: [], onchange: vi.fn(), onselect: vi.fn() },
		});
		expect(getByTestId('node-description').textContent).toBe('Starts the flow when a caller reaches it.');
	});

	it('shows the first sentence of the trigger\'s description', () => {
		const catalog = fixtureCatalog.map((s) => (s.type === joinFlow.trigger.type ? { ...s, description: long } : s));
		const { getByTestId } = render(FlowInspector, {
			props: { definition: joinFlow, catalog, selected: null, errors: [], onchange: vi.fn(), onselect: vi.fn() },
		});
		expect(getByTestId('trigger-description').textContent).toBe('Starts the flow when a caller reaches it.');
	});
});

describe('FlowInspector upstream outputs', () => {
	it('lists the outputs the selected node can read, under its settings', () => {
		const { getByTestId } = setup({ kind: 'node', id: 'join' }, []);
		const list = getByTestId('upstream-outputs');
		expect(list.textContent).toContain('nodes.orders.output');
		expect(list.textContent).toContain('Load orders');
		expect(list.textContent).toContain('nodes.shipments.output');
	});

	it('shows none for a node nothing feeds', () => {
		const { queryByTestId } = setup({ kind: 'node', id: 'orders' }, []);
		expect(queryByTestId('upstream-outputs')).toBeNull();
	});
});

describe('FlowInspector validation errors', () => {
	it('shows a config error under its field and not in the list at the bottom', () => {
		const { container, queryByTestId } = setup({ kind: 'node', id: 'join' }, [
			{ node_id: 'join', path: '/config/left_key', message: 'required' },
		]);
		expect(container.textContent).toContain('required');
		expect(queryByTestId('orphan-errors')).toBeNull();
	});

	it('lists an error with no field of its own at the bottom with its full path', () => {
		const { getByTestId } = setup({ kind: 'node', id: 'join' }, [
			{ node_id: 'join', path: '/config/unknown_key', message: 'not allowed' },
			{ node_id: 'join', path: '/position/x', message: 'must be a number' },
		]);
		const list = getByTestId('orphan-errors');
		expect(list.textContent).toContain('/config/unknown_key: not allowed');
		expect(list.textContent).toContain('/position/x: must be a number');
		expect(list.compareDocumentPosition(getByTestId('flow-inspector').querySelector('button')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
	});

	it('does the same for the trigger and flow settings when nothing is selected', () => {
		// The flow plugin names the trigger by its node id, and omits the id on a flow-level error.
		const { getByTestId, container } = setup(null, [
			{ node_id: 'trigger', path: '/config/method', message: 'unknown method' },
			{ path: '/settings/timeout', message: 'not a duration' },
		]);
		expect(container.textContent).toContain('unknown method');
		const list = getByTestId('orphan-errors');
		expect(list.textContent).toContain('/settings/timeout: not a duration');
		expect(list.textContent).not.toContain('unknown method');
	});

	it('lists every error of a node whose type is not in the catalog', () => {
		const retired = { ...joinFlow, nodes: joinFlow.nodes.map((n) => (n.id === 'join' ? { ...n, type: 'data.retired' } : n)) };
		const { getByTestId } = render(FlowInspector, {
			props: {
				definition: retired,
				catalog: fixtureCatalog,
				selected: { kind: 'node', id: 'join' },
				errors: [{ node_id: 'join', path: '/type', message: 'unknown node type' }],
				onchange: vi.fn(),
				onselect: vi.fn(),
			},
		});
		expect(getByTestId('orphan-errors').textContent).toContain('/type: unknown node type');
	});
});

describe('FlowInspector warnings', () => {
	it('shows a warning for the selected node as a sentence, and none for another node', () => {
		const warnings: ValidationError[] = [
			{
				node_id: 'join',
				path: '/config/headers/Location',
				message: 'the response redirects to evil.example, which this flow may not do until evil.example is added to the redirect hosts on its HTTP trigger',
			},
		];
		const props = { definition: joinFlow, catalog: fixtureCatalog, errors: [], warnings, onchange: vi.fn(), onselect: vi.fn() };
		const { getByTestId, unmount } = render(FlowInspector, { props: { ...props, selected: { kind: 'node', id: 'join' } } });
		expect(getByTestId('node-warnings').textContent).toContain(
			'The response redirects to evil.example, which this flow may not do until evil.example is added to the redirect hosts on its HTTP trigger.',
		);
		unmount();
		const other = render(FlowInspector, { props: { ...props, selected: { kind: 'node', id: 'orders' } } });
		expect(other.queryByTestId('node-warnings')).toBeNull();
	});
});

describe('FlowInspector editors', () => {
	it('renders the inline data editor for a node whose schema has that shape', () => {
		const withInline = {
			...joinFlow,
			nodes: [
				...joinFlow.nodes,
				{ id: 'seed', type: 'data.inline', position: { x: 0, y: 0 }, config: { format: 'table', columns: ['id'], rows: [['1']] } },
			],
		};
		const { getByTestId, queryByTestId } = render(FlowInspector, {
			props: { definition: withInline, catalog: fixtureCatalog, selected: { kind: 'node', id: 'seed' }, onchange: vi.fn(), onselect: vi.fn() },
		});
		expect(getByTestId('inline-data-editor')).toBeTruthy();
		expect(getByTestId('grid-editor')).toBeTruthy();
		expect(queryByTestId('node-config-form')).toBeNull();
	});

	it('lists datasources with their kind while nothing is selected', () => {
		const { container } = render(FlowInspector, {
			props: {
				definition: joinFlow,
				catalog: fixtureCatalog,
				selected: null,
				datasources: [{ id: 'd1', name: 'warehouse', kind: 'postgres' }],
				onchange: vi.fn(),
				onselect: vi.fn(),
			},
		});
		expect(container.textContent).toContain('warehouse');
		expect(container.textContent).toContain('postgres');
	});
});

describe('FlowInspector shape', () => {
	it('shows the name and the form, folds the id under Advanced, lists no ports and ends in a text delete', () => {
		const onchange = vi.fn();
		const onselect = vi.fn();
		const { container, getByRole, getByLabelText } = render(FlowInspector, {
			props: { definition: joinFlow, catalog: fixtureCatalog, selected: { kind: 'node', id: 'join' }, onchange, onselect },
		});
		const text = container.textContent ?? '';
		expect(text).not.toContain('Ports');
		expect(text).not.toContain('Inputs');
		expect(text).not.toContain('Outputs');
		expect(getByLabelText('Name')).toBeTruthy();
		const advanced = getByRole('button', { name: /Advanced/ });
		expect(advanced.getAttribute('aria-expanded')).toBe('false');
		const remove = getByRole('button', { name: 'Delete node' });
		expect(remove.className).toContain('text-danger');
		expect(remove.className).not.toContain('bg-danger');
		expect(container.querySelector('[data-testid="flow-inspector"]')?.lastElementChild?.contains(remove)).toBe(true);
	});

	it('folds the run limits under Advanced while nothing is selected, and opens them for an error there', () => {
		const closed = render(FlowInspector, {
			props: { definition: joinFlow, catalog: fixtureCatalog, selected: null, onchange: vi.fn(), onselect: vi.fn() },
		});
		expect(closed.getByRole('button', { name: /Advanced/ }).getAttribute('aria-expanded')).toBe('false');
		cleanup();
		const open = render(FlowInspector, {
			props: {
				definition: joinFlow,
				catalog: fixtureCatalog,
				selected: null,
				errors: [{ path: '/settings/timeout', message: 'not a duration' }],
				onchange: vi.fn(),
				onselect: vi.fn(),
			},
		});
		expect(open.getByRole('button', { name: /Advanced/ }).getAttribute('aria-expanded')).toBe('true');
		expect(open.getByLabelText('Run timeout')).toBeTruthy();
	});
});

describe('FlowInspector event trigger', () => {
	function withTrigger(config: Record<string, unknown>) {
		return { ...joinFlow, trigger: { type: 'trigger.event', config } };
	}

	it('shows the kind as a segmented row and the content fields by default', () => {
		const { getByRole, getByLabelText, queryByLabelText, getByTestId } = render(FlowInspector, {
			props: {
				definition: withTrigger({ schema: 'orders', event: 'after_create' }),
				catalog: fixtureCatalog,
				selected: null,
				schemas: fixtureSchemas,
				eventTypes: fixtureEventTypes,
				onchange: vi.fn(),
				onselect: vi.fn(),
			},
		});
		expect(getByTestId('event-trigger-form')).toBeTruthy();
		expect(getByRole('radio', { name: 'Content' }).getAttribute('aria-checked')).toBe('true');
		expect(getByRole('combobox', { name: /content type/i })).toBeTruthy();
		expect(getByRole('combobox', { name: /event/i })).toBeTruthy();
		expect(queryByLabelText(/^Hook/)).toBeNull();
		expect(queryByLabelText(/^filter/)).toBeNull();
		expect(getByLabelText('Trigger type')).toBeTruthy();
	});

	it('switches to a system event with only the kind kept', async () => {
		const onchange = vi.fn();
		const { getByRole } = render(FlowInspector, {
			props: {
				definition: withTrigger({ schema: 'orders', event: 'after_create' }),
				catalog: fixtureCatalog,
				selected: null,
				eventTypes: fixtureEventTypes,
				onchange,
				onselect: vi.fn(),
			},
		});
		await fireEvent.click(getByRole('radio', { name: 'System' }));
		expect(onchange).toHaveBeenCalledTimes(1);
		expect(onchange.mock.calls[0][0].trigger).toEqual({ type: 'trigger.event', config: { kind: 'system' } });
	});

	it('shows the grouped hook picker and the filter for a system event', async () => {
		const onchange = vi.fn();
		const { getByRole, getByLabelText, queryByRole, container } = render(FlowInspector, {
			props: {
				definition: withTrigger({ kind: 'system', name: 'flow.run_failed' }),
				catalog: fixtureCatalog,
				selected: null,
				eventTypes: { ...fixtureEventTypes, system: fixtureGroupedEventTypes },
				onchange,
				onselect: vi.fn(),
			},
		});
		expect(getByRole('radio', { name: 'System' }).getAttribute('aria-checked')).toBe('true');
		expect(queryByRole('combobox', { name: /event/i })).toBeNull();
		expect(getByRole('combobox', { name: /hook/i })).toBeTruthy();
		// The schema stays as an optional narrowing: a flow slug for a run hook.
		expect((getByLabelText(/^Scope \(content type or publisher key\)/) as HTMLInputElement).required).toBe(false);
		expect(container.textContent).toContain('A flow run ended failed.');
		await fireEvent.click(container.querySelector('#trigger-name') as HTMLElement);
		expect([...document.querySelectorAll('[role="group"]')].map((g) => g.getAttribute('aria-label'))).toEqual(['example', 'flow']);
		await fireEvent.click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes('example.opened')) as HTMLElement);
		expect(onchange.mock.calls[0][0].trigger.config).toEqual({ kind: 'system', name: 'example.opened' });
		await fireEvent.input(getByLabelText(/^Filter/), { target: { value: '{{ trigger.data.error != "" }}' } });
		expect(onchange.mock.calls[1][0].trigger.config).toEqual({ kind: 'system', name: 'flow.run_failed', filter: '{{ trigger.data.error != "" }}' });
	});

	it('takes a typed hook name when the engine has no event-types route', () => {
		const { getByLabelText, container } = render(FlowInspector, {
			props: {
				definition: withTrigger({ kind: 'system' }),
				catalog: fixtureCatalog,
				selected: null,
				eventTypes: null,
				onchange: vi.fn(),
				onselect: vi.fn(),
			},
		});
		expect((getByLabelText(/^Hook/) as HTMLInputElement).tagName).toBe('INPUT');
		expect(container.textContent).toContain('No hooks to choose from');
	});

	it('shows a validation error on the hook under its field', () => {
		const { container, queryByTestId } = render(FlowInspector, {
			props: {
				definition: withTrigger({ kind: 'system', name: 'flow.run_failed' }),
				catalog: fixtureCatalog,
				selected: null,
				eventTypes: fixtureEventTypes,
				errors: [{ node_id: 'trigger', path: '/config/name', message: 'must match [a-z][a-z0-9_.:-]{0,79}' }],
				onchange: vi.fn(),
				onselect: vi.fn(),
			},
		});
		expect(container.textContent).toContain('must match');
		expect(queryByTestId('orphan-errors')).toBeNull();
	});

	it.each([
		['the kind itself', { kind: 'other', schema: 'orders', event: 'after_create' }, '/config/kind'],
		['a content key on a system event', { kind: 'system', name: 'flow.run_failed' }, '/config/event'],
		['a system key on a content event', { kind: 'content', schema: 'orders', event: 'after_create' }, '/config/name'],
	])('lists a problem on %s, which no field of the form shows', (_, config, path) => {
		const { getByTestId } = render(FlowInspector, {
			props: {
				definition: withTrigger(config),
				catalog: fixtureCatalog,
				selected: null,
				schemas: fixtureSchemas,
				eventTypes: fixtureEventTypes,
				errors: [{ node_id: 'trigger', path, message: 'not allowed here' }],
				onchange: vi.fn(),
				onselect: vi.fn(),
			},
		});
		expect(getByTestId('orphan-errors').textContent).toContain(`${path}: not allowed here`);
	});
});

describe('FlowInspector contributed trigger', () => {
	function mount(definition = joinFlow, onchange = vi.fn()) {
		return render(FlowInspector, {
			props: { definition, catalog: fixtureCatalog, selected: null, schemas: fixtureSchemas, eventTypes: fixtureEventTypes, onchange, onselect: vi.fn() },
		});
	}

	it('lists the built-in kinds first, then a group per contributing plugin', async () => {
		const onchange = vi.fn();
		const { container } = mount(joinFlow, onchange);
		await fireEvent.click(container.querySelector('#trigger-type') as HTMLElement);
		const options = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent?.trim());
		expect(options.slice(0, 3)).toEqual(['HTTP request', 'Schedule', 'Event']);
		expect(options.at(-1)).toBe('Email bounced');
		expect([...document.querySelectorAll('[role="group"]')].map((g) => g.getAttribute('aria-label'))).toEqual(['Email']);
		const group = document.querySelector('[role="group"]') as HTMLElement;
		expect(group.querySelector('[role="option"] svg')).toBeTruthy();
		await fireEvent.click(group.querySelector('[role="option"]') as HTMLElement);
		expect(onchange.mock.calls[0][0].trigger).toEqual({ type: 'email.bounced', config: { template: 'welcome' } });
	});

	it('renders a contributed trigger\'s config from its schema with the plugin mark beside the label', () => {
		const { getByTestId, getByLabelText, queryByTestId, container } = mount({
			...joinFlow,
			trigger: { type: 'email.bounced', config: { template: 'welcome' } },
		});
		const mark = getByTestId('trigger-plugin');
		expect(mark.textContent).toContain('Email bounced');
		expect(mark.textContent).toContain('plugin');
		expect(mark.textContent).toContain('Email');
		expect(mark.querySelector('svg')?.getAttribute('class')).toContain('text-muted');
		expect(queryByTestId('event-trigger-form')).toBeNull();
		expect((getByLabelText(/^Template/) as HTMLInputElement).value).toBe('welcome');
		expect(container.textContent).toContain('Starts the flow when a sent email bounces.');
	});

	it('shows no plugin mark on a built-in trigger', () => {
		const { queryByTestId } = mount();
		expect(queryByTestId('trigger-plugin')).toBeNull();
	});
});


describe('FlowInspector locked triggers', () => {
	it('groups the triggers the plugin locks after the others and marks the chosen one', async () => {
		const { container, getByTestId } = render(FlowInspector, {
			props: { definition: joinFlow, catalog: withLocked(fixtureCatalog, ['trigger.http']), selected: null, onchange: vi.fn(), onselect: vi.fn() },
		});
		expect(getByTestId('trigger-locked').textContent).toContain('Not included in your license. A flow that uses this trigger cannot be saved.');
		await fireEvent.click(container.querySelector('#trigger-type') as HTMLElement);
		const options = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent?.trim());
		expect(options.slice(0, 3)).toEqual(['Schedule', 'Event', 'HTTP request']);
		expect([...document.querySelectorAll('[role="group"]')].map((g) => g.getAttribute('aria-label'))).toEqual(['Not included in your license', 'Email']);
	});

	it('marks nothing when the trigger is enabled', () => {
		const { queryByTestId } = render(FlowInspector, {
			props: { definition: joinFlow, catalog: fixtureCatalog, selected: null, onchange: vi.fn(), onselect: vi.fn() },
		});
		expect(queryByTestId('trigger-locked')).toBeNull();
	});

	it('marks an address that exists through an option the plugin locks, and no other', () => {
		const catalog = fixtureCatalog.map((s) =>
			s.type === 'trigger.http'
				? { ...s, config_schema: { ...s.config_schema, properties: { ...s.config_schema.properties, path: { type: 'string', 'x-enabled': false }, protocols: { type: 'array', items: { type: 'string' } } } } }
				: s
		);
		const definition = { ...joinFlow, trigger: { type: 'trigger.http', config: { method: 'GET', auth: 'public', path: '/api/v1/orders', protocols: ['rest', 'grpc'] } } };
		const { queryByTestId } = render(FlowInspector, {
			props: { definition, catalog, selected: null, flowId: 'f1', origin: 'https://cms.example.com', onchange: vi.fn(), onselect: vi.fn() },
		});
		expect(queryByTestId('endpoint-locked-path')?.textContent?.trim()).toBe('Not included in your license.');
		expect(queryByTestId('endpoint-locked-grpc')).toBeNull();
		expect(queryByTestId('endpoint-locked-rest')).toBeNull();
		expect(queryByTestId('option-locked-path')).not.toBeNull();
	});
});

describe('FlowInspector schedule', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	function scheduled(config: Record<string, unknown>) {
		return render(FlowInspector, {
			props: { definition: { ...joinFlow, trigger: { type: 'trigger.cron', config } }, catalog: fixtureCatalog, selected: null, onchange: vi.fn(), onselect: vi.fn() },
		});
	}

	it('says when a schedule runs, in plain words, and when it runs next in its timezone', () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-13T14:05:00Z') });
		const { getByTestId } = scheduled({ schedule: '0 2 * * *', timezone: 'Europe/Amsterdam' });
		const line = getByTestId('flow-schedule');
		expect(line.textContent).toContain('Runs every day at 02:00.');
		expect(line.textContent).toContain('Next run: Mon, Dec 14, 2026, 02:00 GMT+1');
	});

	it('moves the next run on while the panel stays open', async () => {
		vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-12-13T14:05:00Z') });
		const { getByTestId } = scheduled({ schedule: '*/15 * * * *', timezone: 'UTC' });
		expect(getByTestId('flow-schedule').textContent).toContain('Next run: Sun, Dec 13, 2026, 14:15 UTC');
		vi.advanceTimersByTime(11 * 60_000);
		await tick();
		expect(getByTestId('flow-schedule').textContent).toContain('Next run: Sun, Dec 13, 2026, 14:30 UTC');
	});

	it('shows only the next run for a shape with no plain reading, and nothing for an expression it cannot read', () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-13T14:05:00Z') });
		const odd = scheduled({ schedule: '15 2-6 * * *', timezone: 'UTC' });
		expect(odd.getByTestId('flow-schedule').textContent?.trim()).toBe('Next run: Mon, Dec 14, 2026, 02:15 UTC');
		cleanup();
		expect(scheduled({ schedule: 'not cron' }).queryByTestId('flow-schedule')).toBeNull();
	});
});

describe('FlowInspector slug and endpoints', () => {
	const origin = 'https://cms.example.com';

	it('shows the slug and the URLs the flow answers at, each with a copy control', () => {
		const { getByLabelText, getByTestId } = render(FlowInspector, {
			props: { definition: joinFlow, catalog: fixtureCatalog, selected: null, flowId: 'f1', savedSlug: joinFlow.slug, origin, onchange: vi.fn(), onselect: vi.fn() },
		});
		expect((getByLabelText('Slug') as HTMLInputElement).value).toBe(joinFlow.slug);
		const block = getByTestId('flow-endpoints');
		expect(block.textContent).toContain('REST URL');
		expect((getByLabelText('REST URL') as HTMLInputElement).value).toBe(`${origin}/api/v1/flows/${joinFlow.slug}`);
		expect(block.querySelector('button[aria-label^="Copy"]')).not.toBeNull();
	});

	it('writes a new slug into the definition and says what the old one stops answering', async () => {
		const onchange = vi.fn();
		const renamed = { ...joinFlow, slug: 'orders-v2' };
		const { getByLabelText, container } = render(FlowInspector, {
			props: { definition: renamed, catalog: fixtureCatalog, selected: null, flowId: 'f1', savedSlug: joinFlow.slug, origin, onchange, onselect: vi.fn() },
		});
		expect(container.textContent).toContain(`/api/v1/flows/${joinFlow.slug}`);
		expect(container.textContent).toContain('stop working');
		expect((getByLabelText('REST URL') as HTMLInputElement).value).toBe(`${origin}/api/v1/flows/orders-v2`);
		await fireEvent.input(getByLabelText('Slug'), { target: { value: 'orders-v3' } });
		expect(onchange).toHaveBeenCalledWith(expect.objectContaining({ slug: 'orders-v3' }));
	});

	it('marks a slug the engine would refuse', () => {
		const { container } = render(FlowInspector, {
			props: { definition: { ...joinFlow, slug: 'Not A Slug' }, catalog: fixtureCatalog, selected: null, flowId: 'f1', savedSlug: joinFlow.slug, origin, onchange: vi.fn(), onselect: vi.fn() },
		});
		expect(container.textContent).toContain('starting with a letter');
	});
});

describe('FlowInspector on error', () => {
	// Each choice changes what a failure does to the rest of the run, so each
	// says so beside it.
	it('offers stop and continue as choices that each say what they do', () => {
		const { getAllByRole, container } = setup(null, []);
		const radios = getAllByRole('radio').filter((r) => (r as HTMLInputElement).name === 'settings-on-error');
		expect(radios).toHaveLength(2);
		expect(container.textContent).toContain('The run ends at the first node that fails');
	});
});

describe('FlowInspector names that could not be read', () => {
	const flowView = (over: Record<string, unknown>) =>
		render(FlowInspector, {
			props: { definition: joinFlow, catalog: fixtureCatalog, selected: null, errors: [], onchange: vi.fn(), onselect: vi.fn(), ...over },
		});

	it('says the datasources could not be read, with Try again, instead of hiding them', () => {
		const { container, getByRole } = flowView({ variables: ['region'], datasourcesGate: { state: 'unavailable' } });
		expect(container.textContent).toContain('so datasources did not load');
		expect(getByRole('link', { name: /Try again/ })).toBeTruthy();
		expect(container.textContent).toContain('vars.region');
	});

	it('draws the section for a failed read even when nothing else was read', () => {
		const { container } = flowView({ variablesGate: { state: 'error', message: 'Could not load variables.' } });
		expect(container.textContent).toContain('Available names');
		expect(container.textContent).toContain('Could not load variables.');
	});

	// The names are admin routes, so a role refused them sees no section, as
	// it sees no shortcut to them.
	it('stays quiet for a role the names are refused to', () => {
		const { container } = flowView({ datasourcesGate: { state: 'forbidden' }, variablesGate: { state: 'forbidden' } });
		expect(container.textContent).not.toContain('Available names');
	});

	// A refused or unlicensed read listed nothing, which is not the same as none.
	it('draws no datasources row beside the variables when the datasources were refused or not enabled', () => {
		for (const state of ['forbidden', 'locked', 'absent'] as const) {
			const { container, unmount } = flowView({ variables: ['region'], datasourcesGate: { state } });
			const terms = Array.from(container.querySelectorAll('dt')).map((dt) => dt.textContent);
			expect(terms).toEqual(['Variables']);
			expect(container.textContent).toContain('vars.region');
			unmount();
		}
	});

	it('draws no variables row beside the datasources when the variables were refused', () => {
		const { container } = flowView({ datasources: [{ id: 'd1', name: 'warehouse', kind: 'postgres' }], variablesGate: { state: 'forbidden' } });
		expect(Array.from(container.querySelectorAll('dt')).map((dt) => dt.textContent)).toEqual(['Datasources']);
	});
});

describe('FlowInspector and the Fill fields with AI node', () => {
	it('offers the node only the fields it can fill', async () => {
		const fill: NodeSpec = {
			type: 'content.fill',
			category: 'data',
			label: 'Fill fields with AI',
			description: 'Fills the fields of a content type from the source.',
			inputs: [{ name: 'in' }],
			outputs: [{ name: 'out' }],
			config_schema: {
				type: 'object',
				properties: {
					schema: { type: 'string', 'x-source': 'content-schemas' },
					fields: { type: 'array', items: { type: 'string' }, 'x-source': 'content-fields' },
				},
				required: ['schema'],
			},
			example: { schema: 'posts' },
			side_effects: false,
			trigger: false,
		};
		const definition = {
			...joinFlow,
			nodes: [...joinFlow.nodes, { id: 'fill', type: 'content.fill', name: 'Fill', position: { x: 0, y: 0 }, config: { schema: 'posts' } }],
		};
		const schemas: SchemaOption[] = [
			{ name: 'posts', display_name: 'Posts', fields: ['title', 'body', 'author'], unfillable: { body: 'is marked No AI', author: 'is a relation field' } },
		];
		const { container } = render(FlowInspector, {
			props: { definition, catalog: [...fixtureCatalog, fill], selected: { kind: 'node', id: 'fill' }, schemas, onchange: vi.fn(), onselect: vi.fn() },
		});
		await fireEvent.click(container.querySelector('#node-fill-fields') as HTMLElement);
		const offered = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent?.trim());
		expect(offered).toEqual(['title']);
	});
});

describe('FlowInspector as the selection moves', () => {
	let restore = () => {};
	afterEach(() => restore());

	/** Every exit takes `ms`, so what stays behind is stuck. */
	const playing = (ms?: number) => (restore = playMotion(ms));

	const settled = () => new Promise((resolve) => setTimeout(resolve, 100));

	const definition = {
		...respondingFlow,
		nodes: respondingFlow.nodes.map((n) => (n.id === 'orders' ? { ...n, config: { ...n.config, filters: { status: 'paid' } } } : n)),
	};

	function inspector(selected: Selection, extra: Record<string, unknown> = {}) {
		return render(FlowInspector, {
			props: { definition, catalog: fixtureCatalog, schemas: fixtureSchemas, eventTypes: fixtureEventTypes, selected, onchange: vi.fn(), onselect: vi.fn(), ...extra },
		});
	}

	async function chooseCustom(container: HTMLElement, picker: string) {
		await fireEvent.click(container.querySelector(picker) as HTMLElement);
		await fireEvent.click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes('Custom value')) as HTMLElement);
	}

	/** A trigger that takes a content type, as two plugins may each contribute one. */
	const watching = (type: string): NodeSpec => ({
		...(fixtureCatalog.find((s) => s.type === 'trigger.http') as NodeSpec),
		type,
		config_schema: { type: 'object', properties: { schema: { type: 'string', 'x-source': 'content-schemas' } } },
	});

	/** The ids of the controls on screen, which name the node or trigger each one writes to. */
	const controls = (container: HTMLElement) =>
		[...container.querySelectorAll('[data-testid="node-config-form"] :is(input, textarea, button)[id]')].map((el) => el.id);

	it('drops every field of the node before, whose filter fades out', async () => {
		playing();
		const { container, rerender } = inspector({ kind: 'node', id: 'orders' });
		expect(controls(container)).toContain('node-orders-limit');
		await settled();
		await rerender({ selected: { kind: 'node', id: 'respond' } });
		await settled();
		expect(controls(container).length).toBeGreaterThan(0);
		expect(controls(container).filter((id) => !id.startsWith('node-respond-'))).toEqual([]);
	});

	it('draws one node at a time while an exit would still be playing', async () => {
		playing(60_000);
		const { container, rerender } = inspector({ kind: 'node', id: 'orders' });
		await settled();
		await rerender({ selected: { kind: 'node', id: 'respond' } });
		expect(controls(container).filter((id) => !id.startsWith('node-respond-'))).toEqual([]);
		await rerender({ selected: null });
		expect(controls(container).filter((id) => !id.startsWith('trigger-'))).toEqual([]);
	});

	it('draws one trigger, and one kind of event, at a time', async () => {
		playing(60_000);
		const withTrigger = (type: string, config: Record<string, unknown>) => ({ ...joinFlow, trigger: { type, config } });
		const { container, rerender } = inspector(null, {
			definition: withTrigger('trigger.event', { schema: 'orders', event: 'after_create' }),
		});
		await fireEvent.click(container.querySelector('#trigger-event') as HTMLElement);
		await settled();
		await rerender({ definition: withTrigger('trigger.event', { kind: 'system' }) });
		expect(controls(container)).not.toContain('trigger-event');
		expect(controls(container)).toContain('trigger-name');
		await fireEvent.click(container.querySelector('#trigger-name') as HTMLElement);
		await settled();
		await rerender({ definition: withTrigger('trigger.http', { method: 'GET', auth: 'auth' }) });
		expect(controls(container)).not.toContain('trigger-name');
		expect(controls(container)).toContain('trigger-method');
	});

	it('draws the grid or the text of data typed in place, never both', async () => {
		playing(60_000);
		const typed = (config: Record<string, unknown>) => ({ ...joinFlow, nodes: [{ id: 'data', type: 'data.inline', name: 'Data', position: { x: 0, y: 0 }, config }], edges: [] });
		const { queryByTestId, container, rerender } = inspector(
			{ kind: 'node', id: 'data' },
			{ definition: typed({ format: 'table', columns: ['id'], rows: [['1']] }) },
		);
		await settled();
		expect(container.querySelector('table')).toBeTruthy();
		await rerender({ definition: typed({ format: 'json', content: '[]' }) });
		expect(queryByTestId('code-editor')).toBeTruthy();
		expect(container.querySelector('table')).toBeNull();
	});

	it('leaves a half-typed key behind with the node it was typed for', async () => {
		const { container, rerender } = inspector({ kind: 'node', id: 'orders' }, { schemas: [] });
		await fireEvent.input(container.querySelector('#node-orders-filters-new') as HTMLElement, { target: { value: 'region' } });
		await rerender({ selected: { kind: 'node', id: 'shipments' } });
		expect((container.querySelector('#node-shipments-filters-new') as HTMLInputElement).value).toBe('');
	});

	it('opens the picker of the next node on its own value, not on the custom one chosen before', async () => {
		const { container, rerender } = inspector({ kind: 'node', id: 'orders' });
		await chooseCustom(container, '#node-orders-schema');
		expect(container.querySelector('#node-orders-schema-custom')).toBeTruthy();
		await rerender({ selected: { kind: 'node', id: 'shipments' } });
		expect(container.querySelector('#node-shipments-schema')).toBeTruthy();
		expect(container.querySelector('#node-shipments-schema-custom')).toBeNull();
	});

	it.each([
		[
			'the other kind of event',
			fixtureCatalog,
			{ type: 'trigger.event', config: { kind: 'content', schema: 'orders', event: 'after_create' } },
			{ type: 'trigger.event', config: { kind: 'system' } },
		],
		[
			'another trigger',
			[...fixtureCatalog, ...['trigger.one', 'trigger.two'].map(watching)],
			{ type: 'trigger.one', config: { schema: 'orders' } },
			{ type: 'trigger.two', config: {} },
		],
	])('opens the picker of %s on its own value, not on the custom one chosen before', async (_, catalog, before, after) => {
		const { container, rerender } = inspector(null, { catalog, definition: { ...joinFlow, trigger: before } });
		await chooseCustom(container, '#trigger-schema');
		expect(container.querySelector('#trigger-schema-custom')).toBeTruthy();
		await rerender({ definition: { ...joinFlow, trigger: after } });
		expect(container.querySelector('#trigger-schema')).toBeTruthy();
		expect(container.querySelector('#trigger-schema-custom')).toBeNull();
	});

	it('draws the form of the new type when an undo gives a node another type under the same id', async () => {
		playing(60_000);
		const { container, rerender } = inspector({ kind: 'node', id: 'orders' });
		await settled();
		const orders = definition.nodes.find((n) => n.id === 'orders')!;
		const respond = definition.nodes.find((n) => n.id === 'respond')!;
		const retyped = { ...orders, type: respond.type, config: respond.config };
		await rerender({ definition: { ...definition, nodes: definition.nodes.map((n) => (n === orders ? retyped : n)) } });
		const own = inspector({ kind: 'node', id: 'respond' });
		expect(controls(container)).toEqual(controls(own.container).map((id) => id.replace('node-respond-', 'node-orders-')));
	});

	it('draws one trigger at a time while the selected node is no longer in the flow', async () => {
		playing(60_000);
		const gone: Selection = { kind: 'node', id: 'gone' };
		const { container, rerender } = inspector(gone, { definition: joinFlow });
		await fireEvent.click(container.querySelector('#trigger-method') as HTMLElement);
		await settled();
		await rerender({ definition: { ...joinFlow, trigger: { type: 'trigger.cron', config: { schedule: '0 6 * * *' } } } });
		expect(controls(container)).toContain('trigger-schedule');
		expect(controls(container)).not.toContain('trigger-method');
	});
});

describe('FlowInspector writes to the node its fields were drawn for', () => {
	const catalog: NodeSpec[] = [
		...fixtureCatalog,
		{
			...(fixtureCatalog.find((s) => s.type === 'content.query') as NodeSpec),
			type: 'http.call',
			label: 'HTTP call',
			config_schema: { type: 'object', properties: { body: {}, headers: { type: 'object', additionalProperties: { type: 'string' } } } },
		},
	];
	const call = (id: string, x: number) => ({ id, type: 'http.call', name: id, position: { x, y: 0 }, config: { body: { from: id }, headers: { Accept: id } } });
	const flow = { ...joinFlow, nodes: [call('one', 0), call('two', 300)], edges: [{ from: 'one', to: 'two' }] };

	function host(first: Selection = { kind: 'node', id: 'one' }) {
		const { container, component } = render(InspectorHost, { props: { flow, first, catalog } });
		const field = (id: string) => container.querySelector(`#${id}`) as HTMLInputElement;
		const configs = () => Object.fromEntries(component.held().definition.nodes.map((n) => [n.id, n.config]));
		return { container, component, field, configs };
	}

	/** Types into a field and moves the selection before it loses focus, the order a press on the canvas gives. */
	async function typeThenSelect(h: ReturnType<typeof host>, id: string, text: string, next: Selection) {
		const el = h.field(id);
		el.focus();
		el.value = text;
		h.component.select(next);
		el.dispatchEvent(new Event('change', { bubbles: true }));
		el.blur();
		await tick();
	}

	it.each([
		['another node', { kind: 'node', id: 'two' } as Selection],
		['the trigger', null],
	])('keeps typed JSON when %s is pressed next', async (_, next) => {
		const h = host();
		await typeThenSelect(h, 'node-one-body', '{"typed":true}', next);
		expect(h.configs()).toEqual({ one: { body: { typed: true }, headers: { Accept: 'one' } }, two: flow.nodes[1].config });
		expect(h.component.held().selected).toEqual(next);
	});

	it('keeps a typed map value with its node', async () => {
		const h = host();
		await typeThenSelect(h, 'node-one-headers-v0', 'text/plain', { kind: 'node', id: 'two' });
		expect(h.configs()).toEqual({ one: { body: { from: 'one' }, headers: { Accept: 'text/plain' } }, two: flow.nodes[1].config });
	});

	it('writes to its own node when the field is gone before it loses focus', async () => {
		const h = host();
		const el = h.field('node-one-body');
		el.value = '{"typed":true}';
		h.component.select({ kind: 'node', id: 'two' });
		await tick();
		el.dispatchEvent(new FocusEvent('blur'));
		await tick();
		expect(h.configs()).toEqual({ one: { body: { typed: true }, headers: { Accept: 'one' } }, two: flow.nodes[1].config });
	});

	it('writes nothing for a node that left the flow', async () => {
		const h = host();
		const el = h.field('node-one-body');
		const without = { ...flow, nodes: [flow.nodes[1]], edges: [] };
		h.component.replace(without);
		await tick();
		el.dispatchEvent(new FocusEvent('blur'));
		await tick();
		expect(h.component.held().definition).toBe(without);
	});

	it('writes nothing into a node that took its id with another type', async () => {
		const h = host();
		const el = h.field('node-one-body');
		const retyped = { ...flow, nodes: [{ ...flow.nodes[0], type: 'content.query', config: { schema: 'orders' } }, flow.nodes[1]] };
		h.component.replace(retyped);
		await tick();
		el.value = '{"typed":true}';
		el.dispatchEvent(new FocusEvent('blur'));
		await tick();
		expect(h.component.held().definition).toBe(retyped);
	});

	it('gives a new id to the node it was typed for and leaves the pressed one selected', async () => {
		const h = host();
		await fireEvent.click(h.container.querySelector('[aria-expanded]') as HTMLElement);
		await typeThenSelect(h, 'node-id', 'first', { kind: 'node', id: 'two' });
		const { definition, selected } = h.component.held();
		expect(definition.nodes.map((n) => n.id)).toEqual(['first', 'two']);
		expect(definition.edges).toEqual([{ from: 'first', to: 'two' }]);
		expect(selected).toEqual({ kind: 'node', id: 'two' });
	});

	it('keeps the fields, and a half-typed key, through a new id', async () => {
		const h = host();
		await fireEvent.input(h.field('node-one-headers-new'), { target: { value: 'X-Half' } });
		await fireEvent.click(h.container.querySelector('[aria-expanded]') as HTMLElement);
		const body = h.field('node-one-body');
		await fireEvent.change(h.field('node-id'), { target: { value: 'first' } });
		expect(h.component.held().selected).toEqual({ kind: 'node', id: 'first' });
		expect(h.field('node-first-body')).toBe(body);
		expect(h.field('node-first-headers-new').value).toBe('X-Half');
		body.value = '{"typed":true}';
		await fireEvent.blur(body);
		expect(h.configs()).toEqual({ first: { body: { typed: true }, headers: { Accept: 'one' } }, two: flow.nodes[1].config });
	});

	it('draws a new form when a renamed node comes back with another type', async () => {
		const h = host();
		await fireEvent.click(h.container.querySelector('[aria-expanded]') as HTMLElement);
		await fireEvent.change(h.field('node-id'), { target: { value: 'first' } });
		const name = h.field('node-name');
		const { definition } = h.component.held();
		h.component.replace({ ...definition, nodes: [{ ...definition.nodes[0], type: 'content.query', config: {} }, definition.nodes[1]] });
		await tick();
		expect(h.field('node-name')).not.toBe(name);
	});

	it('keeps Advanced open from one node to the next', async () => {
		const h = host();
		await fireEvent.click(h.container.querySelector('[aria-expanded]') as HTMLElement);
		h.component.select({ kind: 'node', id: 'two' });
		await tick();
		expect(h.field('node-id').value).toBe('two');
		expect(h.container.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true');
	});
});
