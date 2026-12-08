// Prezzi degli investimenti presi da internet (gratis, senza chiavi):
//  - fondi:  Financial Times (markets.ft.com), NAV per ISIN
//  - ETF:    justETF (quotazione in EUR), poi FT
//  - crypto: CoinGecko, poi Coinbase
//  - cambio: BCE tramite frankfurter.app
// POST /api/prezzi  { items: [{ id, isin, sym, str, cur }] }  →  { res: { id: { p, d, src } | { err } } }
// GET  /api/prezzi?isin=…&str=…&cur=…  oppure  ?sym=BTC&str=Crypto  (per prova)

const CG = { BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', LINK: 'chainlink', ADA: 'cardano', XRP: 'ripple', DOT: 'polkadot', DOGE: 'dogecoin', AVAX: 'avalanche-2', LTC: 'litecoin', BNB: 'binancecoin', MATIC: 'matic-network', POL: 'polygon-ecosystem-token', ATOM: 'cosmos', XLM: 'stellar', TRX: 'tron', SHIB: 'shiba-inu', UNI: 'uniswap', NEAR: 'near', SUI: 'sui', TON: 'the-open-network', USDC: 'usd-coin', USDT: 'tether', ARB: 'arbitrum', OP: 'optimism', APT: 'aptos', PEPE: 'pepe', BCH: 'bitcoin-cash', ETC: 'ethereum-classic', HBAR: 'hedera-hashgraph', ICP: 'internet-computer', FIL: 'filecoin', AAVE: 'aave', XMR: 'monero', KAS: 'kaspa', RENDER: 'render-token', FET: 'fetch-ai', INJ: 'injective-protocol', TAO: 'bittensor', ALGO: 'algorand', VET: 'vechain', EGLD: 'elrond-erd-2' };
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = n => String(n).padStart(2, '0');
const today = () => new Date().toISOString().slice(0, 10);
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;

// scarico con cache di qualche ora, così più persone/aggiornamenti non pesano sui siti
async function get(url, accept, ctx, ttl = 3 * 3600) {
  const cache = caches.default; const key = new Request(url + (url.includes('?') ? '&' : '?') + '__a=' + encodeURIComponent(accept || ''));
  const hit = await cache.match(key); if (hit) return hit.text();
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept || 'text/html,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-GB,en;q=0.9,it;q=0.8' }, cf: { cacheTtl: ttl } });
  if (!r.ok) throw new Error(url.split('/')[2] + ' ' + r.status);
  const t = await r.text();
  ctx.waitUntil(cache.put(key, new Response(t, { headers: { 'Cache-Control': 'max-age=' + ttl } })));
  return t;
}

