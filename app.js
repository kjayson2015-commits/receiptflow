/* ReceiptFlow — a simple static bookkeeping app.
   No build step, no server: data lives in this browser (localStorage). */
(function () {
  'use strict';

  // ---------- State ----------
  const KEY = 'receiptflow-v1';
  const clone = (o) => JSON.parse(JSON.stringify(o));
  let state = load();
  const fileUrls = {}; // document id -> object URL for files uploaded this session

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      if (saved && saved.transactions) return saved;
    } catch (e) { /* storage unavailable */ }
    return fresh();
  }
  function fresh() {
    const d = clone(window.RF_DATA);
    d.rejected = [];
    return d;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  // ---------- Helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cur = () => state.business.currency || 'KES';
  const money = (n) => `${cur()} ${Math.round(n).toLocaleString('en')}`;
  const signed = (t) => `${t.type === 'income' ? '+' : '−'} ${money(t.amount)}`;
  const fmtDate = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const today = () => new Date().toISOString().slice(0, 10);
  const nextId = (prefix, list) => {
    const nums = list.map((x) => parseInt(String(x.id).split('-')[1], 10)).filter((n) => !isNaN(n));
    return `${prefix}-${(nums.length ? Math.max(...nums) : 1000) + 1}`;
  };
  const income = () => state.transactions.filter((t) => t.type === 'income');
  const expenses = () => state.transactions.filter((t) => t.type === 'expense');
  const sum = (arr) => arr.reduce((s, t) => s + Number(t.amount || 0), 0);
  const needsReview = () => state.transactions.filter((t) => t.status === 'Needs review');
  const findTxn = (id) => state.transactions.find((t) => t.id === id);

  function statusPill(s) {
    const cls = s === 'Verified' ? 'verified' : s === 'Matched' ? 'matched' : 'review';
    return `<span class="status ${cls}">${esc(s)}</span>`;
  }
  function txnCell(t) {
    const initial = t.vendor === 'Notion' ? '<b style="font-family:Georgia,serif;font-size:17px">N</b>' : t.type === 'income' ? '↙' : '↗';
    return `<div class="txn"><span class="txn-ico ${t.type === 'income' ? 'in' : ''}">${initial}</span><span><strong>${esc(t.vendor)}</strong><small>${esc(t.description)}</small></span></div>`;
  }
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { el.hidden = true; }, 2600);
  }
  function openModal(html, onBind) {
    $('#modalBody').innerHTML = html;
    $('#modal').hidden = false;
    if (onBind) onBind($('#modalBody'));
  }
  function closeModal() { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; }
  function pageHead(title, sub, action = '', eyebrow = '') {
    return `<div class="page-head"><div>${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}<h1>${title}</h1><p class="sub">${sub}</p></div>${action}</div>`;
  }
  function download(name, text, type = 'text/csv;charset=utf-8') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function toCSV(rows) {
    return rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  }
  function categoryOptions(selected) {
    return state.categories.map((c) => `<option ${c === selected ? 'selected' : ''}>${esc(c)}</option>`).join('');
  }
  function methodOptions(selected) {
    return ['M-Pesa', 'Bank transfer', 'Visa • 4242', 'Cash'].map((m) => `<option ${m === selected ? 'selected' : ''}>${esc(m)}</option>`).join('');
  }

  // ---------- Navigation ----------
  const NAV = [
    { path: '/', title: 'Overview', ico: '▦' },
    { path: '/transactions', title: 'Transactions', ico: '⇄' },
    { path: '/receipts', title: 'Receipts & Invoices', ico: '▤', badge: () => needsReview().length },
    { path: '/imports', title: 'M-Pesa & Bank Imports', ico: '⇣' },
    { path: '/categories', title: 'Expense Categories', ico: '◈' },
    { path: '/matching', title: 'Transaction Matching', ico: '⟷' },
    { path: '/reports', title: 'Financial Reports', ico: '▥' },
    { path: '/documents', title: 'Documents', ico: '▢' },
    { path: '/team', title: 'Team & Accountants', ico: '◎' },
    { path: '/settings', title: 'Settings', ico: '⚙' }
  ];

  function renderNav(current) {
    $('#nav').innerHTML = NAV.map((n) => {
      const b = n.badge ? n.badge() : 0;
      return `<a href="#${n.path}" class="${n.path === current ? 'active' : ''}"><span class="ico">${n.ico}</span>${esc(n.title)}${b ? `<span class="badge">${b}</span>` : ''}</a>`;
    }).join('');
    $('#bizName').textContent = state.business.name;
    $('#bizInitial').textContent = (state.business.name || 'R').trim().charAt(0).toUpperCase();
  }

  // ---------- Pages ----------
  const ui = { q: '', filter: 'All transactions', docFilter: 'All', upload: null };

  const pages = {
    '/': overview,
    '/transactions': transactions,
    '/receipts': receipts,
    '/imports': imports,
    '/categories': categories,
    '/matching': matching,
    '/reports': reports,
    '/documents': documents,
    '/team': team,
    '/settings': settings,
    '/billing': billing
  };

  function overview() {
    const inc = sum(income()), exp = sum(expenses()), rev = needsReview().length;
    const hour = new Date().getHours();
    const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const max = Math.max(...state.activity.map((a) => Math.max(a[1], a[2])), 1);
    const bars = state.activity.map((a) => `<div class="bar-group" title="${esc(a[0])}: in ${money(a[1])}, out ${money(a[2])}"><span class="bar in" style="height:${(a[1] / max) * 100}%"></span><span class="bar out" style="height:${(a[2] / max) * 100}%"></span></div>`).join('');
    const labels = state.activity.map((a) => `<span>${esc(a[0])}</span>`).join('');
    const breakdown = categoryTotals().slice(0, 4);
    const other = exp - sum(breakdown.map((b) => ({ amount: b.total })));
    if (other > 0) breakdown.push({ name: 'Other expenses', total: other });
    const colors = ['#1f2b24', '#d97a4f', '#9aa98f', '#e6c3a8', '#dcd6c8'];
    let acc = 0;
    const stops = breakdown.map((b, i) => { const from = acc; acc += (b.total / (exp || 1)) * 100; return `${colors[i]} ${from}% ${acc}%`; }).join(', ');
    const recent = state.transactions.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);

    return `
      <div class="page-head hero"><div><h1>A little clarity. A lot of possibility.</h1><p class="sub">${greet}, ${esc(state.business.owner)}. Here’s how your business is doing.</p></div>
        <a class="btn primary" href="#/receipts">＋ Upload receipt</a></div>
      <div class="grid stats">
        ${stat('Total expenses', '▭', exp, '<b>↗ 11.5%</b> vs. last month')}
        ${stat('Total income', '↗', inc, '<b class="up">↗ 22.1%</b> vs. last month')}
        <div class="card stat"><div class="label">Transactions recorded <span class="ico">⇄</span></div><div class="value">${state.transactions.length}</div><div class="trend">All records in this workspace</div></div>
        <a class="card stat" href="#/receipts"><div class="label">Receipts awaiting review <span class="ico">▤</span></div><div class="value">${rev}</div><div class="trend">${rev ? '<b>●</b> Ready for your attention' : 'All caught up'}</div></a>
      </div>
      ${rev ? `<div class="notice mt"><span class="spark">✦</span><div><strong>Your books are almost up to date.</strong><p>${rev} record${rev > 1 ? 's' : ''} need a quick review. A few minutes now, peace of mind later.</p></div><a class="btn" href="#/receipts">Review receipts ↗</a></div>` : ''}
      <div class="grid main-side mt">
        <div class="card">
          <div class="card-head"><div><h2>Financial activity</h2><p>A clear picture of money in and money out.</p></div></div>
          <div class="legend"><div><span><i class="sw" style="background:#1f2b24"></i>Income</span><strong>${money(inc)}</strong></div><div><span><i class="sw" style="background:#d97a4f"></i>Expenses</span><strong>${money(exp)}</strong></div></div>
          <div class="bars">${bars}</div><div class="bar-labels">${labels}</div>
          <div class="chart-foot">Illustrative activity · December 2026</div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>Expense breakdown</h2><p>Where your money goes.</p></div><a class="link" href="#/categories">↗</a></div>
          <div class="donut" style="background:conic-gradient(${stops || '#dcd6c8 0 100%'})"><div class="donut-inner"><div><small>Total expenses</small><strong>${Math.round(exp).toLocaleString('en')}</strong><small>${cur()} this month</small></div></div></div>
          <ul class="legend-list">${breakdown.map((b, i) => `<li><span><i class="sw" style="background:${colors[i]}"></i>${esc(b.name)}</span><b>${Math.round((b.total / (exp || 1)) * 100)}%</b></li>`).join('')}</ul>
        </div>
      </div>
      <div class="card mt">
        <div class="card-head"><div><h2>Recent transactions <span class="count">${state.transactions.length}</span></h2><p>A little clarity on your latest activity.</p></div><a class="link" href="#/transactions">View all transactions ↗</a></div>
        ${txnTable(recent)}
      </div>
      <div class="grid two mt">
        <a class="card shortcut" href="#/imports"><span class="txn-ico">⇣</span><div><strong>Bring your statements together</strong><p>Import M-Pesa and bank records in one place.</p></div><span class="arrow">↗</span></a>
        <a class="card shortcut" href="#/reports"><span class="txn-ico">✓</span><div><strong>Your numbers, beautifully organized</strong><p>Turn financial records into shareable reports.</p></div><span class="arrow">↗</span></a>
      </div>`;
  }
  function stat(label, ico, amount, trend) {
    return `<div class="card stat"><div class="label">${label} <span class="ico">${ico}</span></div><div class="value"><small>${cur()}</small>${Math.round(amount).toLocaleString('en')}</div><div class="trend">${trend}</div></div>`;
  }

  function txnTable(rows) {
    if (!rows.length) return '<div class="empty">No transactions match. Try another search or filter.</div>';
    return `<div class="table-wrap"><table><thead><tr><th>Transaction</th><th>Date</th><th>Category</th><th>Payment method</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>
      ${rows.map((t) => `<tr data-txn="${esc(t.id)}"><td>${txnCell(t)}</td><td>${fmtDate(t.date)}</td><td><span class="tag">${esc(t.category)}</span></td><td><span class="method">${esc(t.method)}</span></td><td class="num ${t.type === 'income' ? 'amt-in' : ''}">${signed(t)}</td><td>${statusPill(t.status)}</td></tr>`).join('')}
    </tbody></table></div>`;
  }

  function filteredTxns() {
    const q = ui.q.trim().toLowerCase();
    return state.transactions.slice().sort((a, b) => b.date.localeCompare(a.date)).filter((t) => {
      const f = ui.filter;
      const okFilter = f === 'All transactions' || (f === 'Income' && t.type === 'income') || (f === 'Expenses' && t.type === 'expense') || t.status === f;
      const okQ = !q || [t.vendor, t.description, t.category, t.method, t.reference].join(' ').toLowerCase().includes(q);
      return okFilter && okQ;
    });
  }

  function transactions() {
    const rows = filteredTxns();
    return `${pageHead('Transactions', 'Every payment, every purchase. All in one place.', '<button class="btn primary" data-action="add-txn">＋ Add transaction</button>', 'Your financial records')}
      <div class="demo-note">You’re viewing sample transactions. Changes are saved in this browser only.</div>
      <div class="card">
        <div class="card-head"><div><h2>All transactions <span class="count">${state.transactions.length}</span></h2></div><button class="btn" data-action="export-txns">⇩ Export CSV</button></div>
        <div class="toolbar">
          <div class="search"><input id="q" placeholder="Search transactions…" value="${esc(ui.q)}"></div>
          <select id="filter">${['All transactions', 'Income', 'Expenses', 'Needs review', 'Matched', 'Verified'].map((f) => `<option ${f === ui.filter ? 'selected' : ''}>${f}</option>`).join('')}</select>
        </div>
        <div id="txnTable">${txnTable(rows)}</div>
        <div class="table-foot"><span id="txnCount">Showing ${rows.length} of ${state.transactions.length} transactions</span><span>Click a row to edit it</span></div>
      </div>`;
  }

  function txnForm(t) {
    const isNew = !t;
    t = t || { vendor: '', date: today(), amount: '', category: state.categories[0], method: 'M-Pesa', type: 'expense', description: '', reference: '', status: 'Needs review' };
    return `<h2>${isNew ? 'Add transaction' : esc(t.vendor)}</h2><p class="sub">${isNew ? 'Record a payment or income by hand.' : 'Review and edit this record.'}</p>
      <form id="txnForm" class="form-grid">
        <label class="field">Vendor or client<input name="vendor" required value="${esc(t.vendor)}"></label>
        <label class="field">Date<input type="date" name="date" required value="${esc(t.date)}"></label>
        <label class="field">Amount (${cur()})<input type="number" min="0" step="1" name="amount" required value="${esc(t.amount)}"></label>
        <label class="field">Type<select name="type"><option value="expense" ${t.type === 'expense' ? 'selected' : ''}>Expense</option><option value="income" ${t.type === 'income' ? 'selected' : ''}>Income</option></select></label>
        <label class="field">Category<select name="category">${categoryOptions(t.category)}</select></label>
        <label class="field">Payment method<select name="method">${methodOptions(t.method)}</select></label>
        <label class="field full">Description<input name="description" value="${esc(t.description)}"></label>
        <label class="field">Reference<input name="reference" value="${esc(t.reference)}"></label>
        <label class="field">Status<select name="status">${['Needs review', 'Verified', 'Matched'].map((s) => `<option ${s === t.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <div class="actions full">${isNew ? '' : `<button type="button" class="btn danger" data-del="${esc(t.id)}">Delete</button>`}<button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${isNew ? 'Add transaction' : 'Save changes'}</button></div>
      </form>`;
  }
  function openTxn(id) {
    const t = id ? findTxn(id) : null;
    openModal(txnForm(t), (root) => {
      $('#txnForm', root).addEventListener('submit', (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        f.amount = Number(f.amount);
        if (t) Object.assign(t, f);
        else state.transactions.push({ id: nextId('RF', state.transactions), ...f });
        save(); closeModal(); route(); toast(t ? 'Changes saved' : 'Transaction added');
      });
      const del = $('[data-del]', root);
      if (del) del.addEventListener('click', () => {
        state.transactions = state.transactions.filter((x) => x.id !== t.id);
        state.documents.forEach((d) => { if (d.txn === t.id) d.txn = null; });
        save(); closeModal(); route(); toast('Transaction deleted');
      });
    });
  }

  function receipts() {
    const waiting = needsReview().sort((a, b) => b.date.localeCompare(a.date));
    const u = ui.upload;
    return `${pageHead('Receipts & Invoices', 'Upload a receipt, check the details, and it becomes a transaction.', '', 'Capture')}
      <div class="grid two">
        <div class="card card-pad">
          <h2 style="font-size:16px;margin-bottom:14px">1. Upload a document</h2>
          <label class="dropzone" id="drop"><input type="file" id="file" accept="image/*,application/pdf"><div class="big">⇪</div><strong>Drop a receipt here or click to choose</strong><p>Photos (JPG, PNG) or PDF. Files stay in your browser.</p></label>
          <div class="preview mt" id="preview">${u ? previewHtml(u) : 'Your document preview will appear here'}</div>
        </div>
        <div class="card card-pad">
          <h2 style="font-size:16px;margin-bottom:4px">2. Check the details</h2>
          <p class="hint" style="margin:0 0 14px">Type what the receipt says. Automatic reading of receipts comes later.</p>
          <form id="receiptForm" class="form-grid">
            <label class="field">Vendor<input name="vendor" required placeholder="e.g. Shell"></label>
            <label class="field">Date<input type="date" name="date" required value="${today()}"></label>
            <label class="field">Amount (${cur()})<input type="number" name="amount" min="0" required></label>
            <label class="field">Document type<select name="kind"><option>Receipt</option><option>Invoice</option></select></label>
            <label class="field">Category<select name="category">${categoryOptions('Other')}</select></label>
            <label class="field">Paid with<select name="method">${methodOptions('M-Pesa')}</select></label>
            <label class="field full">Description<input name="description" placeholder="What was it for?"></label>
            <div class="actions full"><button type="submit" class="btn" name="mode" value="review">Save for review</button><button type="submit" class="btn primary" name="mode" value="confirm">✓ Confirm details</button></div>
          </form>
        </div>
      </div>
      <div class="card mt-lg">
        <div class="card-head"><div><h2>Ready for review <span class="count">${waiting.length}</span></h2><p>Records waiting for a second look.</p></div></div>
        ${waiting.length ? waiting.map((t) => `<div class="list-row"><span class="txn-ico">▤</span><div class="grow"><strong>${esc(t.vendor)}</strong><small>${fmtDate(t.date)} · ${esc(t.category)} · ${money(t.amount)}</small></div>${statusPill(t.status)}<button class="btn small" data-open="${esc(t.id)}">Open</button><button class="btn small primary" data-verify="${esc(t.id)}">✓ Mark verified</button></div>`).join('') : '<div class="empty">Nothing to review. Your books are up to date.</div>'}
      </div>`;
  }
  function previewHtml(u) {
    if (u.type.startsWith('image/')) return `<img src="${u.url}" alt="${esc(u.name)}">`;
    return `<div><div style="font-size:40px">▢</div><strong>${esc(u.name)}</strong><br>${(u.size / 1024).toFixed(0)} KB · PDF preview not shown</div>`;
  }

  function imports() {
    const p = ui.importRows;
    return `${pageHead('M-Pesa & Bank Imports', 'Bring your statements together. Upload a CSV and turn each line into a transaction.', '<button class="btn" data-action="sample-csv">⇩ Download sample CSV</button>', 'Imports')}
      <div class="grid two">
        <div class="card card-pad">
          <label class="field" style="margin-bottom:14px">Statement source<select id="source"><option>M-Pesa statement</option><option>Bank statement</option></select></label>
          <label class="dropzone"><input type="file" id="csv" accept=".csv,text/csv"><div class="big">⇣</div><strong>Choose a CSV statement</strong><p>Columns: date, description, amount. Negative amounts are money out.</p></label>
        </div>
        <div class="card card-pad">
          <h2 style="font-size:16px">How it works</h2>
          <ol style="color:var(--muted);padding-left:18px;line-height:1.9;margin:10px 0 0">
            <li>Export your statement as CSV (or use the sample).</li>
            <li>Upload it here and check the preview.</li>
            <li>Import. Each line arrives as “Needs review”.</li>
            <li>Match receipts to the new transactions.</li>
          </ol>
        </div>
      </div>
      ${p ? `<div class="card mt-lg"><div class="card-head"><div><h2>Preview <span class="count">${p.rows.length} rows</span></h2><p>${esc(p.file)} · nothing is saved until you import.</p></div><div style="display:flex;gap:8px"><button class="btn" data-action="cancel-import">Cancel</button><button class="btn primary" data-action="do-import">Import ${p.rows.length} transactions</button></div></div>
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Description</th><th class="num">Amount</th></tr></thead><tbody>${p.rows.map((r) => `<tr class="static"><td>${esc(r.date)}</td><td>${esc(r.description)}</td><td class="num ${r.amount > 0 ? 'amt-in' : ''}">${r.amount > 0 ? '+' : '−'} ${money(Math.abs(r.amount))}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
      <div class="card mt-lg"><div class="card-head"><div><h2>Import history</h2><p>Statements already brought in.</p></div></div>
        ${state.imports.map((i) => `<div class="list-row"><span class="txn-ico">⇣</span><div class="grow"><strong>${esc(i.file)}</strong><small>${esc(i.source)} · imported ${fmtDate(i.date)}</small></div><span class="tag">${i.rows} rows</span></div>`).join('')}
      </div>`;
  }
  function parseCSV(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const split = (l) => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"').trim()).filter((c, i, a) => i < a.length - 1 || c !== '');
    let start = 0;
    if (lines.length && /date/i.test(lines[0])) start = 1;
    const rows = [];
    for (let i = start; i < lines.length; i++) {
      const c = split(lines[i]);
      if (c.length < 3) continue;
      const amount = Number(String(c[2]).replace(/[^0-9.\-]/g, ''));
      const d = new Date(c[0]);
      if (isNaN(amount) || isNaN(d)) continue;
      rows.push({ date: d.toISOString().slice(0, 10), description: c[1], amount });
    }
    return rows;
  }

  function categoryTotals() {
    const exp = expenses();
    return state.categories.map((name) => {
      const list = exp.filter((t) => t.category === name);
      return { name, total: sum(list), count: list.length };
    }).sort((a, b) => b.total - a.total);
  }
  function categories() {
    const totals = categoryTotals(), exp = sum(expenses()) || 1;
    return `${pageHead('Expense Categories', 'Group spending so you can see where your money goes.', '', 'Organize')}
      <div class="grid main-side">
        <div class="card">
          <div class="card-head"><div><h2>Categories <span class="count">${totals.length}</span></h2><p>Spending this month, by category.</p></div></div>
          ${totals.map((c) => `<div class="list-row"><div class="grow"><strong>${esc(c.name)}</strong><small>${c.count} transaction${c.count === 1 ? '' : 's'} · ${money(c.total)}</small><div class="meter"><span style="width:${(c.total / exp) * 100}%"></span></div></div><span class="tag">${Math.round((c.total / exp) * 100)}%</span>${c.count ? '' : `<button class="btn small ghost danger" data-remove-cat="${esc(c.name)}">Remove</button>`}</div>`).join('')}
        </div>
        <div class="card card-pad" style="align-self:start">
          <h2 style="font-size:16px">Add a category</h2><p class="hint" style="margin:4px 0 14px">For example “Packaging” or “Software”.</p>
          <form id="catForm"><input name="name" required placeholder="Category name"><div class="actions"><button class="btn primary">＋ Add category</button></div></form>
        </div>
      </div>`;
  }

  function candidates() {
    const out = [];
    state.documents.filter((d) => !d.txn).forEach((d) => {
      const t = state.transactions.find((t) => t.status !== 'Matched' && Number(t.amount) === Number(d.amount) && !state.rejected.includes(d.id + '|' + t.id));
      if (t) {
        const sameVendor = t.vendor.toLowerCase() === String(d.vendor).toLowerCase();
        const days = Math.abs((new Date(t.date) - new Date(d.date)) / 86400000);
        out.push({ d, t, score: sameVendor && days <= 2 ? 98 : sameVendor ? 90 : 72 });
      }
    });
    return out;
  }
  function matching() {
    const c = candidates();
    const matched = state.documents.filter((d) => d.txn);
    const unmatchedDocs = state.documents.filter((d) => !d.txn && !c.some((x) => x.d.id === d.id));
    return `${pageHead('Transaction Matching', 'Link each receipt or invoice to the payment it belongs to.', '', 'Reconcile')}
      <div class="card">
        <div class="card-head"><div><h2>Suggested matches <span class="count">${c.length}</span></h2><p>Matched on amount, vendor and date. Confirm or reject each one.</p></div></div>
        ${c.length ? c.map((m) => `<div class="match">
          <div class="side"><small>Document · ${esc(m.d.kind)}</small><strong>${esc(m.d.name)}</strong><small>${fmtDate(m.d.date)} · ${money(m.d.amount)}</small></div>
          <div class="link-ico">⟷</div>
          <div class="side"><small>Transaction · ${esc(m.t.method)}</small><strong>${esc(m.t.vendor)}</strong><small>${fmtDate(m.t.date)} · ${money(m.t.amount)}</small></div>
          <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end"><span class="confidence">${m.score}% match</span><div style="display:flex;gap:6px"><button class="btn small" data-reject="${esc(m.d.id)}|${esc(m.t.id)}">Reject</button><button class="btn small primary" data-confirm="${esc(m.d.id)}|${esc(m.t.id)}">✓ Confirm</button></div></div>
        </div>`).join('') : '<div class="empty">No suggestions right now. Upload receipts or import a statement to find more.</div>'}
      </div>
      ${unmatchedDocs.length ? `<div class="card mt-lg"><div class="card-head"><div><h2>Documents without a match <span class="count">${unmatchedDocs.length}</span></h2><p>No transaction with the same amount yet.</p></div></div>${unmatchedDocs.map((d) => `<div class="list-row"><span class="txn-ico">▢</span><div class="grow"><strong>${esc(d.name)}</strong><small>${fmtDate(d.date)} · ${money(d.amount)}</small></div><button class="btn small" data-make-txn="${esc(d.id)}">Create transaction</button></div>`).join('')}</div>` : ''}
      <div class="card mt-lg"><div class="card-head"><div><h2>Matched <span class="count">${matched.length}</span></h2><p>Documents already linked to a transaction.</p></div></div>
        ${matched.map((d) => { const t = findTxn(d.txn); return `<div class="list-row"><span class="txn-ico in">✓</span><div class="grow"><strong>${esc(d.name)}</strong><small>Linked to ${t ? esc(t.vendor) + ' · ' + money(t.amount) : 'a deleted transaction'}</small></div><button class="btn small ghost" data-unmatch="${esc(d.id)}">Unlink</button></div>`; }).join('') || '<div class="empty">Nothing matched yet.</div>'}
      </div>`;
  }

  function reports() {
    const inc = sum(income()), exp = sum(expenses()), net = inc - exp;
    const byClient = {};
    income().forEach((t) => { byClient[t.vendor] = (byClient[t.vendor] || 0) + Number(t.amount); });
    const byMethod = {};
    state.transactions.forEach((t) => { byMethod[t.method] = (byMethod[t.method] || 0) + Number(t.amount); });
    const rowsOf = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr class="static"><td>${esc(k)}</td><td class="num">${money(v)}</td></tr>`).join('');
    return `${pageHead('Financial Reports', `Profit and loss for ${esc(state.business.name)} · December 2026`, '<div class="no-print" style="display:flex;gap:8px"><button class="btn" data-action="export-report">⇩ Export CSV</button><button class="btn primary" data-action="print">⎙ Print / save PDF</button></div>', 'Reports')}
      <div class="grid stats">
        <div class="card kpi"><span>Income</span><strong class="amt-in">${money(inc)}</strong></div>
        <div class="card kpi"><span>Expenses</span><strong>${money(exp)}</strong></div>
        <div class="card kpi"><span>Net profit</span><strong style="color:${net >= 0 ? 'var(--success)' : 'var(--terracotta)'}">${money(net)}</strong></div>
        <div class="card kpi"><span>Profit margin</span><strong>${inc ? Math.round((net / inc) * 100) : 0}%</strong></div>
      </div>
      <div class="grid three mt">
        <div class="card"><div class="card-head"><h2>Expenses by category</h2></div><table><tbody>${categoryTotals().filter((c) => c.total).map((c) => `<tr class="static"><td>${esc(c.name)}</td><td class="num">${money(c.total)}</td></tr>`).join('')}</tbody></table></div>
        <div class="card"><div class="card-head"><h2>Income by client</h2></div><table><tbody>${rowsOf(byClient)}</tbody></table></div>
        <div class="card"><div class="card-head"><h2>By payment method</h2></div><table><tbody>${rowsOf(byMethod)}</tbody></table></div>
      </div>
      <p class="hint mt">Figures come from the transactions in this workspace. Unreviewed records are included; ${needsReview().length} still need review.</p>`;
  }

  function documents() {
    const f = ui.docFilter;
    const list = state.documents.slice().sort((a, b) => b.date.localeCompare(a.date)).filter((d) => f === 'All' || (f === 'Receipts' && d.kind === 'Receipt') || (f === 'Invoices' && d.kind === 'Invoice') || (f === 'Unmatched' && !d.txn));
    return `${pageHead('Your document library', 'The original records behind every number.', '<a class="btn primary" href="#/receipts">⇪ Upload document</a>', 'Documents')}
      <div class="filters">${['All', 'Receipts', 'Invoices', 'Unmatched'].map((x) => `<button class="chip ${x === f ? 'on' : ''}" data-docfilter="${x}">${x}</button>`).join('')}</div>
      <div class="library">${list.map((d) => `<div class="card doc-card" data-doc="${esc(d.id)}"><div class="thumb"><span class="kind">${esc(d.kind.toUpperCase())}</span>${fileUrls[d.id] && fileUrls[d.id].image ? `<img src="${fileUrls[d.id].url}" alt="">` : '▤'}</div><div class="info"><strong>${esc(d.name)}</strong><p>${fmtDate(d.date)} · ${money(d.amount)}</p>${d.txn ? statusPill('Matched') : '<span class="status review">Unmatched</span>'}</div></div>`).join('') || '<div class="empty">No documents here yet.</div>'}</div>`;
  }
  function openDoc(id) {
    const d = state.documents.find((x) => x.id === id);
    if (!d) return;
    const t = d.txn ? findTxn(d.txn) : null;
    const f = fileUrls[d.id];
    openModal(`<h2>${esc(d.name)}</h2><p class="sub">${esc(d.kind)} · ${fmtDate(d.date)} · ${money(d.amount)}</p>
      <div class="preview">${f ? (f.image ? `<img src="${f.url}" alt="">` : `<div>▢<br>${esc(f.name)}</div>`) : '<div>Sample document<br>No original file attached</div>'}</div>
      <p class="hint">${t ? `Linked to <strong>${esc(t.vendor)}</strong> · ${signed(t)} on ${fmtDate(t.date)}` : 'Not linked to a transaction yet.'}</p>
      <div class="actions">${f ? `<a class="btn" href="${f.url}" download="${esc(f.name)}">⇩ Download original</a>` : ''}${t ? `<button class="btn" data-open-from-doc="${esc(t.id)}">Open transaction</button>` : '<a class="btn" href="#/matching" data-close>Find a match</a>'}<button class="btn danger" data-del-doc="${esc(d.id)}">Delete</button></div>`, (root) => {
      const o = $('[data-open-from-doc]', root); if (o) o.addEventListener('click', () => { closeModal(); openTxn(o.dataset.openFromDoc); });
      $('[data-del-doc]', root).addEventListener('click', () => { state.documents = state.documents.filter((x) => x.id !== d.id); save(); closeModal(); route(); toast('Document deleted'); });
    });
  }

  function team() {
    return `${pageHead('Team & Accountants', 'Invite the people who help keep your books in order.', '', 'People')}
      <div class="grid main-side">
        <div class="card">
          <div class="card-head"><div><h2>Members <span class="count">${state.team.length}</span></h2><p>Who can see this workspace.</p></div></div>
          ${state.team.map((m, i) => `<div class="list-row"><span class="avatar" style="width:34px;height:34px">${esc(m.name.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase())}</span><div class="grow"><strong>${esc(m.name)}</strong><small>${esc(m.email)}</small></div><span class="tag">${esc(m.role)}</span>${m.status === 'Invited' ? '<span class="status review">Invited</span>' : '<span class="status verified">Active</span>'}${m.role === 'Owner' ? '' : `<button class="btn small ghost danger" data-remove-member="${i}">Remove</button>`}</div>`).join('')}
        </div>
        <div class="card card-pad" style="align-self:start">
          <h2 style="font-size:16px">Invite someone</h2><p class="hint" style="margin:4px 0 14px">This preview adds them to the list. No email is sent yet.</p>
          <form id="inviteForm" style="display:grid;gap:12px">
            <label class="field">Name<input name="name" required></label>
            <label class="field">Email<input type="email" name="email" required></label>
            <label class="field">Role<select name="role" style="width:100%"><option>Accountant</option><option>Staff (upload only)</option><option>Admin</option></select></label>
            <div class="actions" style="margin-top:4px"><button class="btn primary">Send invite</button></div>
          </form>
        </div>
      </div>`;
  }

  function settings() {
    const b = state.business;
    return `${pageHead('Settings', 'Your business details and workspace preferences.', '', 'Workspace')}
      <div class="grid main-side">
        <div class="card card-pad">
          <h2 style="font-size:16px;margin-bottom:14px">Business profile</h2>
          <form id="settingsForm" class="form-grid">
            <label class="field">Business name<input name="name" required value="${esc(b.name)}"></label>
            <label class="field">Your first name<input name="owner" required value="${esc(b.owner)}"></label>
            <label class="field">Currency label<select name="currency" style="width:100%">${['KES', 'USD', 'UGX', 'TZS', 'EUR', 'GBP'].map((c) => `<option ${c === b.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
            <label class="field">Financial year starts<select name="fiscalStart" style="width:100%">${['January', 'April', 'July', 'October'].map((m) => `<option ${m === b.fiscalStart ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
            <p class="hint full" style="margin:0">Changing the currency only changes the label. Amounts are not converted.</p>
            <div class="actions full"><button class="btn primary">Save settings</button></div>
          </form>
        </div>
        <div class="card card-pad" style="align-self:start">
          <h2 style="font-size:16px">Your data</h2>
          <p class="hint" style="margin:6px 0 14px">Everything is stored in this browser. Export a copy, or start over with the sample data.</p>
          <div style="display:grid;gap:8px"><button class="btn" data-action="export-txns">⇩ Export transactions (CSV)</button><button class="btn" data-action="export-json">⇩ Export everything (JSON)</button><button class="btn danger" data-action="reset">↺ Reset to sample data</button></div>
        </div>
      </div>`;
  }

  function billing() {
    const plans = [
      { name: 'Free', price: '0', note: 'For trying ReceiptFlow', items: ['1 workspace', '50 receipts a month', 'CSV imports', 'Basic reports'], current: true },
      { name: 'Pro', price: '1,500', note: 'For growing businesses', items: ['Unlimited receipts', 'Automatic receipt reading', 'Invite your accountant', 'Monthly report emails'] },
      { name: 'Business', price: '4,500', note: 'For teams', items: ['Everything in Pro', 'Up to 10 members', 'Several workspaces', 'Priority support'] }
    ];
    return `${pageHead('Plans & billing', 'A preview of pricing. Payments are not switched on yet.', '', 'Billing')}
      <div class="grid three">${plans.map((p) => `<div class="card plan ${p.current ? 'current' : ''}"><div><strong style="font-size:16px">${p.name}</strong><p class="hint" style="margin-top:2px">${p.note}</p></div><div class="price"><small>KES</small> ${p.price}<small> / month</small></div><ul>${p.items.map((i) => `<li>${i}</li>`).join('')}</ul><button class="btn ${p.current ? '' : 'primary'}" ${p.current ? 'disabled' : 'data-action="upgrade"'}>${p.current ? 'Current plan' : 'Choose ' + p.name}</button></div>`).join('')}</div>`;
  }

  function notFound() {
    return `<div class="not-found"><h1>404</h1><h2>Page not found</h2><p>The page you’re looking for doesn’t exist or has been moved.</p><a class="btn primary" href="#/">Back to overview</a></div>`;
  }

  // ---------- Router ----------
  function currentPath() {
    const h = location.hash.replace(/^#/, '') || '/';
    return h.split('?')[0];
  }
  function route() {
    const path = currentPath();
    const page = pages[path];
    const navItem = NAV.find((n) => n.path === path);
    $('#view').innerHTML = page ? page() : notFound();
    $('#crumb').textContent = navItem ? navItem.title : path === '/billing' ? 'Billing' : 'Not found';
    document.title = `${navItem ? navItem.title : path === '/billing' ? 'Billing' : 'Not found'} · ReceiptFlow`;
    renderNav(path);
    bindPage(path);
    document.body.classList.remove('nav-open');
  }

  // ---------- Page events ----------
  function bindPage(path) {
    const view = $('#view');

    if (path === '/transactions') {
      const refresh = () => {
        const rows = filteredTxns();
        $('#txnTable').innerHTML = txnTable(rows);
        $('#txnCount').textContent = `Showing ${rows.length} of ${state.transactions.length} transactions`;
      };
      $('#q').addEventListener('input', (e) => { ui.q = e.target.value; refresh(); });
      $('#filter').addEventListener('change', (e) => { ui.filter = e.target.value; refresh(); });
    }

    if (path === '/receipts') {
      const input = $('#file'), drop = $('#drop');
      const take = (file) => {
        if (!file) return;
        if (ui.upload) URL.revokeObjectURL(ui.upload.url);
        ui.upload = { name: file.name, type: file.type || '', size: file.size, url: URL.createObjectURL(file) };
        $('#preview').innerHTML = previewHtml(ui.upload);
        const v = $('#receiptForm [name=vendor]');
        if (!v.value) v.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      };
      input.addEventListener('change', () => take(input.files[0]));
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
      drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('drag'); take(e.dataTransfer.files[0]); });
      $('#receiptForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const mode = e.submitter && e.submitter.value;
        const f = Object.fromEntries(new FormData(e.target));
        const txn = { id: nextId('RF', state.transactions), date: f.date, vendor: f.vendor, description: f.description || `${f.kind} upload`, category: f.category, method: f.method, amount: Number(f.amount), type: 'expense', status: mode === 'confirm' ? 'Verified' : 'Needs review', reference: '' };
        const doc = { id: nextId('DOC', state.documents), name: `${f.vendor} ${f.kind.toLowerCase()}`, kind: f.kind, date: f.date, vendor: f.vendor, amount: Number(f.amount), txn: mode === 'confirm' ? txn.id : null };
        state.transactions.push(txn);
        state.documents.push(doc);
        if (ui.upload) { fileUrls[doc.id] = { url: ui.upload.url, name: ui.upload.name, image: ui.upload.type.startsWith('image/') }; ui.upload = null; }
        save(); route();
        toast(mode === 'confirm' ? 'Receipt confirmed and added to transactions' : 'Saved for review');
      });
    }

    if (path === '/imports') {
      $('#csv').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const rows = parseCSV(String(reader.result));
          if (!rows.length) { toast('No rows found. Check the columns: date, description, amount.'); return; }
          ui.importRows = { file: file.name, source: $('#source').value, rows };
          route();
        };
        reader.readAsText(file);
      });
    }

    if (path === '/categories') {
      $('#catForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const name = new FormData(e.target).get('name').trim();
        if (!name) return;
        if (state.categories.some((c) => c.toLowerCase() === name.toLowerCase())) { toast('That category already exists'); return; }
        state.categories.push(name); save(); route(); toast('Category added');
      });
    }

    if (path === '/team') {
      $('#inviteForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        state.team.push({ ...f, status: 'Invited' }); save(); route(); toast(`${f.name} added as invited`);
      });
    }

    if (path === '/settings') {
      $('#settingsForm').addEventListener('submit', (e) => {
        e.preventDefault();
        Object.assign(state.business, Object.fromEntries(new FormData(e.target)));
        save(); route(); toast('Settings saved');
      });
    }

    view.onclick = (e) => {
      const el = e.target.closest('[data-action],[data-txn],[data-open],[data-verify],[data-confirm],[data-reject],[data-unmatch],[data-make-txn],[data-doc],[data-docfilter],[data-remove-cat],[data-remove-member]');
      if (!el) return;
      const d = el.dataset;
      if (d.txn) return openTxn(d.txn);
      if (d.open) return openTxn(d.open);
      if (d.verify) { findTxn(d.verify).status = 'Verified'; save(); route(); return toast('Marked as verified'); }
      if (d.confirm || d.reject) {
        const [docId, txnId] = (d.confirm || d.reject).split('|');
        if (d.confirm) { state.documents.find((x) => x.id === docId).txn = txnId; findTxn(txnId).status = 'Matched'; toast('Matched'); }
        else { state.rejected.push(docId + '|' + txnId); toast('Suggestion rejected'); }
        save(); return route();
      }
      if (d.unmatch) {
        const doc = state.documents.find((x) => x.id === d.unmatch);
        const t = findTxn(doc.txn); if (t && t.status === 'Matched') t.status = 'Needs review';
        doc.txn = null; save(); route(); return toast('Unlinked');
      }
      if (d.makeTxn) {
        const doc = state.documents.find((x) => x.id === d.makeTxn);
        const t = { id: nextId('RF', state.transactions), date: doc.date, vendor: doc.vendor, description: doc.name, category: 'Other', method: 'M-Pesa', amount: doc.amount, type: 'expense', status: 'Matched', reference: doc.id };
        state.transactions.push(t); doc.txn = t.id; save(); route(); return toast('Transaction created and matched');
      }
      if (d.doc) return openDoc(d.doc);
      if (d.docfilter) { ui.docFilter = d.docfilter; return route(); }
      if (d.removeCat) { state.categories = state.categories.filter((c) => c !== d.removeCat); save(); route(); return toast('Category removed'); }
      if (d.removeMember) { state.team.splice(Number(d.removeMember), 1); save(); route(); return toast('Member removed'); }

      switch (d.action) {
        case 'add-txn': return openTxn(null);
        case 'export-txns': {
          const rows = [['ID', 'Date', 'Vendor', 'Description', 'Category', 'Payment method', 'Amount', 'Type', 'Status', 'Reference']]
            .concat(state.transactions.map((t) => [t.id, t.date, t.vendor, t.description, t.category, t.method, t.amount, t.type, t.status, t.reference]));
          return download('receiptflow-transactions.csv', toCSV(rows));
        }
        case 'export-report': {
          const rows = [['Section', 'Item', `Amount (${cur()})`], ['Summary', 'Income', sum(income())], ['Summary', 'Expenses', sum(expenses())], ['Summary', 'Net profit', sum(income()) - sum(expenses())]]
            .concat(categoryTotals().filter((c) => c.total).map((c) => ['Expenses by category', c.name, c.total]));
          return download('receiptflow-report.csv', toCSV(rows));
        }
        case 'export-json': return download('receiptflow-data.json', JSON.stringify(state, null, 2), 'application/json');
        case 'print': return window.print();
        case 'sample-csv':
          return download('sample-mpesa-statement.csv', toCSV([['date', 'description', 'amount'], ['2026-12-19', 'Naivas Supermarket', '-3450'], ['2026-12-19', 'Payment from Zawadi Events', '42000'], ['2026-12-20', 'Total Energies fuel', '-5200'], ['2026-12-21', 'Airtime top-up', '-500']]));
        case 'cancel-import': ui.importRows = null; return route();
        case 'do-import': {
          const p = ui.importRows;
          p.rows.forEach((r) => state.transactions.push({ id: nextId('RF', state.transactions), date: r.date, vendor: r.description, description: `Imported from ${p.source}`, category: r.amount > 0 ? 'Other' : 'Other', method: p.source.startsWith('M-Pesa') ? 'M-Pesa' : 'Bank transfer', amount: Math.abs(r.amount), type: r.amount > 0 ? 'income' : 'expense', status: 'Needs review', reference: '' }));
          state.imports.unshift({ id: nextId('IMP', state.imports), source: p.source, file: p.file, date: today(), rows: p.rows.length });
          const n = p.rows.length; ui.importRows = null; save(); route(); return toast(`${n} transactions imported for review`);
        }
        case 'reset':
          if (window.confirm('Reset all data to the sample workspace? Your changes in this browser will be lost.')) { state = fresh(); save(); route(); toast('Sample data restored'); }
          return;
        case 'upgrade': return toast('Payments are not switched on yet. This is a pricing preview.');
      }
    };
  }

  // ---------- Global events ----------
  $('#modalClose').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(); document.body.classList.remove('nav-open'); } });
  $('#menuBtn').addEventListener('click', () => document.body.classList.add('nav-open'));
  $('#scrim').addEventListener('click', () => document.body.classList.remove('nav-open'));
  window.addEventListener('hashchange', () => { window.scrollTo(0, 0); route(); });

  route();
})();
