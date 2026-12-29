/**
 * Cloudflared Tunnel Manager — Client half (static DSH bundle).
 * No JSX, no duplicate React, self-contained themed CSS, no external frameworks.
 */
window.__ModuleLoader__.load({
  // Must equal the boot-graph entry id (the package name). A `/client`
  // suffix here registers the factory under a key the loader never looks
  // up, so the sidebar icon and panel silently never appear.
  id: '@mysterycode-liwen/dsh-cloudflared-tunnel',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;
    const PANEL = 'cloudflared-tunnel';
    const NS = '@mysterycode-liwen/dsh-cloudflared-tunnel';
    const ROUTE = '/__cloudflared_tunnel__/api';

    function fmtBytes(n) {
      n = Number(n) || 0;
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      return (n / 1024 / 1024).toFixed(1) + ' MB';
    }

    // Parse the whitespace-aligned `cloudflared tunnel list` table into records.
    // Real column order is  ID  CREATED  NAME (timestamp between id and name).
    const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
    const TS_RE = /\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}[^\s]*|\s+\d{2}:\d{2}:\d{2})?/;
    function parseTunnels(text) {
      const out = [];
      for (const line of String(text || '').split('\n')) {
        const m = line.match(UUID_RE);
        if (!m) continue; // header / note lines have no UUID
        const id = m[0];
        let rest = line.slice(line.indexOf(id) + id.length).trim();
        let created = '';
        const ts = rest.match(TS_RE); // non-global: match carries .index
        if (ts) {
          created = ts[0];
          rest = (rest.slice(0, ts.index) + ' ' + rest.slice(ts.index + ts[0].length)).trim();
        }
        out.push({ id, name: rest.replace(/\s+/g, ' ').trim(), created });
      }
      return out;
    }

    const TABS = [
      ['env', 'tab.env'], ['login', 'tab.login'], ['tunnels', 'tab.tunnels'], ['ingress', 'tab.ingress'], ['quick', 'tab.quick'],
      ['config', 'tab.config'], ['cheatsheet', 'tab.cheatsheet'],
    ];
    const COMMON = [
      { args: 'tunnel list', label: 'tunnel list' },
      { args: 'tunnel info <ID>', label: 'tunnel info' },
      { args: 'tunnel ingress validate', label: 'ingress validate' },
      { args: 'tunnel route dns <ID> <DOMAIN>', label: 'route dns' },
      { args: 'tunnel run <ID>', label: 'tunnel run' },
      { args: '--version', label: 'version' },
    ];

    function CloudIcon({ size = 20 }) {
      // 云 + 向上穿透箭头：简洁表达「内网穿透 / 隧道」
      return h('svg', { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M11 24h15a5.5 5.5 0 0 0 .4-11 7.5 7.5 0 0 0-14.2 2.2A4.6 4.6 0 0 0 11 24z', fill: '#F6821F' }),
        h('path', { d: 'M18 22V11m0 0-3.5 3.5M18 11l3.5 3.5', stroke: '#FFFFFF', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
      );
    }

    /* Same-origin authenticated Host route. Body/response are small JSON. */
    function call(method, args = {}) {
      return fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, args }),
      }).then(async (res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const r = await res.json();
        return r && typeof r === 'object' ? r : { ok: false, error: 'Invalid host response' };
      });
    }

    /* vault-bridge-client — DSH credential vault bridge client (zero deps).
     * Real secrets live only in the vault's browser localStorage; the Host can
     * only see masked metadata. This same-document bridge negotiates a one-time
     * ECDH(P-256) + AES-GCM session so the secret never crosses in plaintext.
     * If the vault plugin is not installed, isAvailable() is false and query()
     * rejects NOT_INSTALLED — callers degrade silently.
     */
    function createVaultV1Client(options) {
      options = options || {};
      var callerId = typeof options.callerId === 'string' && options.callerId.trim() ? options.callerId.trim() : '';
      var win = options.window || (typeof window !== 'undefined' ? window : null);
      var BRIDGE_KEY = '@mysterycode-liwen/dsh-credential-vault/bridge/v1';
      var REGISTRY_KEY = '@mysterycode-liwen/dsh-credential-vault/registry/v1';
      function selfRegister() {
        try {
          if (!win) return;
          var g = win[REGISTRY_KEY];
          if (!g || !Array.isArray(g.plugins)) { g = { version: 1, plugins: [] }; win[REGISTRY_KEY] = g; }
          if (!callerId) return;
          var label = (typeof options.label === 'string' && options.label.trim()) ? options.label.trim() : callerId;
          for (var i = 0; i < g.plugins.length; i++) {
            if (g.plugins[i] && g.plugins[i].id === callerId) return;
          }
          g.plugins.push({ id: callerId, label: label });
        } catch (e) {}
      }
      function cryptoObj() {
        return (win && win.crypto) || (typeof globalThis !== 'undefined' && globalThis.crypto) || null;
      }
      function subtle() {
        var c = cryptoObj();
        return c && c.subtle ? c.subtle : null;
      }
      function randomFill(bytes) {
        var c = cryptoObj();
        if (!c || !c.getRandomValues) throw new Error('NO_CRYPTO');
        c.getRandomValues(bytes);
        return bytes;
      }
      function toB64u(bytes) {
        var s = '';
        for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
        var btoaFn = options.btoa || (typeof btoa === 'function' ? btoa : (win && win.btoa));
        return btoaFn(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }
      function fromB64u(str) {
        var s = String(str).replace(/-/g, '+').replace(/_/g, '/');
        while (s.length % 4) s += '=';
        var atobFn = options.atob || (typeof atob === 'function' ? atob : (win && win.atob));
        var bin = atobFn(s), out = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
      }
      function enc(str) { return new TextEncoder().encode(str); }
      function dec(bytes) { return new TextDecoder().decode(bytes); }
      function bridge() {
        if (!win || !win[BRIDGE_KEY]) return null;
        var b = win[BRIDGE_KEY];
        return b && b.version === 1 && typeof b.hello === 'function' && typeof b.query === 'function' ? b : null;
      }
      function generatePair(s) {
        return s.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      }
      function deriveKey(s, priv, peerJwk) {
        return s.importKey('jwk', peerJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
          .then(function (pub) { return s.deriveBits({ name: 'ECDH', public: pub }, priv, 256); })
          .then(function (bits) { return s.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']); });
      }
      function seal(s, key, obj) {
        var iv = randomFill(new Uint8Array(12));
        return s.encrypt({ name: 'AES-GCM', iv: iv }, key, enc(JSON.stringify(obj)))
          .then(function (ct) { return { iv: toB64u(iv), ciphertext: toB64u(new Uint8Array(ct)) }; });
      }
      function open(s, key, payload) {
        if (!payload || typeof payload.iv !== 'string' || typeof payload.ciphertext !== 'string') {
          return Promise.reject(new Error('BAD_CIPHERTEXT'));
        }
        return s.decrypt({ name: 'AES-GCM', iv: fromB64u(payload.iv) }, key, fromB64u(payload.ciphertext))
          .then(function (plain) { return JSON.parse(dec(new Uint8Array(plain))); });
      }
      function isAvailable() { return !!bridge(); }
      function query(criteria) {
        criteria = criteria || {};
        var b = bridge();
        if (!b) return Promise.reject(new Error('NOT_INSTALLED'));
        var s = subtle();
        if (!s) return Promise.reject(new Error('NO_CRYPTO'));
        var vaultPub, sessionId, priv, aes;
        return Promise.resolve(b.hello())
          .then(function (hello) {
            if (!hello || !hello.sessionId || !hello.publicKeyJwk) throw new Error('BAD_HELLO');
            sessionId = hello.sessionId;
            vaultPub = hello.publicKeyJwk;
            return generatePair(s);
          })
          .then(function (kp) {
            priv = kp.privateKey;
            return s.exportKey('jwk', kp.publicKey);
          })
          .then(function (pubJwk) {
            return deriveKey(s, priv, vaultPub).then(function (key) {
              aes = key;
              return seal(s, aes, {
                category: criteria.category || 'all',
                title: criteria.title || '',
                limit: criteria.limit || 100,
                callerId: callerId
              }).then(function (sealed) {
                return b.query({
                  sessionId: sessionId,
                  publicKeyJwk: pubJwk,
                  iv: sealed.iv,
                  ciphertext: sealed.ciphertext
                });
              });
            });
          })
          .then(function (result) {
            if (!result) throw new Error('NO_RESPONSE');
            if (result.error) throw new Error(result.error);
            return open(s, aes, result);
          })
          .then(function (plain) { return plain && Array.isArray(plain.entries) ? plain.entries : []; });
      }
      function secretOf(entry) {
        if (!entry) return '';
        var keys = ['password', 'keyValue', 'apiKey', 'content', 'appSecret', 'token', 'encodingAesKey', 'uploadKey'];
        for (var i = 0; i < keys.length; i++) {
          if (typeof entry[keys[i]] === 'string' && entry[keys[i]]) return entry[keys[i]];
        }
        return '';
      }
      selfRegister();
      return {
        version: 1,
        isAvailable: isAvailable,
        query: query,
        secretOf: secretOf,
        _debug: { toB64u: toB64u, fromB64u: fromB64u, deriveKey: deriveKey, seal: seal, open: open }
      };
    }

    function useConfirm(t) {
      const [dialog, setDialog] = useState(null);
      const cancelRef = useRef(null);
      const ask = useCallback((message, action) => setDialog({ message, action }), []);
      const Dialog = useCallback(() => {
        if (!dialog) return null;
        // Escape to dismiss; focus the cancel button on mount for keyboard users.
        useEffect(() => {
          const onKey = (e) => { if (e.key === 'Escape') setDialog(null); };
          document.addEventListener('keydown', onKey);
          if (cancelRef.current) cancelRef.current.focus();
          return () => document.removeEventListener('keydown', onKey);
        }, []);
        return h('div', { className: 'cf-modal-backdrop', onClick: () => setDialog(null) },
          h('div', { className: 'cf-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('common.confirmTitle'), onClick: (e) => e.stopPropagation() },
            h('div', { className: 'cf-modal-icon' }, '⛨'),
            h('h3', null, t('common.confirmTitle')),
            h('p', null, dialog.message),
            h('div', { className: 'cf-modal-actions' },
              h('button', { ref: cancelRef, className: 'cf-btn ghost', onClick: () => setDialog(null) }, t('common.cancel')),
              h('button', { className: 'cf-btn primary', onClick: async () => { const a = dialog.action; setDialog(null); await a(); } }, t('common.confirm'))
            )
          )
        );
      }, [dialog, t]);
      return [ask, Dialog];
    }

    function Panel({ locale }) {
      const [, setRev] = useState(0);
      const [tab, setTab] = useState('env');
      const [busy, setBusy] = useState('');
      const [status, setStatus] = useState(null);
      const [login, setLogin] = useState(null);
      const [latest, setLatest] = useState(null);
      const [tunnels, setTunnels] = useState('');
      const [processes, setProcesses] = useState([]);
      const [logs, setLogs] = useState({});
      const [config, setConfig] = useState(null);
      const [ingressTunnel, setIngressTunnel] = useState('');
      const [ingressRules, setIngressRules] = useState([]);
      const [ingressMeta, setIngressMeta] = useState(null);
      const [notice, setNotice] = useState(null);
      const noticeTimer = useRef(null);
      const loginPollTimer = useRef(null);
      const [installing, setInstalling] = useState(false);
      const [progress, setProgress] = useState(null);
      const [loginResult, setLoginResult] = useState(null);
      const [tunnelsLoaded, setTunnelsLoaded] = useState(false);
      const t = useCallback((key) => locale.t(key), [locale]);
      const [askConfirm, ConfirmDialog] = useConfirm(t);

      useEffect(() => {
        const off = locale.subscribe(() => setRev((r) => r + 1));
        return () => {
          if (off) off();
          if (noticeTimer.current) clearTimeout(noticeTimer.current);
          if (loginPollTimer.current) clearInterval(loginPollTimer.current);
        };
      }, [locale]);

      const notify = useCallback((msg, kind = 'success') => {
        setNotice({ msg, kind });
        if (noticeTimer.current) clearTimeout(noticeTimer.current);
        noticeTimer.current = setTimeout(() => setNotice(null), 3500);
      }, []);

      const refreshEnv = useCallback(async () => {
        setBusy('env');
        const [s, lg] = await Promise.all([call('status'), call('loginStatus')]);
        if (s.ok) setStatus(s); else notify(s.error, 'error');
        if (lg.ok) setLogin(lg); else notify(lg.error, 'error');
        setBusy('');
      }, [notify]);

      const refreshTunnels = useCallback(async () => {
        setBusy('tunnels');
        const [ls, ps] = await Promise.all([call('listTunnels'), call('listProcesses')]);
        if (ls.ok) setTunnels(ls.output || ''); else notify(ls.error, 'error');
        if (ps.ok) setProcesses(ps.processes || []); else notify(ps.error, 'error');
        setBusy('');
        setTunnelsLoaded(true);
      }, [notify]);

      useEffect(() => { refreshEnv(); }, [refreshEnv]);
      // Fetch the tunnel/process list once on first visit; later tab switches
      // reuse the cached result. Explicit actions (start/stop/create/…) still
      // call refreshTunnels directly, so the cache is refreshed on change.
      useEffect(() => {
        if (!tunnelsLoaded && (tab === 'tunnels' || tab === 'ingress' || tab === 'quick')) refreshTunnels();
      }, [tab, tunnelsLoaded, refreshTunnels]);

      // While an install runs, poll the host's progress snapshot and reflect it.
      const installStartedAt = useRef(0);
      useEffect(() => {
        if (!installing) return undefined;
        let alive = true;
        const poll = async () => {
          try {
            const r = await call('installProgress');
            if (!alive) return;
            if (r.ok && r.progress) {
              // Ignore a stale snapshot from a run that finished before this
              // install began.
              if (r.progress.at && r.progress.at < installStartedAt.current) return;
              setProgress(r.progress);
              if (r.progress.state === 'done' || r.progress.state === 'error') {
                setInstalling(false);
                refreshEnv();
              }
            }
          } catch {}
        };
        const timer = setInterval(poll, 400);
        poll();
        return () => { alive = false; clearInterval(timer); };
      }, [installing, refreshEnv]);

      const doAction = useCallback(async (method, args, message, after, quiet = false) => {
        // `quiet` suppresses the generic success toast when `after` already
        // shows a method-specific message (e.g. saveConfig).
        const succeed = (result) => { if (!quiet) notify(t('common.success')); if (after) after(result); };
        try {
          const first = await call(method, args);
          if (first.confirmationRequired) {
            askConfirm(message || t('common.confirm'), async () => {
              const second = await call(method, { ...args, token: first.token, confirmed: true });
              if (!second.ok) return notify(second.error, 'error');
              succeed(second);
            });
            return;
          }
          if (!first.ok) return notify(first.error, 'error');
          succeed(first);
        } catch (err) { notify(String(err), 'error'); }
      }, [askConfirm, notify, t]);

      // Install/upgrade downloads block on the host until finished. Start the
      // progress poll BEFORE the blocking call so live byte progress renders.
      // Only the host can gate (deleteTunnel, logout, destructive exec); if it
      // ever asks for confirmation we honour it, otherwise this is a single download.
      const startDownload = useCallback(async (method) => {
        setProgress(null);
        installStartedAt.current = Date.now();
        setInstalling(true); // start polling before the (blocking) download call
        try {
          const first = await call(method, {});
          if (first.confirmationRequired) {
            askConfirm(t('common.confirm'), async () => {
              const second = await call(method, { token: first.token, confirmed: true });
              if (!second.ok) notify(second.error, 'error');
            });
            return;
          }
          if (!first.ok) notify(first.error, 'error');
          // On success the progress poll sets installing=false and refreshes env.
        } catch (err) { notify(String(err), 'error'); setInstalling(false); }
      }, [call, notify, askConfirm, t]);

      const doInstall = useCallback(() => startDownload('install'), [startDownload]);
      const doUpgrade = useCallback(() => startDownload('update'), [startDownload]);

      // "检查更新" must only CHECK, never download. Compare the installed version
      // with the latest release tag and report — no confirmation, no overwrite.
      const doCheckUpdate = useCallback(async () => {
        setBusy('update');
        try {
          const r = await call('latestVersion');
          setBusy('');
          if (!r.ok) return notify(r.error, 'error');
          setLatest(r.tag);
          const cm = (status && status.version || '').match(/version\s+([\d.]+)/i);
          const current = cm ? cm[1] : '';
          const latestTag = String(r.tag || '').replace(/^v/i, '');
          if (!current) notify(t('env.latest') + ': ' + latestTag);
          else if (current === latestTag) notify(t('env.upToDate'), 'success');
          else notify(t('env.updateFound') + ': ' + latestTag + ' (' + t('env.current') + ' ' + current + ')', 'success');
        } catch (err) { setBusy(''); notify(String(err), 'error'); }
      }, [call, notify, status, t]);

      // Login: run directly so we can surface the returned URL / status instead
      // of hiding everything behind the generic success toast.
      const startLoginPoll = useCallback(() => {
        if (loginPollTimer.current) clearInterval(loginPollTimer.current);
        let tries = 0;
        loginPollTimer.current = setInterval(async () => {
          tries += 1;
          try {
            const r = await call('loginStatus');
            if (r.ok && r.loggedIn) {
              clearInterval(loginPollTimer.current);
              loginPollTimer.current = null;
              refreshEnv();
              notify(t('env.loginYes'), 'success');
            } else if (tries >= 90) { // stop after ~3 minutes at 2s intervals
              clearInterval(loginPollTimer.current);
              loginPollTimer.current = null;
              const lg = await call('loginLog');
              if (lg.ok && lg.hint) notify(lg.hint, 'error');
            }
          } catch {}
        }, 2000);
      }, [call, notify, refreshEnv, t]);

      const doLogin = useCallback(() => {
        setBusy('login');
        const finish = async (args) => {
          const r = await call('openLogin', args);
          setBusy('');
          if (r.confirmationRequired) return r;
          if (!r.ok) { notify(r.error, 'error'); return null; }
          setLoginResult(r);
          if (r.loggedIn) notify(t('env.loginYes'), 'success');
          else if (r.message) notify(r.message, r.url ? 'success' : 'error');
          refreshEnv();
          if (!r.loggedIn) startLoginPoll();
          return r;
        };
        // openLogin itself needs no write confirmation, but keep a first call.
        finish({});
      }, [call, notify, refreshEnv, startLoginPoll, t]);

      const doImportCert = useCallback(async (cert) => {
        const r = await call('importCert', { cert });
        if (!r.ok) { notify(r.error, 'error'); return false; }
        if (loginPollTimer.current) { clearInterval(loginPollTimer.current); loginPollTimer.current = null; }
        notify(t('env.loginYes'), 'success');
        refreshEnv();
        return true;
      }, [call, notify, refreshEnv, t]);

      const doLoginWithToken = useCallback(async (apiToken, accountID, zoneID) => {
        setBusy('loginToken');
        try {
          const r = await call('loginWithToken', { apiToken, accountID, zoneID });
          if (!r.ok) { notify(r.error, 'error'); return false; }
          if (loginPollTimer.current) { clearInterval(loginPollTimer.current); loginPollTimer.current = null; }
          notify(t('env.loginYes'), 'success');
          refreshEnv();
          return true;
        } finally { setBusy(''); }
      }, [call, notify, refreshEnv, t]);

      const doLogout = useCallback(() => {
        // logout is in WRITE_ACTIONS, so doAction handles the two-step confirm.
        if (loginPollTimer.current) { clearInterval(loginPollTimer.current); loginPollTimer.current = null; }
        doAction('logout', {}, t('env.logoutConfirm'), () => {
          setLogin({ loggedIn: false });
          setTunnelsLoaded(false); // invalidate cached list; next visit refetches
          refreshEnv();
        }, true);
      }, [doAction, refreshEnv, t]);

      return h('div', { className: 'cf-root' },
        h('header', { className: 'cf-header' },
          h('div', { className: 'cf-brand' },
            h('div', { className: 'cf-brand-icon' }, h(CloudIcon, { size: 24 })),
            h('div', null, h('h1', null, t('panel.title')), h('p', null, t('panel.subtitle')))
          ),
          h('button', { className: 'cf-btn ghost', onClick: () => { refreshEnv(); refreshTunnels(); } }, '↻ ' + t('btn.refresh'))
        ),
        h('nav', { className: 'cf-tabs' }, TABS.map(([id, label]) => h('button', {
          key: id, className: 'cf-tab' + (tab === id ? ' active' : ''), onClick: () => setTab(id),
        }, t(label)))),
        h('main', { className: 'cf-content' },
          tab === 'env' && h(EnvTab, { status, login, latest, busy, t, doAction, doInstall, doUpgrade, doCheckUpdate, progress, installing, refreshEnv, setTab }),
          tab === 'login' && h(LoginTab, { login, busy, t, doLogin, doImportCert, doLoginWithToken, doLogout, loginResult, notify }),
          tab === 'tunnels' && h(TunnelsTab, { tunnels, processes, logs, busy, t, doAction, setTunnels, setLogs, setProcesses, notify, refreshTunnels, setTab, setIngressTunnel, call }),
          tab === 'ingress' && h(IngressTab, { tunnels, ingressTunnel, setIngressTunnel, ingressRules, setIngressRules, ingressMeta, setIngressMeta, busy, t, doAction, notify, call }),
          tab === 'quick' && h(QuickTab, { processes, logs, busy, t, doAction, setLogs, refreshTunnels, call, notify }),
          tab === 'config' && h(ConfigTab, { config, t, doAction, setConfig, notify, call }),
          tab === 'cheatsheet' && h(CheatTab, { t, doAction, notify, call })
        ),
        notice && h('div', { className: 'cf-toast ' + notice.kind }, notice.msg),
        h(ConfirmDialog)
      );
    }

    function Card({ title, children, className = '' }) {
      return h('section', { className: 'cf-card ' + className },
        title ? h('h2', { className: 'cf-card-title' }, title) : null, children);
    }
    function Field({ label, children }) {
      return h('label', { className: 'cf-field' }, h('span', null, label), children);
    }

    function EnvTab({ status, login, latest, busy, t, doAction, doInstall, doUpgrade, doCheckUpdate, progress, installing, refreshEnv, setTab }) {
      const installed = status && status.installed;
      const loggedIn = login && login.loggedIn;
      const busyAll = !!busy || installing;
      // First-use guide: install → login → create a tunnel. Shows only the
      // unfinished steps, and collapses into a done badge once all are met.
      const steps = [
        { done: !!installed, label: t('guide.install'), action: doInstall },
        { done: !!loggedIn, label: t('guide.login'), action: () => setTab('login') },
        { done: false, label: t('guide.tunnel'), action: () => setTab('tunnels') },
      ];
      const doneCount = steps.filter((s) => s.done).length;
      return h('div', { className: 'cf-stack' },
        h(Card, { title: t('guide.title'), className: 'cf-guide' },
          doneCount === steps.length
            ? h('p', { className: 'cf-guide-done' }, '✔ ' + t('guide.done'))
            : h('div', { className: 'cf-guide-steps' }, steps.map((s, i) => h('div', { className: 'cf-guide-step' + (s.done ? ' done' : ''), key: i },
                h('span', { className: 'cf-guide-num' }, s.done ? '✔' : String(i + 1)),
                h('span', { className: 'cf-guide-label' }, s.label),
                !s.done && h('button', { className: 'cf-btn small', disabled: busyAll, onClick: s.action }, s.label)
              )))
        ),
        h('div', { className: 'cf-grid' },
          h(Card, { title: t('env.status'), className: 'cf-hero' },
          h('div', { className: 'cf-status-row' },
            h('span', { className: 'cf-badge ' + (installed ? 'good' : 'bad') }, h('i', { className: 'cf-dot' }), installed ? t('env.installed') : t('env.missing')),
            h('span', { className: 'cf-version' }, status && status.version ? status.version : '—'),
            latest && h('span', { className: 'cf-latest-inline' }, t('env.latest') + ': ' + latest)
          ),
          h('dl', { className: 'cf-dl' },
            h('dt', null, t('env.path')), h('dd', { className: 'cf-mono' }, status ? status.path : '…'),
            h('dt', null, t('env.os')), h('dd', null, status ? status.platform + (status.arch ? ' / ' + status.arch : '') : '…'),
            h('dt', null, t('env.asset')), h('dd', { className: 'cf-mono' }, status && status.asset ? status.asset : (status && status.supported === false ? t('env.unsupported') : '…')),
          ),
          (installing && progress) && h('div', { className: 'cf-progress-wrap' },
            h('div', { className: 'cf-progress-label' },
              h('span', null, progress.state === 'done' ? t('env.installDone') : (progress.state === 'error' ? t('env.installFailed') : t('env.downloading'))),
              h('span', null, progress.percent ? progress.percent + '%' : '')
            ),
            h('div', { className: 'cf-progress' }, h('div', { className: 'cf-progress-bar', style: { width: (progress.percent || 0) + '%' } }, h('span', { className: 'cf-progress-shine' }))),
            h('div', { className: 'cf-hint' }, fmtBytes(progress.received) + (progress.total ? ' / ' + fmtBytes(progress.total) : ''))
          ),
          h('div', { className: 'cf-actions' },
            h('button', { className: 'cf-btn primary', disabled: busyAll, onClick: refreshEnv }, t('btn.refresh')),
            !installed && h('button', { className: 'cf-btn', disabled: busyAll || (status && status.supported === false), onClick: doInstall }, t('env.install')),
            installed && h('button', { className: 'cf-btn', disabled: busyAll, onClick: doCheckUpdate }, t('env.update')),
            installed && h('button', { className: 'cf-btn', disabled: busyAll, onClick: doUpgrade }, t('env.upgrade')),
            h('button', { className: 'cf-btn', disabled: busyAll, onClick: () => doAction('openFolder', {}, t('common.confirm')) }, t('btn.openFolder'))
          ),
          !installed && h('p', { className: 'cf-hint' }, status && status.supported === false ? t('env.unsupportedHint') : t('env.installHint')),
        ),
          h(Card, { title: t('about.title'), className: 'cf-about' }, h('p', null, t('about.desc')))
        ),
      );
    }


    function LoginTab({ login, busy, t, doLogin, doImportCert, doLoginWithToken, doLogout, loginResult, notify }) {
      const loggedIn = login && login.loggedIn;
      const busyAll = !!busy;
      const [showImport, setShowImport] = useState(false);
      const [certText, setCertText] = useState('');
      const [showToken, setShowToken] = useState(false);
      const [apiToken, setApiToken] = useState('');
      const [accountID, setAccountID] = useState('');
      const [zoneID, setZoneID] = useState('');
      // Credential-vault bridge (no-op if the vault plugin is not installed).
      // callerId must be stable: changing it invalidates all user grants.
      const vaultClientRef = useRef(null);
      if (!vaultClientRef.current) vaultClientRef.current = createVaultV1Client({ callerId: '@mysterycode-liwen/dsh-cloudflared-tunnel', label: 'Cloudflared' });
      const [vaultOpen, setVaultOpen] = useState(false);
      const [vaultEntries, setVaultEntries] = useState(null);
      const [vaultBusy, setVaultBusy] = useState(false);
      const [vaultError, setVaultError] = useState('');
      const canUseVault = vaultClientRef.current.isAvailable();
      async function openVaultPicker() {
        setVaultOpen(true);
        setVaultEntries(null);
        setVaultError('');
        setVaultBusy(true);
        try {
          // Query all categories: a credential is returned only when it grants
          // this plugin access, so broadening cannot expose ungranted secrets.
          const list = await vaultClientRef.current.query({ category: 'all', limit: 100 });
          setVaultEntries(list);
        } catch (e) {
          setVaultEntries([]);
          setVaultError((e && e.message) ? e.message : String(e));
        } finally {
          setVaultBusy(false);
        }
      }
      // Scan every field of a vault credential for Cloudflare 32-hex IDs.
      // Vault field names are not standardised (account id may live in
      // password/notes/url/custom fields), so match by VALUE shape:
      //   first 32-hex  -> Account ID, second -> Zone ID.
      // Field names containing "account"/"zone" take priority; fields named
      // "tunnel" are ignored (tunnel UUIDs are also 32-hex). Emails and the
      // base64 API token are never 32-hex, so they are skipped automatically.
      function vaultIds(entry) {
        const HEX32 = /[0-9a-f]{32}/gi; // 32-hex, may be embedded in a text field
        const SECRET_FIELDS = ['password', 'keyvalue', 'apikey', 'content', 'appsecret', 'token', 'encodingaeskey', 'uploadkey'];
        const out = { accountID: '', zoneID: '' };
        if (!entry || typeof entry !== 'object') return out;
        // One pass over all fields, ranked so explicit account/zone fields win.
        // Skip secret fields (the API token must never be read as an ID) and
        // tunnel fields (tunnel UUIDs are also 32-hex).
        const fields = Object.keys(entry).map((k) => [String(k).toLowerCase(), entry[k]]);
        fields.sort((a, b) => {
          const rank = (k) => (k.indexOf('account') !== -1 ? 0 : k.indexOf('zone') !== -1 ? 1 : 2);
          return rank(a[0]) - rank(b[0]);
        });
        const seen = new Set();
        for (const [key, raw] of fields) {
          if (out.accountID && out.zoneID) break;
          if (typeof raw !== 'string' || !raw) continue;
          if (SECRET_FIELDS.indexOf(key) !== -1 || key.indexOf('tunnel') !== -1) continue;
          // Extract every 32-hex run from the field value; UUID dashes are
          // stripped first so a dashed 32-hex id still matches.
          const found = raw.replace(/-/g, '').match(HEX32);
          if (!found) continue;
          for (const v of found) {
            const id = v.toLowerCase();
            if (seen.has(id)) continue;
            seen.add(id);
            if (!out.accountID) out.accountID = id;
            else if (!out.zoneID) out.zoneID = id;
            if (out.accountID && out.zoneID) break;
          }
        }
        return out;
      }

      function pickVaultSecret(entry) {
        const value = vaultClientRef.current.secretOf(entry);
        setApiToken(value);          // real secret stays in memory only
        const ids = vaultIds(entry);
        if (ids.accountID) setAccountID(ids.accountID);
        if (ids.zoneID) setZoneID(ids.zoneID);
        setVaultOpen(false);
        notify(t('env.vaultFilled'), 'success');
      }
      return h('div', { className: 'cf-stack' },
        h(Card, { title: t('env.login'), className: 'cf-hero' },
          h('div', { className: 'cf-status-row' },
            h('span', { className: 'cf-badge ' + (loggedIn ? 'good' : 'bad') }, h('i', { className: 'cf-dot' }), loggedIn ? t('env.loginYes') : t('env.loginNo'))
          ),
          h('div', { className: 'cf-actions' },
            h('button', { className: 'cf-btn primary', disabled: busyAll, onClick: doLogin }, t('env.loginAction')),
            loggedIn && h('button', { className: 'cf-btn danger', disabled: busyAll, onClick: doLogout }, t('env.logout'))
          ),
          loginResult && loginResult.url && h('div', { className: 'cf-login-link' },
            h('p', { className: 'cf-hint' }, t('env.loginManual')),
            h('a', { className: 'cf-url', href: loginResult.url, target: '_blank', rel: 'noopener noreferrer' }, loginResult.url)
          ),
          loginResult && loginResult.hint && h('p', { className: 'cf-login-error' }, loginResult.hint),
          !loggedIn && h('div', { className: 'cf-import' },
            h('button', { className: 'cf-create-toggle', onClick: () => setShowImport((v) => !v) }, (showImport ? '− ' : '+ ') + t('env.importCert')),
            showImport && h('div', { className: 'cf-stack' },
              h('p', { className: 'cf-hint' }, t('env.importHint')),
              h('textarea', { className: 'cf-textarea', value: certText, placeholder: t('env.importPlaceholder'), onChange: (e) => setCertText(e.target.value) }),
              h('div', { className: 'cf-actions' },
                h('button', { className: 'cf-btn primary', disabled: !certText.trim() || busyAll, onClick: async () => { const ok = await doImportCert(certText); if (ok) setCertText(''); } }, t('env.importBtn')),
                h('button', { className: 'cf-btn', onClick: () => { setShowImport(false); setCertText(''); } }, t('common.cancel'))
              )
            )
          ),
          !loggedIn && h('div', { className: 'cf-import' },
            h('button', { className: 'cf-create-toggle', onClick: () => setShowToken((v) => !v) }, (showToken ? '− ' : '+ ') + t('env.tokenLogin')),
            showToken && h('div', { className: 'cf-stack' },
              h('p', { className: 'cf-hint' }, t('env.tokenHint')),
              h(Field, { label: t('env.tokenApiToken') },
                h('input', { type: 'password', className: 'cf-input', value: apiToken, placeholder: t('env.tokenApiTokenPh'), onChange: (e) => setApiToken(e.target.value) }),
                canUseVault && h('button', { className: 'cf-btn small', type: 'button', style: { marginTop: 8 }, onClick: openVaultPicker }, t('env.vaultPick'))
              ),
              h(Field, { label: t('env.tokenAccountId') }, h('input', { className: 'cf-input', value: accountID, placeholder: t('env.tokenAccountIdPh'), onChange: (e) => setAccountID(e.target.value) })),
              h(Field, { label: t('env.tokenZoneId') }, h('input', { className: 'cf-input', value: zoneID, placeholder: t('env.tokenZoneIdPh'), onChange: (e) => setZoneID(e.target.value) })),
              h('div', { className: 'cf-actions' },
                h('button', { className: 'cf-btn primary', disabled: !apiToken.trim() || busyAll, onClick: async () => { const ok = await doLoginWithToken(apiToken, accountID, zoneID); if (ok) setApiToken(''); } }, t('env.tokenBtn')),
                h('button', { className: 'cf-btn', onClick: () => { setShowToken(false); setApiToken(''); } }, t('common.cancel'))
              )
            )
          )
        ),
        /* --------------------------- VAULT PICKER ---------------------------- */
        vaultOpen && h('div', { className: 'cf-modal-backdrop', onClick: () => setVaultOpen(false) },
          h('div', { className: 'cf-modal', role: 'dialog', 'aria-modal': 'true', onClick: (e) => e.stopPropagation() },
            h('h3', null, t('env.vaultPickTitle')),
            h('p', null, t('env.vaultPickHint')),
            h('div', { className: 'cf-vault-body' },
              vaultBusy ? h('p', { className: 'cf-hint' }, t('env.vaultPickLoading'))
                : vaultError ? h('p', { className: 'cf-login-error' }, t('env.vaultPickError') + vaultError)
                : (vaultEntries && vaultEntries.length === 0) ? h('p', { className: 'cf-hint' }, t('env.vaultPickEmpty'))
                : (vaultEntries || []).map((entry) =>
                    h('button', {
                      key: entry.id, type: 'button', className: 'cf-vault-opt',
                      onClick: () => pickVaultSecret(entry)
                    },
                      h('span', { style: { fontWeight: 650 } }, entry.title || '(untitled)'),
                      h('span', { className: 'cf-hint' }, [entry.username, entry.provider, entry.category].filter(Boolean).join(' · '))
                    )
                  )
            ),
            h('div', { className: 'cf-modal-actions' },
              h('button', { className: 'cf-btn ghost', onClick: () => setVaultOpen(false) }, t('common.cancel'))
            )
          )
        )
      );
    }

    function TunnelsTab({ tunnels, processes, logs, busy, t, doAction, setTunnels, setLogs, setProcesses, notify, refreshTunnels, setTab, setIngressTunnel, call }) {
      const [name, setName] = useState('');
      const [rowAction, setRowAction] = useState(null); // {id, kind}
      const [value, setValue] = useState('');
      const [creating, setCreating] = useState(false);
      const running = (id) => processes.find((p) => p.kind === 'tunnel' && p.id === id);
      const rows = parseTunnels(tunnels);
      const submitRow = () => {
        if (!rowAction || !value.trim()) return;
        const method = rowAction.kind === 'rename' ? 'renameTunnel' : 'routeDns';
        const payload = rowAction.kind === 'rename' ? { id: rowAction.id, name: value } : { id: rowAction.id, domain: value };
        doAction(method, payload, t('common.confirm'), async () => { setRowAction(null); setValue(''); await refreshTunnels(); });
      };
      return h('div', { className: 'cf-stack' },
        h(Card, { title: t('tunnel.create'), className: 'cf-create-card' },
          !creating
            ? h('button', { className: 'cf-create-toggle', onClick: () => setCreating(true) }, '+ ' + t('tunnel.create'))
            : h('div', null,
                h('div', { className: 'cf-inline' },
                  h(Field, { label: t('tunnel.name') }, h('input', { className: 'cf-input', value: name, autoFocus: true, placeholder: t('tunnel.namePlaceholder'), onChange: (e) => setName(e.target.value) })),
                  h('button', { className: 'cf-btn primary', disabled: !name.trim() || !!busy, onClick: () => doAction('createTunnel', { name }, t('common.confirm'), async () => { setName(''); setCreating(false); await refreshTunnels(); }) }, t('tunnel.create')),
                  h('button', { className: 'cf-btn small', onClick: () => { setName(''); setCreating(false); } }, t('common.cancel'))
                ),
                h('p', { className: 'cf-hint' }, t('tunnel.createHint'))
              )
        ),
        h(Card, { title: t('tunnel.list') },
          !tunnels && h('p', { className: 'cf-empty' }, busy ? t('common.loading') : t('tunnel.empty')),
          rows.length === 0 && h('p', { className: 'cf-empty' }, t('tunnel.emptyRaw')),
          rows.length > 0 && h('div', { className: 'cf-tunnel-list' }, rows.map(({ id, name, created }) => {
            const proc = running(id);
            const busyRow = !!busy;
            return h('div', { className: 'cf-tunnel-row' + (proc ? ' is-running' : ''), key: id },
              h('div', { className: 'cf-tunnel-head' },
                h('div', { className: 'cf-tunnel-avatar' }, h(CloudIcon, { size: 22 })),
                h('div', { className: 'cf-tunnel-identity' },
                  h('div', { className: 'cf-tunnel-name' }, name || t('tunnel.unnamed')),
                  h('div', { className: 'cf-tunnel-id', title: id }, id),
                  created && h('div', { className: 'cf-tunnel-created' }, t('tunnel.created') + ': ' + created)
                ),
                h('span', { className: 'cf-badge ' + (proc ? 'good' : 'idle') }, h('i', { className: 'cf-dot' }), proc ? t('tunnel.running') : t('tunnel.stopped'))
              ),
              h('div', { className: 'cf-actions compact' },
                !proc && h('button', { className: 'cf-btn small', disabled: busyRow, onClick: () => doAction('startTunnel', { id }, t('tunnel.startConfirm'), refreshTunnels) }, t('tunnel.start')),
                proc && h('button', { className: 'cf-btn small danger', disabled: busyRow, onClick: () => doAction('stopProcess', { key: 'tunnel:' + id }, t('common.confirm'), refreshTunnels) }, t('tunnel.stop')),
                h('button', { className: 'cf-btn small', disabled: busyRow, onClick: () => { setIngressTunnel(id); setTab('ingress'); } }, t('tunnel.ingress')),
                h('button', { className: 'cf-btn small', disabled: busyRow, onClick: () => { setRowAction({ id, kind: 'route' }); setValue(''); } }, t('tunnel.route')),
                h('button', { className: 'cf-btn small', disabled: busyRow, onClick: () => { setRowAction({ id, kind: 'rename' }); setValue(''); } }, t('tunnel.rename')),
                h('button', { className: 'cf-btn small danger', disabled: busyRow, onClick: () => doAction('deleteTunnel', { id }, t('tunnel.deleteConfirm'), refreshTunnels) }, t('tunnel.delete'))
              ),
              rowAction && rowAction.id === id && h('div', { className: 'cf-inline row-input' },
                h(Field, { label: t(rowAction.kind === 'rename' ? 'tunnel.newName' : 'tunnel.domain') },
                  h('input', { className: 'cf-input', value: value, autoFocus: true, onChange: (e) => setValue(e.target.value) })),
                h('button', { className: 'cf-btn small primary', onClick: submitRow }, t('common.confirm')),
                h('button', { className: 'cf-btn small', onClick: () => setRowAction(null) }, t('common.cancel'))
              ),
              rowAction && rowAction.kind === 'route' && rowAction.id === id && h('p', { className: 'cf-hint' }, t('tunnel.routeHint')),
              proc && h(TunnelLogs, { id, logs, setLogs, call, t })
            );
          })),
          tunnels && h('details', { className: 'cf-raw-details' },
            h('summary', null, t('tunnel.showRaw')),
            h('pre', { className: 'cf-pre' }, tunnels)
          )
        )
      );
    }

    function TunnelLogs({ id, logs, setLogs, call, t }) {
      useEffect(() => {
        let active = true;
        const timer = setInterval(async () => {
          const r = await call('processLogs', { key: 'tunnel:' + id });
          if (active && r.ok) setLogs((prev) => ({ ...prev, [id]: r.logs }));
        }, 2500);
        return () => { active = false; clearInterval(timer); };
      }, [id]);
      return h('details', { className: 'cf-logs' },
        h('summary', null, t('tunnel.logs')),
        h('pre', { className: 'cf-pre small' }, logs[id] || t('tunnel.noLogs'))
      );
    }

    function IngressTab({ tunnels, ingressTunnel, setIngressTunnel, ingressRules, setIngressRules, ingressMeta, setIngressMeta, busy, t, call, notify }) {
      const rows = parseTunnels(tunnels);
      const [loading, setLoading] = useState(false);
      const [saving, setSaving] = useState(false);
      const autoLoadedFor = useRef(''); // tunnel id whose config was auto-loaded

      // Auto-select the first named tunnel once the list has loaded.
      useEffect(() => {
        if (!ingressTunnel && rows.length) setIngressTunnel(rows[0].id);
      }, [tunnels]);

      const loadIngress = async () => {
        if (!ingressTunnel) return;
        autoLoadedFor.current = ingressTunnel;
        setLoading(true);
        try {
          const r = await call('getIngress', { id: ingressTunnel });
          if (!r.ok) return notify(r.error, 'error');
          setIngressRules(JSON.parse(JSON.stringify(r.config?.ingress || [])));
          setIngressMeta({ version: r.version, source: r.source });
        } catch (err) { notify(String(err), 'error'); }
        finally { setLoading(false); }
      };

      // Auto-load the selected tunnel's config whenever a tunnel is available
      // (initial selection, entering this tab, or switching tunnels). The ref
      // guard prevents re-renders / tunnel-list refreshes from reloading again.
      useEffect(() => {
        if (ingressTunnel && autoLoadedFor.current !== ingressTunnel) loadIngress();
      }, [ingressTunnel, tunnels]);

      const saveIngress = async () => {
        if (!ingressTunnel) return;
        if (!ingressRules.length) return notify(t('ingress.empty'), 'error');
        setSaving(true);
        try {
          const r = await call('setIngress', { id: ingressTunnel, rules: ingressRules });
          if (!r.ok) return notify(r.error, 'error');
          setIngressRules(JSON.parse(JSON.stringify(r.config?.ingress || [])));
          setIngressMeta({ version: r.version, source: 'cloudflare' });
          if (r.restarted) notify(t('ingress.savedRestarted'));
          else if (r.restartError) notify(t('ingress.savedNoRestart') + ' ' + r.restartError, 'error');
          else notify(t('ingress.saved'));
        } catch (err) { notify(String(err), 'error'); }
        finally { setSaving(false); }
      };

      const updateRow = (i, key, value) => setIngressRules((prev) => prev.map((row, idx) => idx === i ? { ...row, [key]: value } : row));
      const addRule = () => setIngressRules((prev) => {
        const next = prev.filter((r) => r.hostname !== undefined); // keep non-catch-all rows
        return [...next, { hostname: '', service: '' }, { hostname: undefined, service: 'http_status:404' }];
      });
      const removeRule = (i) => setIngressRules((prev) => prev.filter((_, idx) => idx !== i));

      const busyAll = loading || saving || !!busy;
      return h('div', { className: 'cf-stack' },
        h(Card, { title: t('ingress.title') },
          h('p', { className: 'cf-hint' }, t('ingress.desc')),
          rows.length === 0
            ? h('p', { className: 'cf-empty' }, t('ingress.noTunnels'))
            : h('div', { className: 'cf-inline' },
              h(Field, { label: t('ingress.selectTunnel') },
                h('select', { className: 'cf-input', value: ingressTunnel, onChange: (e) => { setIngressTunnel(e.target.value); setIngressRules([]); setIngressMeta(null); } },
                  rows.map(({ id, name }) => h('option', { key: id, value: id }, (name || t('tunnel.unnamed')) + '  ·  ' + id))
                )
              ),
              h('button', { className: 'cf-btn primary', disabled: !ingressTunnel || busyAll, onClick: loadIngress }, t('ingress.load'))
            ),
          ingressMeta && h('p', { className: 'cf-hint' },
            (ingressMeta.version != null ? t('ingress.version') + ': ' + ingressMeta.version + '   ' : '') +
            (ingressMeta.source ? t('ingress.source') + ': ' + ingressMeta.source : '')
          )
        ),
        ingressTunnel && h(Card, { title: t('ingress.hostname') + ' → ' + t('ingress.service') },
          h('p', { className: 'cf-hint' }, t('ingress.tip')),
          ingressRules.length === 0 && h('p', { className: 'cf-empty' }, t('ingress.empty')),
          ingressRules.length > 0 && h('div', { className: 'cf-ingress-list' },
            ingressRules.map((row, i) => {
              const isCatchAll = i === ingressRules.length - 1 && !row.hostname;
              return h('div', { className: 'cf-ingress-row' + (isCatchAll ? ' is-catchall' : ''), key: i },
                h('span', { className: 'cf-ingress-index' }, String(i + 1)),
                h('input', {
                  className: 'cf-input', value: row.hostname || '', placeholder: t('ingress.hostPlaceholder'),
                  onChange: (e) => updateRow(i, 'hostname', e.target.value)
                }),
                h('input', {
                  className: 'cf-input', value: row.service || '', placeholder: t('ingress.servicePlaceholder'),
                  onChange: (e) => updateRow(i, 'service', e.target.value)
                }),
                h('input', {
                  className: 'cf-input', value: (row.originRequest && row.originRequest.httpHostHeader) || '', placeholder: t('ingress.hostHeaderPlaceholder'),
                  title: t('ingress.hostHeaderTip'),
                  onChange: (e) => {
                    const v = e.target.value;
                    updateRow(i, 'originRequest', v ? { ...(row.originRequest || {}), httpHostHeader: v } : (() => { const o = { ...(row.originRequest || {}) }; delete o.httpHostHeader; return o; })());
                  }
                }),
                h('button', {
                  className: 'cf-btn small danger', disabled: busyAll || isCatchAll, title: isCatchAll ? t('ingress.catchall') : t('ingress.remove'),
                  onClick: () => removeRule(i)
                }, t('ingress.remove'))
              );
            })
          ),
          h('div', { className: 'cf-actions' },
            h('button', { className: 'cf-btn', disabled: busyAll, onClick: addRule }, t('ingress.add')),
            h('button', { className: 'cf-btn primary', disabled: !ingressRules.length || busyAll, onClick: saveIngress }, t('ingress.save'))
          )
        )
      );
    }

    function QuickTab({ processes, logs, busy, t, doAction, setLogs, refreshTunnels, call, notify }) {
      const [port, setPort] = useState('8080');
      const [host, setHost] = useState('');
      const quick = processes.find((p) => p.kind === 'quick');
      useEffect(() => {
        if (!quick) return;
        let active = true;
        const timer = setInterval(async () => {
          const r = await call('processLogs', { key: 'quick' });
          if (active && r.ok) setLogs((prev) => ({ ...prev, quick: r.logs }));
        }, 2500);
        return () => { active = false; clearInterval(timer); };
      }, [quick]);
      return h('div', { className: 'cf-stack' },
        h(Card, { title: t('quick.title') },
          h('p', { className: 'cf-hint' }, t('quick.desc')),
          h('div', { className: 'cf-inline' },
            h(Field, { label: t('quick.port') }, h('input', { className: 'cf-input', type: 'number', value: port, onChange: (e) => setPort(e.target.value) })),
            h(Field, { label: t('quick.host'), title: t('quick.hostTip') }, h('input', { className: 'cf-input', value: host, placeholder: t('quick.hostPlaceholder'), onChange: (e) => setHost(e.target.value) })),
            !quick && h('button', { className: 'cf-btn primary', disabled: !!busy, onClick: () => doAction('startQuick', { port, host }, t('quick.confirm'), refreshTunnels) }, t('quick.start')),
            quick && h('button', { className: 'cf-btn danger', disabled: !!busy, onClick: () => doAction('stopProcess', { key: 'quick' }, t('common.confirm'), refreshTunnels) }, t('quick.stop'))
          ),
          quick && h('div', { className: 'cf-quick-url' },
            h('p', { className: 'cf-hint' }, t('quick.url')),
            h('div', { className: 'cf-url' }, quick.url || t('common.loading'))
          ),
          h('p', { className: 'cf-hint' }, t('quick.disclaimer')),
          quick && h('pre', { className: 'cf-pre small' }, logs.quick || t('tunnel.noLogs'))
        )
      );
    }

    function ConfigTab({ config, t, doAction, setConfig, notify, call }) {
      const [draft, setDraft] = useState('');
      useEffect(() => {
        let active = true; // avoid setState after unmount
        call('readConfig').then((r) => {
          if (!active) return;
          if (r.ok) { setConfig(r); setDraft(r.content || ''); }
          else notify(r.error, 'error');
        });
        return () => { active = false; };
      }, []);
      return h(Card, { title: t('config.title') },
        h('p', { className: 'cf-hint' }, t('config.desc')),
        h('textarea', { className: 'cf-textarea', value: draft, onChange: (e) => setDraft(e.target.value), spellCheck: false }),
        h('div', { className: 'cf-actions' },
          h('button', { className: 'cf-btn', onClick: async () => { const r = await call('readConfig'); if (r.ok) { setConfig(r); setDraft(r.content || ''); } else notify(r.error, 'error'); } }, t('config.load')),
          h('button', { className: 'cf-btn primary', onClick: () => doAction('saveConfig', { content: draft }, t('config.confirm'), () => notify(t('config.saved')), true) }, t('config.save'))
        ),
        config && h('p', { className: 'cf-mono hint' }, config.path)
      );
    }

    function CheatTab({ t, doAction, notify, call }) {
      const [args, setArgs] = useState('tunnel list');
      const [out, setOut] = useState('');
      return h('div', { className: 'cf-stack' },
        h(Card, { title: t('cheatsheet.title') },
          h('p', { className: 'cf-hint' }, t('cheatsheet.desc')),
          h('div', { className: 'cf-template-list' }, COMMON.map((c) => h('button', { key: c.args, className: 'cf-template', onClick: () => setArgs(c.args) }, c.label))),
          h('div', { className: 'cf-inline' },
            h(Field, { label: t('cheatsheet.args') }, h('input', { className: 'cf-input mono', value: args, placeholder: t('cheatsheet.argsPlaceholder'), onChange: (e) => setArgs(e.target.value) })),
            h('button', { className: 'cf-btn primary', onClick: () => doAction('exec', { args }, t('cheatsheet.confirmRun'), (r) => setOut(r.output || '')) }, t('cheatsheet.run'))
          )
        ),
        h(Card, { title: t('cheatsheet.output') }, h('pre', { className: 'cf-pre' }, out || t('cheatsheet.empty')))
      );
    }

    const css = `
/* Cloudflared Tunnel Manager — polished visual layer.
   Colors follow the host DSH theme; Cloudflare orange is the only accent. */
.cf-root{
  --cf-orange:#F6821F; --cf-orange-rgb:246,130,31;
  --cf-bg:var(--dsw-alias-bg-base); --cf-panel:var(--dsw-alias-bg-layer-1);
  --cf-border:var(--dsw-alias-border-l1); --cf-text:var(--dsw-alias-label-primary);
  --cf-muted:var(--dsw-alias-label-secondary);
  --cf-brand:var(--cf-orange); --cf-layer-2:var(--dsw-alias-bg-layer-2);
  --cf-success:var(--dsw-alias-state-success-primary, #3fb950);
  --cf-error:var(--dsw-alias-state-error-primary, #f85149);
  color:var(--cf-text); height:100%; font-family:inherit;
  -webkit-font-smoothing:antialiased; text-rendering:optimizeLegibility;
  padding:24px 28px 40px; box-sizing:border-box; overflow:hidden;
  display:flex; flex-direction:column; gap:18px; position:relative;
  background:
    radial-gradient(900px 300px at 50% -90px, rgba(var(--cf-orange-rgb),.11), transparent 70%),
    var(--cf-bg);
}
.cf-root ::selection{background:rgba(var(--cf-orange-rgb),.28);color:var(--cf-text)}
.cf-root ::-webkit-scrollbar{width:9px;height:9px}
.cf-root ::-webkit-scrollbar-track{background:transparent}
.cf-root ::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--cf-muted) 28%,transparent);border-radius:9px;border:2px solid transparent;background-clip:padding-box}
.cf-root ::-webkit-scrollbar-thumb:hover{background:color-mix(in srgb,var(--cf-orange) 45%,transparent);background-clip:padding-box}
.cf-header{display:flex;align-items:center;justify-content:space-between;gap:16px;flex:none}
.cf-brand{display:flex;align-items:center;gap:14px}
.cf-brand-icon{
  width:46px;height:46px;border-radius:14px;display:grid;place-items:center;
  background:linear-gradient(135deg,rgba(var(--cf-orange-rgb),.22),rgba(var(--cf-orange-rgb),.04));
  border:1px solid rgba(var(--cf-orange-rgb),.22);
  box-shadow:0 6px 18px rgba(var(--cf-orange-rgb),.16);
}
.cf-brand h1{font-size:20px;font-weight:700;margin:0;letter-spacing:.4px}
.cf-brand p{margin:3px 0 0;font-size:12px;color:var(--cf-muted)}
.cf-brand-icon svg,.cf-tunnel-avatar svg{color:var(--cf-orange)}
.cf-tabs{display:flex;gap:4px;flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;border-bottom:1px solid var(--cf-border);padding-bottom:10px;flex:none;scrollbar-width:none}
.cf-tabs::-webkit-scrollbar{display:none}
.cf-tab{
  position:relative;flex:none;white-space:nowrap;border:0;background:transparent;color:var(--cf-muted);
  padding:9px 15px;border-radius:10px;font-size:13px;cursor:pointer;
  transition:background .18s,color .18s,transform .18s;
}
.cf-tab:hover{background:color-mix(in srgb,var(--cf-orange) 9%,var(--cf-layer-2));color:var(--cf-text);transform:translateY(-1px)}
.cf-tab:active{transform:scale(.97)}
.cf-tab.active{background:color-mix(in srgb,var(--cf-orange) 14%,transparent);color:var(--cf-orange);font-weight:600}
.cf-tab.active::after{content:"";position:absolute;left:14px;right:14px;bottom:2px;height:2px;border-radius:2px;background:var(--cf-orange);box-shadow:0 0 8px rgba(var(--cf-orange-rgb),.5)}
.cf-content{flex:1;min-width:0;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable;padding-right:4px}
.cf-grid{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(260px,1fr);gap:16px}
.cf-stack{display:flex;flex-direction:column;gap:16px}
/* First-use guide */
.cf-guide-steps{display:flex;flex-direction:column;gap:10px}
.cf-guide-step{display:flex;align-items:center;gap:12px;padding:8px 12px;border:1px solid var(--cf-border);border-radius:10px;background:var(--cf-layer-2)}
.cf-guide-step.done{opacity:.7;border-color:color-mix(in srgb,var(--cf-good,#3fb950) 40%,var(--cf-border))}
.cf-guide-num{flex:none;width:24px;height:24px;display:grid;place-items:center;border-radius:50%;background:color-mix(in srgb,var(--cf-orange) 16%,transparent);color:var(--cf-orange);font-size:12px;font-weight:700}
.cf-guide-step.done .cf-guide-num{background:color-mix(in srgb,var(--cf-good,#3fb950) 20%,transparent);color:var(--cf-good,#3fb950)}
.cf-guide-label{flex:1;min-width:0}
.cf-guide-done{margin:0;color:var(--cf-good,#3fb950);font-weight:600}
/* Collapsible create-tunnel form */
.cf-create-toggle{width:100%;text-align:left;padding:10px 14px;border:1px dashed var(--cf-border);border-radius:10px;background:transparent;color:var(--cf-orange);font-size:14px;font-weight:600;cursor:pointer;transition:background .18s,border-color .18s}
.cf-create-toggle:hover{background:color-mix(in srgb,var(--cf-orange) 8%,transparent);border-color:var(--cf-orange)}
.cf-latest-inline{font-size:12px;color:var(--cf-orange);margin-left:auto;padding:2px 8px;border-radius:20px;background:color-mix(in srgb,var(--cf-orange) 10%,transparent)}
/* Quick tunnel URL inline */
.cf-quick-url{margin:14px 0 6px;padding:12px 14px;border:1px solid color-mix(in srgb,var(--cf-orange) 32%,var(--cf-border));border-radius:12px;background:color-mix(in srgb,var(--cf-orange) 6%,var(--cf-panel))}
.cf-quick-url .cf-hint{margin:0 0 6px}
.cf-about{margin-top:2px}
.cf-card{
  background:var(--cf-panel);border:1px solid var(--cf-border);
  border-radius:16px;padding:18px 20px;
  box-shadow:inset 0 1px 0 rgba(255,255,255,.05),0 2px 4px rgba(0,0,0,.03),0 12px 32px rgba(0,0,0,.05);
  transition:border-color .2s,box-shadow .2s;
}
.cf-card:hover{border-color:color-mix(in srgb,var(--cf-orange) 22%,var(--cf-border))}
.cf-hero{
  background:
    radial-gradient(420px 180px at 100% 0,rgba(var(--cf-orange-rgb),.1),transparent 70%),
    linear-gradient(145deg,var(--cf-panel),var(--cf-layer-2));
}
.cf-card-title{font-size:14px;font-weight:650;margin:0 0 16px;padding-bottom:12px;border-bottom:1px solid var(--cf-border);display:flex;align-items:center;gap:9px;letter-spacing:.3px}
.cf-card-title:before{content:"";width:4px;height:16px;border-radius:3px;background:linear-gradient(180deg,var(--cf-orange),#ffb066);box-shadow:0 0 10px rgba(var(--cf-orange-rgb),.35)}
.cf-status-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px}
.cf-badge{
  display:inline-flex;align-items:center;gap:6px;
  font-size:11px;font-weight:600;padding:4px 11px;border-radius:999px;letter-spacing:.3px;
  border:1px solid var(--cf-border);color:var(--cf-muted);background:var(--cf-layer-2);
}
.cf-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none;box-shadow:0 0 0 3px color-mix(in srgb,currentColor 16%,transparent)}
.cf-badge.good{color:var(--cf-success);border-color:color-mix(in srgb,var(--cf-success) 45%,var(--cf-border));background:color-mix(in srgb,var(--cf-success) 9%,transparent)}
.cf-badge.good .cf-dot{animation:cf-pulse 2s ease-in-out infinite}
.cf-badge.bad{color:var(--cf-error);border-color:color-mix(in srgb,var(--cf-error) 45%,var(--cf-border));background:color-mix(in srgb,var(--cf-error) 9%,transparent)}
.cf-badge.idle{color:var(--cf-muted)}
@keyframes cf-pulse{0%,100%{opacity:1}50%{opacity:.4}}
.cf-version{font-family:ui-monospace,monospace;font-size:13px;color:var(--cf-text)}
.cf-dl{display:grid;grid-template-columns:64px 1fr;gap:9px 16px;margin:0 0 16px;font-size:12px;align-items:baseline}
.cf-dl dt{color:var(--cf-muted)}
.cf-dl dd{margin:0;word-break:break-all}
.cf-mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
.cf-actions{display:flex;gap:9px;flex-wrap:wrap;align-items:center}
.cf-actions.compact{margin-top:14px;padding-top:12px;border-top:1px solid var(--cf-border)}
.cf-btn{
  border:1px solid var(--cf-border);background:var(--cf-layer-2);color:var(--cf-text);
  border-radius:9px;padding:8px 13px;font-size:12px;cursor:pointer;
  transition:border-color .18s cubic-bezier(.2,.8,.2,1),color .18s,background .18s,box-shadow .18s,transform .18s cubic-bezier(.2,.8,.2,1);
}
.cf-btn:hover{border-color:color-mix(in srgb,var(--cf-orange) 55%,var(--cf-border));transform:translateY(-1px)}
.cf-btn:active:not(:disabled){transform:translateY(0) scale(.97)}
.cf-btn.primary{
  background:linear-gradient(135deg,rgba(var(--cf-orange-rgb),.22),rgba(var(--cf-orange-rgb),.11));
  color:var(--cf-orange);border-color:rgba(var(--cf-orange-rgb),.45);
  box-shadow:0 2px 8px rgba(var(--cf-orange-rgb),.1);
}
.cf-btn.primary:hover{box-shadow:0 4px 14px rgba(var(--cf-orange-rgb),.2)}
.cf-btn.danger{color:var(--cf-error);border-color:color-mix(in srgb,var(--cf-error) 45%,var(--cf-border))}
.cf-btn.danger:hover{background:color-mix(in srgb,var(--cf-error) 10%,transparent);border-color:var(--cf-error)}
.cf-btn.ghost{background:transparent}
.cf-btn.small{padding:5px 9px;font-size:11px}
.cf-btn:disabled{opacity:.5;cursor:default;transform:none;box-shadow:none}
.cf-hint{font-size:11px;color:var(--cf-muted);line-height:1.6}
.cf-progress-wrap{margin:4px 0 14px}
.cf-progress-label{display:flex;justify-content:space-between;font-size:12px;color:var(--cf-text);margin-bottom:6px}
.cf-progress{height:9px;border-radius:999px;background:var(--cf-layer-2);overflow:hidden;border:1px solid var(--cf-border)}
.cf-progress-bar{position:relative;height:100%;border-radius:999px;overflow:hidden;background:linear-gradient(90deg,#F6821F,#ff9a3d,#ffb066);transition:width .3s ease;box-shadow:0 0 12px rgba(var(--cf-orange-rgb),.4)}
.cf-progress-shine{position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.5),transparent);transform:translateX(-100%);animation:cf-shine 1.6s ease-in-out infinite}
@keyframes cf-shine{100%{transform:translateX(100%)}}
.cf-login-link{margin-top:12px;padding:12px;border:1px solid rgba(var(--cf-orange-rgb),.3);border-radius:10px;background:color-mix(in srgb,var(--cf-orange) 5%,var(--cf-bg))}
.cf-login-link .cf-hint{margin:0 0 6px}
.cf-login-error{margin-top:10px;padding:10px 12px;border:1px solid rgba(239,68,68,.35);border-radius:9px;background:color-mix(in srgb,#ef4444 8%,var(--cf-bg));color:#f87171;font-size:12px;line-height:1.6}
.cf-import{margin-top:14px;padding-top:14px;border-top:1px solid var(--cf-border)}
.cf-import .cf-textarea{min-height:120px;margin-top:4px}
.cf-import .cf-field{margin-top:10px}
.cf-import .cf-field .cf-input{margin-top:4px}
.cf-import .cf-stack{animation:cf-fade-in .2s ease-out}
.cf-latest{margin-top:12px;font-size:13px}
.cf-field{display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--cf-muted);flex:1;min-width:160px}
.cf-input,.cf-textarea{
  background:var(--cf-bg);border:1px solid var(--cf-border);border-radius:9px;
  padding:9px 11px;color:var(--cf-text);font-family:inherit;font-size:12px;
  outline:none;width:100%;box-sizing:border-box;transition:border-color .16s,box-shadow .16s;
}
.cf-input:hover,.cf-textarea:hover{border-color:color-mix(in srgb,var(--cf-orange) 35%,var(--cf-border))}
.cf-input:focus,.cf-textarea:focus{border-color:var(--cf-orange);box-shadow:0 0 0 3px rgba(var(--cf-orange-rgb),.13)}
.cf-textarea{min-height:240px;font-family:ui-monospace,monospace;line-height:1.5;resize:vertical}
.cf-inline{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap}
.cf-inline.row-input{margin-top:10px;padding-top:10px;border-top:1px solid var(--cf-border)}
.cf-pre{
  background:var(--cf-bg);border:1px solid var(--cf-border);border-radius:10px;
  padding:12px;font-family:ui-monospace,monospace;font-size:11px;line-height:1.5;
  white-space:pre-wrap;word-break:break-all;overflow:auto;max-height:300px;margin:0;
}
.cf-pre.small{max-height:160px}
.cf-pre::-webkit-scrollbar{width:8px;height:8px}
.cf-pre::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--cf-muted) 30%,transparent);border-radius:8px}
.cf-empty{color:var(--cf-muted);font-size:12px;line-height:1.7;padding:22px;text-align:center;border:1px dashed color-mix(in srgb,var(--cf-orange) 28%,var(--cf-border));border-radius:12px;background:color-mix(in srgb,var(--cf-orange) 3%,transparent)}
.cf-tunnel-list{display:flex;flex-direction:column;gap:12px;margin-top:14px}
.cf-tunnel-row{
  position:relative;overflow:hidden;border:1px solid var(--cf-border);border-radius:14px;
  padding:16px 18px;background:var(--cf-panel);transition:border-color .18s,box-shadow .18s,transform .18s;
}
.cf-tunnel-row:hover{transform:translateY(-1px);box-shadow:0 8px 24px rgba(0,0,0,.06)}
.cf-tunnel-row.is-running{border-color:color-mix(in srgb,var(--cf-success) 45%,var(--cf-border));box-shadow:0 6px 20px color-mix(in srgb,var(--cf-success) 12%,transparent)}
.cf-tunnel-row.is-running::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;border-radius:3px;background:linear-gradient(180deg,var(--cf-orange),#ffb066)}
.cf-tunnel-head{display:flex;align-items:center;gap:13px}
.cf-tunnel-avatar{
  width:40px;height:40px;flex:none;border-radius:12px;display:grid;place-items:center;
  background:linear-gradient(135deg,rgba(var(--cf-orange-rgb),.22),rgba(var(--cf-orange-rgb),.04));
  border:1px solid rgba(var(--cf-orange-rgb),.25);
  transition:transform .2s cubic-bezier(.2,.8,.2,1);
}
.cf-tunnel-row:hover .cf-tunnel-avatar{transform:scale(1.06)}
.cf-tunnel-identity{flex:1;min-width:0}
.cf-tunnel-name{font-size:14px;font-weight:650;color:var(--cf-text);line-height:1.3;word-break:break-word;letter-spacing:.2px}
.cf-tunnel-id{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;color:var(--cf-muted);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:420px}
.cf-tunnel-created{font-size:11px;color:var(--cf-muted);margin-top:3px}
.cf-tunnel-head .cf-badge{flex:none;white-space:nowrap}
.cf-raw-details{margin-top:14px;font-size:11px;color:var(--cf-muted)}
.cf-raw-details summary{cursor:pointer;user-select:none}
.cf-raw-details .cf-pre{margin-top:8px}
.cf-ingress-list{display:flex;flex-direction:column;gap:10px}
.cf-ingress-row{display:grid;grid-template-columns:26px minmax(0,1fr) minmax(0,1.3fr) minmax(0,.9fr) auto;align-items:center;gap:12px;padding:12px;border:1px solid var(--cf-border);border-radius:12px;background:var(--cf-bg);transition:border-color .16s,background .16s}
.cf-ingress-row:hover{border-color:color-mix(in srgb,var(--cf-orange) 30%,var(--cf-border))}
.cf-ingress-row.is-catchall{border-style:dashed;border-color:color-mix(in srgb,var(--cf-muted) 45%,var(--cf-border));background:color-mix(in srgb,var(--cf-muted) 6%,var(--cf-panel))}
.cf-ingress-index{width:26px;height:26px;display:grid;place-items:center;border-radius:8px;background:color-mix(in srgb,var(--cf-orange) 14%,var(--cf-layer-2));color:var(--cf-orange);font-size:12px;font-weight:600}
.cf-ingress-row .cf-input{min-width:0}
.cf-ingress-row.is-catchall .cf-input:first-of-type{opacity:.6;font-style:italic}
.cf-logs{margin-top:10px;font-size:11px;color:var(--cf-muted)}
.cf-logs summary{cursor:pointer}
.cf-url{font-family:ui-monospace,monospace;color:var(--cf-orange);font-size:14px;word-break:break-all;margin-bottom:12px}
.cf-template-list{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
.cf-template{font-family:ui-monospace,monospace;font-size:11px;border:1px solid var(--cf-border);background:var(--cf-bg);color:var(--cf-muted);border-radius:8px;padding:6px 10px;cursor:pointer;transition:border-color .16s,color .16s,transform .16s}
.cf-template:hover{border-color:var(--cf-orange);color:var(--cf-text);transform:translateY(-1px)}
.cf-toast{position:fixed;right:24px;bottom:24px;background:var(--cf-panel);border:1px solid var(--cf-border);border-left:3px solid var(--cf-orange);border-radius:12px;padding:12px 16px;font-size:12px;box-shadow:0 12px 36px rgba(0,0,0,.22);z-index:50;animation:cf-toast-in .25s ease-out}
@keyframes cf-toast-in{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
.cf-toast.error{border-color:var(--cf-error);color:var(--cf-error)}
.cf-toast.success{border-left-color:var(--cf-success)}
.cf-modal-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.5);backdrop-filter:blur(3px);display:grid;place-items:center;z-index:100;animation:cf-fade-in .18s ease-out}
.cf-modal{background:var(--cf-panel);border:1px solid var(--cf-border);border-radius:18px;padding:24px;max-width:420px;width:90%;max-height:85vh;overflow-y:auto;box-shadow:0 24px 70px rgba(0,0,0,.4);animation:cf-modal-in .22s cubic-bezier(.2,.8,.2,1)}
@keyframes cf-fade-in{from{opacity:0}to{opacity:1}}
@keyframes cf-modal-in{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}
.cf-modal-icon{font-size:26px;margin-bottom:8px;filter:drop-shadow(0 3px 8px rgba(var(--cf-orange-rgb),.3))}
.cf-modal h3{margin:0 0 8px;font-size:17px;font-weight:700;letter-spacing:.2px}
.cf-modal p{margin:0 0 20px;font-size:13px;color:var(--cf-muted);line-height:1.6}
.cf-modal-actions{display:flex;justify-content:flex-end;gap:10px}
.cf-vault-body{max-height:280px;overflow-y:auto;margin:4px 0 16px;display:flex;flex-direction:column;gap:8px}
.cf-vault-opt{display:flex;flex-direction:column;align-items:flex-start;gap:3px;width:100%;text-align:left;padding:10px 12px;border:1px solid var(--cf-border);border-radius:10px;background:var(--cf-bg);color:var(--cf-text);font-family:inherit;font-size:13px;cursor:pointer;transition:border-color .16s,background .16s}
.cf-vault-opt:hover{border-color:var(--cf-orange);background:color-mix(in srgb,var(--cf-orange) 8%,var(--cf-bg))}
.cf-root :is(button,a,input,textarea,summary):focus-visible{outline:2px solid var(--cf-orange);outline-offset:2px}
@media(max-width:760px){.cf-grid{grid-template-columns:1fr}.cf-root{padding:16px}.cf-ingress-row{display:flex;flex-wrap:wrap;gap:8px}.cf-ingress-index{flex:none}.cf-ingress-row .cf-input{flex:1 1 100%}.cf-ingress-row .cf-btn{flex:1 1 auto}}
@media(prefers-reduced-motion:reduce){.cf-root *{animation:none!important;transition:none!important}}
`;

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const cleanupStyle = ctx.effect(() => {
          const tag = document.createElement('style');
          tag.dataset.plugin = 'cloudflared-tunnel';
          tag.textContent = css;
          document.head.appendChild(tag);
          return () => tag.remove();
        }, 'cloudflared: styles');

        const zhDict = () => ({
            'sidebar.label': '内网穿透', 'tab.env': '环境', 'tab.login': '登录', 'tab.tunnels': '隧道', 'tab.ingress': 'Ingress 路由', 'tab.quick': '快速隧道', 'tab.config': '配置', 'tab.cheatsheet': '命令速查', 'tab.about': '关于',
            'panel.title': 'Cloudflared 隧道管理', 'panel.subtitle': 'Cloudflare Tunnel / 网络 CLI 控制台',
            'btn.refresh': '刷新', 'btn.openFolder': '打开配置目录',
            'env.status': '运行状态', 'env.version': '版本', 'env.path': '可执行文件路径', 'env.os': '操作系统', 'env.installed': '已安装', 'env.missing': '未安装',
            'env.installHint': '未检测到 cloudflared 二进制。点击下方「安装」下载官方版本，或按提示手动安装。', 'env.install': '安装 CLI', 'env.update': '检查更新',
            'env.upgrade': '升级到最新版', 'env.upToDate': '已是最新版本', 'env.updateFound': '发现新版本', 'env.current': '当前版本',
            'env.login': '登录状态', 'env.loginYes': '已登录（检测到 cert.pem）', 'env.loginNo': '未登录（未找到 cert.pem）', 'env.loginAction': '打开登录页面',
            'env.loginHint': '登录后浏览器会出现一个继续链接，点击后证书会保存到默认目录。', 'env.quickVersion': '查询官方最新版', 'env.latest': '官方最新版',
            'env.downloading': '正在下载 cloudflared…', 'env.installDone': '安装完成', 'env.installFailed': '安装失败', 'env.loginManual': '如果浏览器没有自动打开，请手动打开此链接完成授权：',
            'env.importCert': '导入证书（手动登录）', 'env.importHint': '浏览器授权后若 cloudflared 抓取证书失败，浏览器会下载一个 cert.pem 文件。把它的完整内容粘贴到下方，插件会写入配置目录并完成登录。', 'env.importPlaceholder': '粘贴 cert.pem 全文（含 BEGIN/END CERTIFICATE 行）', 'env.importBtn': '导入并完成登录',
            'env.tokenLogin': '使用 API Token 登录（推荐）', 'env.tokenHint': '在 Cloudflare 后台创建 API Token（权限 Account → Cloudflare Tunnel:Edit），粘贴到下方即可写入 cert.pem 完成登录，无需浏览器验证码。', 'env.tokenApiToken': 'API Token', 'env.tokenApiTokenPh': '粘贴 Cloudflare API Token', 'env.tokenAccountId': 'Account ID', 'env.tokenAccountIdPh': 'Cloudflare 账户 ID', 'env.tokenZoneId': 'Zone ID（可选）', 'env.tokenZoneIdPh': '需要管理 DNS 时填写', 'env.tokenBtn': '验证并登录',
            'env.vaultPick': '从保险箱选择', 'env.vaultFilled': '已从保险箱填入 Token 及识别到的 Account ID / Zone ID（仅存于内存）', 'env.vaultPickTitle': '从凭据保险箱选择', 'env.vaultPickHint': '只列出已授权本插件的凭据。选中后真实 Token 会填入输入框，并自动识别凭据里的 32 位 Account ID / Zone ID；仅留在内存、不会写入日志或配置。', 'env.vaultPickLoading': '正在读取保险箱…', 'env.vaultPickError': '读取失败：', 'env.vaultPickEmpty': '保险箱中没有授权给本插件的凭据。请先在保险箱里编辑凭据，把「可访问插件」设为 Cloudflared。',
            'env.logout': '登出', 'env.logoutConfirm': '确定要登出吗？将删除本地 cert.pem 证书，需要重新登录才能管理隧道。',
            'tunnel.create': '新建隧道', 'tunnel.name': '隧道名称', 'tunnel.namePlaceholder': '例如 my-tunnel', 'tunnel.list': '命名隧道',
            'tunnel.empty': '还没有命名隧道。创建一个开始使用。', 'tunnel.start': '启动', 'tunnel.stop': '停止', 'tunnel.running': '运行中', 'tunnel.stopped': '已停止',
            'tunnel.unnamed': '未命名隧道', 'tunnel.created': '创建于', 'tunnel.showRaw': '查看原始列表', 'tunnel.emptyRaw': '未能解析出隧道，请查看原始列表。',
            'tunnel.route': '配置 DNS 路由', 'tunnel.routeHint': '将域名 CNAME 指向 <隧道ID>.cfargotunnel.com', 'tunnel.domain': '域名（如 tunnel.example.com）',
            'tunnel.rename': '重命名', 'tunnel.newName': '新名称', 'tunnel.delete': '删除隧道', 'tunnel.logs': '运行日志', 'tunnel.noLogs': '暂无日志。',
            'tunnel.deleteConfirm': '确定要删除这条隧道吗？此操作不可撤销。', 'tunnel.renameConfirm': '确定要重命名这条隧道吗？', 'tunnel.startConfirm': '启动隧道会在后台运行 cloudflared。确定继续？',
            'ingress.title': 'Ingress 流量路由', 'ingress.desc': '为域名配置「域名 → 本地服务」的转发规则。这里修改的是 Cloudflare 云端的隧道配置（通过登录凭据调用 API）。注意：还需要为域名配置 DNS 路由（在「隧道」页），请求才能到达隧道。',
            'ingress.selectTunnel': '选择隧道', 'ingress.load': '加载配置', 'ingress.version': '配置版本', 'ingress.source': '配置来源',
            'ingress.hostname': '域名（Hostname）', 'ingress.service': '服务（Service）', 'ingress.hostPlaceholder': '如 home.example.com，留空为兜底规则', 'ingress.servicePlaceholder': '如 http://localhost:5178 或 http_status:404',
            'ingress.hostHeaderPlaceholder': '重写 Host（可选）', 'ingress.hostHeaderTip': '填 localhost 可修复后端报 Invalid Host header；留空则不改写',
            'ingress.add': '添加规则', 'ingress.remove': '删除', 'ingress.save': '保存 Ingress 规则', 'ingress.saveConfirm': '确定要把当前规则保存到 Cloudflare 云端吗？若隧道正在运行，插件会自动重启它使新配置生效。',
            'ingress.saved': 'Ingress 规则已保存', 'ingress.savedRestarted': 'Ingress 已保存，隧道已自动重启并生效', 'ingress.savedNoRestart': 'Ingress 已保存，但隧道重启失败（若隧道正在运行，请手动重启后生效）：', 'ingress.empty': '暂无规则，点击「添加规则」开始。', 'ingress.catchall': '兜底规则（必须最后一条）', 'ingress.tip': '规则从上到下匹配，第一条命中即生效；最后一条必须留空域名（如 http_status:404）。',
            'ingress.noTunnels': '还没有命名隧道，请先在「隧道」页创建。', 'ingress.needLogin': '请先登录 Cloudflare（「登录」页 → 打开登录页面）。',
            'quick.title': '快速隧道（临时公网地址）', 'quick.desc': '无需登录，立即获得一个 trycloudflare.com 临时域名。适合临时演示与调试；关闭后地址失效。',
            'quick.start': '启动快速隧道', 'quick.port': '本地端口', 'quick.host': '重写 Host（可选）', 'quick.hostPlaceholder': 'localhost', 'quick.hostTip': '填 localhost 可修复后端报 Invalid Host header；填域名或 URL 也可（自动取主机名）', 'quick.url': '公网地址',
            'quick.stop': '停止快速隧道', 'quick.confirm': '启动快速隧道会运行 cloudflared 子进程并暴露本地端口到公网。确定继续？', 'quick.disclaimer': '临时地址由 Cloudflare 自动分配，插件无法自定义域名。',
            'config.title': 'config.yml', 'config.desc': '命名隧道的本地配置文件，通常位于 ~/.cloudflared/config.yml。修改后需重启运行中的隧道。',
            'config.load': '加载配置', 'config.save': '保存配置', 'config.confirm': '确定要覆盖保存 config.yml 吗？请先备份原有内容。', 'config.saved': '配置已保存',
            'cheatsheet.title': '命令速查与安全执行器', 'cheatsheet.desc': '常用 cloudflared 命令。执行采用 argv 数组（不经 shell），有时间与输出长度限制；涉及写入/删除/暴露公网的命令仍需二次确认。',
            'cheatsheet.run': '执行', 'cheatsheet.args': '参数（空格分隔，支持引号）', 'cheatsheet.argsPlaceholder': 'tunnel list', 'cheatsheet.output': '输出', 'cheatsheet.empty': '暂无输出。', 'cheatsheet.confirmRun': '该命令可能改变系统或网络状态，确定执行？',
            'common.confirmTitle': '二次确认', 'common.confirm': '确认', 'common.cancel': '取消', 'common.loading': '加载中…', 'common.success': '成功', 'common.error': '错误',
            'about.title': '关于本插件', 'about.desc': '本插件通过调用本机 cloudflared CLI 管理 Cloudflare Tunnel。所有写操作均需二次确认；Agent 调用工具时同样受此约束。',
            'guide.title': '快速上手', 'guide.install': '安装 CLI', 'guide.login': '登录 Cloudflare', 'guide.tunnel': '创建命名隧道', 'guide.done': '已完成全部步骤，开始使用隧道吧！',
            'tunnel.createHint': '创建后请到「Ingress 路由」配置转发规则，并配置 DNS 路由。', 'tunnel.ingress': 'Ingress',
          });

        const enDict = () => ({
            'sidebar.label': '内网穿透', 'tab.env': 'Environment', 'tab.login': 'Login', 'tab.tunnels': 'Tunnels', 'tab.ingress': 'Ingress', 'tab.quick': 'Quick tunnel', 'tab.config': 'Config', 'tab.cheatsheet': 'Cheat sheet', 'tab.about': 'About',
            'panel.title': 'Cloudflared Tunnel Manager', 'panel.subtitle': 'Cloudflare Tunnel / network CLI console',
            'btn.refresh': 'Refresh', 'btn.openFolder': 'Open config folder',
            'env.status': 'Status', 'env.version': 'Version', 'env.path': 'Executable path', 'env.os': 'Operating system', 'env.installed': 'Installed', 'env.missing': 'Not installed',
            'env.installHint': 'cloudflared binary not found. Click Install to download the official build, or install it manually.', 'env.install': 'Install CLI', 'env.update': 'Check update',
            'env.upgrade': 'Upgrade to latest', 'env.upToDate': 'Already up to date', 'env.updateFound': 'Update available', 'env.current': 'Current',
            'env.login': 'Login', 'env.loginYes': 'Logged in (cert.pem found)', 'env.loginNo': 'Not logged in (cert.pem missing)', 'env.loginAction': 'Open login page',
            'env.loginHint': 'After logging in, open the continue link in your browser; the certificate is saved to the default folder.', 'env.quickVersion': 'Check latest version', 'env.latest': 'Latest',
            'env.downloading': 'Downloading cloudflared…', 'env.installDone': 'Install complete', 'env.installFailed': 'Install failed', 'env.loginManual': 'If the browser did not open automatically, open this link to finish authorization:',
            'env.importCert': 'Import certificate (manual login)', 'env.importHint': 'If cloudflared fails to fetch the certificate after browser authorization, your browser downloads a cert.pem file. Paste its full content below and the plugin will write it to the config folder to finish login.', 'env.importPlaceholder': 'Paste the full cert.pem (including BEGIN/END CERTIFICATE lines)', 'env.importBtn': 'Import and finish login',
            'env.tokenLogin': 'Login with API Token (recommended)', 'env.tokenHint': 'Create an API Token in the Cloudflare dashboard (permission Account → Cloudflare Tunnel:Edit) and paste it below. The plugin writes cert.pem to finish login — no browser verification code needed.', 'env.tokenApiToken': 'API Token', 'env.tokenApiTokenPh': 'Paste Cloudflare API Token', 'env.tokenAccountId': 'Account ID', 'env.tokenAccountIdPh': 'Cloudflare account ID', 'env.tokenZoneId': 'Zone ID (optional)', 'env.tokenZoneIdPh': 'Only if you manage DNS', 'env.tokenBtn': 'Verify and login',
            'env.vaultPick': 'Pick from vault', 'env.vaultFilled': 'Token and detected Account ID / Zone ID filled from vault (memory only)', 'env.vaultPickTitle': 'Pick from credential vault', 'env.vaultPickHint': 'Only credentials that granted this plugin access are listed. The real Token fills the input; any 32-hex Account ID / Zone ID found in the credential fields is auto-detected. Stays in memory — never logged or persisted.', 'env.vaultPickLoading': 'Reading vault…', 'env.vaultPickError': 'Read failed: ', 'env.vaultPickEmpty': 'No credentials granted to this plugin. Edit a credential in the vault and set "accessible plugins" to Cloudflared.',
            'env.logout': 'Log out', 'env.logoutConfirm': 'Log out? This deletes the local cert.pem certificate; you will need to log in again to manage tunnels.',
            'tunnel.create': 'Create tunnel', 'tunnel.name': 'Tunnel name', 'tunnel.namePlaceholder': 'e.g. my-tunnel', 'tunnel.list': 'Named tunnels',
            'tunnel.empty': 'No named tunnels yet. Create one to get started.', 'tunnel.start': 'Start', 'tunnel.stop': 'Stop', 'tunnel.running': 'Running', 'tunnel.stopped': 'Stopped',
            'tunnel.unnamed': 'Unnamed tunnel', 'tunnel.created': 'Created', 'tunnel.showRaw': 'Show raw list', 'tunnel.emptyRaw': 'Could not parse tunnels; see the raw list.',
            'tunnel.route': 'DNS route', 'tunnel.routeHint': 'Point the domain CNAME to <ID>.cfargotunnel.com', 'tunnel.domain': 'Domain (e.g. tunnel.example.com)',
            'tunnel.rename': 'Rename', 'tunnel.newName': 'New name', 'tunnel.delete': 'Delete', 'tunnel.logs': 'Logs', 'tunnel.noLogs': 'No logs yet.',
            'tunnel.deleteConfirm': 'Delete this tunnel? This cannot be undone.', 'tunnel.renameConfirm': 'Rename this tunnel?', 'tunnel.startConfirm': 'Starting a tunnel runs cloudflared in the background. Continue?',
            'ingress.title': 'Ingress routing', 'ingress.desc': 'Configure hostname → local-service forwarding rules. Changes are made to the tunnel config in Cloudflare (via the login credentials). You also need a DNS route (Tunnels tab) for requests to reach the tunnel.',
            'ingress.selectTunnel': 'Select tunnel', 'ingress.load': 'Load config', 'ingress.version': 'Config version', 'ingress.source': 'Source',
            'ingress.hostname': 'Hostname', 'ingress.service': 'Service', 'ingress.hostPlaceholder': 'e.g. home.example.com; empty = catch-all', 'ingress.servicePlaceholder': 'e.g. http://localhost:5178 or http_status:404',
            'ingress.hostHeaderPlaceholder': 'Override Host (optional)', 'ingress.hostHeaderTip': 'Set localhost to fix "Invalid Host header" from the backend; leave empty to keep original Host',
            'ingress.add': 'Add rule', 'ingress.remove': 'Remove', 'ingress.save': 'Save ingress rules', 'ingress.saveConfirm': 'Save these rules to the Cloudflare cloud? If the tunnel is running, the plugin will restart it to apply the new config.',
            'ingress.saved': 'Ingress rules saved', 'ingress.savedRestarted': 'Ingress saved; tunnel restarted and applied', 'ingress.savedNoRestart': 'Ingress saved, but tunnel restart failed (restart manually if the tunnel is running):', 'ingress.empty': 'No rules yet. Click "Add rule" to start.', 'ingress.catchall': 'Catch-all rule (must be last)', 'ingress.tip': 'Rules match top-to-bottom, first hit wins. The last rule must have an empty hostname (e.g. http_status:404).',
            'ingress.noTunnels': 'No named tunnels yet — create one on the Tunnels tab first.', 'ingress.needLogin': 'Please log in to Cloudflare first (Login tab → Open login page).',
            'quick.title': 'Quick tunnel (temporary public URL)', 'quick.desc': 'No login needed — get a temporary trycloudflare.com domain instantly. Great for demos and debugging; the URL dies when stopped.',
            'quick.start': 'Start quick tunnel', 'quick.port': 'Local port', 'quick.host': 'Override Host (optional)', 'quick.hostPlaceholder': 'localhost', 'quick.hostTip': 'Set localhost to fix "Invalid Host header" from the backend; a domain or URL also works (hostname is extracted)', 'quick.url': 'Public URL',
            'quick.stop': 'Stop quick tunnel', 'quick.confirm': 'Starting a quick tunnel runs cloudflared and exposes a local port to the internet. Continue?', 'quick.disclaimer': 'The temporary domain is assigned by Cloudflare and cannot be customized.',
            'config.title': 'config.yml', 'config.desc': 'Local config for named tunnels, usually ~/.cloudflared/config.yml. Restart running tunnels after changes.',
            'config.load': 'Reload', 'config.save': 'Save', 'config.confirm': 'Overwrite config.yml? Back up the current content first.', 'config.saved': 'Config saved',
            'cheatsheet.title': 'Command cheat sheet & safe executor', 'cheatsheet.desc': 'Common cloudflared commands. Runs via argv (no shell), with time and output limits; write/delete/expose commands still require a second confirmation.',
            'cheatsheet.run': 'Run', 'cheatsheet.args': 'Arguments (space separated, quotes supported)', 'cheatsheet.argsPlaceholder': 'tunnel list', 'cheatsheet.output': 'Output', 'cheatsheet.empty': 'No output.', 'cheatsheet.confirmRun': 'This command may change system or network state. Run it?',
            'common.confirmTitle': 'Second confirmation', 'common.confirm': 'Confirm', 'common.cancel': 'Cancel', 'common.loading': 'Loading…', 'common.success': 'Success', 'common.error': 'Error',
            'about.title': 'About this plugin', 'about.desc': 'This plugin manages Cloudflare Tunnels through the local cloudflared CLI. Every write requires a second confirmation — including Agent tool calls.',
            'guide.title': 'Quick start', 'guide.install': 'Install CLI', 'guide.login': 'Log in to Cloudflare', 'guide.tunnel': 'Create a named tunnel', 'guide.done': 'All steps done — start using your tunnel!',
            'tunnel.createHint': 'After creating, configure forwarding rules in Ingress and set up a DNS route.', 'tunnel.ingress': 'Ingress',
        });

        // Register both locales so the plugin manager can localize its metadata,
        // but pin this panel's visible UI to Chinese regardless of Harness locale.
        ctx.effect(() => ctx.locale.register(NS, { zh: zhDict, en: enDict }), 'cloudflared: locale dictionaries');

        const localeFace = {
          t: (key, params) => {
            const dict = zhDict();
            let value = dict[key];
            if (value === undefined) value = ctx.locale.bind(NS)(key, params);
            if (typeof value === 'function') value = value(params);
            return value !== undefined ? String(value) : key;
          },
          subscribe: (fn) => ctx.locale.subscribe(fn),
        };

        function Icon() {
          return h('div', { style: { width: 20, height: 20, display: 'grid', placeItems: 'center' } }, h(CloudIcon, { size: 18 }));
        }
        const cleanupMain = ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PANEL, id: 'cloudflared-tunnel-panel', order: 90 },
          () => h(Panel, { locale: localeFace })
        ));
        const cleanupIcon = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL, order: 90, label: () => zhDict()['sidebar.label'] || 'Cloudflared' },
          Icon
        ));
        // effect() calls the callback immediately and collects its RETURN value
        // as the disposer. Registering happened above via inject(); here we only
        // return the teardown so it runs on unload — not right now.
        ctx.effect(() => () => {
          cleanupMain();
          cleanupIcon();
          cleanupStyle();
        }, 'cloudflared: ui cleanup');
      },
    };
  },
});
