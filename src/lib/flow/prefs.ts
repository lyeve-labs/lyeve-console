/**
 * The editor's per-viewer preferences: focus mode, and the storage keys and
 * bounds the two side panels are given. ResizableAside does the panels' own
 * reading and writing through #lib/aside. SidePanel hands it PANEL and
 * PANEL_KEY from here so both panels agree on their defaults.
 *
 * Browser storage can be absent or throw (a private window, cleared site
 * data), so focus mode is read and written under a guard and falls back to
 * off. Conveniences, not state the server holds.
 */

export const FOCUS_KEY = 'lyeve-flow-focus';

export type PanelName = 'palette' | 'inspector';

export const PANEL_KEY: Record<PanelName, string> = {
	palette: 'lyeve-flow-palette',
	inspector: 'lyeve-flow-inspector',
};

/** Defaults and bounds. */
export const PANEL: Record<PanelName, { width: number; min: number; max: number }> = {
	palette: { width: 240, min: 180, max: 480 },
	inspector: { width: 320, min: 240, max: 640 },
};

/**
 * The narrowest editor that docks both panels: their default widths and 480
 * pixels of canvas, the least the shell leaves a page beside a panel of its
 * own. A window 1280 pixels wide has it beside the sidebar, and not beside
 * the sidebar and a docked assistant, which left the canvas 86 pixels.
 */
export const DOCK_MIN = PANEL.palette.width + PANEL.inspector.width + 480;

type Reader = Pick<Storage, 'getItem'> | null | undefined;
type Writer = Pick<Storage, 'setItem'> | null | undefined;

/**
 * Where focus mode starts for a viewer who never chose: on from md, where the
 * shell draws a sidebar and a header. Below md the header holds the only way
 * into the drawer, so the frame stays. At 1600 by 900 the full frame stacked
 * the console's header above the toolbar and left the canvas 486 pixels
 * wide, narrower than at 1452 with the frame put away.
 */
export const FOCUS_UNCHOSEN = '(min-width: 768px)';

/** The viewer's own choice, or null when they never made one or storage refused. */
export function readFocus(storage: Reader): boolean | null {
	try {
		const stored = storage?.getItem(FOCUS_KEY);
		return stored === '1' ? true : stored === '0' ? false : null;
	} catch {
		return null;
	}
}

export function writeFocus(storage: Writer, focus: boolean): void {
	try {
		storage?.setItem(FOCUS_KEY, focus ? '1' : '0');
	} catch {
		// Storage refused: focus lasts the page and nothing else.
	}
}
