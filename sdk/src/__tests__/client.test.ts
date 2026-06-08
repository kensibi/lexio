import { jest, describe, beforeEach, afterEach, test, expect } from '@jest/globals';
import { LexioClient } from '../client.js';
import {
  LexioAuthenticationError,
  LexioNetworkError,
  LexioPromptNotFoundError,
  LexioRateLimitError,
  LexioVariableInterpolationError,
} from '../errors.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockFetch = jest.fn<() => Promise<any>>();
global.fetch = mockFetch as unknown as typeof fetch;

function makeRes(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : String(status),
    headers: { get: (key: string) => headers[key.toLowerCase()] ?? null },
    json: () => Promise.resolve(body),
  } as unknown as Response);
}

const RAW_PROMPT = {
  prompt_id: 'p1',
  slug: 'welcome',
  version_id: 'v1',
  version_number: 1,
  label: 'stable',
  template: 'Hello {{name}}!',
  variable_schema: {
    name: { type: 'string', required: true, default_value: null },
  },
};

describe('LexioClient', () => {
  let client: LexioClient;

  beforeEach(() => {
    mockFetch.mockReset();
    client = new LexioClient({ apiKey: 'lx_test_key', cache: false });
  });

  // ── constructor ────────────────────────────────────────────────────────────

  describe('constructor', () => {
    test('throws when no API key is provided and env var is absent', () => {
      const orig = process.env['LEXIO_API_KEY'];
      delete process.env['LEXIO_API_KEY'];
      expect(() => new LexioClient()).toThrow(LexioAuthenticationError);
      if (orig !== undefined) process.env['LEXIO_API_KEY'] = orig;
    });

    test('picks up LEXIO_API_KEY from environment', () => {
      process.env['LEXIO_API_KEY'] = 'lx_from_env';
      expect(() => new LexioClient()).not.toThrow();
      delete process.env['LEXIO_API_KEY'];
    });

    test('options.apiKey takes precedence over env var', async () => {
      process.env['LEXIO_API_KEY'] = 'lx_env';
      const c = new LexioClient({ apiKey: 'lx_explicit' });
      mockFetch.mockReturnValueOnce(makeRes(RAW_PROMPT));
      await c.getPrompt('welcome', { name: 'Alice' });
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const [, init] = (mockFetch.mock.calls[0] as unknown) as [unknown, RequestInit];
      expect((init?.headers as Record<string, string>)['x-api-key']).toBe('lx_explicit');
      delete process.env['LEXIO_API_KEY'];
    });
  });

  // ── getPrompt ──────────────────────────────────────────────────────────────

  describe('getPrompt', () => {
    test('returns interpolated prompt', async () => {
      mockFetch.mockReturnValueOnce(makeRes(RAW_PROMPT));
      const result = await client.getPrompt('welcome', { name: 'Alice' });
      expect(result.text).toBe('Hello Alice!');
      expect(result.slug).toBe('welcome');
      expect(result.promptId).toBe('p1');
      expect(result.versionNumber).toBe(1);
    });

    test('sends x-api-key header', async () => {
      mockFetch.mockReturnValueOnce(makeRes(RAW_PROMPT));
      await client.getPrompt('welcome', { name: 'Alice' });
      const [, init] = (mockFetch.mock.calls[0] as unknown) as [unknown, RequestInit];
      expect((init?.headers as Record<string, string>)['x-api-key']).toBe('lx_test_key');
    });

    test('encodes slug in query string', async () => {
      mockFetch.mockReturnValueOnce(makeRes(RAW_PROMPT));
      await client.getPrompt('my prompt/v2', { name: 'Alice' });
      const [url] = (mockFetch.mock.calls[0] as unknown) as [string];
      expect(url).toContain('slug=my%20prompt%2Fv2');
    });

    test('throws LexioPromptNotFoundError on 404', async () => {
      mockFetch.mockReturnValueOnce(makeRes({ error: 'Not found' }, 404));
      await expect(client.getPrompt('missing', { name: 'x' })).rejects.toThrow(
        LexioPromptNotFoundError,
      );
    });

    test('LexioPromptNotFoundError carries the slug', async () => {
      mockFetch.mockReturnValueOnce(makeRes({ error: 'Not found' }, 404));
      await expect(client.getPrompt('my-slug', { name: 'x' })).rejects.toMatchObject({
        slug: 'my-slug',
      });
    });

    test('throws LexioAuthenticationError on 401', async () => {
      mockFetch.mockReturnValueOnce(makeRes({ error: 'Unauthorized' }, 401));
      await expect(client.getPrompt('welcome', { name: 'x' })).rejects.toThrow(
        LexioAuthenticationError,
      );
    });

    test('throws LexioVariableInterpolationError for missing required variable', async () => {
      mockFetch.mockReturnValueOnce(makeRes(RAW_PROMPT));
      await expect(client.getPrompt('welcome', {})).rejects.toThrow(
        LexioVariableInterpolationError,
      );
    });

    test('throws LexioNetworkError on unexpected status', async () => {
      mockFetch.mockReturnValueOnce(makeRes({ error: 'Server error' }, 500));
      await expect(client.getPrompt('welcome', { name: 'x' })).rejects.toThrow(LexioNetworkError);
    });

    test('caches raw template and skips network on second call', async () => {
      const cachedClient = new LexioClient({ apiKey: 'lx_key', cache: true });
      mockFetch.mockReturnValue(makeRes(RAW_PROMPT));
      await cachedClient.getPrompt('welcome', { name: 'Alice' });
      await cachedClient.getPrompt('welcome', { name: 'Bob' });
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    test('different labels use separate cache entries', async () => {
      const cachedClient = new LexioClient({ apiKey: 'lx_key', cache: true });
      const draft = { ...RAW_PROMPT, label: 'draft' };
      mockFetch
        .mockReturnValueOnce(makeRes(RAW_PROMPT))
        .mockReturnValueOnce(makeRes(draft));
      await cachedClient.getPrompt('welcome', { name: 'Alice' }, 'stable');
      await cachedClient.getPrompt('welcome', { name: 'Alice' }, 'draft');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  // ── retry logic ────────────────────────────────────────────────────────────

  describe('rate limit retry', () => {
    beforeEach(() => { jest.useFakeTimers(); });
    afterEach(() => { jest.useRealTimers(); });

    test('retries 3 times then throws LexioRateLimitError', async () => {
      mockFetch.mockReturnValue(makeRes({ error: 'rate limit' }, 429));
      const promise = client.getPrompt('welcome', { name: 'Alice' });
      // Attach rejection handler before advancing timers to avoid unhandled rejection warning
      const assertion = expect(promise).rejects.toThrow(LexioRateLimitError);
      await jest.runAllTimersAsync();
      await assertion;
      expect(mockFetch).toHaveBeenCalledTimes(4); // 1 initial + 3 retries
    });

    test('succeeds after a single 429', async () => {
      mockFetch
        .mockReturnValueOnce(makeRes({ error: 'rate limit' }, 429))
        .mockReturnValueOnce(makeRes(RAW_PROMPT));
      const promise = client.getPrompt('welcome', { name: 'Alice' });
      const assertion = promise.then(r => r);
      await jest.runAllTimersAsync();
      const result = await assertion;
      expect(result.text).toBe('Hello Alice!');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    test('respects Retry-After header when it exceeds the default delay', async () => {
      const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
      mockFetch
        .mockReturnValueOnce(makeRes({ error: 'rate limit' }, 429, { 'retry-after': '2' }))
        .mockReturnValueOnce(makeRes(RAW_PROMPT));
      const promise = client.getPrompt('welcome', { name: 'Alice' });
      const assertion = promise.then(r => r);
      await jest.runAllTimersAsync();
      await assertion;
      // First retry: max(250ms default, 2000ms Retry-After) = 2000ms
      expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 2000);
    });
  });

  // ── submitComparison ───────────────────────────────────────────────────────

  describe('submitComparison', () => {
    test('returns comparisonId and status', async () => {
      mockFetch.mockReturnValueOnce(makeRes({ comparison_id: 'cmp_abc', status: 'pending' }, 202));
      const result = await client.submitComparison({
        rawPromptText: 'Tell me about {{topic}}',
        variableValues: { topic: 'AI' },
        modelIds: ['claude-sonnet-4-6', 'gpt-4o'],
      });
      expect(result.comparisonId).toBe('cmp_abc');
      expect(result.status).toBe('pending');
    });

    test('sends POST with correct body', async () => {
      mockFetch.mockReturnValueOnce(makeRes({ comparison_id: 'cmp_1', status: 'pending' }, 202));
      await client.submitComparison({
        promptVersionId: 'v99',
        variableValues: { name: 'Alice' },
        modelIds: ['gpt-4o'],
      });
      const [, init] = (mockFetch.mock.calls[0] as unknown) as [unknown, RequestInit];
      const body = JSON.parse(init?.body as string) as Record<string, unknown>;
      expect(body['prompt_version_id']).toBe('v99');
      expect(body['model_ids']).toEqual(['gpt-4o']);
    });

    test('throws when neither promptVersionId nor rawPromptText provided', async () => {
      await expect(client.submitComparison({ modelIds: ['gpt-4o'] })).rejects.toThrow(
        'Either promptVersionId or rawPromptText is required',
      );
    });

    test('throws LexioAuthenticationError on 401', async () => {
      mockFetch.mockReturnValueOnce(makeRes({ error: 'Unauthorized' }, 401));
      await expect(
        client.submitComparison({ rawPromptText: 'hi', modelIds: ['gpt-4o'] }),
      ).rejects.toThrow(LexioAuthenticationError);
    });
  });

  // ── listPrompts ────────────────────────────────────────────────────────────

  describe('listPrompts', () => {
    const PROMPTS_RESPONSE = {
      prompts: [
        {
          id: 'p1',
          slug: 'welcome',
          name: 'Welcome',
          description: null,
          tags: ['onboarding'],
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
    };

    test('returns mapped prompt summaries', async () => {
      mockFetch.mockReturnValueOnce(makeRes(PROMPTS_RESPONSE));
      const prompts = await client.listPrompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]?.promptId).toBe('p1');
      expect(prompts[0]?.slug).toBe('welcome');
      expect(prompts[0]?.createdAt).toBe('2026-01-01T00:00:00Z');
    });

    test('appends tag filters to query string', async () => {
      mockFetch.mockReturnValueOnce(makeRes(PROMPTS_RESPONSE));
      await client.listPrompts({ tags: ['onboarding', 'v2'] });
      const [url] = (mockFetch.mock.calls[0] as unknown) as [string];
      expect(url).toContain('tags=onboarding');
      expect(url).toContain('tags=v2');
    });
  });

  // ── listComparisons ────────────────────────────────────────────────────────

  describe('listComparisons', () => {
    const COMPARISONS_RESPONSE = {
      comparisons: [
        {
          id: 'cmp_1',
          prompt_version_id: 'v1',
          status: 'complete',
          model_ids: ['gpt-4o'],
          created_at: '2026-01-01T00:00:00Z',
          completed_at: '2026-01-01T00:00:05Z',
          comparison_results: [
            {
              model_id: 'gpt-4o',
              output_text: 'Hello',
              composite_score: 0.9,
              latency_ms: 800,
              cost_usd: 0.001,
            },
          ],
        },
      ],
    };

    test('returns mapped comparison summaries', async () => {
      mockFetch.mockReturnValueOnce(makeRes(COMPARISONS_RESPONSE));
      const comps = await client.listComparisons();
      expect(comps).toHaveLength(1);
      expect(comps[0]?.comparisonId).toBe('cmp_1');
      expect(comps[0]?.results[0]?.compositeScore).toBe(0.9);
    });

    test('appends promptSlug filter to query string', async () => {
      mockFetch.mockReturnValueOnce(makeRes(COMPARISONS_RESPONSE));
      await client.listComparisons({ promptSlug: 'welcome' });
      const [url] = (mockFetch.mock.calls[0] as unknown) as [string];
      expect(url).toContain('prompt_slug=welcome');
    });
  });

  // ── getQuotaStatus ─────────────────────────────────────────────────────────

  describe('getQuotaStatus', () => {
    test('returns camelCase quota fields', async () => {
      mockFetch.mockReturnValueOnce(
        makeRes({
          plan: 'pro',
          tokens_used_this_month: 100_000,
          monthly_token_limit: 5_000_000,
          tokens_remaining: 4_900_000,
          requests_remaining_this_minute: 55,
          request_limit_per_minute: 60,
          reset_at: '2026-06-08T12:01:00.000Z',
        }),
      );
      const quota = await client.getQuotaStatus();
      expect(quota.plan).toBe('pro');
      expect(quota.tokensUsedThisMonth).toBe(100_000);
      expect(quota.tokensRemaining).toBe(4_900_000);
      expect(quota.requestLimitPerMinute).toBe(60);
    });
  });

  // ── network errors ─────────────────────────────────────────────────────────

  describe('network errors', () => {
    test('wraps fetch rejection in LexioNetworkError', async () => {
      mockFetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      await expect(client.getPrompt('welcome', { name: 'x' })).rejects.toThrow(LexioNetworkError);
    });
  });
});
