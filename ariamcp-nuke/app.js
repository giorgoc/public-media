// The phone page of Nuke Control (docs/nuke-control.md). It holds no secret and sends nothing anywhere: it makes a WebAuthn key in the phone, and signs with it what an AriaMCP server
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
  const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
  const save = (value) => localStorage.setItem(STORE, JSON.stringify(value));
  const say = (text) => { $('message').textContent = text || ''; };

  function paint() {
    const data = load();
    $('create').hidden = !!data.credential;
    $('sign').hidden = !data.credential;
    $('key').hidden = !data.credential;
    $('public-key').value = data.publicKey || '';
    for (const [list, values] of [['servers', data.servers], ['agents', data.agents]]) {
      $(list).replaceChildren(...(values || []).map((v) => { const o = document.createElement('option'); o.value = v; return o; }));
    }
    if (!$('server').value) $('server').value = data.servers?.[0] || '';
    if (!$('agent').value) $('agent').value = data.agents?.[0] || '';
  }

  async function createKey() {
    say('');
    const name = $('phone-name').value.trim() || 'My phone';
    const credential = await navigator.credentials.create({ publicKey: {
      rp: { id: location.hostname, name: 'AriaMCP Nuke Key' },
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
    const publicKey = 'AMK1.' + b64(enc.encode(JSON.stringify({ k: b64(spki), c: id, r: location.hostname, n: name })));
    save({ ...load(), credential: id, publicKey });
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
    if (!server || !agent) { say('Write the server name and the agent name.'); return; }
    const claim = enc.encode(JSON.stringify({ v: 1, s: server, a: agent, t: Math.floor(Date.now() / 1000), n: b64(random(18)) }));
    const assertion = await navigator.credentials.get({ publicKey: {
      rpId: location.hostname,
      challenge: claim,
      allowCredentials: [{ type: 'public-key', id: unb64(data.credential) }],
      userVerification: 'required',
      timeout: 60000,
    } });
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
    save({ ...load(), credential: '', publicKey: '' });
    paint();
  });

  if (!window.PublicKeyCredential) say('This browser cannot make a key. Open the page in Safari or Chrome.');
  navigator.serviceWorker?.register('sw.js').catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
  paint();
})();
