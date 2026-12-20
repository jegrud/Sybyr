// A free host puts a site to sleep when nobody visits it for a while, and the
// next visitor waits a minute for the server and its wallet. So the site opens
// its own page now and then, through the address that visitors use.
//
// Only until a date: the host gives a limited number of free hours, and a demo
// nobody needs any more should be allowed to sleep.

const EVERY_MS = 10 * 60_000;

export function keepAwake({ url, until, fetch = globalThis.fetch, now = Date.now, everyMs = EVERY_MS, log = console.error }) {
  const end = Date.parse(until);
  if (Number.isNaN(end)) throw new Error(`KEEP_AWAKE_UNTIL is not a date: ${until}`);
  const page = new URL('/icon.svg', url);
  let failed = false;
  const timer = setInterval(async () => {
    if (now() >= end) {
      clearInterval(timer);
      return;
    }
    try {
      const response = await fetch(page, { signal: AbortSignal.timeout(30_000) });
      await response.arrayBuffer();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      failed = false;
    } catch (error) {
      // The next visit may work, and one line about it is enough.
      if (!failed) log(`Could not visit our own page: ${error.message}`);
      failed = true;
    }
  }, everyMs);
  // It must not keep a stopping server alive.
  timer.unref?.();
  return () => clearInterval(timer);
}
