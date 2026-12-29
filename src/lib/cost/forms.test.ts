import { describe, expect, it } from 'vitest';
import { coversWholeMonths, parseBudget, parsePrice, periodDays } from './forms';

function form(fields: Record<string, string>): FormData {
	const f = new FormData();
	for (const [k, v] of Object.entries(fields)) f.set(k, v);
	return f;
}

describe('parseBudget', () => {
	it('builds the request the ledger takes, with the window ending at the first instant after the last day', () => {
		const parsed = parseBudget(
			form({ name: 'Storage cap', amount: '10.50', period: 'monthly', resource_type: 'storage', currency: 'usd', alert_thresholds: '50, 90', period_start: '2026-09-01', period_end: '2026-09-30' }),
		);
		expect(parsed).toEqual({
			budget: {
				name: 'Storage cap',
				resource_type: 'storage',
				period: 'monthly',
				amount: '10.50',
				currency: 'USD',
				alert_thresholds: [50, 90],
				period_start: '2026-09-01T00:00:00.000Z',
				period_end: '2026-10-01T00:00:00.000Z',
			},
		});
	});

	it('defaults the thresholds and the currency and takes every resource', () => {
		const parsed = parseBudget(form({ name: 'All', amount: '100', period: 'annual', period_start: '2026-01-01', period_end: '2026-12-31' }));
		expect('budget' in parsed && parsed.budget.alert_thresholds).toEqual([50, 80, 100]);
		expect('budget' in parsed && parsed.budget.currency).toBe('USD');
		expect('budget' in parsed && parsed.budget.resource_type).toBeNull();
	});

	it('names the control that is wrong', () => {
		const base = { name: 'x', amount: '1', period: 'monthly', period_start: '2026-09-01', period_end: '2026-09-30' };
		expect(parseBudget(form({ ...base, name: '' }))).toEqual({ error: 'Enter a name.' });
		expect(parseBudget(form({ ...base, amount: 'ten' }))).toEqual({ error: 'Enter the amount as a number, such as 250 or 99.50.' });
		expect(parseBudget(form({ ...base, period: 'weekly' }))).toEqual({ error: 'Choose monthly, quarterly or annual.' });
		expect(parseBudget(form({ ...base, resource_type: 'gpu' }))).toEqual({ error: 'Choose a resource type, or leave it empty for every resource.' });
		expect(parseBudget(form({ ...base, alert_thresholds: '50, high' }))).toEqual({
			error: 'Enter whole percentages separated by commas, such as 50, 80, 100.',
		});
		expect(parseBudget(form({ ...base, period_end: '2026-08-01' }))).toEqual({ error: 'Choose an end date after the start date.' });
		expect(parseBudget(form({ ...base, period_start: '' }))).toEqual({ error: 'Choose the first and last day of the budget window.' });
	});

	it('refuses a window that cuts a month, whose metered costs would not count', () => {
		const base = { name: 'x', amount: '1', period: 'monthly' };
		const error = 'Choose whole months: the first day of a month, and the last day of that month or a later one.';
		for (const [period_start, period_end] of [
			['2026-12-15', '2027-01-14'],
			['2026-12-02', '2026-12-31'],
			['2026-12-01', '2026-12-30'],
		]) {
			expect(parseBudget(form({ ...base, period_start, period_end }))).toEqual({ error });
		}
		expect('budget' in parseBudget(form({ ...base, period_start: '2028-02-01', period_end: '2028-02-29' }))).toBe(true);
	});
});

describe('periodDays', () => {
	it('gives the first and last day of the month, quarter or year the date is in, in UTC', () => {
		const now = new Date('2026-12-31T23:30:00Z');
		expect(periodDays('monthly', now)).toEqual({ first: '2026-12-01', last: '2026-12-31' });
		expect(periodDays('quarterly', now)).toEqual({ first: '2026-10-01', last: '2026-12-31' });
		expect(periodDays('annual', now)).toEqual({ first: '2026-01-01', last: '2026-12-31' });
		expect(periodDays('quarterly', new Date('2028-02-10T00:00:00Z'))).toEqual({ first: '2028-01-01', last: '2028-03-31' });
	});
});

describe('coversWholeMonths', () => {
	it('is true only for a window between two month starts in UTC', () => {
		expect(coversWholeMonths('2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z')).toBe(true);
		expect(coversWholeMonths('2026-12-15T00:00:00Z', '2027-01-01T00:00:00Z')).toBe(false);
		expect(coversWholeMonths('2026-12-01T00:00:00Z', '2027-01-01T07:00:00Z')).toBe(false);
	});
});

describe('parsePrice', () => {
	it('builds the price for one resource', () => {
		expect(parsePrice(form({ resource_type: 'bandwidth', unit_price: '0.09', per_units: '1073741824', currency: 'eur' }))).toEqual({
			resourceType: 'bandwidth',
			price: { unit_price: '0.09', per_units: 1073741824, currency: 'EUR' },
		});
	});

	it('refuses what the ledger would refuse', () => {
		expect(parsePrice(form({ resource_type: 'gpu', unit_price: '1', per_units: '1' }))).toEqual({ error: 'Choose a resource type.' });
		expect(parsePrice(form({ resource_type: 'ai', unit_price: '-1', per_units: '1' }))).toEqual({ error: 'Enter the unit price as a number, such as 0.09.' });
		expect(parsePrice(form({ resource_type: 'ai', unit_price: '1', per_units: '0' }))).toEqual({ error: 'Enter the block size as a whole number of units, at least 1.' });
	});
});
