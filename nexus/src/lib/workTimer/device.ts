const SUPPORTED_BRAND = /"(Google Chrome|Microsoft Edge)"/;

/** Why a timer cannot start in this browser, or null if it can. */
export function startRefusal(headers: Pick<Headers, 'get'>): string | null {
  if (headers.get('sec-ch-ua-mobile') === '?1') return 'Start the timer on a computer. Phones can view and stop it.';
  if (headers.get('sec-ch-ua-mobile') !== '?0' || !SUPPORTED_BRAND.test(headers.get('sec-ch-ua') ?? '')) {
    return 'Start the timer in Chrome or Edge on a computer.';
  }
  return null;
}
