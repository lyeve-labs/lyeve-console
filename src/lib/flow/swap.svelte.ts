import { motion } from '@lyeve-labs/ui-kit';

/**
 * Draws a form in one frame when what it belongs to changes. An exit left to
 * play would hold the old form's rows on screen beside the new form, still
 * writing.
 */
export function swapOn(subject: () => unknown) {
	let drawn = subject();
	$effect.pre(() => {
		const next = subject();
		if (next !== drawn) motion.swapPage();
		drawn = next;
	});
}
