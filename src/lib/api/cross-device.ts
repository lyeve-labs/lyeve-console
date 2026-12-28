import type { HttpClient } from '@lyeve-labs/client';
import type { ProofOptions } from '#lib/passkey-proof.ts';

const CROSS_DEVICE_URL = '/api/admin/auth/webauthn/cross-device';

/** The engine's route that starts a sign-in on another device, as its list of sign-in routes names it. */
export const CROSS_DEVICE_START = `${CROSS_DEVICE_URL}/start`;

/** The console page the QR code opens on the other device. */
const APPROVAL_PATH = '/login/cross-device?session=';

/**
 * A sign-in waiting for another device. `session_id` reads its result, so it
 * stays on this server. The address in the QR code carries a different id.
 */
export interface CrossDeviceStart {
	session_id: string;
	qrcode_url: string;
	expires_at: string;
}

/** The token comes once, with the first answer after the approval. */
export interface CrossDeviceStatus {
	status: 'pending' | 'completed' | 'expired';
	token?: string;
}

/** What the approving device shows about the browser that started the sign-in. */
export interface CrossDeviceDetails {
	started_on: string;
	network: string;
	started_at: string;
	expires_at: string;
}

/** One attempt to approve, with the challenge its passkey signs. */
export interface CrossDeviceLogin {
	session_id: string;
	options: ProofOptions;
}

export function startCrossDevice(client: HttpClient): Promise<CrossDeviceStart> {
	return client.post<CrossDeviceStart>(CROSS_DEVICE_START, undefined);
}

/** Whether the code opens this console's approval page. An older MFA plugin puts an API address in it. */
export function opensApprovalPage(start: CrossDeviceStart): boolean {
	return start.qrcode_url.includes(APPROVAL_PATH);
}

export function crossDeviceStatus(client: HttpClient, parentId: string): Promise<CrossDeviceStatus> {
	return client.get<CrossDeviceStatus>(`${CROSS_DEVICE_URL}/${encodeURIComponent(parentId)}/status`);
}

/** Where the engine draws the QR code for a waiting sign-in. */
export function crossDeviceQrPath(parentId: string): string {
	return `${CROSS_DEVICE_URL}/${encodeURIComponent(parentId)}/qr`;
}

export function crossDeviceDetails(client: HttpClient, pairingId: string): Promise<CrossDeviceDetails> {
	return client.get<CrossDeviceDetails>(`${CROSS_DEVICE_URL}/${encodeURIComponent(pairingId)}/details`);
}

export function beginCrossDeviceApproval(client: HttpClient, pairingId: string): Promise<CrossDeviceLogin> {
	const query = new URLSearchParams({ session_id: pairingId });
	return client.post<CrossDeviceLogin>(`${CROSS_DEVICE_URL}/complete?${query}`, undefined);
}

export function finishCrossDeviceApproval(
	client: HttpClient,
	pairingId: string,
	loginId: string,
	assertion: object
): Promise<unknown> {
	const query = new URLSearchParams({ session_id: pairingId, login_session_id: loginId });
	return client.post(`${CROSS_DEVICE_URL}/complete?${query}`, assertion);
}
