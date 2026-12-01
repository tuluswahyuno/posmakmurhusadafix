/* Husada Mart — dropdown yang bisa dicari (tanpa library).
   Otomatis berlaku untuk semua <select class="select"> kecuali yang diberi data-native.
   <select> asli tetap ada (disembunyikan) sehingga form & Alpine x-model tetap bekerja. */
(function () {
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const enhanced = new Set();
  let open = null; // instance yang sedang terbuka

  function enhance(sel) {
    if (sel.dataset.hs || sel.hasAttribute('data-native') || sel.multiple) return;
    sel.dataset.hs = '1';

    const wrap = document.createElement('div');
    wrap.className = 'hs';
    if (sel.style.width) wrap.style.width = sel.style.width;
    if (sel.style.width === 'auto') wrap.classList.add('hs-inline');
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.classList.add('hs-native');
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'select hs-btn' + (sel.classList.contains('input-sm') ? ' input-sm' : '');
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    if (sel.id) { btn.id = sel.id + '__hs'; const lbl = document.querySelector(`label[for="${sel.id}"]`); if (lbl) lbl.setAttribute('for', btn.id); }
    const label = document.createElement('span');
    label.className = 'hs-label';
    btn.appendChild(label);
    wrap.appendChild(btn);

    const pop = document.createElement('div');
    pop.className = 'hs-pop';
    pop.hidden = true;
    const search = document.createElement('input');
    search.className = 'input input-sm hs-search';
    search.placeholder = 'Ketik untuk mencari…';
    search.autocomplete = 'off';
    const list = document.createElement('ul');
    list.className = 'hs-list';
    list.setAttribute('role', 'listbox');
    pop.append(search, list);
    wrap.appendChild(pop);

    const inst = { sel, wrap, btn, label, pop, search, list, items: [], active: -1, last: null };

    const options = () => [...sel.options].filter((o) => !o.hidden);
    inst.sync = () => {
      const o = sel.options[sel.selectedIndex];
      const text = o ? o.textContent.trim() : '';
      label.textContent = text || '—';
      label.classList.toggle('hs-placeholder', !!o && o.value === '');
      btn.disabled = sel.disabled;
      inst.last = sel.value;
    };
    const render = () => {
      const q = norm(search.value.trim());
      list.innerHTML = '';
      inst.items = [];
      options().forEach((o) => {
        if (q && !norm(o.textContent).includes(q)) return;
        const li = document.createElement('li');
        li.className = 'hs-opt' + (o.value === sel.value ? ' sel' : '') + (o.disabled ? ' dis' : '');
        li.setAttribute('role', 'option');
        li.textContent = o.textContent.trim() || '—';
        li._o = o;
        li.addEventListener('mousedown', (e) => { e.preventDefault(); if (!o.disabled) choose(o.value); });
        li.addEventListener('mousemove', () => setActive(inst.items.indexOf(li)));
        list.appendChild(li);
        inst.items.push(li);
      });
      if (!inst.items.length) {
        const li = document.createElement('li'); li.className = 'hs-empty'; li.textContent = 'Tidak ditemukan'; list.appendChild(li);
      }
      const cur = inst.items.findIndex((li) => li.classList.contains('sel'));
      setActive(cur >= 0 ? cur : 0);
    };
    const setActive = (i) => {
      inst.items.forEach((li, k) => li.classList.toggle('on', k === i));
      inst.active = i;
      const li = inst.items[i]; if (li) li.scrollIntoView({ block: 'nearest' });
    };
    const choose = (value) => {
      if (sel.value !== value) {
        sel.value = value;
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      inst.sync();
      close(true);
    };
    const show = (initial = '') => {
      if (btn.disabled) return;
      if (open && open !== inst) open.close();
      open = inst;
      inst.close = close;
      pop.hidden = false;
      wrap.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
      const many = options().length > 6;
      search.style.display = many ? '' : 'none';
      search.value = initial;
      render();
      // buka ke atas jika ruang di bawah sempit
      const r = btn.getBoundingClientRect();
      wrap.classList.toggle('up', window.innerHeight - r.bottom < 280 && r.top > 280);
      if (many) search.focus(); else list.focus();
    };
    function close(focusBtn) {
      pop.hidden = true;
      wrap.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
      if (open === inst) open = null;
      if (focusBtn) btn.focus();
    }

    btn.addEventListener('click', () => (pop.hidden ? show() : close(true)));
    btn.addEventListener('keydown', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(); }
      else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); show(e.key); }
    });
    const nav = (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(inst.active + 1, inst.items.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(inst.active - 1, 0)); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        const li = inst.items[inst.active];
        if (li && !li._o.disabled) choose(li._o.value);
      } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === 'Tab') close(false);
    };
    search.addEventListener('keydown', nav);
    search.addEventListener('input', render);
    list.tabIndex = -1;
    list.addEventListener('keydown', nav);

    sel.addEventListener('change', inst.sync);
    new MutationObserver(inst.sync).observe(sel, { childList: true, subtree: true, attributes: true, characterData: true });
    inst.sync();
    enhanced.add(inst);
  }

  function scan(root) {
    (root.querySelectorAll ? root.querySelectorAll('select.select') : []).forEach(enhance);
    if (root.matches && root.matches('select.select')) enhance(root);
  }

  document.addEventListener('mousedown', (e) => { if (open && !open.wrap.contains(e.target)) open.close(false); });
  window.addEventListener('resize', () => open && open.close(false));

  // Sinkron saat nilai diubah lewat script (mis. Alpine x-model) tanpa event
  setInterval(() => {
    enhanced.forEach((inst) => {
      if (!inst.sel.isConnected) { enhanced.delete(inst); return; }
      if (inst.sel.value !== inst.last) inst.sync();
    });
  }, 300);

  const start = () => {
    scan(document);
    new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && scan(n))))
      .observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
