// The phone page of Emergency Access (docs/emergency-access.md). It holds no secret. The only thing it sends is an approval that the person just signed, to the address of the
// server it is for (and the About tab reads the published version numbers): it makes a WebAuthn key in the phone, and signs with it what an AriaMCP server
// will accept once, for two minutes: "this agent, on this server, now". The server checks the signature with the public key that was added to it (nuke.go).
(() => {
  'use strict';
  if (window.top !== window.self) { document.body.textContent = ''; return; } // never inside another page

  const $ = (id) => document.getElementById(id);
  const enc = new TextEncoder();
  const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const random = (n) => crypto.getRandomValues(new Uint8Array(n));
  const STORE = 'ariamcp-nuke'; // the name before the rename: kept, so that the phone keeps its key and its servers
  const APP_VERSION = '1.7'; // version.json holds the same number: raise both, and the cache name in sw.js, with every change
  const RELEASES = 'https://raw.githubusercontent.com/giorgoc/public-media/main/';
  const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
  const save = (value) => localStorage.setItem(STORE, JSON.stringify(value));
  // The agents of each server. Until 1.2 there was one list for all of them: each server starts with it.
  const agentsOf = (data, server) => data.byServer ? data.byServer[server.toLowerCase()] || [] : data.agents || [];
  const withAgents = (data, server, list) => ({ ...data, byServer: { ...(data.byServer || Object.fromEntries((data.servers || []).map((s) => [s.toLowerCase(), data.agents || []]))), [server.toLowerCase()]: list } });
  const say = (text) => { $('message').textContent = text || ''; };

  let tab = 'servers', opened = ''; // opened: the server whose page is shown
  const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();

  // Where a server is reached. Only https, and only the address itself: the path is the page's own.
  function cleanAddress(text) {
    const value = text.trim();
    if (!value) return '';
    try { const url = new URL(value.includes('://') ? value : 'https://' + value); return url.protocol === 'https:' && !url.username ? url.origin : null; }
    catch { return null; }
  }
  const addressOf = (data, server) => (data.addresses || {})[server.toLowerCase()] || '';
  const withAddress = (data, server, address) => ({ ...data, addresses: { ...(data.addresses || {}), [server.toLowerCase()]: address } });

  function paint() {
    const data = load();
    for (const name of ['servers', 'settings', 'about']) $('view-' + name).hidden = tab !== name || (name === 'servers' && !!opened);
    $('view-server').hidden = tab !== 'servers' || !opened;
    for (const b of document.querySelectorAll('nav button')) b.toggleAttribute('aria-current', false), b.dataset.tab === tab && b.setAttribute('aria-current', 'page');
    const all = [...(data.servers || [])].sort((a, b) => a.localeCompare(b));
    const q = $('search').value.trim().toLowerCase();
    $('server-list').replaceChildren(...all.filter((name) => name.toLowerCase().includes(q)).map((name) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'row chevron'; b.textContent = name;
      b.addEventListener('click', () => open(name));
      return swipeRow(b, () => removeServer(name));
    }));
    $('search').hidden = !all.length;
    $('no-servers').hidden = !!all.length;
    const agents = opened ? agentsOf(data, opened) : [];
    $('agent-list').replaceChildren(...agents.map((agent) => {
      const row = document.createElement('div'), name = document.createElement('span'), b = document.createElement('button');
      row.className = 'row'; name.className = 'name'; name.textContent = agent;
      b.type = 'button'; b.className = 'sign'; b.textContent = 'Authorize';
      b.addEventListener('click', run(() => sign(agent)));
      row.append(name, b);
      return swipeRow(row, () => removeAgent(agent));
    }));
    $('no-agents').hidden = !!agents.length;
    $('agent-note').hidden = !agents.length;
    $('create').hidden = !!data.credential;
    $('key').hidden = !data.credential;
    $('public-key').value = data.publicKey || '';
    $('app-version').textContent = APP_VERSION;
  }

  // A row that slides left and shows Delete: the row gets narrower, so that the name stays in sight. Delete always asks first.
  const SLIDE = 88;
  const narrow = (front, by) => { front.style.width = by ? `calc(100% - ${by}px)` : ''; };
  function slide(front, open) { narrow(front, open ? SLIDE : 0); front.parentNode?.classList.toggle('open', open); }
  function swipeRow(front, remove) {
    const li = document.createElement('li'), del = document.createElement('button');
    li.className = 'swipe'; del.type = 'button'; del.className = 'delete'; del.textContent = 'Delete';
    del.addEventListener('click', () => { slide(front, false); remove(); });
    front.classList.add('front');
    let from = null, dragging = false, moved = false;
    front.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY, base: li.classList.contains('open') ? -SLIDE : 0 }; dragging = moved = false; });
    front.addEventListener('pointermove', (e) => {
      if (!from) return;
      const dx = e.clientX - from.x, dy = e.clientY - from.y;
      if (!dragging && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        dragging = moved = true; front.setPointerCapture(e.pointerId); li.classList.add('dragging');
        for (const other of document.querySelectorAll('.swipe.open')) if (other !== li) slide(other.querySelector('.front'), false);
      }
      if (dragging) { li.classList.add('open'); narrow(front, -Math.min(0, Math.max(-SLIDE, from.base + dx))); }
    });
    const end = (e) => {
      if (dragging) slide(front, from.base + (e.clientX - from.x) < -SLIDE / 2);
      from = null; dragging = false; li.classList.remove('dragging');
    };
    front.addEventListener('pointerup', end);
    front.addEventListener('pointercancel', end);
    // the click that ends a slide is not a tap; a tap on an open row only closes it
    front.addEventListener('click', (e) => {
      if (!moved && !li.classList.contains('open')) return;
      e.stopPropagation(); e.preventDefault();
      if (!moved) slide(front, false);
      moved = false;
    }, true);
    li.append(del, front);
    return li;
  }

  function removeServer(name) {
    if (!confirm(`Remove the server ${name} from this phone?`)) return;
    const data = load();
    if (data.byServer) delete data.byServer[name.toLowerCase()];
    if (data.addresses) delete data.addresses[name.toLowerCase()];
    save({ ...data, servers: (data.servers || []).filter((x) => !sameText(x, name)) });
    paint();
  }
  function removeAgent(agent) {
    if (!confirm(`Remove the agent ${agent} from ${opened}?`)) return;
    const data = load();
    clearResult();
    save(withAgents(data, opened, agentsOf(data, opened).filter((x) => !sameText(x, agent))));
    paint();
  }
  function addAgent() {
    const name = $('new-agent').value.trim();
    if (!name) return;
    const data = load(), list = agentsOf(data, opened);
    if (!list.some((x) => sameText(x, name))) save(withAgents(data, opened, [...list, name]));
    $('new-agent').value = ''; $('agent-form').hidden = true;
    paint();
  }

  function clearResult() { $('result').hidden = true; $('result').textContent = ''; }
  function open(name) {
    say(''); clearResult();
    opened = name;
    $('server-title').textContent = name;
    $('server-address').value = addressOf(load(), name);
    $('agent-form').hidden = true;
    history.pushState({ server: name }, ''); // so that the phone's Back closes this page
    paint();
    scrollTo(0, 0);
  }
  function close() { say(''); clearResult(); opened = ''; paint(); }
  function show(name) {
    say('');
    if (opened) { clearResult(); opened = ''; history.back(); }
    tab = name; paint(); scrollTo(0, 0);
    if (name === 'about') versions();
  }

  // The code of "Add Server to Phone": the name of the server and where it is reached. Nothing in it is a secret.
  function readCode(text) {
    const value = text.trim();
    if (!value.startsWith('AMS1.')) return null;
    try {
      const code = JSON.parse(new TextDecoder().decode(unb64(value.slice(5))));
      const name = String(code.s || '').trim(), address = cleanAddress(String(code.a || ''));
      return name && name.length <= 100 && address ? { name, address } : null;
    } catch { return null; }
  }
  function takeCode(text) {
    const code = readCode(text);
    if (!code) { $('scan-note').textContent = 'That is not the code of a server.'; return false; }
    stopScan();
    const data = load();
    const known = (data.servers || []).find((x) => sameText(x, code.name));
    const was = known ? addressOf(data, known) : '';
    if (was && was !== code.address && !confirm(`Change the address of ${known} to ${code.address}?`)) return true;
    save(known ? withAddress(data, known, code.address) : { ...withAddress(withAgents(data, code.name, []), code.name, code.address), servers: remember(data.servers, code.name) });
    $('search').value = '';
    open(known || code.name);
    return true;
  }

  // The camera: a picture of it is read a few times a second, on this phone; nothing of it is kept or sent.
  let camera = null, looking = 0;
  async function scan() {
    say('');
    $('add-form').hidden = true;
    $('scan-note').textContent = '';
    $('scan-code').value = '';
    $('scanner').hidden = false;
    $('scan-video').parentElement.hidden = false;
    const turn = ++looking;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (turn !== looking) { for (const track of stream.getTracks()) track.stop(); return; } // closed while the phone was asking
      camera = stream;
      const video = $('scan-video');
      video.srcObject = stream;
      await video.play();
      const canvas = document.createElement('canvas'), context = canvas.getContext('2d', { willReadFrequently: true });
      let seen = '';
      const look = () => {
        if (turn !== looking) return;
        const width = video.videoWidth, height = video.videoHeight;
        if (width && height) {
          canvas.width = width; canvas.height = height;
          context.drawImage(video, 0, 0, width, height);
          const found = window.jsQR(context.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: 'dontInvert' });
          if (found && found.data && found.data !== seen) { seen = found.data; if (takeCode(found.data)) return; }
        }
        setTimeout(look, 150);
      };
      look();
    } catch {
      if (turn !== looking) return;
      $('scan-video').parentElement.hidden = true;
      $('scan-note').textContent = 'The camera cannot be used. Paste the code, or enter the server by hand.';
    }
  }
  function stopScan() {
    looking++;
    for (const track of camera?.getTracks() || []) track.stop();
    camera = null;
    $('scan-video').srcObject = null;
    $('scanner').hidden = true;
  }

  function addServer() {
    const name = $('new-server').value.trim();
    if (!name) return;
    const address = cleanAddress($('new-address').value);
    if (address === null) { say('The address must start with https://'); return; }
    say('');
    const data = load();
    if (!(data.servers || []).some((x) => sameText(x, name))) save({ ...withAddress(withAgents(data, name, []), name, address), servers: remember(data.servers, name) });
    $('new-server').value = ''; $('new-address').value = ''; $('add-form').hidden = true; $('search').value = '';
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

  // Is there a newer page? Asked when the app is opened or comes back to the front; version.json is never taken from the cache.
  const newer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0;
  let put_off = ''; // the version that "Later" was pressed for, until the app is opened again
  async function lookForUpdate() {
    const button = $('update-app'), note = $('update-note');
    try {
      const latest = (await (await fetch('version.json', { cache: 'no-store' })).json()).version;
      const found = /^\d+(\.\d+)+$/.test(latest) && newer(latest, APP_VERSION);
      button.disabled = !found;
      note.textContent = found ? `Version ${latest} is ready.` : 'You have the latest app.';
      if (found && latest !== put_off) {
        $('alert-text').textContent = `Version ${latest}. Your key and servers stay as they are.`;
        $('update-alert').dataset.version = latest;
        $('update-alert').hidden = false;
      }
    } catch { button.disabled = true; note.textContent = 'Could not check for updates.'; }
  }

  // Update App: fetch every file of the page again and reload. Nothing is thrown away unless all of them arrived, and the key and the servers are not touched.
  async function update() {
    const button = $('update-app'), note = $('update-note');
    $('update-alert').hidden = true;
    show('about');
    button.disabled = true;
    note.textContent = 'Updating\u2026';
    try {
      for (const key of (await caches.keys()).filter((k) => k.startsWith('emergency-'))) {
        const cache = await caches.open(key);
        const fresh = await Promise.all((await cache.keys()).map(async (request) => [request, await fetch(request.url, { cache: 'reload' })]));
        if (fresh.some(([, response]) => !response.ok)) throw new Error('incomplete');
        for (const [request, response] of fresh) await cache.put(request, response);
      }
      await (await navigator.serviceWorker?.getRegistration())?.update();
      location.reload();
    } catch { button.disabled = false; note.textContent = 'Could not update. Check the connection and try again.'; }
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

  function show_(text, good) { const p = $('result'); p.textContent = text; p.classList.toggle('good', good); p.hidden = false; p.scrollIntoView({ block: 'nearest' }); }

  // Sign the approval on this phone and send it to the server itself: it never passes through the chat.
  let signing = false;
  async function sign(agent) {
    say('');
    clearResult();
    const data = load();
    const server = opened;
    if (!data.credential) { say('Make the key first, in Settings.'); return; }
    const address = cleanAddress(addressOf(data, server));
    if (!address) { say('Write the address of this server below first.'); $('server-address').focus(); return; }
    if (signing) return;
    signing = true;
    try {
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
      const token = 'EA1.' + [r.authenticatorData, r.clientDataJSON, r.signature].map(b64).join('.');
      show_('Sending\u2026', true);
      let response, answer;
      try {
        response = await fetch(address + '/emergency-access/approve', { method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }), signal: AbortSignal.timeout(20000) });
        answer = await response.json();
      } catch { if (opened === server) show_(`${server} could not be reached at ${address}. Check the address and the connection.`, false); return; }
      if (opened !== server) return;
      if (response.ok && answer.ok === true) show_(`Approved. ${agent} can use Emergency Access on ${server} for ${Number(answer.minutes)} minutes. Tell the agent.`, true);
      else show_(`Not approved: ${String(answer.error || response.status)}.`, false);
    } finally { signing = false; }
  }

  async function copy(id, button) {
    try { await navigator.clipboard.writeText($(id).value); const was = button.textContent; button.textContent = 'Copied'; setTimeout(() => { button.textContent = was; }, 1500); }
    catch { $(id).select(); say('Copy it by hand: it is selected.'); }
  }

  const run = (work) => () => work().catch((error) => say(error?.name === 'NotAllowedError' ? 'Cancelled, or the phone did not confirm that it was you.' : String(error?.message || error)));
  $('do-create').addEventListener('click', run(createKey));
  $('copy-key').addEventListener('click', (e) => copy('public-key', e.target));
  $('forget').addEventListener('click', () => {
    if (!confirm('Forget this key? Every server will need the new public key before this phone can open it.')) return;
    save({ ...load(), credential: '', publicKey: '', spki: '' });
    paint();
  });

  for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => show(b.dataset.tab));
  $('add-server').addEventListener('click', run(scan));
  $('scan-cancel').addEventListener('click', stopScan);
  $('scan-manual').addEventListener('click', () => { stopScan(); $('add-form').hidden = false; $('new-server').focus(); });
  $('scan-code').addEventListener('input', () => { if ($('scan-code').value.trim()) takeCode($('scan-code').value); });
  addEventListener('pagehide', stopScan);
  document.addEventListener('visibilitychange', () => { if (document.hidden && !$('scanner').hidden) stopScan(); });
  $('add-form').addEventListener('submit', (e) => { e.preventDefault(); addServer(); });
  $('search').addEventListener('input', paint);
  $('back').addEventListener('click', () => history.back());
  addEventListener('popstate', () => { if (opened) close(); });
  $('server-address').addEventListener('change', () => {
    const address = cleanAddress($('server-address').value);
    if (address === null) { say('The address must start with https://'); return; }
    say(''); $('server-address').value = address;
    save(withAddress(load(), opened, address));
  });
  $('add-agent').addEventListener('click', () => { $('agent-form').hidden = !$('agent-form').hidden; if (!$('agent-form').hidden) $('new-agent').focus(); });
  $('agent-form').addEventListener('submit', (e) => { e.preventDefault(); addAgent(); });
  $('phone-name').addEventListener('change', rename);
  $('update-app').addEventListener('click', update);
  $('update-now').addEventListener('click', update);
  $('update-later').addEventListener('click', () => { put_off = $('update-alert').dataset.version; $('update-alert').hidden = true; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) lookForUpdate(); });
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
  lookForUpdate();
})();
