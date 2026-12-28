/** What the sign-in page shows while a passkey on another device is asked for. */
export type CrossDeviceWait =
	| { state: 'pending'; expiresAt: string }
	| { state: 'expired' }
	/** The account that approved cannot sign in on this site. */
	| { state: 'refused' }
	/** The status could not be read. The sign-in may still be waiting. */
	| { state: 'failed'; error: string };

/** The dependency the sign-in page's load is polled under. */
export const CROSS_DEVICE_DEPENDENCY = 'app:cross-device';

/** The form field that says which cross-device step a post to the sign-in page asks for. */
export const CROSS_DEVICE_FIELD = 'cross_device';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a value can be one of the engine's session ids. Nothing else is put in an engine address. */
export function isSessionId(value: string | null | undefined): value is string {
	return !!value && UUID.test(value);
}
