// Shared by the sampler's browser checks (audio.mjs, ui.mjs).
import { sleep } from '../link/rig.mjs';
export { sleep };

/* Run an async function body in the page and wait for its JSON result
   (the rig's ev() does not await promises). */
export async function run(p, body, ms = 20000) {
  await p.ev(`window.__r = undefined; (async function(){ ${body} })().then(function(v){ window.__r = JSON.stringify(v === undefined ? null : v); }, function(e){ window.__r = JSON.stringify({ err: String(e && e.stack || e) }); }); 1`);
  const end = Date.now() + ms;
  for (;;) {
    const r = await p.ev(`window.__r`);
    if (typeof r === 'string') return JSON.parse(r);
    if (Date.now() > end) return { err: 'timeout' };
    await sleep(50);
  }
}

/* Page-side fixtures, injected with p.ev(HELPERS). Later tasks add to this. */
export const HELPERS = `1`;
