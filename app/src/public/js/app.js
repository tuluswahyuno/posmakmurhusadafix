/* Husada Mart — helper klien bersama */
(function () {
  const nf = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
  const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content || '';

  window.HM = {
    rp(n) { const v = Math.round(Number(n) || 0); return (v < 0 ? '-Rp ' : 'Rp ') + nf.format(Math.abs(v)); },
    num(n) { return nf.format(Math.round(Number(n) || 0)); },
    /** "12.500" -> 12500 ; kosong -> null */
    parse(s) {
      if (s === null || s === undefined) return null;
      const t = String(s).replace(/[^\d-]/g, '');
      return t === '' || t === '-' ? null : Number(t);
    },
    date(s) { if (!s) return '-'; return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`; },
    async api(url, { method = 'GET', body } = {}) {
      const res = await fetch(url, {
        method,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': csrf() },
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'same-origin',
      });
      let data = null;
      try { data = await res.json(); } catch (_) { data = {}; }
      if (res.status === 401) { window.location.href = '/login?next=' + encodeURIComponent(location.pathname); }
      if (!res.ok) { const e = new Error(data.error || 'Terjadi kesalahan.'); e.data = data; e.status = res.status; throw e; }
      return data;
    },
    toast(message, type = 'success', ms = 3500) {
      let stack = document.querySelector('.toast-stack');
      if (!stack) { stack = document.createElement('div'); stack.className = 'toast-stack'; document.body.appendChild(stack); }
      const el = document.createElement('div');
      el.className = `alert ${type}`;
      el.setAttribute('role', 'status');
      el.textContent = message;
      stack.appendChild(el);
      setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, ms);
    },
    beep(ok = true) {
      try {
        const ctx = HM._ctx || (HM._ctx = new (window.AudioContext || window.webkitAudioContext)());
        const o = ctx.createOscillator(); const g = ctx.createGain();
        o.type = ok ? 'sine' : 'square'; o.frequency.value = ok ? 1320 : 220;
        g.gain.value = ok ? 0.05 : 0.08; o.connect(g); g.connect(ctx.destination);
        o.start(); o.stop(ctx.currentTime + (ok ? 0.06 : 0.25));
      } catch (_) { /* tanpa suara */ }
    },
    /** Cetak lewat browser (cadangan): halaman struk dimuat di iframe tersembunyi lalu window.print(). */
    printViaBrowser(url) {
      let f = document.getElementById('receiptFrame');
      if (!f) { f = document.createElement('iframe'); f.id = 'receiptFrame'; f.title = 'cetak'; f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'; document.body.appendChild(f); }
      f.src = url;
    },
    /**
     * Cetak struk: utamakan cetak langsung oleh server ke printer thermal (tanpa dialog).
     * Jika printer struk belum diatur / gagal -> otomatis lewat browser.
     * kind: 'sale' | 'shift'
     */
    async printStruk(kind, id, { copy = false, fallbackUrl } = {}) {
      try {
        const r = await HM.api(`/api/print/${kind}/${id}`, { method: 'POST', body: { copy } });
        if (r.ok) { HM.toast(copy ? 'Salinan struk dicetak.' : 'Struk dicetak.', 'success', 2000); return true; }
        if (r.mode === 'browser') { HM.printViaBrowser(fallbackUrl); return true; }
      } catch (e) {
        const msg = (e.data && (e.data.message || e.data.error)) || e.message;
        HM.toast(`${msg} — dicetak lewat browser.`, 'error', 6000);
      }
      HM.printViaBrowser(fallbackUrl);
      return false;
    },
  };

  // Input uang: tampilkan pemisah ribuan saat mengetik (class="money-input").
  // Dipasang di fase CAPTURE agar berjalan SEBELUM Alpine x-model membaca nilainya,
  // dan posisi kursor dijaga berdasarkan jumlah digit di kiri kursor.
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el.classList || !el.classList.contains('money-input')) return;
    const raw = el.value;
    const caret = el.selectionStart == null ? raw.length : el.selectionStart;
    const digitsLeft = raw.slice(0, caret).replace(/\D/g, '').replace(/^0+(?=\d)/, '').length;
    const n = HM.parse(raw);
    const formatted = n === null ? '' : HM.num(n);
    if (raw === formatted) return;
    el.value = formatted;
    let pos = 0; let seen = 0;
    while (pos < formatted.length && seen < digitsLeft) { if (/\d/.test(formatted[pos])) seen++; pos++; }
    try { el.setSelectionRange(pos, pos); } catch (_) { /* tipe input tertentu */ }
  }, true);

  /**
   * Dialog konfirmasi elegan (pengganti window.confirm).
   * HM.confirm({ title, message, confirmText, cancelText, tone: 'danger'|'warn'|'primary', icon }) -> Promise<boolean>
   */
  const ICONS = {
    danger: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    primary: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  };
  HM.confirm = function (opts = {}) {
    if (typeof opts === 'string') opts = { message: opts };
    const tone = opts.tone || 'primary';
    return new Promise((resolve) => {
      const prevFocus = document.activeElement;
      const back = document.createElement('div');
      back.className = 'hm-confirm';
      back.setAttribute('role', 'alertdialog');
      back.setAttribute('aria-modal', 'true');
      const box = document.createElement('div');
      box.className = `hm-confirm-box tone-${tone}`;
      const ic = document.createElement('div');
      ic.className = 'hm-confirm-icon';
      ic.innerHTML = ICONS[tone] || ICONS.primary;
      const title = document.createElement('h3');
      title.textContent = opts.title || 'Konfirmasi';
      const msg = document.createElement('p');
      msg.textContent = opts.message || 'Lanjutkan?';
      const actions = document.createElement('div');
      actions.className = 'hm-confirm-actions';
      const cancel = document.createElement('button');
      cancel.type = 'button'; cancel.className = 'btn'; cancel.textContent = opts.cancelText || 'Batal';
      const ok = document.createElement('button');
      ok.type = 'button'; ok.className = 'btn ' + (tone === 'danger' ? 'btn-danger-solid' : 'btn-primary'); ok.textContent = opts.confirmText || 'Ya, lanjutkan';
      actions.append(cancel, ok);
      box.append(ic, title, msg, actions);
      back.appendChild(box);
      document.body.appendChild(back);
      requestAnimationFrame(() => back.classList.add('show'));
      ok.focus();

      let done = false;
      const finish = (val) => {
        if (done) return; done = true;
        document.removeEventListener('keydown', onKey, true);
        back.classList.remove('show');
        setTimeout(() => back.remove(), 160);
        if (prevFocus && prevFocus.focus) try { prevFocus.focus(); } catch (_) { /* abaikan */ }
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(document.activeElement !== cancel); }
        else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === ok ? cancel : ok).focus(); }
        else e.stopPropagation(); // jangan teruskan pintasan (F8 dsb.) ke halaman
      };
      document.addEventListener('keydown', onKey, true);
      ok.addEventListener('click', () => finish(true));
      cancel.addEventListener('click', () => finish(false));
      back.addEventListener('mousedown', (e) => { if (e.target === back) finish(false); });
    });
  };
  HM.confirmOpen = () => !!document.querySelector('.hm-confirm');

  // Konfirmasi sebelum submit: <form data-confirm="..." data-confirm-title="..." data-confirm-tone="danger" data-confirm-ok="Hapus">
  document.addEventListener('submit', async (e) => {
    const form = e.target;
    const msg = form.getAttribute && form.getAttribute('data-confirm');
    if (!msg) return;
    if (form.dataset.confirmed === '1') { delete form.dataset.confirmed; return; }
    e.preventDefault();
    const ok = await HM.confirm({
      title: form.dataset.confirmTitle || 'Konfirmasi',
      message: msg,
      tone: form.dataset.confirmTone || 'primary',
      confirmText: form.dataset.confirmOk || 'Ya, lanjutkan',
    });
    if (ok) { form.dataset.confirmed = '1'; form.requestSubmit(e.submitter || undefined); }
  });

  // Filter tabel client-side: <input data-filter="#tableId">
  document.addEventListener('input', (e) => {
    const sel = e.target.getAttribute && e.target.getAttribute('data-filter');
    if (!sel) return;
    const q = e.target.value.trim().toLowerCase();
    const rows = document.querySelectorAll(`${sel} tbody tr`);
    let shown = 0;
    rows.forEach((tr) => {
      const ok = !q || tr.textContent.toLowerCase().includes(q);
      tr.style.display = ok ? '' : 'none';
      if (ok) shown++;
    });
    const counter = document.querySelector(`[data-count-for="${sel}"]`);
    if (counter) counter.textContent = shown;
  });

  // Hilangkan flash otomatis
  setTimeout(() => document.querySelectorAll('.toast-stack .alert').forEach((el) => {
    el.style.transition = 'opacity .4s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 400);
  }), 5000);
})();

/* Penghitung pecahan uang laci (dipakai buka/tutup shift) */
window.cashCounter = function (opts = {}) {
  const denoms = opts.denoms || [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100];
  return {
    denoms,
    counts: Object.fromEntries(denoms.map((d) => [d, ''])),
    other: '',
    target: opts.target == null ? null : Number(opts.target),
    n(d) { const x = parseInt(String(this.counts[d]).replace(/\D/g, ''), 10); return Number.isFinite(x) ? x : 0; },
    sub(d) { return this.n(d) * d; },
    get total() { return this.denoms.reduce((s, d) => s + this.sub(d), 0) + (HM.parse(this.other) || 0); },
    get diff() { return this.target == null ? 0 : this.total - this.target; },
    get filled() { return this.denoms.some((d) => this.n(d) > 0) || (HM.parse(this.other) || 0) > 0; },
    step(d, k) { this.counts[d] = String(Math.max(0, this.n(d) + k)); },
    reset() { this.denoms.forEach((d) => { this.counts[d] = ''; }); this.other = ''; },
    payload() { return { counts: Object.fromEntries(this.denoms.map((d) => [d, this.n(d)])), other: HM.parse(this.other) || 0 }; },
  };
};
