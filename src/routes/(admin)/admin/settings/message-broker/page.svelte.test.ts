// @vitest-environment jsdom
import { render, cleanup } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ refreshAll: vi.fn(async () => {}) }));

import BrokerPage from './+page.svelte';
import type { BrokerStatus } from '#lib/api/messagebroker.ts';

afterEach(cleanup);

function said(c: HTMLElement): string {
	return (c.textContent ?? '').replace(/\s+/g, ' ');
}

function status(over: Partial<BrokerStatus> = {}): BrokerStatus {
	return {
		backend: 'nats',
		connected: true,
		degraded: false,
		target: 'nats://broker.example.com:4222',
		stream: 'LYEVE',
		tls: true,
		published: 100,
		failed: 0,
		dropped: 0,
		last_publish_at: '2026-09-22T10:00:00Z',
		...over,
	};
}

const props = (over: Record<string, unknown> = {}) => ({
	data: {
		status: status(),
		gate: { state: 'ok' },
		licensed: true,
		permitted: true,
		...over,
	} as never,
});

describe('the gate', () => {
	it('shows the license refusal when the engine refuses the routes', () => {
		const { container } = render(BrokerPage, {
			props: props({ gate: { state: 'locked', upgradeUrl: '' }, status: null }),
		});
		expect(said(container)).toContain('Not included in your license');
	});

	it('explains the refusal to an admin who may not read it', () => {
		const { container } = render(BrokerPage, {
			props: props({ permitted: false, status: null }),
		});
		expect(said(container)).toContain('Only a super admin can see the broker status');
	});

	// The worst thing this page can do is report a failed read as a working
	// broker, which is exactly what the operator came to check.
	it('reports a failed read as a failure, not as a healthy broker', () => {
		const { container } = render(BrokerPage, {
			props: props({ gate: { state: 'error', message: 'The broker status could not be read.' }, status: null }),
		});
		expect(said(container)).toContain('could not be read');
		expect(said(container)).not.toContain('Publishing');
	});
});

describe('what the numbers mean', () => {
	// Without an outbox a refused event is gone, and the reader needs to know
	// the content behind it is still saved.
	it('says a refused event is not retried and its content was saved', () => {
		const { container } = render(BrokerPage, {
			props: props({ status: status({ failed: 12 }) }),
		});
		const text = said(container);
		expect(text).toContain('refused 12 events');
		expect(text).toContain('Refused events are not retried, but the content changes behind them were all saved.');
	});

	it('separates having nowhere to send from being refused', () => {
		const { container } = render(BrokerPage, {
			props: props({ status: status({ published: 0, dropped: 8, connected: false }) }),
		});
		const text = said(container);
		expect(text).toContain('were dropped because no broker connection');
		expect(text).toContain("Check this engine's broker configuration.");
	});

	it('names the license as the cause rather than the broker', () => {
		const { container } = render(BrokerPage, {
			props: props({ status: status({ degraded: true, dropped: 40, published: 0 }) }),
		});
		const text = said(container);
		expect(text).toContain('Your license does not include the message broker, so events are dropped instead of published.');
	});

	// A counter that was reset is not a quiet week, and a reader comparing
	// today's number to yesterday's needs to know which it is.
	it('says that a restart or a change of broker starts the counters again', () => {
		const { container } = render(BrokerPage, { props: props() });
		expect(said(container)).toContain('Counted since the engine last started or last connected with new broker settings.');
	});

	// The outbox figures come from a table, so a restart leaves them standing.
	it('keeps the outbox figures out of what a reset clears', () => {
		const outbox = 'Waiting and lost events are current outbox counts, which neither of these resets.';
		const { container } = render(BrokerPage, {
			props: props({ status: status({ published: 0, outbox: { enabled: true, available: true, pending: 0, dead: 2 } }) }),
		});
		expect(said(container)).toContain(outbox);
		cleanup();
		expect(said(render(BrokerPage, { props: props() }).container)).not.toContain(outbox);
	});

	it.each([true, false])('gives refused attempts no other window in the alert, outbox counts available: %s', (available) => {
		const { container } = render(BrokerPage, {
			props: props({
				status: status({
					failed: 4,
					outbox: { enabled: true, available, pending: 2, dead: 0 },
				}),
			}),
		});
		const text = said(container);
		expect(text).toContain('The broker refused 4 publish attempts. The outbox retries');
		expect(text.match(/since the engine last started/g)).toHaveLength(1);
	});
});

/*
 * With EVENT_BUS unset or noop, the plugin hands each event to a publisher
 * that discards it, counts it as published and reports itself connected.
 * None of that reached a broker, so the page must not say it did.
 */
