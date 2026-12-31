import { describe, expect, it } from 'vitest';
import { pluginSettings, settingForms, settingMatches, whyFixed } from './config-forms';

describe('settingForms', () => {
	it('writes the environment name and the file key', () => {
		expect(settingForms('DATABASE_URL')).toEqual({ env: 'DATABASE_URL=<value>', file: 'database_url: <value>' });
		expect(settingForms('jwt_expiry_secs', '900')).toEqual({ env: 'JWT_EXPIRY_SECS=900', file: 'jwt_expiry_secs: 900' });
	});
});

describe('settingMatches', () => {
	const s = { key: 'JWT_EXPIRY_SECS', description: 'Access token lifetime, in seconds.' };
	it('matches the name or what the setting does', () => {
		expect(settingMatches(s, 'jwt')).toBe(true);
		expect(settingMatches(s, 'token lifetime')).toBe(true);
		expect(settingMatches(s, 'database')).toBe(false);
		expect(settingMatches(s, '  ')).toBe(true);
		expect(settingMatches({ key: 'X' }, 'lifetime')).toBe(false);
	});
});

describe('whyFixed', () => {
	const origin = '/etc/lyeve.yaml:3';
	const anyPlace = 'This cannot be changed here. Set it in the environment or the configuration file, then restart the engine.';
	const variable = 'This cannot be changed here. Set its environment variable, then restart the engine.';

	it.each([
		['operator', anyPlace],
		['boot', anyPlace],
		['env_only', variable],
		[undefined, variable],
	])('names each place that sets an unset one pinned by %s', (pinned_by, sentence) => {
		expect(whyFixed({ source: 'default', pinned_by })).toBe(sentence);
	});

	it.each(['env', 'operator', 'boot', 'env_only', undefined])('never sends one a variable holds to the file, pinned by %s', (pinned_by) => {
		expect(whyFixed({ source: 'env', pinned_by })).toBe('Set by an environment variable, which always wins.');
	});

	it.each([
		['file', `Set in ${origin}. Tag the value !overridable there to edit it here.`],
		['operator', `Set in ${origin}. Change it there, then restart the engine.`],
		['boot', `Set in ${origin}. Change it there, then restart the engine.`],
		['env_only', variable],
		[undefined, variable],
	])('offers the tag for a file value only where it works, pinned by %s', (pinned_by, sentence) => {
		expect(whyFixed({ source: 'file', origin, pinned_by })).toBe(sentence);
	});

	it('names the configuration file when the engine does not say which', () => {
		expect(whyFixed({ source: 'file', pinned_by: 'boot' })).toBe('Set in the configuration file. Change it there, then restart the engine.');
	});
});

describe('pluginSettings', () => {
	const listed = [
		{ key: 'SMTP_HOST', source: 'env', editable: false, value: 'mail' },
		{ key: 'JWT_EXPIRY_SECS', source: 'default', editable: true, description: 'Access token lifetime.' },
	];
	const schema = {
		properties: {
			smtp_host: { description: 'The relay host.' },
			'smtp.port': { description: 'The relay port.', default: 587 },
			smtp_password: { description: 'The relay password.', format: 'password' },
		},
	};

	it('adds the keys nothing has read yet, as unset and editable', () => {
		const { settings, keys } = pluginSettings(listed, schema);
		expect(keys).toEqual(['SMTP_HOST', 'SMTP_PORT', 'SMTP_PASSWORD']);
		expect(settings.find((s) => s.key === 'SMTP_PORT')).toMatchObject({ source: 'default', editable: true, default: '587' });
		expect(settings.find((s) => s.key === 'SMTP_PASSWORD')?.secret).toBe(true);
	});

	it('keeps where a listed key came from, and fills only a missing description', () => {
		const { settings } = pluginSettings(listed, schema);
		expect(settings.find((s) => s.key === 'SMTP_HOST')).toMatchObject({ source: 'env', editable: false, value: 'mail', description: 'The relay host.' });
		expect(settings.find((s) => s.key === 'JWT_EXPIRY_SECS')?.description).toBe('Access token lifetime.');
	});

	it('changes nothing without a schema', () => {
		expect(pluginSettings(listed, null)).toEqual({ settings: listed, keys: [] });
	});
});
