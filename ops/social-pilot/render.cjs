const { chromium } = require('playwright-core');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { prepareDaily, pendingFresh, listingId } = require('./daily.cjs');
const { publishDay } = require('./publication.cjs');
const { tracks, original, musicPath } = require('./variation.cjs');

const run = promisify(execFile);
const output = path.resolve(process.env.PILOT_OUTPUT || '/output');
const profiles = new Map([
  ['igelschwimmschule', { locale: 'de-ch', welcome: 'Herzlich willkommen,', cookie: 'Nur notwendige', language: 'Deutsch', intro: 'Jetzt auf Findelio entdecken' }],
  ['well-wow-kitchen-by-marina', { locale: 'en', welcome: 'Welcome,', cookie: 'Necessary only', language: 'English', intro: 'Discover this business on Findelio' }],
  ['andrea-skvareninova-krankenversicherungsberatung', { locale: 'sk', welcome: 'Vitajte na Findelio,', cookie: 'Iba nevyhnutné', language: 'Slovenčina', intro: 'Objavte tento firemný profil na Findelio' }],
]);

async function capture(browser, url, config, expectedId) {
  const theme = config.theme || 'light';
  const page = await browser.newPage({ viewport: { width: 480, height: 1400 }, deviceScaleFactor: 2.25, colorScheme: theme });
  try {
    const response = await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    if (!response?.ok()) throw new Error('Profil nicht erreichbar: ' + url);
    const article = page.locator('main article').filter({ has: page.locator('h1') }).first();
    await article.waitFor();
    if (theme === 'dark') await page.locator('html[data-theme="dark"]').waitFor({state:'attached'});
    const business = await page.locator('script[type="application/ld+json"]').evaluateAll(scripts =>
      scripts.flatMap(s => JSON.parse(s.textContent)).find(item => item['@type'] === 'LocalBusiness'));
    const wrongLanguage = config.language && !business?.knowsLanguage?.some(lang => lang.toLowerCase() === config.language.toLowerCase());
    if (!business?.name || wrongLanguage || (expectedId && listingId(await page.content()) !== expectedId)) {
      throw new Error('Profil oder Beitragssprache prüfen: ' + url);
    }
    await page.getByRole('button', { name: config.cookie, exact: true }).click({ timeout: 12000 });
    await article.evaluate(async el => {
      await document.fonts.ready;
      await Promise.all(Array.from(el.firstElementChild.querySelectorAll('img'), img => img.decode()));
    });
    // End the crop after a complete section. Keep the profile legible on mobile.
    const clip = await article.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      let bottom = el.firstElementChild.getBoundingClientRect().bottom;
      for (const section of Array.from(el.children).slice(1, 3)) {
        if (!section.matches('div') || section.getBoundingClientRect().bottom - bounds.top > 620) break;
        bottom = section.getBoundingClientRect().bottom;
      }
      return { x: bounds.left + scrollX, y: bounds.top + scrollY, width: bounds.width, height: bottom - bounds.top + 18 };
    });
    const screenshot = await page.screenshot({ clip, fullPage: true, animations: 'disabled' });
    return { business, screenshot };
  } finally { await page.close(); }
}

function socialProfiles(links = []) {
  const profiles = {};
  const instagramRoutes = /^(?:about|accounts|ads|api|developer|developers|direct|directory|emails|explore|legal|linkshim|oauth|p|press|privacy|push|reel|reels|share|static|stories|terms|tv|web)$/i;
  const facebookRoutes = /^(?:about|ads|business|checkpoint|community|dialog|events|facebook|friends|gaming|groups|help|home|legal|login|marketplace|messages|notifications|pages|people|permalink|photo|photos|plugins|policies|posts|privacy|recover|reel|reels|search|settings|share|sharer|stories|story|terms|videos|watch)$/i;
  for (const link of links) {
    let url;
    try { url = new URL(link); } catch { continue; }
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.port) continue;
    const host = url.hostname.replace(/^www\./,'');
    const pathname = url.pathname.replace(/\/$/,'');
    if (host === 'instagram.com' && !profiles.instagram) {
      const handle = /^\/(?:_u\/)?([a-z0-9_][a-z0-9._]{0,29})$/i.exec(pathname)?.[1];
      if (handle && !handle.endsWith('.') && !handle.includes('..') && !instagramRoutes.test(handle)) profiles.instagram = '@' + handle;
    }
    if ((host === 'facebook.com' || host === 'm.facebook.com') && !profiles.facebook) {
      const id = url.searchParams.get('id');
      if (pathname === '/profile.php' && /^\d+$/.test(id || '')) {
        profiles.facebook = 'https://www.facebook.com/profile.php?id=' + id;
      } else if (/^\/(?:people|pages)\/[^/]+\/\d+$/.test(pathname) ||
                 (/^\/[a-z0-9.]+$/i.test(pathname) && !pathname.includes('.php') && !facebookRoutes.test(pathname.slice(1)))) {
        profiles.facebook = 'https://www.facebook.com' + pathname;
      }
    }
  }
  return profiles;
}

