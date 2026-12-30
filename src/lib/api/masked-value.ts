/**
 * The refusal of a write that holds a masked value, such as
 * `[redacted-email]`. The masking plugin answers it to any JSON write, so a
 * form that words a 422 itself reads this first, or it names a cause the
 * write does not have.
 */
import { str } from './narrow';

export interface MaskedValueRefusal {
	/** The engine's own sentence, which says what to do. */
	message: string;
	/** Where in the body the value is, as a dotted path such as `definition.nodes.0.config.to`. */
	path: string;
}

/** The refusal a thrown error carries, or null for any other failure. An error may hold its body as text. */
export function maskedValueOf(err: unknown): MaskedValueRefusal | null {
	if (!(err instanceof Error) || (err as { status?: unknown }).status !== 422) return null;
	let body = (err as { body?: unknown }).body;
	if (typeof body === 'string') {
		try {
			body = JSON.parse(body);
		} catch {
			return null;
		}
	}
	return maskedValueIn(body);
}

/** The refusal in a 422 body, or null for a body of any other kind. */
export function maskedValueIn(body: unknown): MaskedValueRefusal | null {
	if (!body || typeof body !== 'object') return null;
	const { code, error, field } = body as Record<string, unknown>;
	if (code !== 'masked_value' || !str(error)) return null;
	return { message: str(error), path: str(field) };
}

/** The sentence for a form that has no control to mark, with the path of the value when it is known. */
export function maskedValueText({ message, path }: MaskedValueRefusal): string {
	return path ? `${message} The field is ${path}.` : message;
}
