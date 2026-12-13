import { describe, expect, it } from 'vitest';
import { describeSchedule, formatNextRun, nextRun } from './schedule';

describe('describeSchedule', () => {
	it.each([
		['0 2 * * *', 'Every day at 02:00'],
		['30 14 * * *', 'Every day at 14:30'],
		['*/15 * * * *', 'Every 15 minutes'],
		['* * * * *', 'Every minute'],
		['0 * * * *', 'Every hour, on the hour'],
		['30 * * * *', 'Every hour at minute 30'],
		['0 */2 * * *', 'Every 2 hours, on the hour'],
		['0 9 * * 1-5', 'At 09:00, Monday to Friday'],
		['0 9 * * MON-FRI', 'At 09:00, Monday to Friday'],
		['0 9 * * 1,3,5', 'At 09:00 on Monday, Wednesday and Friday'],
		['0 9 * * 0', 'At 09:00 on Sunday'],
		['0 0 1 * *', 'At 00:00 on day 1 of the month'],
		['0 0 1,15 * *', 'At 00:00 on days 1 and 15 of the month'],
		['0 6 1 1 *', 'At 06:00 on day 1 of the month, in January'],
		['0 8,17 * * *', 'Every day at 08:00 and 17:00'],
		['*/10 * * * 1-5', 'Every 10 minutes, Monday to Friday'],
		['0 0 2 * * *', 'Every day at 02:00'],
		['@daily', 'Every day at 00:00'],
		['@midnight', 'Every day at 00:00'],
		['@hourly', 'Every hour, on the hour'],
		['@weekly', 'At 00:00 on Sunday'],
		['@monthly', 'At 00:00 on day 1 of the month'],
		['@yearly', 'At 00:00 on day 1 of the month, in January'],
		['@every 5m', 'Every 5 minutes'],
		['@every 1h', 'Every hour'],
		['@every 1h30m', 'Every 1h30m'],
	])('reads %s as "%s"', (expr, words) => {
		expect(describeSchedule(expr)).toBe(words);
	});

	it('reads two day fields neither written as * as either one, so a field that covers every day wins', () => {
		expect(describeSchedule('0 9 1 * 0-6')).toBe('Every day at 09:00');
		expect(describeSchedule('0 9 1-31 * 1-5')).toBe('Every day at 09:00');
	});

	it('matches a descriptor in lower case only, as the engine does, while names of days and months take any case', () => {
		expect(describeSchedule('@DAILY')).toBeNull();
		expect(nextRun('@Daily', 'UTC', new Date('2026-12-13T14:05:30Z'))).toBeNull();
		expect(describeSchedule('0 9 * * mon-FRI')).toBe('At 09:00, Monday to Friday');
	});

	it('gives no reading for a shape it cannot say in one sentence, or for what the engine refuses', () => {
		expect(describeSchedule('0 9 1 * 1')).toBeNull();
		expect(describeSchedule('15 2-6 * * *')).toBeNull();
		expect(describeSchedule('30 0 2 * * *')).toBeNull();
		expect(describeSchedule('61 * * * *')).toBeNull();
		expect(describeSchedule('0 2 * *')).toBeNull();
		expect(describeSchedule('{{ vars.schedule }}')).toBeNull();
		expect(describeSchedule('')).toBeNull();
	});
});

describe('nextRun', () => {
	const from = new Date('2026-12-13T14:05:30Z');

	it('finds the next matching time in UTC', () => {
		expect(nextRun('0 2 * * *', 'UTC', from)?.toISOString()).toBe('2026-12-14T02:00:00.000Z');
		expect(nextRun('*/15 * * * *', '', from)?.toISOString()).toBe('2026-12-13T14:15:00.000Z');
		expect(nextRun('0 9 * * 1-5', 'UTC', from)?.toISOString()).toBe('2026-12-14T09:00:00.000Z');
		expect(nextRun('@monthly', 'UTC', from)?.toISOString()).toBe('2027-01-01T00:00:00.000Z');
		expect(nextRun('*/20 * * * * *', 'UTC', from)?.toISOString()).toBe('2026-12-13T14:05:40.000Z');
	});

	it('reads the time in the timezone the trigger names', () => {
		// 02:00 in Amsterdam is 01:00 UTC in winter.
		expect(nextRun('0 2 * * *', 'Europe/Amsterdam', from)?.toISOString()).toBe('2026-12-14T01:00:00.000Z');
		// 09:00 in New York is 14:00 UTC in winter, which has passed today.
		expect(nextRun('0 9 * * *', 'America/New_York', from)?.toISOString()).toBe('2026-12-14T14:00:00.000Z');
	});

	it('skips a day whose time the clocks jump over in spring, as the engine does', () => {
		// 02:30 does not exist in Amsterdam on 2027-03-28, so the next run is 02:30 CEST the day after.
		expect(nextRun('30 2 * * *', 'Europe/Amsterdam', new Date('2027-03-27T12:00:00Z'))?.toISOString()).toBe('2027-03-29T00:30:00.000Z');
	});

	it('runs a time the clocks repeat in autumn at both instants, as the engine does', () => {
		// 02:30 happens twice in Amsterdam on 2026-10-25: 00:30 UTC in summer time, then 01:30 UTC.
		expect(nextRun('30 2 * * *', 'Europe/Amsterdam', new Date('2026-10-24T12:00:00Z'))?.toISOString()).toBe('2026-10-25T00:30:00.000Z');
		expect(nextRun('30 2 * * *', 'Europe/Amsterdam', new Date('2026-10-25T00:45:00Z'))?.toISOString()).toBe('2026-10-25T01:30:00.000Z');
		// 02:50 summer time is followed by 02:00 winter time, which is 01:00 UTC.
		expect(nextRun('*/15 * * * *', 'Europe/Amsterdam', new Date('2026-10-25T00:50:00Z'))?.toISOString()).toBe('2026-10-25T01:00:00.000Z');
	});

	it('matches either day field when both are set, as the engine does', () => {
		// The 15th, or any Monday: Monday the 14th comes first.
		expect(nextRun('0 0 15 * 1', 'UTC', from)?.toISOString()).toBe('2026-12-14T00:00:00.000Z');
	});

	it('finds a date that comes once in four years', () => {
		expect(nextRun('0 0 29 2 *', 'UTC', from)?.toISOString()).toBe('2028-02-29T00:00:00.000Z');
	});

	it('has no next run for an interval, an unknown timezone or an expression it cannot read', () => {
		expect(nextRun('@every 5m', 'UTC', from)).toBeNull();
		expect(nextRun('0 2 * * *', 'Mars/Olympus', from)).toBeNull();
		expect(nextRun('0 2 31 2 *', 'UTC', from)).toBeNull();
		expect(nextRun('nonsense', 'UTC', from)).toBeNull();
	});
});

describe('formatNextRun', () => {
	it('writes the time in the trigger timezone, named', () => {
		expect(formatNextRun(new Date('2026-12-14T01:00:00Z'), 'Europe/Amsterdam')).toBe('Mon, Dec 14, 2026, 02:00 GMT+1');
		expect(formatNextRun(new Date('2026-12-14T02:00:00Z'), '')).toBe('Mon, Dec 14, 2026, 02:00 UTC');
	});
});
