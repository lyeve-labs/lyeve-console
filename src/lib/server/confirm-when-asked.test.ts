import { ApiError } from '@lyeve-labs/client';
import { describe, expect, it, vi } from 'vitest';
import { confirmWhenAsked } from './confirm-when-asked';

function form(fields: Record<string, string> = {}): FormData {
	const data = new FormData();
	for (const [k, v] of Object.entries(fields)) data.set(k, v);
	return data;
}

const refusing = (status: number, message: string) => vi.fn().mockRejectedValue(new ApiError(status, message, { error: message, code: 'x' }));
const run = (fields: Record<string, string>, write: (answer: Record<string, string>) => Promise<unknown>) =>
	confirmWhenAsked(form(fields), 'create', write, 'Could not create the provider. Try again.');

describe('confirmWhenAsked', () => {
	it('sends nothing extra to an engine that asks nothing', async () => {
		const write = vi.fn().mockResolvedValue({});
		expect(await run({}, write)).toBeNull();
		expect(write).toHaveBeenCalledWith({});
	});

	it('refuses an empty answer before it reaches the engine', async () => {
		const write = vi.fn();
		expect(await run({ step: 'password', current_password: '' }, write)).toMatchObject({
			status: 400,
			data: { fields: { step_up: 'Enter your current password.' }, step: 'password' },
		});
		expect(write).not.toHaveBeenCalled();
	});

	it('puts a wrong answer on the field', async () => {
		expect(await run({ step: 'password', current_password: 'no' }, refusing(403, 'The password is not valid.'))).toMatchObject({
			status: 403,
			data: { error: 'Check the highlighted field.', fields: { step_up: 'That password is not right.' }, step: 'password' },
		});
	});

	it('switches to the code when the account has an authenticator app', async () => {
		const out = await run({ step: 'password', current_password: 'mine' }, refusing(403, 'mfa_code is required: this account has MFA enrolled.'));
		expect(out).toMatchObject({ data: { step: 'mfa_code' } });
	});

	it('keeps the field on a refusal about something else', async () => {
		const out = await run({ step: 'password', current_password: 'mine' }, refusing(422, 'issuer_url must use https'));
		expect(out).toMatchObject({ data: { action: 'create', error: 'issuer_url must use https', step: 'password' } });
		expect(out?.data).not.toHaveProperty('fields');
	});

	it.each([
		"This account's only second factor is a passkey, which cannot confirm this change.",
		'This change needs a signed-in session whose account has a password or an authenticator app.',
	])('shows no field to an account that cannot answer: %s', async (sentence) => {
		const out = await run({}, refusing(403, sentence));
		expect(out?.data).toEqual({ action: 'create', error: sentence });
	});
});
