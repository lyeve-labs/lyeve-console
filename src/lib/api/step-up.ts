/**
 * The confirmation the engine asks before a write a stolen session should not
 * be enough to make: an API key, a directory's bearer token, a new super
 * admin, a password set on an account or a deleted tenant. The person answers
 * with the current code from their authenticator app when their account has
 * two-factor authentication, and with their password when it does not. It is
 * the same confirmation issuing an admin token asks, and the engine words its
 * refusals the same way, so this reads them through `describeRefusal`.
 */
import { ApiError, type HttpClient } from '@lyeve-labs/client';
import { describeRefusal } from './admin-tokens';

/** The field the confirmation is answered in. */
export type StepUpStep = 'password' | 'mfa_code';

/**
 * Whether the engine will ask for a code. An unreadable status asks for the
 * password, and a refusal that names the code switches the form.
 */
export function mfaEnrolled(client: HttpClient): Promise<boolean> {
	return client
		.get<{ enabled: boolean }>('/api/admin/mfa/status')
		.then((s) => s.enabled === true)
		.catch(() => false);
}

/**
 * The answer `StepUpField` posted, as the body keys the engine reads, or what
 * to tell the person when it is empty. `passwordKey` is the form field and the
 * body key the password travels in, for a form whose `password` is a new one.
 */
export function stepUpAnswer(
	data: FormData,
	passwordKey = 'password'
): { step: StepUpStep; body: Record<string, string> } | { step: StepUpStep; missing: string } {
	if (data.get('step') === 'mfa_code') {
		const code = String(data.get('mfa_code') ?? '').trim();
		return code
			? { step: 'mfa_code', body: { mfa_code: code } }
			: { step: 'mfa_code', missing: 'Enter the current code from your authenticator app.' };
	}
	const password = String(data.get(passwordKey) ?? '');
	return password
		? { step: 'password', body: { [passwordKey]: password } }
		: { step: 'password', missing: 'Enter your current password.' };
}

/** The engine's sentences for a confirmation it refused. */
const STEP_UP_REFUSAL =
	/^mfa_code is required|MFA code is not valid|already used|password is not valid|^password is required|^Too many (MFA|failed password) attempts|signed-in session/i;

/** A refused confirmation, as the form shows it on `StepUpField`. */
export interface StepUpFailure {
	status: number;
	message: string;
	/** The account has nothing to confirm with, so no answer in the field helps. */
	noFactor: boolean;
	/** The engine asked for a code, so the field switches to one. */
	needsMfa: boolean;
}

/**
 * The engine's refusal of the confirmation, or null when `err` is any other
 * refusal and the page's own handling applies.
 */
export function stepUpFailure(err: unknown, step: StepUpStep): StepUpFailure | null {
	if (!(err instanceof ApiError) || (err.status !== 403 && err.status !== 429)) return null;
	const message = err.message.trim();
	if (!STEP_UP_REFUSAL.test(message)) return null;
	const r = describeRefusal(err.status, message, step);
	return {
		status: err.status,
		message: r.fields.mfa_code ?? r.fields.password ?? r.error,
		noFactor: /signed-in session/i.test(message),
		needsMfa: !!r.needsMfa || step === 'mfa_code',
	};
}

/** What a refused write answers. `step` is set once the engine has asked who is at the session. */
export interface ConfirmFailure {
	action: string;
	error?: string;
	fields?: { step_up?: string };
	step?: StepUpStep;
}
