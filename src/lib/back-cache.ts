/**
 * Every signed-in page is sent with no-store, and Chromium still restores one
 * from its back and forward cache, also after a sign-out that changed the
 * session cookie. A restored page loads again from the server, which shows it
 * only while the session lasts and otherwise sends the reader to sign in.
 */
export function reloadIfRestored(event: PageTransitionEvent, reload: () => void = () => location.reload()): void {
	if (event.persisted) reload();
}
