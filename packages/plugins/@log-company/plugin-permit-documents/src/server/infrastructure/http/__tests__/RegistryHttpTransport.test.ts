/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { FetchJsonTransport } from '../FetchJsonTransport';
import { FetchTextTransport } from '../FetchTextTransport';

const url = 'https://registry.example.test/docs';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('registry HTTP transport', () => {
  it.each([401, 404])('preserves HTTP %i when the error page is HTML', async (status) => {
    vi.useFakeTimers();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () => new Response('<html></html>', { status }));
    vi.stubGlobal('fetch', fetch);

    const result = new FetchJsonTransport().request({ method: 'GET', url });
    const assertion = expect(result).resolves.toMatchObject({ status, body: null });
    await Promise.all([assertion, vi.runAllTimersAsync()]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed JSON from a successful HTTP response without retrying', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => new Response('<html></html>'));
    vi.stubGlobal('fetch', fetch);

    const result = new FetchJsonTransport().request({ method: 'GET', url });
    const assertion = expect(result).rejects.toMatchObject({
      code: 'INVALID_REGISTRY_RESPONSE',
      isTemporary: false,
    });
    await Promise.all([assertion, vi.runAllTimersAsync()]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retries a network error and a temporary HTTP error before returning a text response', async () => {
    vi.useFakeTimers();
    const html = '<table id="reportTable"></table>';
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new TypeError())
      .mockResolvedValueOnce(new Response('<html>Throttled</html>', { status: 429 }))
      .mockResolvedValueOnce(new Response(html, { headers: { 'Content-Type': 'text/html' } }));
    vi.stubGlobal('fetch', fetch);

    const result = new FetchTextTransport().request({ method: 'GET', url });
    const assertion = expect(result).resolves.toEqual({
      status: 200,
      body: html,
      headers: { 'content-type': 'text/html' },
    });
    await Promise.all([assertion, vi.runAllTimersAsync()]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('returns the temporary HTTP status when the JSON retry budget is exhausted', async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () => new Response('<html>Maintenance</html>', { status: 503 }));
    vi.stubGlobal('fetch', fetch);

    const result = new FetchJsonTransport().request({ method: 'GET', url });
    const assertion = expect(result).resolves.toMatchObject({ status: 503, body: null });
    await Promise.all([assertion, vi.runAllTimersAsync()]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
