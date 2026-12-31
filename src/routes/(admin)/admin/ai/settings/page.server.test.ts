import { describe, expect, it } from 'vitest';
import { actions, load } from './+page.server';
import { fixtureSettings } from '#lib/components/ai/test-support/fixtures.ts';
import { actionEvent, formOf, json, loadEvent, refused, sentBody } from '#lib/components/ai/test-support/events.ts';

const path = '/admin/ai/settings';
type Loaded = Exclude<Awaited<ReturnType<typeof load>>, void>;

describe('admin/ai/settings load', () => {
	it('reads the retention window from the engine configuration for a super admin', async () => {
		const { event } = loadEvent(
			{ '/api/admin/config': () => json({ settings: [{ key: 'AI_TRANSCRIPT_RETENTION', source: 'admin', value: '168h', editable: true }] }) },
			{ path }
		);
		const out = (await load(event)) as Loaded;
		expect(out.instanceReadable).toBe(true);
		expect(out.instance).toEqual([
			{ key: 'ai_transcript_retention', value: '168h', source: 'admin', editable: true },
			{ key: 'ai_transcripts_enabled', value: 'true', source: 'default', editable: false },
		]);
	});

	it('finds the stored values under the upper-case names the engine lists them by', async () => {
		const { event } = loadEvent(
			{
				'/api/admin/config': () =>
					json({
						settings: [
							{ key: 'AI_TRANSCRIPT_RETENTION', source: 'admin', value: '48h', editable: true },
							{ key: 'AI_TRANSCRIPTS_ENABLED', source: 'admin', value: 'false', editable: true },
						],
					}),
			},
			{ path }
		);
		const out = (await load(event)) as Loaded;
		expect(out.instance).toEqual([
			{ key: 'ai_transcript_retention', value: '48h', source: 'admin', editable: true },
			{ key: 'ai_transcripts_enabled', value: 'false', source: 'admin', editable: true },
		]);
	});

	it('shows the defaults, named as such, when the configuration cannot be read or the role cannot ask', async () => {
		const refusedRead = loadEvent({ '/api/admin/config': () => refused(500, 'boom') }, { path });
		const a = (await load(refusedRead.event)) as Loaded;
		expect(a.instanceReadable).toBe(false);
		expect(a.instance[0]).toEqual({ key: 'ai_transcript_retention', value: '720h', source: 'default', editable: false });

		const admin = loadEvent({ '/api/admin/config': () => json({ settings: [] }) }, { path, roles: ['admin'] });
		const b = (await load(admin.event)) as Loaded;
		expect(b.instanceReadable).toBe(false);
		expect(admin.calls.some((c) => c.url.includes('/api/admin/config'))).toBe(false);
	});
});