function captionsFor(business, config, url) {
  const city = business.address?.addressLocality;
  const details = [business.category, city].filter(Boolean).join(' · ');
  const tags = ['Findelio', business.category, city].filter(Boolean)
    .map(tag => '#' + tag.replace(/[^\p{L}\p{N}]/gu, '')).join(' ');
  const social = socialProfiles(business.sameAs);
  const welcome = config.welcome + ' ' + business.name;
  const profile = config.intro + ' → ' + url;
  const join = (...parts) => parts.filter(Boolean).join('\n\n');
  const caption = join(welcome + '!', details, profile, tags);
  return { caption, captions: {
    instagram: social.instagram ? join(welcome + ' (' + social.instagram + ')!', details, profile, tags) : caption,
    facebook: join(welcome + '!', details, social.facebook && 'Facebook → ' + social.facebook, config.intro + '\n' + url, tags)
  } };
}

async function createFrames(page, data, config, tmp) {
  await page.setViewportSize({ width: 1080, height: 1920 });
  await page.setContent(`<meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;background:linear-gradient(#fafcff,#e2efff);height:1920px;color:#001734;font:61px Arial,sans-serif;text-align:center}
    header{position:absolute;top:134px;left:0;width:100%}header img{width:236px}
    .title{position:absolute;inset:245px 64px auto;height:235px;display:flex;flex-direction:column;justify-content:center;gap:15px}h1{font-size:85px;line-height:1.03;overflow-wrap:anywhere;margin:0}
    .card{position:absolute;left:50%;top:1090px;transform:translate(-50%,-50%);width:883px;height:1180px;display:grid;place-items:center}
    .card img{display:block;max-width:100%;max-height:1180px;width:auto;height:auto;border-radius:36px;box-shadow:0 12px 42px #00224a29}
    footer{position:absolute;top:1680px;width:100%;color:#046bcc;font-size:46px;font-weight:bold}
    body.dark{background:linear-gradient(#101f33,#0b1422);color:#edf4fc}
    body.dark footer{color:#8bc6ff}
    </style><header><img></header><div class="title"><div></div><h1></h1></div><div class="card"><img></div><footer>findelio.ch</footer>`);
  const dark = config.theme === 'dark';
  if (dark) await page.locator('body').evaluate(el => el.classList.add('dark'));
  const logo = await fs.readFile(dark ? process.env.PILOT_DARK_LOGO || '/app/logo-dark.svg' : process.env.PILOT_LOGO || '/app/logo.svg');
  await page.evaluate(async ({ logo, card, welcome, name }) => {
    const images = document.querySelectorAll('img');
    images[0].src = 'data:image/svg+xml;base64,' + logo;
    images[1].src = 'data:image/png;base64,' + card;
    await Promise.all(Array.from(images, img => img.decode()));
    const title = document.querySelector('.title');
    title.firstChild.textContent = welcome;
    const heading = title.querySelector('h1');
    heading.textContent = name + '!';
    for (let size = 85; heading.offsetHeight + title.firstChild.offsetHeight + 15 > 235 && size > 34; size -= 2) {
      heading.style.fontSize = (size - 2) + 'px';
    }
  }, { logo: logo.toString('base64'), card: data.screenshot.toString('base64'), welcome: config.welcome, name: data.business.name });
  for (let i = 0; i < 225; i++) {
    const t = i / 224;
    const scale = (700 + 183 * t * t * (3 - 2 * t)) / 883;
    await page.locator('.card').evaluate((el, scale) => { el.style.transform = 'translate(-50%,-50%) scale(' + scale + ')'; }, scale);
    await page.screenshot({ type: 'jpeg', quality: 93, path: path.join(tmp, 'frame-' + String(i).padStart(3, '0') + '.jpg') });
  }
}

