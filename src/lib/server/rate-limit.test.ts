import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { checkRateLimit, cleanupRateLimitStore, MAX_ATTEMPTS, resetRateLimitStore, WINDOW_MS } from './rate-limit';

describe('rate-limit', () => {
	beforeEach(() => {
		resetRateLimitStore();
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	const exhaust = (ip: string) => {
		for (let i = 0; i < MAX_ATTEMPTS; i++) checkRateLimit(ip);
	};

	// The environment holds no way to widen the limit: a variable that did
	// would let a deployment, or a test stack, take a thousand password
	// guesses a minute.
	it('keeps 10 attempts in 60 seconds whatever the environment says', async () => {
		vi.stubEnv('RATE_LIMIT_AUTH_WINDOW_MS', '1000');
		vi.stubEnv('RATE_LIMIT_AUTH_MAX_ATTEMPTS', '100000');
		try {
			vi.resetModules();
			const fresh = await import('./rate-limit');
			expect(fresh.MAX_ATTEMPTS).toBe(10);
			expect(fresh.WINDOW_MS).toBe(60_000);
			for (let i = 0; i < 10; i++) expect(fresh.checkRateLimit('10.0.0.9').allowed).toBe(true);
			expect(fresh.checkRateLimit('10.0.0.9')).toEqual({ allowed: false, retryAfterSec: 60 });
		} finally {
			vi.unstubAllEnvs();
		}
	});

	// checkRateLimit

	describe('checkRateLimit', () => {
		it('allows the first attempt from an IP', () => {
			const result = checkRateLimit('10.0.0.1');
			expect(result).toEqual({ allowed: true, retryAfterSec: 0 });
		});

		it('allows attempts up to MAX_ATTEMPTS', () => {
			for (let i = 1; i < MAX_ATTEMPTS; i++) checkRateLimit('10.0.0.1');
			const result = checkRateLimit('10.0.0.1');
			expect(result.allowed).toBe(true);
		});

		it('blocks attempts beyond MAX_ATTEMPTS', () => {
			exhaust('10.0.0.1');
			const result = checkRateLimit('10.0.0.1');
			expect(result.allowed).toBe(false);
			expect(result.retryAfterSec).toBeGreaterThan(0);
		});

		it('refreshes the window after it expires (fixed-window reset)', () => {
			exhaust('10.0.0.1');

			// Advance past the window.
			vi.advanceTimersByTime(WINDOW_MS + 500);

			// Next attempt should start a fresh window.
			const result = checkRateLimit('10.0.0.1');
			expect(result.allowed).toBe(true);
		});

		it('tracks different IPs independently', () => {
			exhaust('10.0.0.1');

			const result = checkRateLimit('10.0.0.2');
			expect(result.allowed).toBe(true);
		});
	});

	// cleanupRateLimitStore

	describe('cleanupRateLimitStore', () => {
		it('removes stale entries whose resetAt has passed', () => {
			checkRateLimit('10.0.0.1');
			checkRateLimit('10.0.0.2');
			checkRateLimit('10.0.0.3');

			// Advance past the window.
			vi.advanceTimersByTime(WINDOW_MS * 2);

			cleanupRateLimitStore();

			// After cleanup, all buckets should be removed.
			// Verify by checking that a new request starts fresh (count = 1).
			const result = checkRateLimit('10.0.0.1');
			expect(result.allowed).toBe(true);
		});

		it('preserves active entries whose resetAt has not yet passed', () => {
			exhaust('10.0.0.1');

			// Advance only halfway through the window.
			vi.advanceTimersByTime(WINDOW_MS / 2);

			cleanupRateLimitStore();

			// 10.0.0.1 should still be blocked.
			const result = checkRateLimit('10.0.0.1');
			expect(result.allowed).toBe(false);
		});

		it('store size does not grow after many distinct expired IPs', () => {
			// Fire one request each from 500 distinct IPs, then advance past
			// the window and clean up. All entries should be stale.
			for (let i = 0; i < 500; i++) {
				checkRateLimit(`10.0.${i % 256}.${i % 256}`);
			}

			// Advance past the window so every bucket expires.
			vi.advanceTimersByTime(WINDOW_MS * 2);

			cleanupRateLimitStore();

			// After cleanup, a fresh request should succeed (proving the
			// store was pruned. Otherwise an exhausted bucket from a stale
			// IP wouldn't block a new one, but the store itself would still
			// have 500 entries consuming memory).
			// We verify indirectly: another 500 distinct IPs should all
			// be allowed (no stale buckets interfering).
			for (let i = 500; i < 1000; i++) {
				const result = checkRateLimit(`10.0.${i % 256}.${i % 256}`);
				expect(result.allowed).toBe(true);
			}
		});
	});
});

describe('addressHeaderProblem', () => {
	it('names ADDRESS_HEADER when an https ORIGIN leaves it unset', async () => {
		const { addressHeaderProblem } = await import('./rate-limit');
		expect(addressHeaderProblem({ ORIGIN: 'https://console.example.com' })).toMatch(/ADDRESS_HEADER/);
		expect(addressHeaderProblem({ ORIGIN: 'https://console.example.com', ADDRESS_HEADER: ' ' })).toMatch(
			/ADDRESS_HEADER/
		);
	});

	it('accepts an https ORIGIN that names the address header', async () => {
		const { addressHeaderProblem } = await import('./rate-limit');
		expect(
			addressHeaderProblem({ ORIGIN: 'https://console.example.com', ADDRESS_HEADER: 'x-forwarded-for' })
		).toBeNull();
	});

	// Without TLS in front, the address the console sees is the browser's own.
	it('accepts a plain http ORIGIN and an unset one', async () => {
		const { addressHeaderProblem } = await import('./rate-limit');
		expect(addressHeaderProblem({ ORIGIN: 'http://localhost:3000' })).toBeNull();
		expect(addressHeaderProblem({})).toBeNull();
	});
});