describe('an engine with no broker', () => {
	const none = (backend: string) =>
		props({ status: status({ backend, target: '', stream: '', tls: false, published: 25 }) });

	it.each(['', 'noop'])('claims no delivery with backend "%s"', (backend) => {
		const { container } = render(BrokerPage, none(backend));
		const text = said(container);
		expect(text).not.toContain('reached the broker');
		expect(text).not.toContain('Publishing');
		expect(text).toContain('No broker, events are discarded');
		expect(text).toContain('Published counts events that were discarded');
	});

	it('states no connection or TLS setting', () => {
		const { container } = render(BrokerPage, none(''));
		const row = (name: string) =>
			[...container.querySelectorAll('th')].find((th) => th.textContent?.trim() === name)?.nextElementSibling?.textContent?.trim();
		expect(row('Connected')).toBe('-');
		expect(row('TLS')).toBe('-');
	});

	// Events dropped under a lapsed license stay in the count after a renewal.
	it('blames no broken connection for a dropped event', () => {
		const { container } = render(BrokerPage, props({ status: status({ backend: '', target: '', stream: '', tls: false, connected: false, published: 0, dropped: 3 }) }));
		expect(said(container)).not.toContain('no broker connection was open');
	});

	it('gives the time of the last event beside a count, and says that nothing was published beside none', () => {
		const last = (over: Partial<BrokerStatus>) => {
			const { container } = render(BrokerPage, props({ status: status({ backend: '', target: '', stream: '', tls: false, ...over }) }));
			return [...container.querySelectorAll('th')].find((th) => th.textContent?.trim() === 'Last publish')?.nextElementSibling?.textContent?.trim();
		};
		expect(last({ published: 11 })).toMatch(/^Last event .*2026/);
		cleanup();
		expect(last({ published: 0, last_publish_at: undefined })).toBe('No events published yet');
	});

	it('still states the delivery rate with a broker', () => {
		const { container } = render(BrokerPage, props({ status: status({ published: 9, failed: 1 }) }));
		expect(said(container)).toContain('90% of attempts reached the broker.');
	});
});

describe('the connection', () => {
	it('shows the target the engine already redacted', () => {
		const { container } = render(BrokerPage, {
			props: props({ status: status({ target: 'nats://%28redacted%29@broker:4222' }) }),
		});
		expect(said(container)).toContain('redacted');
	});

	it('marks a plaintext connection', () => {
		const { container } = render(BrokerPage, { props: props({ status: status({ tls: false }) }) });
		expect(said(container)).toContain('Off');
	});

	it('says nothing has been published rather than printing an empty date', () => {
		const { container } = render(BrokerPage, {
			props: props({ status: status({ published: 0, last_publish_at: null }) }),
		});
		expect(said(container)).toContain('No events published yet');
	});
});

describe('where the broker is set', () => {
	it('names EVENT_BUS alone in one sentence when no broker is set', () => {
		const { container } = render(BrokerPage, props({ status: status({ backend: '' }) }));
		const text = said(container);
		expect(text).toContain('through EVENT_BUS. Set it as an environment variable');
		expect(text).not.toContain('EVENT_BUS .');
	});

	it('names every setting the backend reads', () => {
		const { container } = render(BrokerPage, props({ status: status({ backend: 'rabbitmq' }) }));
		expect(said(container)).toContain(
			'through EVENT_BUS and RABBITMQ_URL, RABBITMQ_TLS, RABBITMQ_TLS_CA_FILE. Set them as environment variables'
		);
	});
});

describe('the outbox', () => {
	it('leads with the lost and waiting events and words failures as attempts', () => {
		const { container } = render(BrokerPage, {
			props: props({ status: status({ failed: 40, outbox: { enabled: true, available: true, pending: 3, dead: 2 } }) }),
		});
		const text = said(container);
		expect(text).toContain('2 events failed every retry and never reached the broker.');
		expect(text).toContain('3 events are waiting in the outbox.');
		expect(text).toContain('refused 40 publish attempts');
		expect(text).not.toContain('fire and forget');
		expect(text).toContain('Lost after every attempt');
	});

	it('drops the refusing badge once every refused attempt was delivered', () => {
		const { container } = render(BrokerPage, {
			props: props({ status: status({ failed: 5, outbox: { enabled: true, available: true, pending: 0, dead: 0 } }) }),
		});
		expect(said(container)).not.toContain('The broker is refusing events');
	});
});

describe('the broker page links under a finger', () => {
	const hasHitArea = (el: Element | null) => !!el && ['relative', 'hit-area'].every((c) => el.classList.contains(c));

	it('gives Open flows a touch hit area', () => {
		const { getByRole } = render(BrokerPage, props());
		expect(hasHitArea(getByRole('link', { name: 'Open flows' }))).toBe(true);
	});
});