async function render(slug, config = profiles.get(slug), expectedId) {
  if (!config) throw new Error('Unbekanntes Testprofil');
  const url = 'https://findelio.ch/' + config.locale + '/unternehmen/' + slug;
  const track = tracks.find(item => item.file === (config.track || original));
  if (!track) throw new Error('Unbekannter Musiktitel: ' + config.track);
  const music = musicPath(track.file);
  await fs.access(music);
  await fs.mkdir(output, { recursive: true });
  const staging = await fs.mkdtemp(path.join(output, '.render-'));
  const frames = await fs.mkdtemp(path.join(os.tmpdir(), 'findelio-frames-'));
  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', headless: true });
    let captions;
    try {
      const data = await capture(browser, url, config, expectedId);
      captions = captionsFor(data.business, config, url);
      await createFrames(await browser.newPage(), data, config, frames);
    } finally { await browser.close(); }
    const encoder = process.env.PILOT_ENCODER || 'libx264';
    const encoderOptions = encoder === 'h264_videotoolbox' ? ['-allow_sw','1','-b:v','6M'] : ['-preset','veryfast','-crf','19'];
    await run(process.env.FFMPEG_BIN || 'ffmpeg', ['-v','error','-framerate','30','-i',path.join(frames,'frame-%03d.jpg'),
      '-ss',String(track.start),'-i',music,'-map','0:v:0','-map','1:a:0','-vf','tpad=stop_mode=clone:stop_duration=1.5',
      '-af','volume='+track.gain+'dB,afade=t=in:d=0.012,afade=t=out:st=8.72:d=0.28','-t','9','-c:v',encoder,...encoderOptions,
      '-pix_fmt','yuv420p','-c:a','aac','-ar','48000','-ac','2','-b:a','192k','-movflags','+faststart',path.join(staging,'video.mp4')]);
    await fs.writeFile(path.join(staging,'caption.txt'), captions.caption + '\n');
    const folder = slug + '-' + path.basename(staging).slice(-6);
    await fs.rename(staging, path.join(output, folder));
    return { slug, locale: config.locale, theme:config.theme || 'light', track:track.file, profileUrl: url, ...captions, video: folder + '/video.mp4', captionFile: folder + '/caption.txt' };
  } finally {
    await fs.rm(frames, { recursive:true, force:true });
    await fs.rm(staging, { recursive:true, force:true });
  }
}

if (require.main !== module) {
  module.exports = { render, captionsFor };
} else if (process.argv[2]) {
  render(process.argv[2]).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error); process.exitCode = 1; });
} else {
  let queue = Promise.resolve();
  http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ready');
      return;
    }
    const preview = /^\/preview\/([a-z0-9-]+)-([A-Za-z0-9]{6})\/video\.mp4$/.exec(req.url);
    if (req.method === 'GET' && preview) {
      const file = path.join(output, preview[1] + '-' + preview[2], 'video.mp4');
      try {
        const content = await fs.readFile(file);
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': content.length,
          'Content-Disposition': 'attachment; filename="' + preview[1] + '.mp4"',
        }).end(content);
      } catch { res.writeHead(404).end(); }
      return;
    }
    const slug = req.url.slice('/render/'.length);
    const daily = /^\/daily\/(\d{4}-\d{2}-\d{2})$/.exec(req.url);
    const publication = /^\/publication\/(\d{4}-\d{2}-\d{2})\/(prepare|publish)$/.exec(req.url);
    const discover = req.url === '/publication/discover';
    const fresh = /^\/publication\/fresh\/(\d{4}-\d{2}-\d{2}(?:\/[a-f0-9-]{36})?)$/.exec(req.url);
    const probe = req.url === '/publication/probe';
    if (req.method !== 'POST' || (!daily && !publication && !discover && !fresh && !probe && (!req.url.startsWith('/render/') || !profiles.has(slug)))) {
      res.writeHead(404).end(); return;
    }
    const job = queue.then(async () => {
      if (discover) return {jobs:await pendingFresh(output)};
      if (fresh) return publishDay(output,fresh[1],'fresh',()=>prepareDaily(fresh[1],output,render));
      if (probe) return publishDay(output, null, 'probe');
      if (publication) return publishDay(output, publication[1], publication[2], () => prepareDaily(publication[1],output,render));
      return daily ? prepareDaily(daily[1],output,render) : render(slug);
    });
    queue = job.catch(() => {});
    try { const result = await job; res.writeHead(200, { 'Content-Type':'application/json' }).end(JSON.stringify(result)); }
    catch (error) { console.error(error); res.writeHead(500, { 'Content-Type':'text/plain' }).end(error.message); }
  }).listen(8080, process.env.PILOT_BIND || '0.0.0.0');
}
