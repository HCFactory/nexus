import { describe, expect, it } from 'vitest';

import { startRefusal } from './device';

const browser = (brands: string | null, mobile: string | null) => {
  const headers = new Headers();
  if (brands) headers.set('sec-ch-ua', brands);
  if (mobile) headers.set('sec-ch-ua-mobile', mobile);
  return headers;
};

describe('startRefusal', () => {
  it('allows Chrome and Edge on a computer', () => {
    expect(startRefusal(browser('"Google Chrome";v="159", "Chromium";v="159", "Not/A)Brand";v="24"', '?0'))).toBeNull();
    expect(startRefusal(browser('"Microsoft Edge";v="159", "Chromium";v="159"', '?0'))).toBeNull();
  });

  it('refuses phones, and says what they can do', () => {
    expect(startRefusal(browser('"Google Chrome";v="159"', '?1'))).toMatch(/Phones can view and stop/);
  });

  it('refuses other browsers, with or without browser details', () => {
    expect(startRefusal(browser(null, null))).toMatch(/Chrome or Edge/);
    expect(startRefusal(browser('"Brave";v="159", "Chromium";v="159"', '?0'))).toMatch(/Chrome or Edge/);
    expect(startRefusal(browser('"Google Chrome";v="159"', null))).toMatch(/Chrome or Edge/);
  });
});