async function ft(isin, cur, ctx) {
  const html = await get(`https://markets.ft.com/data/funds/tearsheet/summary?s=${isin}:${cur}`, 'text/html', ctx);
  const txt = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const m = /Price \(([A-Z]{3})\)\s*([\d,]+(?:\.\d+)?)/.exec(txt); if (!m) return null;
  const d = /as of ([A-Z][a-z]{2}) (\d{1,2}) (\d{4})/.exec(txt); const mo = d && MON[d[1].toLowerCase()];
  const p = parseFloat(m[2].replace(/,/g, ''));
  return p > 0 ? { p, cur: m[1], d: mo ? `${d[3]}-${pad(mo)}-${pad(+d[2])}` : today(), src: 'Financial Times' } : null;
}
async function justetf(isin, ctx) {
  const t = await get(`https://www.justetf.com/api/etfs/${isin}/quote?locale=it&currency=EUR&isin=${isin}`, 'application/json', ctx, 3600);
  let p = null, d = null;
  try { const j = JSON.parse(t); p = j.latestQuote && +j.latestQuote.raw; const q = j.latestQuoteDate; d = typeof q === 'string' ? q.slice(0, 10) : Array.isArray(q) ? `${q[0]}-${pad(q[1])}-${pad(q[2])}` : null; }
  catch (e) { const m = /<latestQuote>\s*<raw>([\d.]+)<\/raw>/i.exec(t); p = m && +m[1]; const q = [...t.matchAll(/<latestQuoteDate>(\d+)<\/latestQuoteDate>/gi)].map(x => +x[1]); if (q.length === 3) d = `${q[0]}-${pad(q[1])}-${pad(q[2])}`; }
  return p > 0 ? { p, cur: 'EUR', d: d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : today(), src: 'justETF' } : null;
}
async function crypto(sym, ctx) {
  const id = CG[sym];
  if (id) {
    try { const j = JSON.parse(await get(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=eur&include_last_updated_at=true`, 'application/json', ctx, 600));
      const x = j[id]; if (x && x.eur > 0) return { p: x.eur, cur: 'EUR', d: x.last_updated_at ? new Date(x.last_updated_at * 1000).toISOString().slice(0, 10) : today(), src: 'CoinGecko' }; } catch (e) {}
  }
  const j = JSON.parse(await get(`https://api.coinbase.com/v2/prices/${sym}-EUR/spot`, 'application/json', ctx, 600));
  const p = j && j.data && +j.data.amount; return p > 0 ? { p, cur: 'EUR', d: today(), src: 'Coinbase' } : null;
}
async function fx(cur, ctx) {
  ctx.fx = ctx.fx || {}; if (ctx.fx[cur]) return ctx.fx[cur];
  const j = JSON.parse(await get(`https://api.frankfurter.app/latest?from=${cur}&to=EUR`, 'application/json', ctx, 6 * 3600));
  const r = j && j.rates && +j.rates.EUR; if (!(r > 0)) throw new Error('cambio');
  return (ctx.fx[cur] = { r, d: j.date });
}
async function one(it, ctx) {
  const isin = String(it.isin || '').toUpperCase().replace(/\s/g, ''); const sym = String(it.sym || '').toUpperCase().trim();
  const cur = /^[A-Z]{3}$/.test(String(it.cur || '')) ? String(it.cur).toUpperCase() : 'EUR';
  const errs = []; let r = null;
  const tryIt = async f => { if (r) return; try { r = await f(); } catch (e) { errs.push(String(e && e.message || e)); } };
  if ((it.str === 'Crypto' || !isin) && sym) await tryIt(() => crypto(sym, ctx));
  else if (ISIN.test(isin)) {
    if (it.str === 'ETF') await tryIt(() => justetf(isin, ctx));
    await tryIt(() => ft(isin, cur, ctx));
    if (cur !== 'EUR') await tryIt(() => ft(isin, 'EUR', ctx));
    if (it.str !== 'ETF') await tryIt(() => justetf(isin, ctx));
  } else return { err: 'Manca l\'ISIN o il simbolo.' };
  if (!r) return { err: 'Non trovato' + (errs.length ? ' (' + errs.slice(0, 2).join(', ') + ')' : '') };
  if (r.cur !== 'EUR') {
    const x = await fx(r.cur, ctx);
    return { p: Math.round(r.p * x.r * 1e6) / 1e6, d: r.d, src: `${r.src} · ${r.p} ${r.cur} × cambio BCE ${x.r}`, orig: r.p, cur: r.cur };
  }
  return { p: Math.round(r.p * 1e6) / 1e6, d: r.d, src: r.src };
}
const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

export async function onRequestPost({ request, waitUntil }) {
  let body; try { body = await request.json(); } catch (e) { return json({ err: 'richiesta non valida' }, 400); }
  const items = Array.isArray(body && body.items) ? body.items.slice(0, 40) : [];
  const ctx = { waitUntil }; const res = {};
  await Promise.all(items.map(async it => { const id = String(it && it.id || '').slice(0, 60); if (!id) return; try { res[id] = await one(it, ctx); } catch (e) { res[id] = { err: String(e && e.message || e) }; } }));
  return json({ res, at: new Date().toISOString() });
}
export async function onRequestGet({ request, waitUntil }) {
  const u = new URL(request.url); const it = { id: 'x', isin: u.searchParams.get('isin'), sym: u.searchParams.get('sym'), str: u.searchParams.get('str') || '', cur: u.searchParams.get('cur') };
  try { return json(await one(it, { waitUntil })); } catch (e) { return json({ err: String(e && e.message || e) }, 500); }
}
