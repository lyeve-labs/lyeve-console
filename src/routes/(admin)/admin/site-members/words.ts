/** What the page and its actions both say. */

/** What the page says on an engine without the routes behind it. */
export const MEMBERS_ABSENT = 'Site members need a newer version of the builder plugin.';

/** The questions asked before a write, worded without the row's name for a post that arrives unanswered. */
export const DISABLE = {
	question: 'Disable this member?',
	detail: 'They are signed out of the site immediately and cannot sign in again until you enable them. Links already emailed to them stop working. Their entries stay. Their place under your member limit is freed, so enabling them later needs room.',
	label: 'Disable',
};

export const REVOKE = {
	question: 'Revoke this invitation?',
	detail: 'Its link stops working, so the person cannot join with it. You can invite them again.',
	label: 'Revoke',
};

export const SIGN_UP = {
	question: 'Turn on sign-up?',
	detail: "Anyone who has the site's address can then ask for an account. They become a member once they confirm their email address, without your approval.",
	label: 'Turn on',
};
