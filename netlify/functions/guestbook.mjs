import { getStore } from '@netlify/blobs';
import { randomUUID, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
// 단일 JSON(guestbook.json) = DB. { guests: [...] }  /  쓰기는 etag 낙관적 락 + 재시도
const KEY = 'guestbook.json', MAX = 300;
const OK = {'hair': ['short','regent', 'long', 'curl', 'bob', 'ponytail', 'twin', 'bun', 'wavy', 'spiky', 'hat', 'cap', 'beanie', 'tophat'], 'outfit': ['suit', 'dress', 'skirt', 'onepiece', 'hanbok', 'cardigan', 'overalls', 'sweater', 'casual', 'hoodie', 'jacket', 'plaid'], 'color': ['blue', 'green', 'pink', 'purple', 'red', 'yellow', 'mint', 'orange', 'navy'], 'accessory': ['none', 'flower', 'ribbon', 'headband', 'glasses', 'sunglasses', 'crown', 'scarf', 'bag', 'balloon', 'bouquet', 'cane'], 'hairColor': ['#2b2230', '#5a3a22', '#c9a24a', '#a8452f', '#8a8a92', '#e66f9b'], 'beard': ['no', 'yes']};
const sha = t => createHash('sha256').update(t).digest('hex');
const json = (d, s = 200) => new Response(JSON.stringify(d), {status: s, headers: {'content-type': 'application/json', 'cache-control': 'no-store'}});
const pub = ({tokenHash, ...g}) => g;
const rp = () => ({x: 5 + Math.random() * 90, y: 47 + Math.random() * 45});
const spot = list => {for (let i = 0; i < 120; i++) {const p = rp(); if (list.every(g => Math.hypot((g.position.x - p.x) * 2.2, g.position.y - p.y) > 8)) return p} return rp()};
const masterSecret = () => process.env.GUESTBOOK_ADMIN_PASSWORD || '';
const digest = t => createHash('sha256').update(String(t)).digest();
const masterOk = given => {
  const secret = masterSecret();
  if (!secret || given == null || given === '') return false;
  const a = digest(secret), b = digest(given);
  return a.length === b.length && timingSafeEqual(a, b);
};
const masterHashOk = givenHex => {
  const secret = masterSecret();
  if (!secret || !/^[0-9a-f]{64}$/i.test(givenHex || '')) return false;
  const a = Buffer.from(digest(secret).toString('hex'));
  const b = Buffer.from(String(givenHex).toLowerCase());
  return timingSafeEqual(a, b);
};
const entryId = req => {
  const parts = new URL(req.url).pathname.split('/').filter(Boolean);
  const i = parts.lastIndexOf('guestbook');
  return i >= 0 ? parts[i + 1] : undefined;
};
// setJSON 의 반환값은 버전마다 다르다 (8.x: undefined, 10.x: {modified, etag}).
//  - undefined          → 성공으로 간주
//  - {modified:false}   → etag 충돌(동시 쓰기) → 다시 읽고 재시도
//  - 예외               → 네트워크 일시 오류일 수 있으니 재시도 (fn 은 여러 번 호출돼도 안전해야 한다)
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function mutate(store, fn) {
  let lastErr;
  for (let i = 0; i < 5; i++) {
    const cur = await store.getWithMetadata(KEY, {type: 'json'});
    const db = cur?.data && Array.isArray(cur.data.guests) ? cur.data : {guests: []};
    const out = fn(db);
    if (out?.err || out?.done) return out;
    const opts = cur?.etag ? {onlyIfMatch: cur.etag} : {onlyIfNew: true};
    try {
      const r = await store.setJSON(KEY, db, opts);
      if (r == null || r.modified !== false) return out;
    } catch (e) {
      lastErr = e;
      console.error('guestbook write failed (try ' + (i + 1) + ')', e);
    }
    await sleep(60 * (i + 1) + Math.random() * 80);
  }
  if (lastErr) throw lastErr;
  return {err: 'busy', status: 503};
}
async function handle(req) {
  const store = getStore({name: 'wedding', consistency: 'strong'});
  const id = entryId(req);
  if (req.method === 'GET') {
    const db = await store.get(KEY, {type: 'json'});
    return json({guests: (db?.guests || []).map(pub)});
  }
  if (req.method === 'POST' && id === 'auth') {
    if (!masterSecret()) return json({error: 'not_configured'}, 503);
    let b; try {b = await req.json()} catch {return json({error: 'bad json'}, 400)}
    if (masterOk(b.password)) return json({ok: true});
    await sleep(700);
    return json({error: 'forbidden'}, 403);
  }
  if (req.method === 'POST') {
    let b; try {b = await req.json()} catch {return json({error: 'bad json'}, 400)}
    const name = String(b.name || '').trim().slice(0, 20), message = String(b.message || '').trim().slice(0, 160);
    if (!name || !message) return json({error: 'empty'}, 400);
    const c = {}; for (const k in OK) c[k] = OK[k].includes(b.character?.[k]) ? b.character[k] : OK[k][0];
    const token = randomBytes(16).toString('hex'); let g;
    const r = await mutate(store, db => {
      if (g && db.guests.some(x => x.id === g.id)) return {done: true};   // 앞선 시도가 실제로는 저장된 경우
      if (db.guests.length >= MAX) return {err: 'full', status: 429};
      g = g || {id: randomUUID(), name, message, character: c, position: spot(db.guests), createdAt: new Date().toISOString(), tokenHash: sha(token)};
      db.guests.push(g);
      return {};
    });
    return r.err ? json({error: r.err}, r.status) : json({...pub(g), deleteToken: token}, 201);
  }
  if (req.method === 'DELETE') {
    if (!id) return json({error: 'missing'}, 400);
    const raw = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const asMaster = raw.startsWith('master:') && masterHashOk(raw.slice(7));
    if (raw.startsWith('master:') && !asMaster) {await sleep(700); return json({error: 'forbidden'}, 403)}
    const r = await mutate(store, db => {
      const g = db.guests.find(x => x.id === id);
      if (!g) return {err: 'notfound', status: 404};
      if (!asMaster && g.tokenHash !== sha(raw)) return {err: 'forbidden', status: 403};
      db.guests = db.guests.filter(x => x !== g);
      return {};
    });
    return r.err ? json({error: r.err}, r.status) : json({ok: true});
  }
  return json({error: 'method'}, 405);
}
// 어떤 예외가 나도 Netlify 의 502 대신 JSON 에러로 응답한다.
export default async (req) => {
  try {
    return await handle(req);
  } catch (e) {
    console.error('guestbook error', e);
    return json({error: 'server', detail: String(e?.message || e)}, 500);
  }
};
export const config = {path: ['/api/guestbook', '/api/guestbook/:id']};
