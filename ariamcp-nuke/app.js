// The phone page of Nuke Control (docs/nuke-control.md). It holds no secret and sends nothing (the About tab only reads the published
// version numbers): it makes a WebAuthn key in the phone, and signs with it what an AriaMCP server
// will accept once, for two minutes: "this agent, on this server, now". The server checks the signature with the public key that was added to it (nuke.go).
(() => {
  'use strict';
  if (window.top !== window.self) { document.body.textContent = ''; return; } // never inside another page

  const $ = (id) => document.getElementById(id);
  const enc = new TextEncoder();
  const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const random = (n) => crypto.getRandomValues(new Uint8Array(n));
  const STORE = 'ariamcp-nuke';
  const APP_VERSION = '1.2'; // version.json holds the same number: raise both, and the cache name in sw.js, with every change
  const RELEASES = 'https://raw.githubusercontent.com/giorgoc/public-media/main/';
  const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
  const save = (value) => localStorage.setItem(STORE, JSON.stringify(value));
  const say = (text) => { $('message').textContent = text || ''; };

  let tab = 'servers', opened = ''; // opened: the server whose page is shown
  const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();

  function paint() {
    const data = load();
    for (const name of ['servers', 'settings', 'about']) $('view-' + name).hidden = tab !== name || (name === 'servers' && !!opened);
    $('view-server').hidden = tab !== 'servers' || !opened;
    for (const b of document.querySelectorAll('nav button')) b.toggleAttribute('aria-current', false), b.dataset.tab === tab && b.setAttribute('aria-current', 'page');
    const all = [...(data.servers || [])].sort((a, b) => a.localeCompare(b));
    const q = $('search').value.trim().toLowerCase();
    $('server-list').replaceChildren(...all.filter((name) => name.toLowerCase().includes(q)).map((name) => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.className = 'row chevron'; b.textContent = name;
      b.addEventListener('click', () => open(name));
      li.append(b);
      return li;
    }));
    $('search').hidden = !all.length;
    $('no-servers').hidden = !!all.length;
    $('agents').replaceChildren(...(data.agents || []).map((v) => { const o = document.createElement('option'); o.value = v; return o; }));
    $('create').hidden = !!data.credential;
    $('key').hidden = !data.credential;
    $('public-key').value = data.publicKey || '';
    $('app-version').textContent = APP_VERSION;
  }

  function clearToken() { clearInterval(timer); $('token').value = ''; $('result').hidden = true; }
  function open(name) {
    say(''); clearToken();
    opened = name;
    $('server').value = name; $('server-title').textContent = name;
    if (!$('agent').value) $('agent').value = load().agents?.[0] || '';
    history.pushState({ server: name }, ''); // so that the phone's Back closes this page
    paint();
    scrollTo(0, 0);
  }
  function close() { say(''); clearToken(); opened = ''; paint(); }
  function show(name) {
    say('');
    if (opened) { clearToken(); opened = ''; history.back(); }
    tab = name; paint(); scrollTo(0, 0);
    if (name === 'about') versions();
  }

  function addServer() {
    const name = $('new-server').value.trim();
    if (!name) return;
    const data = load();
    if (!(data.servers || []).some((x) => sameText(x, name))) save({ ...data, servers: remember(data.servers, name) });
    $('new-server').value = ''; $('add-form').hidden = true; $('search').value = '';
    paint();
  }

  const publicKeyText = (data) => 'AMK1.' + b64(enc.encode(JSON.stringify({ k: data.spki, c: data.credential, r: location.hostname, n: data.name || 'My phone' })));
  function rename() { // the name is only the label of the key: a server that already has it keeps the old one
    const data = { ...load(), name: $('phone-name').value.trim() };
    if (data.credential && !data.spki && data.publicKey) { try { data.spki = JSON.parse(new TextDecoder().decode(unb64(data.publicKey.slice(5)))).k; } catch { /* the stored text stays */ } }
    if (data.credential && data.spki) data.publicKey = publicKeyText(data);
    save(data);
    paint();
  }

  // The published version numbers (the same files the application looks at). Read only, nothing is sent.
  async function versions() {
    for (const [id, folder] of [['latest-stable', 'ariamcp-updates'], ['latest-early', 'ariamcp-updates-early']]) {
      try {
        const version = (await (await fetch(RELEASES + folder + '/latest.json', { cache: 'no-store' })).json()).version;
        $(id).textContent = /^\d+\.\d+\.\d+$/.test(version) ? version : '\u2013';
      } catch { $(id).textContent = '\u2013'; }
    }
  }

  // Update App: fetch every file of the page again and reload. Nothing is thrown away unless all of them arrived, and the key and the servers are not touched.
  async function update() {
    const note = $('update-note');
    note.textContent = 'Checking\u2026';
    try {
      const latest = (await (await fetch('version.json', { cache: 'no-store' })).json()).version;
      if (latest === APP_VERSION) { note.textContent = 'You have the latest app.'; return; }
      for (const key of await caches.keys()) {
        const cache = await caches.open(key);
        const fresh = await Promise.all((await cache.keys()).map(async (request) => [request, await fetch(request.url, { cache: 'reload' })]));
        if (fresh.some(([, response]) => !response.ok)) throw new Error('incomplete');
        for (const [request, response] of fresh) await cache.put(request, response);
      }
      await (await navigator.serviceWorker?.getRegistration())?.update();
      location.reload();
    } catch { note.textContent = 'Could not update. Check the connection and try again.'; }
  }

  async function createKey() {
    say('');
    const name = $('phone-name').value.trim() || 'My phone';
    if (!$('phone-name').value.trim()) $('phone-name').value = name;
    const credential = await navigator.credentials.create({ publicKey: {
      rp: { id: location.hostname, name: 'AriaMCP' },
      user: { id: random(16), name, displayName: name },
      challenge: random(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      attestation: 'none',
      timeout: 60000,
    } });
    const spki = credential.response.getPublicKey?.();
    if (!spki) throw new Error('This browser cannot give the public key. Update the phone.');
    const id = b64(credential.rawId);
    const data = { ...load(), credential: id, spki: b64(spki), name };
    save({ ...data, publicKey: publicKeyText(data) });
    paint();
  }

  const remember = (list, value) => [value, ...(list || []).filter((x) => x.toLowerCase() !== value.toLowerCase())].slice(0, 300);
  let timer = 0;

  async function sign() {
    say('');
    $('result').hidden = true;
    const data = load();
    const server = $('server').value.trim();
    const agent = $('agent').value.trim();
    if (!data.credential) { say('Make the key first, in Settings.'); return; }
    if (!server || !agent) { say('Write the agent name.'); return; }
    const claim = enc.encode(JSON.stringify({ v: 1, s: server, a: agent, t: Math.floor(Date.now() / 1000), n: b64(random(18)) }));
    const assertion = await navigator.credentials.get({ publicKey: {
      rpId: location.hostname,
      challenge: claim,
      allowCredentials: [{ type: 'public-key', id: unb64(data.credential) }],
      userVerification: 'required',
      timeout: 60000,
    } });
    if (opened !== server) return; // the page was left while the phone was asking
    const r = assertion.response;
    $('token').value = 'NUKE1.' + [r.authenticatorData, r.clientDataJSON, r.signature].map(b64).join('.');
    save({ ...data, servers: remember(data.servers, server), agents: remember(data.agents, agent) });
    paint();
    $('result').hidden = false;
    const until = Date.now() + 120000;
    clearInterval(timer);
    const tick = () => {
      const left = Math.max(0, Math.round((until - Date.now()) / 1000));
      $('what').textContent = left ? `For ${agent} on ${server}. Paste it in the chat within ${left} s.` : 'This token is too old. Sign a new one.';
      if (!left) { $('token').value = ''; clearInterval(timer); }
    };
    timer = setInterval(tick, 1000);
    tick();
  }

  async function copy(id, button) {
    try { await navigator.clipboard.writeText($(id).value); const was = button.textContent; button.textContent = 'Copied'; setTimeout(() => { button.textContent = was; }, 1500); }
    catch { $(id).select(); say('Copy it by hand: it is selected.'); }
  }

  const run = (work) => () => work().catch((error) => say(error?.name === 'NotAllowedError' ? 'Cancelled, or the phone did not confirm that it was you.' : String(error?.message || error)));
  $('do-create').addEventListener('click', run(createKey));
  $('do-sign').addEventListener('click', run(sign));
  $('copy-token').addEventListener('click', (e) => copy('token', e.target));
  $('copy-key').addEventListener('click', (e) => copy('public-key', e.target));
  $('forget').addEventListener('click', () => {
    if (!confirm('Forget this key? Every server will need the new public key before this phone can open it.')) return;
    save({ ...load(), credential: '', publicKey: '', spki: '' });
    paint();
  });

  for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => show(b.dataset.tab));
  $('add-server').addEventListener('click', () => { $('add-form').hidden = !$('add-form').hidden; if (!$('add-form').hidden) $('new-server').focus(); });
  $('add-form').addEventListener('submit', (e) => { e.preventDefault(); addServer(); });
  $('search').addEventListener('input', paint);
  $('back').addEventListener('click', () => history.back());
  addEventListener('popstate', () => { if (opened) close(); });
  $('remove-server').addEventListener('click', () => {
    if (!confirm(`Remove ${opened} from this phone?`)) return;
    const data = load();
    save({ ...data, servers: (data.servers || []).filter((x) => !sameText(x, opened)) });
    history.back();
  });
  $('phone-name').addEventListener('change', rename);
  $('update-app').addEventListener('click', update);
  // A page cannot read the owner's name or the name given to the phone: only the kind of phone, and on Android its model.
  async function deviceName() {
    const model = (await navigator.userAgentData?.getHighEntropyValues(['model']).catch(() => null))?.model;
    return model || /iPhone|iPad|Android|Windows|Mac/.exec(navigator.userAgent)?.[0] || '';
  }
  $('phone-name').value = load().name || '';
  if (!$('phone-name').value) deviceName().then((name) => { if (!$('phone-name').value) $('phone-name').value = name.slice(0, 40); });
  if (!load().credential) tab = 'settings'; // the first opening: the key is made there
  history.replaceState(null, '');
  if (!window.PublicKeyCredential) say('This browser cannot make a key. Open the page in Safari or Chrome.');
  navigator.serviceWorker?.register('sw.js').catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
  paint();
})();
