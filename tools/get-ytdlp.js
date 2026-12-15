'use strict';
/* Puts the current official yt-dlp into ./bin (git-ignored), for the sampler's YouTube route.

     node tools/get-ytdlp.js          (also runs as npm postinstall, so a deploy fetches the current one)

   The file comes from the project's own latest release and is installed only if it matches that
   release's SHA-256 list. Any failure prints one line and ends quietly: a missing fetcher must not
   fail an install, the sampler just says the fetcher is not there. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
const OUT = path.join(__dirname, '..', 'bin', 'yt-dlp');
const WAIT_MS = 120000;

function asset(platform, arch) {
  if (platform === 'darwin') return 'yt-dlp_macos';
  if (platform === 'linux') return arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  return null;
}

/* opts, all optional and there for the tests: { fetch, out, platform, arch }. Never throws. */
async function install(opts) {
  opts = opts || {};
  const get = opts.fetch || fetch, out = opts.out || OUT;
  const platform = opts.platform || process.platform, arch = opts.arch || process.arch;
  const name = asset(platform, arch);
  const no = function (why) { return { ok: false, line: 'yt-dlp: not installed (' + String(why).split('\n')[0].slice(0, 160) + ')' }; };
  if (!name) return no('no build for ' + platform + '/' + arch);
  let tmp = null;
  try {
    const grab = async function (file) {
      const r = await get(BASE + file, { redirect: 'follow', signal: AbortSignal.timeout(WAIT_MS) });
      if (!r.ok) throw new Error(file + ': HTTP ' + r.status);
      return Buffer.from(await r.arrayBuffer());
    };
    const got = await Promise.all([grab(name), grab('SHA2-256SUMS')]);
    const bin = got[0], want = (got[1].toString('utf8').split('\n').map(function (l) { return l.trim().split(/\s+/); })
      .find(function (p) { return p[1] === name; }) || [])[0];
    if (!bin.length) return no('the download was empty');
    if (!want) return no('no checksum for ' + name + ' in the release');
    if (crypto.createHash('sha256').update(bin).digest('hex') !== String(want).toLowerCase()) return no('checksum mismatch for ' + name);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    tmp = out + '.new';
    fs.writeFileSync(tmp, bin, { mode: 0o755 });
    fs.chmodSync(tmp, 0o755);                       // the mode above is cut by the umask
    fs.renameSync(tmp, out);                        // in one step: never a half-written program at `out`
    return { ok: true, line: 'yt-dlp: installed ' + name + ', ' + (bin.length / 1e6).toFixed(1) + ' MB, checksum matches' };
  } catch (e) {
    if (tmp) try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* nothing to clear */ }
    return no((e && e.message) || e);
  }
}

module.exports = { asset, install };

if (require.main === module) {
  install().then(function (r) { console.log(r.line); }, function (e) { console.log('yt-dlp: not installed (' + ((e && e.message) || e) + ')'); });
}
