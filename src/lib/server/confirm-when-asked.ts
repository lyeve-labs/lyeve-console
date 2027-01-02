import { fail } from '@sveltejs/kit';
import { actionFailure, tagged } from '#lib/server/action-error.ts';
import { stepUpAnswer, stepUpFailure, type StepUpStep } from '#lib/api/step-up.ts';

/**
 * Runs a write that a newer engine asks the person to confirm and an older
 * one does not. An older engine refuses a body with a field it does not know,
 * so the first try sends no confirmation. When the engine asks for one, the
 * form shows `StepUpField` and posts again with the answer.
 *
 * It answers null once the write lands, and otherwise the failure to return.
 */
export async function confirmWhenAsked(
	form: FormData,
	action: string,
	write: (answer: Record<string, string>) => Promise<unknown>,
	fallback: string
) {
	let step: StepUpStep | undefined;
	let body: Record<string, string> = {};
	if (form.has('step')) {
		const answer = stepUpAnswer(form, 'current_password');
		step = answer.step;
		if ('missing' in answer) {
			return fail(400, { action, error: 'Check the highlighted field.', fields: { step_up: answer.missing }, step });
		}
		body = answer.body;
	}
	try {
		await write(body);
		return null;
	} catch (err) {
		const refused = stepUpFailure(err, step ?? 'password');
		if (refused?.noFactor) return fail(refused.status, { action, error: refused.message });
		if (refused) {
			return fail(refused.status, {
				action,
				error: step ? 'Check the highlighted field.' : 'Confirm it is you, then save again.',
				fields: { step_up: refused.message },
				step: refused.needsMfa ? ('mfa_code' as const) : ('password' as const),
			});
		}
		const failed = tagged(action, actionFailure(err, fallback));
		// The field stays for the next try, which the engine asks to confirm too.
		return step ? fail(failed.status, { ...failed.data, step }) : failed;
	}
}
