/* Husada Mart — logika halaman kasir (Alpine.js) */
window.posApp = function (cfg) {
  const HOLD_KEY = `hm.hold.${cfg.userId}`;
  return {
    query: '',
    suggestions: [],
    sIdx: -1,
    searching: false,
    cart: [],
    lastAdded: null,
    member: null,
    vouchers: [], // daftar voucher aktif (urut FIFO)
    voucherCount: 0,
    payMethod: 'TUNAI',
    cash: '',
    payRef: '',
    saving: false,
    memberModal: false,
    memberQuery: '',
    memberResults: [],
    mIdx: 0,
    forfeitModal: false,
    holdModal: false,
    held: [],
    success: null,
    error: '',
    clock: '',
    _t: null,
    catalog: [],
    catTab: '',
    catLoading: false,
    catalogOpen: localStorage.getItem('hm.catalogOpen') !== '0',
    shift: null,
    shiftChecked: false,
    shiftModal: false,
    shiftSaving: false,

    init() {
      this.loadHeld();
      this.loadCatalog('');
      this.loadShift();
      this.tick(); setInterval(() => this.tick(), 15000);
      this.$nextTick(() => this.focusScan());
      window.addEventListener('keydown', (e) => this.onKey(e));
      window.addEventListener('beforeunload', (e) => { if (this.cart.length && !this.success) { e.preventDefault(); e.returnValue = ''; } });
    },
    tick() {
      const d = new Date();
      this.clock = d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' }) + ' · ' + d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    },
    rp: (n) => HM.rp(n),
    num: (n) => HM.num(n),
    focusScan() { const el = this.$refs.scan; if (el) { el.focus(); el.select(); } },

    // ---------- perhitungan ----------
    get subtotal() { return this.cart.reduce((s, i) => s + i.price * i.qty, 0); },
    get itemCount() { return this.cart.reduce((s, i) => s + i.qty, 0); },
    get usedVouchers() { return this.vouchers.slice(0, this.voucherCount); },
    get voucherFace() { return this.usedVouchers.reduce((s, v) => s + v.value, 0); },
    get voucherApplied() { return Math.min(this.voucherFace, this.subtotal); },
    get forfeited() { return this.voucherFace - this.voucherApplied; },
    get due() { return this.subtotal - this.voucherApplied; },
    /** V-07: maks. voucher = jumlah minimal agar nilai voucher menutup total */
    get maxVouchers() {
      let run = 0; let n = 0;
      for (const v of this.vouchers) {
        const stop = cfg.allowForfeit ? run >= this.subtotal : run + v.value > this.subtotal;
        if (stop) break;
        run += v.value; n++;
      }
      return n;
    },
    /** Kekurangan belanja agar voucher berikutnya bisa dipakai (aturan tanpa hangus) */
    get needForNext() {
      if (cfg.allowForfeit || this.voucherCount >= this.vouchers.length) return 0;
      const next = this.vouchers.slice(0, this.voucherCount + 1).reduce((s, v) => s + v.value, 0);
      return Math.max(0, next - this.subtotal);
    },
    get cashValue() { return HM.parse(this.cash) || 0; },
    get change() { return this.payMethod === 'TUNAI' ? this.cashValue - this.due : 0; },
    get canPay() {
      if (!this.cart.length || this.saving) return false;
      if (this.due === 0) return true;
      if (this.payMethod === 'TUNAI') return this.cashValue >= this.due;
      return true;
    },
    get quickCash() {
      const d = this.due; if (d <= 0) return [];
      const opts = new Set([d]);
      for (const step of [5000, 10000, 20000, 50000, 100000]) { const v = Math.ceil(d / step) * step; if (v > d) opts.add(v); }
      return [...opts].sort((a, b) => a - b).slice(0, 4);
    },

    // ---------- shift ----------
    async loadShift() {
      try {
        const r = await HM.api('/api/shift/current');
        this.shift = r.shift; this.shiftChecked = true;
        if (!this.shift) this.shiftModal = true;
      } catch (e) { this.err(e.message); }
    },
    async openShift(payload, note) {
      this.shiftSaving = true;
      try {
        await HM.api('/api/shift/open', { method: 'POST', body: { ...payload, note } });
        await this.loadShift();
        this.shiftModal = false;
        HM.toast(`Shift dibuka. Modal awal ${HM.rp(this.shift.openingCash)}.`);
        this.focusScan();
      } catch (e) { this.err(e.message); } finally { this.shiftSaving = false; }
    },

    // ---------- pilihan cepat (katalog) ----------
    async loadCatalog(tab) {
      this.catTab = tab;
      this.catLoading = true;
      try {
        const rows = await HM.api('/api/pos/catalog?cat=' + encodeURIComponent(tab));
        if (this.catTab === tab) this.catalog = rows;
      } catch (e) { this.err(e.message); } finally { this.catLoading = false; }
    },
    toggleCatalog() {
      this.catalogOpen = !this.catalogOpen;
      localStorage.setItem('hm.catalogOpen', this.catalogOpen ? '1' : '0');
      this.focusScan();
    },
    get hasSales() { return this.catalog.some((p) => p.sold > 0); },
    inCart(p) { const it = this.cart.find((i) => i.id === p.id); return it ? it.qty : 0; },
    /** Warna monogram stabil per nama barang */
    tileHue(name) { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360; return h; },
    initials(name) { return name.replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join(''); },

    // ---------- pencarian barang ----------
    onQuery() {
      clearTimeout(this._t);
      const q = this.query.trim();
      if (q.length < 2) { this.suggestions = []; this.sIdx = -1; return; }
      this._t = setTimeout(() => this.fetchSuggest(q), 180);
    },
    async fetchSuggest(q) {
      try {
        this.searching = true;
        const rows = await HM.api('/api/products/search?q=' + encodeURIComponent(q));
        if (this.query.trim() === q) { this.suggestions = rows; this.sIdx = rows.length ? 0 : -1; this._sq = q; }
      } catch (e) { this.err(e.message); } finally { this.searching = false; }
    },
    async onEnter() {
      const q = this.query.trim();
      if (!q) { if (this.cart.length) this.$refs.cash?.focus(); return; }
      clearTimeout(this._t);
      // Daftar saran sudah tampil untuk kata kunci ini (atau dipilih dengan panah): pakai item yang disorot
      if (this.suggestions.length && this.sIdx >= 0 && (this._navigated || this._sq === q)) { this.add(this.suggestions[this.sIdx]); return; }
      try {
        const rows = await HM.api('/api/products/search?q=' + encodeURIComponent(q));
        const exact = rows.filter((r) => r.exact);
        if (exact.length === 1) return this.add(exact[0]);
        if (rows.length === 1) return this.add(rows[0]);
        if (!rows.length) { HM.beep(false); this.err(`Barang "${q}" tidak ditemukan.`); this.focusScan(); return; }
        this.suggestions = rows; this.sIdx = 0; this._sq = q;
      } catch (e) { this.err(e.message); }
    },
    moveSuggest(d) {
      if (!this.suggestions.length) return;
      this._navigated = true;
      this.sIdx = (this.sIdx + d + this.suggestions.length) % this.suggestions.length;
      this.$nextTick(() => document.querySelector('.suggest-item.on')?.scrollIntoView({ block: 'nearest' }));
    },
    add(p) {
      const found = this.cart.find((i) => i.id === p.id);
      if (found) {
        found.qty = Math.min(found.qty + 1, 9999);
        this.cart = [found, ...this.cart.filter((i) => i !== found)];
      } else {
        this.cart.unshift({ id: p.id, sku: p.sku, name: p.name, price: p.price, stock: p.stock, unit: p.unit, qty: 1 });
      }
      const item = this.cart[0];
      if (item.qty > item.stock && !cfg.allowNegative) { HM.beep(false); this.err(`Stok ${item.name} tinggal ${item.stock}.`); } else { HM.beep(true); }
      this.lastAdded = p.id + ':' + Date.now();
      this.query = ''; this.suggestions = []; this.sIdx = -1; this._navigated = false;
      this.clampVouchers();
      this.focusScan();
    },
    setQty(item, v) {
      let n = parseInt(String(v).replace(/\D/g, ''), 10);
      if (!Number.isFinite(n) || n < 1) n = 1;
      if (n > 9999) n = 9999;
      item.qty = n;
      this.clampVouchers();
    },
    inc(item, d) { this.setQty(item, item.qty + d); },
    remove(item) { this.cart = this.cart.filter((i) => i !== item); this.clampVouchers(); this.focusScan(); },
    overStock(item) { return !cfg.allowNegative && item.qty > item.stock; },

    // ---------- anggota & voucher ----------
    openMember() {
      this.memberModal = true; this.memberQuery = ''; this.memberResults = []; this.mIdx = 0;
      this.$nextTick(() => this.$refs.memberInput?.focus());
    },
    async searchMember() {
      const q = this.memberQuery.trim();
      if (!q) { this.memberResults = []; return; }
      clearTimeout(this._mt);
      this._mt = setTimeout(async () => {
        try { this.memberResults = await HM.api('/api/members/search?q=' + encodeURIComponent(q)); this.mIdx = 0; } catch (e) { this.err(e.message); }
      }, 160);
    },
    async pickMember(m) {
      if (!m) return;
      try {
        const data = await HM.api(`/api/members/${m.id}/vouchers`);
        this.member = data.member;
        this.vouchers = data.member.is_active ? data.vouchers : [];
        this.voucherCount = 0;
        this.memberModal = false;
        this.clampVouchers();
        this.focusScan();
      } catch (e) { this.err(e.message); }
    },
    clearMember() { this.member = null; this.vouchers = []; this.voucherCount = 0; this.focusScan(); },
    setVouchers(n) {
      n = Math.max(0, Math.min(n, this.vouchers.length));
      if (n > this.maxVouchers) { this.err(`Maksimal ${this.maxVouchers} voucher untuk total belanja ini.`); n = this.maxVouchers; }
      this.voucherCount = n;
    },
    clampVouchers(auto = false) {
      if (this.voucherCount > this.maxVouchers) this.voucherCount = this.maxVouchers;
      if (auto && this.vouchers.length && this.cart.length) this.voucherCount = this.maxVouchers;
    },

    // ---------- pembayaran ----------
    setMethod(m) { this.payMethod = m; this.$nextTick(() => (m === 'TUNAI' ? this.$refs.cash : this.$refs.ref)?.focus()); },
    exactCash() { this.cash = HM.num(this.due); },
    pay() {
      if (!this.shift) { this.shiftModal = true; return; }
      if (!this.canPay) {
        if (this.cart.length && this.payMethod === 'TUNAI' && this.due > 0) { this.err('Uang diterima kurang dari total bayar.'); this.$refs.cash?.focus(); }
        return;
      }
      if (this.forfeited > 0) { this.forfeitModal = true; this.$nextTick(() => this.$refs.forfeitOk?.focus()); return; }
      this.submit(false);
    },
    async submit(confirmForfeit) {
      this.forfeitModal = false;
      this.saving = true;
      try {
        const body = {
          items: this.cart.map((i) => ({ productId: i.id, qty: i.qty })),
          memberId: this.member ? this.member.id : null,
          voucherCount: this.voucherCount,
          payMethod: this.due > 0 ? this.payMethod : 'NONE',
          amountPaid: this.payMethod === 'TUNAI' ? this.cashValue : this.due,
          paymentRef: this.payRef,
          confirmForfeit,
        };
        const r = await HM.api('/api/sales', { method: 'POST', body });
        this.printReceipt(r.id);
        this.success = r;
        this.$nextTick(() => this.$refs.newTrx?.focus());
      } catch (e) {
        const d = e.data || {};
        if (d.code === 'FORFEIT_CONFIRM') { this.forfeitModal = true; return; }
        if (d.code === 'SHIFT_REQUIRED') { this.shift = null; this.shiftModal = true; }
        if (d.code === 'VOUCHER_TOO_MANY') this.voucherCount = d.maxVouchers;
        if (d.code === 'VOUCHER_UNAVAILABLE' && this.member) await this.pickMember(this.member);
        HM.beep(false); this.err(e.message);
      } finally { this.saving = false; }
    },
    printReceipt(id, copy = false) {
      let f = document.getElementById('receiptFrame');
      if (!f) { f = document.createElement('iframe'); f.id = 'receiptFrame'; f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'; document.body.appendChild(f); }
      f.src = `/sales/${id}/receipt${copy ? '?copy=1' : ''}`;
    },
    newTransaction() {
      this.cart = []; this.member = null; this.vouchers = []; this.voucherCount = 0;
      this.cash = ''; this.payRef = ''; this.payMethod = 'TUNAI'; this.success = null; this.error = '';
      this.loadCatalog(this.catTab); // stok & urutan terlaris terbaru
      if (this.shift) this.loadShift();
      this.focusScan();
    },
    async clearCart() {
      if (!this.cart.length || this.saving) return;
      const n = this.itemCount;
      const ok = await HM.confirm({
        title: 'Kosongkan keranjang?',
        message: `${this.cart.length} jenis barang (${n} item) senilai ${HM.rp(this.subtotal)} akan dihapus dari keranjang${this.member ? ' dan anggota dilepas' : ''}. Stok tidak berubah karena belum ada transaksi yang tersimpan.`,
        tone: 'danger',
        confirmText: 'Ya, kosongkan',
        cancelText: 'Batal',
      });
      if (!ok) { this.focusScan(); return; }
      this.newTransaction();
      HM.toast('Keranjang dikosongkan.', 'info', 2500);
    },

    // ---------- tunda transaksi ----------
    loadHeld() { try { this.held = JSON.parse(localStorage.getItem(HOLD_KEY) || '[]'); } catch (_) { this.held = []; } },
    saveHeld() { localStorage.setItem(HOLD_KEY, JSON.stringify(this.held)); },
    hold() {
      if (!this.cart.length) return;
      if (this.held.length >= 5) { this.err('Maksimal 5 transaksi tertunda.'); return; }
      this.held.push({ at: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }), cart: this.cart, member: this.member, total: this.subtotal });
      this.saveHeld();
      HM.toast('Transaksi ditunda.', 'info');
      this.newTransaction();
    },
    async resume(i) {
      if (this.cart.length) { this.err('Selesaikan atau tunda transaksi saat ini dahulu.'); return; }
      const h = this.held.splice(i, 1)[0]; this.saveHeld();
      this.holdModal = false;
      // perbarui harga & stok terkini
      const fresh = [];
      for (const it of h.cart) {
        try {
          const rows = await HM.api('/api/products/search?q=' + encodeURIComponent(it.sku));
          const p = rows.find((r) => r.id === it.id);
          if (p) fresh.push({ ...it, price: p.price, stock: p.stock, name: p.name });
          else this.err(`${it.name} sudah tidak tersedia dan dilewati.`);
        } catch (_) { fresh.push(it); }
      }
      this.cart = fresh;
      if (h.member) await this.pickMember(h.member);
      this.focusScan();
    },

    err(msg) { this.error = msg; HM.toast(msg, 'error', 4000); },

    onKey(e) {
      if (HM.confirmOpen()) return; // dialog konfirmasi menangani tombolnya sendiri
      if (this.shiftModal) return;   // isi modal awal dulu
      if (this.success) { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); this.newTransaction(); } return; }
      if (this.forfeitModal) { if (e.key === 'Escape') this.forfeitModal = false; return; }
      if (this.memberModal) { if (e.key === 'Escape') { this.memberModal = false; this.focusScan(); } return; }
      if (this.holdModal) { if (e.key === 'Escape') this.holdModal = false; return; }
      if (e.key === 'F2') { e.preventDefault(); this.focusScan(); }
      else if (e.key === 'F3') { e.preventDefault(); this.toggleCatalog(); }
      else if (e.key === 'F4') { e.preventDefault(); this.openMember(); }
      else if (e.key === 'F8') { e.preventDefault(); this.pay(); }
      else if (e.key === 'F9') { e.preventDefault(); this.hold(); }
      else if (e.key === 'Escape') { this.query = ''; this.suggestions = []; this.focusScan(); }
    },
  };
};
