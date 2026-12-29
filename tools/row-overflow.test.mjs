import { describe, expect, it } from 'vitest';
import { drawnPastEnd } from './row-overflow.mjs';

describe('drawnPastEnd', () => {
	it('counts an element or text past the end of the row', () => {
		expect(drawnPastEnd({ row: 316, drawn: 328 })).toBe(true);
	});

	it('passes a row whose touch area alone reaches past the end', () => {
		expect(drawnPastEnd({ row: 316, drawn: 316 })).toBe(false);
	});

	it('passes a rounding difference of one pixel', () => {
		expect(drawnPastEnd({ row: 316, drawn: 316.6 })).toBe(false);
	});
});
