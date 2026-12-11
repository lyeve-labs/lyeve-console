import { themeBootScript } from '@lyeve-labs/ui-kit';

const script = themeBootScript();

/**
 * Writes the kit's pre-paint theme script into the placeholder app.html keeps
 * for it, inside the nonced tag, so the script stays one copy in the kit.
 */
export const fillThemeBoot = ({ html }: { html: string }): string => html.replace('%lyeve.theme-boot%', script);