describe('admin/ai/settings actions', () => {
	it('sends only the switch the form named', async () => {
		const { event, calls } = actionEvent(
			{ '/api/admin/ai/settings': () => json({ ...fixtureSettings, transcripts_enabled: false }) },
			formOf({ transcripts_enabled: 'false' }),
			{ path, roles: ['admin'] }
		);
		const out = await actions.save(event);
		expect(out).toMatchObject({ scope: 'switch', settings: { transcripts_enabled: false } });
		expect(sentBody(calls, '/api/admin/ai/settings')).toEqual({ transcripts_enabled: false });
	});

	it('sends the assistant switch alone', async () => {
		const { event, calls } = actionEvent(
			{ '/api/admin/ai/settings': () => json({ ...fixtureSettings, assistant_enabled: false }) },
			formOf({ assistant_enabled: 'false' }),
			{ path, roles: ['admin'] }
		);
		const out = await actions.save(event);
		expect(out).toMatchObject({ scope: 'switch', settings: { assistant_enabled: false } });
		expect(sentBody(calls, '/api/admin/ai/settings')).toEqual({ assistant_enabled: false });
	});

	it('turns the tenant switch on from the off panel', async () => {
		const { event, calls } = actionEvent({ '/api/admin/ai/settings': () => json(fixtureSettings) }, formOf({ enabled: 'true' }), { path });
		await actions.save(event);
		expect(sentBody(calls, '/api/admin/ai/settings')).toEqual({ enabled: true });
	});

	it('names the license on a 402 and the role on a 403', async () => {
		const locked = actionEvent({ '/api/admin/ai/settings': () => refused(402, 'payment_required') }, formOf({ enabled: 'false' }), { path });
		expect(await actions.save(locked.event)).toMatchObject({ status: 400, data: { error: 'Your license does not include AI.' } });
		const forbidden = actionEvent({ '/api/admin/ai/settings': () => refused(403, 'insufficient permissions') }, formOf({ enabled: 'false' }), { path });
		expect(await actions.save(forbidden.event)).toMatchObject({
			status: 403,
			data: { error: 'Only an admin or a super admin can change this.' },
		});
	});

	it('keeps driver text out of a switch save that meets an outage', async () => {
		const down = actionEvent({ '/api/admin/ai/settings': () => refused(503, 'pq: connection refused') }, formOf({ enabled: 'false' }), { path });
		const out = await actions.save(down.event);
		expect(out).toMatchObject({ status: 400, data: { scope: 'switch' } });
		expect(JSON.stringify(out)).not.toContain('pq:');
		const gone = actionEvent({ '/api/admin/ai/settings': () => Promise.reject(new TypeError('fetch failed')) }, formOf({ enabled: 'false' }), { path });
		expect(await actions.save(gone.event)).toMatchObject({ status: 400, data: { error: 'Check whether your change was saved, then try again.' } });
	});

	it('names no raw text when the retention save meets an outage', async () => {
		const down = actionEvent({ '/api/admin/config': () => refused(503, 'pq: connection refused') }, formOf({ key: 'ai_transcript_retention', value: '48h' }), { path });
		const out = await actions.config(down.event);
		expect(out).toMatchObject({ status: 503, data: { scope: 'config' } });
		expect(JSON.stringify(out)).not.toContain('pq:');
		const gone = actionEvent({ '/api/admin/config': () => Promise.reject(new TypeError('fetch failed')) }, formOf({ key: 'ai_transcript_retention', value: '48h' }), { path });
		expect(await actions.config(gone.event)).toMatchObject({ status: 500, data: { error: 'Check whether your change was saved, then try again.' } });
	});

	it('reads a save the engine refuses whole, which answers 409 with no error field', async () => {
		const { event } = actionEvent(
			{
				'/api/admin/config': () =>
					json({ refused: [{ key: 'ai_transcript_retention', reason: 'set by the environment', origin: 'AI_TRANSCRIPT_RETENTION' }] }, 409),
			},
			formOf({ key: 'ai_transcript_retention', value: '48h' }),
			{ path }
		);
		expect(await actions.config(event)).toMatchObject({ status: 409, data: { error: 'set by the environment (AI_TRANSCRIPT_RETENTION)' } });
	});

	it('writes the retention window through the configuration route and refuses a bad duration', async () => {
		const ok = actionEvent({ '/api/admin/config': () => json({ saved: [{ key: 'AI_TRANSCRIPT_RETENTION', value: '168h' }] }) }, formOf({ key: 'ai_transcript_retention', value: '168h' }), { path });
		expect(await actions.config(ok.event)).toEqual({ scope: 'config', key: 'ai_transcript_retention', success: true, value: '168h' });
		expect(sentBody(ok.calls, '/api/admin/config')).toEqual({ values: { ai_transcript_retention: '168h' } });

		const bad = actionEvent({}, formOf({ key: 'ai_transcript_retention', value: 'a week' }), { path });
		expect(await actions.config(bad.event)).toMatchObject({ status: 400, data: { error: expect.stringContaining('720h') } });

		for (const value of ['0h', '30m', '59.9m', '3599s', '0.5h']) {
			const short = actionEvent({}, formOf({ key: 'ai_transcript_retention', value }), { path });
			expect(await actions.config(short.event), value).toMatchObject({ status: 400, data: { error: 'Enter at least 1h, such as 720h.' } });
			expect(short.calls.map((c) => c.url), value).not.toContain('/api/admin/config');
		}
		for (const value of ['1h', '60m', '3600s']) {
			const least = actionEvent({ '/api/admin/config': () => json({ saved: [{ key: 'AI_TRANSCRIPT_RETENTION', value }] }) }, formOf({ key: 'ai_transcript_retention', value }), { path });
			expect(await actions.config(least.event), value).toMatchObject({ success: true, value });
		}

		const other = actionEvent({}, formOf({ key: 'jwt_secret', value: 'x' }), { path });
		expect(await actions.config(other.event)).toMatchObject({ status: 400 });
	});

	it('relays a refusal from the configuration route with where the value is set', async () => {
		const { event } = actionEvent(
			{ '/api/admin/config': () => json({ refused: [{ key: 'ai_transcript_retention', reason: 'set by the environment', origin: 'AI_TRANSCRIPT_RETENTION' }] }) },
			formOf({ key: 'ai_transcript_retention', value: '48h' }),
			{ path }
		);
		expect(await actions.config(event)).toMatchObject({ status: 409, data: { error: 'set by the environment (AI_TRANSCRIPT_RETENTION)' } });
	});
});
