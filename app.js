/* ReceiptFlow — static front end.
   Two modes:
   - cloud: signed in with Supabase (data, files, AI reading, email, Paddle billing)
   - demo:  sample data kept in this browser only (no account needed) */
(function () {
  'use strict';

  // ---------- Setup ----------
  const cfg = window.RF_CONFIG || {};
  const cloudReady = !!(cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase);
  const sb = cloudReady ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;
  const DEMO_KEY = 'receiptflow-v1';
  const MODE_KEY = 'receiptflow-mode';
  const PLANS = [
    { id: 'free', name: 'Free', price: 0, note: 'For trying ReceiptFlow', items: ['1 workspace', '10 AI receipt reads a month', 'Unlimited manual records', 'CSV imports and reports'] },
    { id: 'pro', name: 'Pro', price: 9, note: 'For growing businesses', items: ['500 AI receipt reads a month', 'Invite your accountant', 'Email reports and reminders', 'Document storage'] },
    { id: 'business', name: 'Business', price: 29, note: 'For teams', items: ['3,000 AI receipt reads a month', 'Up to 10 team members', 'Everything in Pro', 'Priority support'] }
  ];

  let mode = null;          // 'cloud' | 'demo'
  let session = null;
  let wsId = null;
  let state = null;
  const fileUrls = {};      // document id -> { url, name, image }
  const ui = { q: '', filter: 'All transactions', docFilter: 'All', upload: null, importRows: null, authTab: 'signup', reading: false };

  // ---------- Helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const cur = () => (state && state.business.currency) || 'KES';
  const money = (n) => `${cur()} ${Math.round(Number(n) || 0).toLocaleString('en')}`;
  const signed = (t) => `${t.type === 'income' ? '+' : '−'} ${money(t.amount)}`;
  const fmtDate = (iso) => { const d = new Date(String(iso).slice(0, 10) + 'T00:00:00'); return isNaN(d) ? esc(iso) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
  const today = () => new Date().toISOString().slice(0, 10);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now());
  const sum = (arr) => arr.reduce((s, t) => s + Number(t.amount || 0), 0);
  const income = () => state.transactions.filter((t) => t.type === 'income');
  const expenses = () => state.transactions.filter((t) => t.type === 'expense');
  const needsReview = () => state.transactions.filter((t) => t.status === 'Needs review');
  const findTxn = (id) => state.transactions.find((t) => t.id === id);
  const findDoc = (id) => state.documents.find((d) => d.id === id);
  const isCloud = () => mode === 'cloud';
  function newId(prefix, list) {
    if (isCloud()) return uuid();
    const nums = list.map((x) => parseInt(String(x.id).split('-')[1], 10)).filter((n) => !isNaN(n));
    return `${prefix}-${(nums.length ? Math.max(...nums) : 1000) + 1}`;
  }

  function statusPill(s) {
    const cls = s === 'Verified' ? 'verified' : s === 'Matched' ? 'matched' : 'review';
    return `<span class="status ${cls}">${esc(s)}</span>`;
  }
  function txnCell(t) {
    const initial = t.vendor === 'Notion' ? '<b style="font-family:Georgia,serif;font-size:17px">N</b>' : t.type === 'income' ? '↙' : '↗';
    return `<div class="txn"><span class="txn-ico ${t.type === 'income' ? 'in' : ''}">${initial}</span><span><strong>${esc(t.vendor)}</strong><small>${esc(t.description)}</small></span></div>`;
  }
  function toast(msg, ms = 2800) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { el.hidden = true; }, ms);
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
  const toCSV = (rows) => rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const categoryOptions = (selected) => state.categories.map((c) => `<option ${c === selected ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const METHODS = ['M-Pesa', 'Bank transfer', 'Visa • 4242', 'Cash'];
  const methodOptions = (selected) => METHODS.map((m) => `<option ${m === selected ? 'selected' : ''}>${esc(m)}</option>`).join('');
  async function errorMessage(error) {
    let msg = (error && error.message) || 'Something went wrong';
    try { if (error && error.context && error.context.json) { const b = await error.context.json(); if (b && b.error) msg = b.error; } } catch (e) { /* keep message */ }
    return msg;
  }

  // ---------- Persistence ----------
  function saveDemo() { try { localStorage.setItem(DEMO_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ } }
  function check(res) { if (res && res.error) throw res.error; return res; }
  const txnRow = (t) => ({ id: t.id, workspace_id: wsId, date: t.date, vendor: t.vendor, description: t.description || '', category: t.category, method: t.method, amount: Number(t.amount) || 0, type: t.type, status: t.status, reference: t.reference || '' });
  const docRow = (d) => ({ id: d.id, workspace_id: wsId, name: d.name, kind: d.kind, date: d.date, vendor: d.vendor || '', amount: Number(d.amount) || 0, txn_id: d.txn || null, file_path: d.file_path || null, file_type: d.file_type || null });

  /** Saves a change. In demo mode it writes to this browser; in cloud mode it runs the database call. */
  async function persist(op) {
    if (!isCloud()) { saveDemo(); return true; }
    try { await op(); return true; } catch (e) {
      console.error(e);
      toast('Could not save that change: ' + (e.message || 'please try again'), 4500);
      await loadCloud(); route();
      return false;
    }
  }

  function freshDemo() { const d = clone(window.RF_DATA); d.rejected = []; d.business.plan = 'free'; return d; }
  function loadDemo() {
    try { const s = JSON.parse(localStorage.getItem(DEMO_KEY)); if (s && s.transactions) return s; } catch (e) { /* ignore */ }
    return freshDemo();
  }

  async function loadCloud() {
    const meta = (session.user && session.user.user_metadata) || {};
    const r = check(await sb.rpc('ensure_workspace', { p_name: meta.business || null, p_owner: meta.name || null }));
    wsId = r.data;
    const q = (t) => sb.from(t).select('*').eq('workspace_id', wsId);
    const [ws, mem, cats, txns, docs, imps, rej] = await Promise.all([
      sb.from('workspaces').select('*').eq('id', wsId).single(),
      q('members').order('created_at'),
      q('categories'),
      q('transactions').order('date', { ascending: false }),
      q('documents').order('date', { ascending: false }),
      q('imports').order('created_at', { ascending: false }),
      q('rejected_matches')
    ]);
    [ws, mem, cats, txns, docs, imps, rej].forEach(check);
    const w = ws.data;
    state = {
      business: { name: w.name, owner: w.owner_name || (meta.name || '').split(' ')[0] || 'there', currency: w.currency, fiscalStart: w.fiscal_start, plan: w.plan, planStatus: w.plan_status },
      categories: cats.data.map((c) => c.name).sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b)),
      transactions: txns.data.map((t) => ({ ...t, amount: Number(t.amount) })),
      documents: docs.data.map((d) => ({ ...d, amount: Number(d.amount), txn: d.txn_id })),
      imports: imps.data.map((i) => ({ ...i, date: String(i.created_at).slice(0, 10) })),
      team: mem.data.map((m) => ({ id: m.id, name: m.name || m.email.split('@')[0], email: m.email, role: m.role, status: m.status, me: m.user_id === session.user.id })),
      rejected: rej.data.map((x) => x.document_id + '|' + x.txn_id),
      activity: null
    };
  }

  function activitySeries() {
    if (!isCloud() && state.activity) return { rows: state.activity, note: 'Illustrative activity · December 2026' };
    const months = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: d.toISOString().slice(0, 7), label: d.toLocaleDateString('en-US', { month: 'short' }) });
    }
    const rows = months.map((m) => {
      const list = state.transactions.filter((t) => String(t.date).slice(0, 7) === m.key);
      return [m.label, sum(list.filter((t) => t.type === 'income')), sum(list.filter((t) => t.type === 'expense'))];
    });
    return { rows, note: 'Last 6 months' };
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

  function renderChrome(current) {
    $('#nav').innerHTML = NAV.map((n) => {
      const b = n.badge ? n.badge() : 0;
      return `<a href="#${n.path}" class="${n.path === current ? 'active' : ''}"><span class="ico">${n.ico}</span>${esc(n.title)}${b ? `<span class="badge">${b}</span>` : ''}</a>`;
    }).join('');
    $('#bizName').textContent = state.business.name;
    $('#bizInitial').textContent = (state.business.name || 'R').trim().charAt(0).toUpperCase();
    const plan = PLANS.find((p) => p.id === (state.business.plan || 'free')) || PLANS[0];
    $('#planName').textContent = `${plan.name} plan`;
    const email = isCloud() ? session.user.email : 'Demo workspace';
    $('#accountEmail').textContent = email;
    const initials = isCloud() ? (state.business.owner || email).slice(0, 2).toUpperCase() : 'JM';
    $('#avatarBtn').textContent = initials;
    $('#modePill').textContent = isCloud() ? 'Synced' : 'Demo · exit';
    $('#modePill').title = isCloud() ? 'Your data is saved to your account' : 'Leave the demo';
    $('#footStatus').textContent = isCloud() ? '● Saved to your account' : '● Demo data · saved in this browser only';
    $('#signOutBtn').textContent = isCloud() ? 'Sign out' : 'Leave demo';
  }

  // ---------- Pages ----------
  const pages = {
    '/': overview, '/transactions': transactions, '/receipts': receipts, '/imports': imports,
    '/categories': categories, '/matching': matching, '/reports': reports, '/documents': documents,
    '/team': team, '/settings': settings, '/billing': billing
  };

  function overview() {
    const inc = sum(income()), exp = sum(expenses()), rev = needsReview().length;
    const hour = new Date().getHours();
    const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const act = activitySeries();
    const max = Math.max(...act.rows.map((a) => Math.max(a[1], a[2])), 1);
    const bars = act.rows.map((a) => `<div class="bar-group" title="${esc(a[0])}: in ${money(a[1])}, out ${money(a[2])}"><span class="bar in" style="height:${(a[1] / max) * 100}%"></span><span class="bar out" style="height:${(a[2] / max) * 100}%"></span></div>`).join('');
    const labels = act.rows.map((a) => `<span>${esc(a[0])}</span>`).join('');
    const breakdown = categoryTotals().filter((c) => c.total).slice(0, 4);
    const other = exp - breakdown.reduce((s, b) => s + b.total, 0);
    if (other > 0) breakdown.push({ name: 'Other expenses', total: other });
    const colors = ['#1f2b24', '#d97a4f', '#9aa98f', '#e6c3a8', '#dcd6c8'];
    let acc = 0;
    const stops = breakdown.map((b, i) => { const from = acc; acc += (b.total / (exp || 1)) * 100; return `${colors[i]} ${from}% ${acc}%`; }).join(', ');
    const recent = state.transactions.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 5);
    const empty = !state.transactions.length;

    return `
      <div class="page-head hero-head"><div><h1>A little clarity. A lot of possibility.</h1><p class="sub">${greet}, ${esc(state.business.owner || 'there')}. Here’s how your business is doing.</p></div>
        <a class="btn primary" href="#/receipts">＋ Upload receipt</a></div>
      ${empty ? `<div class="notice"><span class="spark">✦</span><div><strong>Welcome to ReceiptFlow.</strong><p>Upload your first receipt, import a statement, or add sample data to look around.</p></div><div style="display:flex;gap:8px;margin-left:auto;flex-wrap:wrap"><a class="btn" href="#/imports">Import statement</a>${isCloud() ? '<button class="btn" data-action="load-sample">Add sample data</button>' : ''}<a class="btn primary" href="#/receipts">Upload receipt</a></div></div>` : ''}
      <div class="grid stats ${empty ? 'mt' : ''}">
        ${stat('Total expenses', '▭', exp, 'All recorded expenses')}
        ${stat('Total income', '↗', inc, 'All recorded income')}
        <div class="card stat"><div class="label">Transactions recorded <span class="ico">⇄</span></div><div class="value">${state.transactions.length}</div><div class="trend">All records in this workspace</div></div>
        <a class="card stat" href="#/receipts"><div class="label">Receipts awaiting review <span class="ico">▤</span></div><div class="value">${rev}</div><div class="trend">${rev ? '<b>●</b> Ready for your attention' : 'All caught up'}</div></a>
      </div>
      ${rev ? `<div class="notice mt"><span class="spark">✦</span><div><strong>Your books are almost up to date.</strong><p>${rev} record${rev > 1 ? 's' : ''} need a quick review. A few minutes now, peace of mind later.</p></div><div style="display:flex;gap:8px;margin-left:auto;flex-wrap:wrap">${isCloud() ? '<button class="btn" data-action="email-reminder">✉ Email me the list</button>' : ''}<a class="btn" href="#/receipts">Review receipts ↗</a></div></div>` : ''}
      <div class="grid main-side mt">
        <div class="card">
          <div class="card-head"><div><h2>Financial activity</h2><p>A clear picture of money in and money out.</p></div></div>
          <div class="legend"><div><span><i class="sw" style="background:#1f2b24"></i>Income</span><strong>${money(inc)}</strong></div><div><span><i class="sw" style="background:#d97a4f"></i>Expenses</span><strong>${money(exp)}</strong></div></div>
          <div class="bars">${bars}</div><div class="bar-labels">${labels}</div>
          <div class="chart-foot">${esc(act.note)}</div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>Expense breakdown</h2><p>Where your money goes.</p></div><a class="link" href="#/categories">↗</a></div>
          <div class="donut" style="background:conic-gradient(${stops || '#dcd6c8 0 100%'})"><div class="donut-inner"><div><small>Total expenses</small><strong>${Math.round(exp).toLocaleString('en')}</strong><small>${cur()}</small></div></div></div>
          <ul class="legend-list">${breakdown.map((b, i) => `<li><span><i class="sw" style="background:${colors[i]}"></i>${esc(b.name)}</span><b>${Math.round((b.total / (exp || 1)) * 100)}%</b></li>`).join('') || '<li>No expenses yet</li>'}</ul>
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
    if (!rows.length) return '<div class="empty">No transactions yet.</div>';
    return `<div class="table-wrap"><table><thead><tr><th>Transaction</th><th>Date</th><th>Category</th><th>Payment method</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>
      ${rows.map((t) => `<tr data-txn="${esc(t.id)}"><td>${txnCell(t)}</td><td>${fmtDate(t.date)}</td><td><span class="tag">${esc(t.category)}</span></td><td><span class="method">${esc(t.method)}</span></td><td class="num ${t.type === 'income' ? 'amt-in' : ''}">${signed(t)}</td><td>${statusPill(t.status)}</td></tr>`).join('')}
    </tbody></table></div>`;
  }
  function filteredTxns() {
    const q = ui.q.trim().toLowerCase();
    return state.transactions.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).filter((t) => {
      const f = ui.filter;
      const okFilter = f === 'All transactions' || (f === 'Income' && t.type === 'income') || (f === 'Expenses' && t.type === 'expense') || t.status === f;
      const okQ = !q || [t.vendor, t.description, t.category, t.method, t.reference].join(' ').toLowerCase().includes(q);
      return okFilter && okQ;
    });
  }
  function transactions() {
    const rows = filteredTxns();
    return `${pageHead('Transactions', 'Every payment, every purchase. All in one place.', '<button class="btn primary" data-action="add-txn">＋ Add transaction</button>', 'Your financial records')}
      ${isCloud() ? '' : '<div class="demo-note">You’re viewing sample transactions. Changes are saved in this browser only.</div>'}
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
        <label class="field">Date<input type="date" name="date" required value="${esc(String(t.date).slice(0, 10))}"></label>
        <label class="field">Amount (${cur()})<input type="number" min="0" step="0.01" name="amount" required value="${esc(t.amount)}"></label>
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
      $('#txnForm', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        f.amount = Number(f.amount);
        let rec = t;
        if (t) Object.assign(t, f);
        else { rec = { id: newId('RF', state.transactions), ...f }; state.transactions.push(rec); }
        closeModal(); route(); toast(t ? 'Changes saved' : 'Transaction added');
        await persist(async () => check(await sb.from('transactions').upsert(txnRow(rec))));
      });
      const del = $('[data-del]', root);
      if (del) del.addEventListener('click', async () => {
        state.transactions = state.transactions.filter((x) => x.id !== t.id);
        state.documents.forEach((d) => { if (d.txn === t.id) d.txn = null; });
        closeModal(); route(); toast('Transaction deleted');
        await persist(async () => check(await sb.from('transactions').delete().eq('id', t.id)));
      });
    });
  }

  function receipts() {
    const waiting = needsReview().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const u = ui.upload;
    return `${pageHead('Receipts & Invoices', 'Upload a receipt, check the details, and it becomes a transaction.', '', 'Capture')}
      <div class="grid two">
        <div class="card card-pad">
          <h2 style="font-size:16px;margin-bottom:14px">1. Upload a document</h2>
          <label class="dropzone" id="drop"><input type="file" id="file" accept="image/*,application/pdf"><div class="big">⇪</div><strong>Drop a receipt here or click to choose</strong><p>Photos (JPG, PNG, WebP) or PDF, up to 5 MB.</p></label>
          <div class="preview mt" id="preview">${u ? previewHtml(u) : 'Your document preview will appear here'}</div>
          <div class="ai-row">
            <button class="btn" id="aiBtn" type="button" ${u && isCloud() ? '' : 'disabled'}>✦ Read with AI</button>
            <span class="hint" id="aiStatus">${isCloud() ? 'Claude reads the vendor, date, total and category for you.' : '<a href="#/signup" class="link">Create a free account</a> to let AI read your receipts.'}</span>
          </div>
        </div>
        <div class="card card-pad">
          <h2 style="font-size:16px;margin-bottom:4px">2. Check the details</h2>
          <p class="hint" style="margin:0 0 14px">AI fills these in; always check them against the original.</p>
          <form id="receiptForm" class="form-grid">
            <label class="field">Vendor<input name="vendor" required placeholder="e.g. Shell"></label>
            <label class="field">Date<input type="date" name="date" required value="${today()}"></label>
            <label class="field">Amount (${cur()})<input type="number" step="0.01" name="amount" min="0" required></label>
            <label class="field">Money<select name="type"><option value="expense">Paid out (expense)</option><option value="income">Received (income)</option></select></label>
            <label class="field">Document type<select name="kind"><option>Receipt</option><option>Invoice</option></select></label>
            <label class="field">Category<select name="category">${categoryOptions('Other')}</select></label>
            <label class="field">Paid with<select name="method">${methodOptions('M-Pesa')}</select></label>
            <label class="field">Reference<input name="reference" placeholder="Receipt no. or M-Pesa code"></label>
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
    return `<div><div style="font-size:40px">▢</div><strong>${esc(u.name)}</strong><br>${(u.size / 1024).toFixed(0)} KB · PDF</div>`;
  }

  /** Shrinks photos before sending them to the AI (fewer tokens, faster), and returns base64. */
  async function fileForAI(file) {
    if (file.type === 'application/pdf') {
      const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
      return { data: b64, media_type: 'application/pdf' };
    }
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return { data: c.toDataURL('image/jpeg', 0.85).split(',')[1], media_type: 'image/jpeg' };
  }
  async function readWithAI() {
    if (!ui.upload || ui.reading) return;
    ui.reading = true;
    const btn = $('#aiBtn'), status = $('#aiStatus');
    btn.disabled = true; status.textContent = 'Reading your document…';
    try {
      const payload = await fileForAI(ui.upload.file);
      const { data, error } = await sb.functions.invoke('read-receipt', { body: { workspace_id: wsId, categories: state.categories, ...payload } });
      if (error) throw new Error(await errorMessage(error));
      const f = data.fields || {};
      const form = $('#receiptForm');
      const set = (name, v) => { const el = form.querySelector(`[name="${name}"]`); if (el && v !== undefined && v !== null && v !== '') el.value = v; };
      set('vendor', f.vendor); set('amount', f.amount); set('type', f.type); set('kind', f.kind);
      if (/^\d{4}-\d{2}-\d{2}$/.test(f.date || '')) set('date', f.date);
      if (state.categories.includes(f.category)) set('category', f.category);
      if (METHODS.includes(f.method)) set('method', f.method);
      set('description', f.description); set('reference', f.reference);
      const curNote = f.currency && f.currency !== cur() ? ` The receipt is in ${f.currency}; your workspace shows ${cur()}.` : '';
      status.textContent = `Filled in (${f.confidence || 'medium'} confidence). Please check before saving.${curNote} · ${data.used}/${data.limit} reads this month`;
    } catch (e) {
      status.textContent = e.message || 'The AI could not read this file.';
    } finally {
      ui.reading = false; btn.disabled = !ui.upload;
    }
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
        ${state.imports.map((i) => `<div class="list-row"><span class="txn-ico">⇣</span><div class="grow"><strong>${esc(i.file)}</strong><small>${esc(i.source)} · imported ${fmtDate(i.date)}</small></div><span class="tag">${i.rows} rows</span></div>`).join('') || '<div class="empty">No imports yet.</div>'}
      </div>`;
  }
  function parseCSV(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const split = (l) => { const out = []; let cell = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; } else if (ch === '"') q = true; else if (ch === ',') { out.push(cell.trim()); cell = ''; } else cell += ch; } out.push(cell.trim()); return out; };
    const start = lines.length && /date/i.test(lines[0]) ? 1 : 0;
    const rows = [];
    for (let i = start; i < lines.length; i++) {
      const c = split(lines[i]);
      if (c.length < 3) continue;
      const amount = Number(String(c[2]).replace(/[^0-9.\-]/g, ''));
      const d = new Date(c[0]);
      if (!amount || isNaN(amount) || isNaN(d)) continue;
      rows.push({ date: d.toISOString().slice(0, 10), description: c[1] || 'Imported line', amount });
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
          <div class="card-head"><div><h2>Categories <span class="count">${totals.length}</span></h2><p>Spending by category.</p></div></div>
          ${totals.map((c) => `<div class="list-row"><div class="grow"><strong>${esc(c.name)}</strong><small>${c.count} transaction${c.count === 1 ? '' : 's'} · ${money(c.total)}</small><div class="meter"><span style="width:${(c.total / exp) * 100}%"></span></div></div><span class="tag">${Math.round((c.total / exp) * 100)}%</span>${c.count || state.transactions.some((t) => t.category === c.name) ? '' : `<button class="btn small ghost danger" data-remove-cat="${esc(c.name)}">Remove</button>`}</div>`).join('')}
        </div>
        <div class="card card-pad" style="align-self:start">
          <h2 style="font-size:16px">Add a category</h2><p class="hint" style="margin:4px 0 14px">For example “Packaging” or “Software”.</p>
          <form id="catForm"><input name="name" required maxlength="40" placeholder="Category name"><div class="actions"><button class="btn primary">＋ Add category</button></div></form>
        </div>
      </div>`;
  }

  function candidates() {
    const out = [];
    state.documents.filter((d) => !d.txn).forEach((d) => {
      const t = state.transactions.find((x) => x.status !== 'Matched' && Number(x.amount) === Number(d.amount) && !state.documents.some((o) => o.txn === x.id) && !state.rejected.includes(d.id + '|' + x.id));
      if (t) {
        const sameVendor = t.vendor.toLowerCase() === String(d.vendor).toLowerCase();
        const days = Math.abs((new Date(t.date) - new Date(d.date)) / 86400000);
        out.push({ d, t, score: sameVendor && days <= 2 ? 98 : sameVendor ? 90 : days <= 3 ? 80 : 70 });
      }
    });
    return out.sort((a, b) => b.score - a.score);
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
    const byClient = {}; income().forEach((t) => { byClient[t.vendor] = (byClient[t.vendor] || 0) + Number(t.amount); });
    const byMethod = {}; state.transactions.forEach((t) => { byMethod[t.method] = (byMethod[t.method] || 0) + Number(t.amount); });
    const rowsOf = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr class="static"><td>${esc(k)}</td><td class="num">${money(v)}</td></tr>`).join('') || '<tr class="static"><td>Nothing yet</td><td></td></tr>';
    return `${pageHead('Financial Reports', `Profit and loss for ${esc(state.business.name)}`, `<div class="no-print" style="display:flex;gap:8px;flex-wrap:wrap">${isCloud() ? '<button class="btn" data-action="email-report">✉ Email me this</button>' : ''}<button class="btn" data-action="export-report">⇩ Export CSV</button><button class="btn primary" data-action="print">⎙ Print / save PDF</button></div>`, 'Reports')}
      <div class="grid stats">
        <div class="card kpi"><span>Income</span><strong class="amt-in">${money(inc)}</strong></div>
        <div class="card kpi"><span>Expenses</span><strong>${money(exp)}</strong></div>
        <div class="card kpi"><span>Net profit</span><strong style="color:${net >= 0 ? 'var(--success)' : 'var(--terracotta)'}">${money(net)}</strong></div>
        <div class="card kpi"><span>Profit margin</span><strong>${inc ? Math.round((net / inc) * 100) : 0}%</strong></div>
      </div>
      <div class="grid three mt">
        <div class="card"><div class="card-head"><h2>Expenses by category</h2></div><table><tbody>${categoryTotals().filter((c) => c.total).map((c) => `<tr class="static"><td>${esc(c.name)}</td><td class="num">${money(c.total)}</td></tr>`).join('') || '<tr class="static"><td>Nothing yet</td><td></td></tr>'}</tbody></table></div>
        <div class="card"><div class="card-head"><h2>Income by client</h2></div><table><tbody>${rowsOf(byClient)}</tbody></table></div>
        <div class="card"><div class="card-head"><h2>By payment method</h2></div><table><tbody>${rowsOf(byMethod)}</tbody></table></div>
      </div>
      <p class="hint mt">Figures come from the transactions in this workspace. Unreviewed records are included; ${needsReview().length} still need review.</p>`;
  }

  function documents() {
    const f = ui.docFilter;
    const list = state.documents.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).filter((d) => f === 'All' || (f === 'Receipts' && d.kind === 'Receipt') || (f === 'Invoices' && d.kind === 'Invoice') || (f === 'Unmatched' && !d.txn));
    return `${pageHead('Your document library', 'The original records behind every number.', '<a class="btn primary" href="#/receipts">⇪ Upload document</a>', 'Documents')}
      <div class="filters">${['All', 'Receipts', 'Invoices', 'Unmatched'].map((x) => `<button class="chip ${x === f ? 'on' : ''}" data-docfilter="${x}">${x}</button>`).join('')}</div>
      <div class="library">${list.map((d) => `<div class="card doc-card" data-doc="${esc(d.id)}"><div class="thumb"><span class="kind">${esc(String(d.kind).toUpperCase())}</span>${fileUrls[d.id] && fileUrls[d.id].image ? `<img src="${fileUrls[d.id].url}" alt="">` : `<span data-thumb="${esc(d.id)}">▤</span>`}</div><div class="info"><strong>${esc(d.name)}</strong><p>${fmtDate(d.date)} · ${money(d.amount)}</p>${d.txn ? statusPill('Matched') : '<span class="status review">Unmatched</span>'}</div></div>`).join('') || '<div class="empty">No documents here yet.</div>'}</div>`;
  }
  async function signedUrl(d) {
    if (fileUrls[d.id]) return fileUrls[d.id];
    if (!isCloud() || !d.file_path) return null;
    const { data, error } = await sb.storage.from('documents').createSignedUrl(d.file_path, 3600);
    if (error) return null;
    fileUrls[d.id] = { url: data.signedUrl, name: d.file_path.split('/').pop().replace(/^[0-9a-f-]{36}-/, ''), image: String(d.file_type || '').startsWith('image/') };
    return fileUrls[d.id];
  }
  async function loadThumbs() {
    const need = state.documents.filter((d) => d.file_path && String(d.file_type || '').startsWith('image/') && !fileUrls[d.id]).slice(0, 24);
    if (!need.length) return;
    const { data } = await sb.storage.from('documents').createSignedUrls(need.map((d) => d.file_path), 3600);
    (data || []).forEach((r, i) => { if (r.signedUrl) fileUrls[need[i].id] = { url: r.signedUrl, name: need[i].file_path.split('/').pop(), image: true }; });
    need.forEach((d) => { const el = document.querySelector(`[data-thumb="${d.id}"]`); if (el && fileUrls[d.id]) el.outerHTML = `<img src="${fileUrls[d.id].url}" alt="">`; });
  }
  async function openDoc(id) {
    const d = findDoc(id);
    if (!d) return;
    const t = d.txn ? findTxn(d.txn) : null;
    const f = await signedUrl(d);
    openModal(`<h2>${esc(d.name)}</h2><p class="sub">${esc(d.kind)} · ${fmtDate(d.date)} · ${money(d.amount)}</p>
      <div class="preview">${f ? (f.image ? `<img src="${f.url}" alt="">` : `<div>▢<br><a class="link" href="${f.url}" target="_blank" rel="noopener">Open ${esc(f.name)}</a></div>`) : '<div>Sample document<br>No original file attached</div>'}</div>
      <p class="hint">${t ? `Linked to <strong>${esc(t.vendor)}</strong> · ${signed(t)} on ${fmtDate(t.date)}` : 'Not linked to a transaction yet.'}</p>
      <div class="actions">${f ? `<a class="btn" href="${f.url}" download="${esc(f.name)}" target="_blank" rel="noopener">⇩ Download original</a>` : ''}${t ? `<button class="btn" data-open-from-doc="${esc(t.id)}">Open transaction</button>` : '<a class="btn" href="#/matching" data-close>Find a match</a>'}<button class="btn danger" data-del-doc="${esc(d.id)}">Delete</button></div>`, (root) => {
      const o = $('[data-open-from-doc]', root); if (o) o.addEventListener('click', () => { closeModal(); openTxn(o.dataset.openFromDoc); });
      $('[data-del-doc]', root).addEventListener('click', async () => {
        state.documents = state.documents.filter((x) => x.id !== d.id);
        closeModal(); route(); toast('Document deleted');
        await persist(async () => {
          if (d.file_path) await sb.storage.from('documents').remove([d.file_path]);
          check(await sb.from('documents').delete().eq('id', d.id));
        });
      });
    });
  }

  function team() {
    const plan = state.business.plan || 'free';
    const max = plan === 'business' ? 10 : plan === 'pro' ? 5 : 2;
    const full = state.team.length >= max;
    return `${pageHead('Team & Accountants', 'Invite the people who help keep your books in order.', '', 'People')}
      <div class="grid main-side">
        <div class="card">
          <div class="card-head"><div><h2>Members <span class="count">${state.team.length} of ${max}</span></h2><p>Who can see this workspace.</p></div></div>
          ${state.team.map((m, i) => `<div class="list-row"><span class="avatar" style="width:34px;height:34px">${esc(m.name.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase())}</span><div class="grow"><strong>${esc(m.name)}${m.me ? ' (you)' : ''}</strong><small>${esc(m.email)}</small></div><span class="tag">${esc(m.role)}</span>${m.status === 'Invited' ? '<span class="status review">Invited</span>' : '<span class="status verified">Active</span>'}${m.status === 'Invited' && isCloud() ? `<button class="btn small ghost" data-resend="${i}">Resend</button>` : ''}${m.role === 'Owner' ? '' : `<button class="btn small ghost danger" data-remove-member="${i}">Remove</button>`}</div>`).join('')}
        </div>
        <div class="card card-pad" style="align-self:start">
          <h2 style="font-size:16px">Invite someone</h2><p class="hint" style="margin:4px 0 14px">${isCloud() ? 'They get an email invite and join when they create an account with that address.' : 'In the demo this only adds them to the list.'}</p>
          ${full ? `<p class="hint">Your ${plan} plan allows ${max} members. <a class="link" href="#/billing">Upgrade</a> to invite more.</p>` : `<form id="inviteForm" style="display:grid;gap:12px">
            <label class="field">Name<input name="name" required maxlength="80"></label>
            <label class="field">Email<input type="email" name="email" required maxlength="120"></label>
            <label class="field">Role<select name="role" style="width:100%"><option>Accountant</option><option>Staff (upload only)</option><option>Admin</option></select></label>
            <div class="actions" style="margin-top:4px"><button class="btn primary">Send invite</button></div>
          </form>`}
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
            <label class="field">Business name<input name="name" required maxlength="80" value="${esc(b.name)}"></label>
            <label class="field">Your first name<input name="owner" required maxlength="60" value="${esc(b.owner)}"></label>
            <label class="field">Currency label<select name="currency" style="width:100%">${['KES', 'USD', 'UGX', 'TZS', 'EUR', 'GBP'].map((c) => `<option ${c === b.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
            <label class="field">Financial year starts<select name="fiscalStart" style="width:100%">${['January', 'April', 'July', 'October'].map((m) => `<option ${m === b.fiscalStart ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
            <p class="hint full" style="margin:0">Changing the currency only changes the label. Amounts are not converted.</p>
            <div class="actions full"><button class="btn primary">Save settings</button></div>
          </form>
        </div>
        <div class="card card-pad" style="align-self:start">
          <h2 style="font-size:16px">Your data</h2>
          <p class="hint" style="margin:6px 0 14px">${isCloud() ? `Signed in as ${esc(session.user.email)}. Your records are saved to your account.` : 'This is the demo. Everything is stored in this browser.'}</p>
          <div style="display:grid;gap:8px"><button class="btn" data-action="export-txns">⇩ Export transactions (CSV)</button><button class="btn" data-action="export-json">⇩ Export everything (JSON)</button>${isCloud() ? '<button class="btn" data-action="change-password">Change password</button>' : '<button class="btn danger" data-action="reset">↺ Reset demo data</button>'}</div>
        </div>
      </div>`;
  }

  function planCards(current, inApp) {
    return PLANS.map((p) => {
      const isCurrent = current === p.id;
      let btn;
      if (!inApp) btn = `<a class="btn ${p.id === 'pro' ? 'primary' : ''}" href="#/signup">${p.price ? 'Start with ' + p.name : 'Create free account'}</a>`;
      else if (isCurrent) btn = '<button class="btn" disabled>Current plan</button>';
      else if (p.id === 'free') btn = '<button class="btn" disabled>Included</button>';
      else btn = `<button class="btn primary" data-checkout="${p.id}">Choose ${p.name}</button>`;
      return `<div class="card plan ${isCurrent ? 'current' : ''}"><div><strong style="font-size:16px">${p.name}</strong><p class="hint" style="margin-top:2px">${p.note}</p></div><div class="price">$${p.price}<small> / month</small></div><ul>${p.items.map((i) => `<li>${i}</li>`).join('')}</ul>${btn}</div>`;
    }).join('');
  }
  function billing() {
    const current = state.business.plan || 'free';
    const sandbox = cfg.paddleEnv !== 'production';
    return `${pageHead('Plans & billing', 'Prices in US dollars, billed monthly through Paddle. Cancel any time.', '', 'Billing')}
      ${isCloud() && sandbox ? '<div class="demo-note">Test mode: checkout uses Paddle’s sandbox, so no real money moves. Use the test card 4242 4242 4242 4242, any future date and CVC 100.</div>' : ''}
      ${!isCloud() ? '<div class="demo-note">This is the demo. <a class="link" href="#/signup">Create a free account</a> to upgrade.</div>' : ''}
      <div class="grid three">${planCards(current, isCloud())}</div>
      ${isCloud() && current !== 'free' ? `<p class="hint mt">Status: ${esc(state.business.planStatus)}. To change or cancel, use the link in your Paddle receipt email, or write to <a class="link" href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>.</p>` : ''}
      <p class="hint mt">Payments are handled by Paddle, our reseller and merchant of record. See our <a class="link" href="terms.html">terms</a> and <a class="link" href="refund.html">refund policy</a>.</p>`;
  }

  function notFound() {
    return `<div class="not-found"><h1>404</h1><h2>Page not found</h2><p>The page you’re looking for doesn’t exist or has been moved.</p><a class="btn primary" href="#/">Back to overview</a></div>`;
  }

  // ---------- Landing + auth ----------
  function showLanding() {
    $('#shell').hidden = true; $('#landing').hidden = false; $('#loading').hidden = true;
    document.title = 'ReceiptFlow · Receipts, M-Pesa and bookkeeping in one place';
    const path = currentPath();
    if (path === '/signin') ui.authTab = 'signin';
    if (path === '/signup') ui.authTab = 'signup';
    if (path === '/forgot') ui.authTab = 'forgot';
    renderAuth();
    $('#landPlans').innerHTML = planCards(null, false);
    $('#year').textContent = new Date().getFullYear();
    if (path === '/signin' || path === '/signup' || path === '/forgot') $('#authCard').scrollIntoView({ block: 'center' });
  }
  function renderAuth(message) {
    const t = ui.authTab;
    const card = $('#authCard');
    if (!cloudReady) {
      card.innerHTML = `<h2>Accounts are coming soon</h2><p class="hint">Sign-up isn’t switched on yet. You can explore everything in the demo.</p><div class="actions"><a class="btn primary" href="#/demo">Open the demo</a></div>`;
      return;
    }
    card.innerHTML = `
      <div class="auth-tabs"><button type="button" class="${t === 'signup' ? 'on' : ''}" data-tab="signup">Create account</button><button type="button" class="${t === 'signin' ? 'on' : ''}" data-tab="signin">Sign in</button></div>
      ${message ? `<p class="auth-msg">${message}</p>` : ''}
      <form id="authForm" style="display:grid;gap:12px">
        ${t === 'signup' ? '<label class="field">Your name<input name="name" required maxlength="60" autocomplete="name"></label><label class="field">Business name<input name="business" required maxlength="80" autocomplete="organization"></label>' : ''}
        <label class="field">Email<input type="email" name="email" required autocomplete="email"></label>
        ${t === 'forgot' ? '' : `<label class="field">Password<input type="password" name="password" required minlength="8" autocomplete="${t === 'signup' ? 'new-password' : 'current-password'}"></label>`}
        <button class="btn primary" style="justify-content:center">${t === 'signup' ? 'Create free account' : t === 'signin' ? 'Sign in' : 'Send reset link'}</button>
        ${t === 'signin' ? '<a class="link hint" href="#/forgot">Forgot your password?</a>' : ''}
        ${t === 'forgot' ? '<a class="link hint" href="#/signin">Back to sign in</a>' : ''}
        ${t === 'signup' ? '<p class="hint" style="margin:0">By creating an account you agree to the <a class="link" href="terms.html">terms</a> and <a class="link" href="privacy.html">privacy policy</a>.</p>' : ''}
      </form>`;
    card.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { ui.authTab = b.dataset.tab; location.hash = '#/' + b.dataset.tab; }));
    $('#authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const btn = e.target.querySelector('button.primary');
      btn.disabled = true;
      try {
        if (t === 'signup') {
          const { data, error } = await sb.auth.signUp({ email: f.email, password: f.password, options: { emailRedirectTo: location.origin + '/', data: { name: f.name, business: f.business } } });
          if (error) throw error;
          if (!data.session) { renderAuth(`Check <strong>${esc(f.email)}</strong> for a confirmation link, then come back and sign in.`); return; }
        } else if (t === 'signin') {
          const { error } = await sb.auth.signInWithPassword({ email: f.email, password: f.password });
          if (error) throw error;
        } else {
          const { error } = await sb.auth.resetPasswordForEmail(f.email, { redirectTo: location.origin + '/' });
          if (error) throw error;
          renderAuth('If that email has an account, a reset link is on its way.');
          return;
        }
      } catch (err) {
        renderAuth(esc(err.message || 'Something went wrong'));
      } finally { btn.disabled = false; }
    });
  }
  function passwordModal(title) {
    openModal(`<h2>${title}</h2><p class="sub">Choose a new password of at least 8 characters.</p>
      <form id="pwForm" style="display:grid;gap:12px"><label class="field">New password<input type="password" name="password" minlength="8" required autocomplete="new-password"></label>
      <div class="actions"><button class="btn primary">Save password</button></div></form>`, (root) => {
      $('#pwForm', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const { error } = await sb.auth.updateUser({ password: new FormData(e.target).get('password') });
        if (error) return toast(error.message, 4000);
        closeModal(); toast('Password updated');
      });
    });
  }

  // ---------- Router ----------
  function currentPath() { return (location.hash.replace(/^#/, '') || '/').split('?')[0]; }
  const LANDING_PATHS = ['/signin', '/signup', '/forgot'];
  function route() {
    const path = currentPath();
    if (!mode) return showLanding();
    if (LANDING_PATHS.includes(path)) { location.hash = '#/'; return; }
    $('#landing').hidden = true; $('#shell').hidden = false; $('#loading').hidden = true;
    const page = pages[path];
    const navItem = NAV.find((n) => n.path === path);
    const title = navItem ? navItem.title : path === '/billing' ? 'Billing' : 'Not found';
    $('#view').innerHTML = page ? page() : notFound();
    $('#crumb').textContent = title;
    document.title = `${title} · ReceiptFlow`;
    renderChrome(path);
    bindPage(path);
    document.body.classList.remove('nav-open');
    $('#accountMenu').hidden = true;
  }

  // ---------- Page events ----------
  function bindPage(path) {
    const view = $('#view');

    if (path === '/transactions') {
      const refresh = () => { const rows = filteredTxns(); $('#txnTable').innerHTML = txnTable(rows); $('#txnCount').textContent = `Showing ${rows.length} of ${state.transactions.length} transactions`; };
      $('#q').addEventListener('input', (e) => { ui.q = e.target.value; refresh(); });
      $('#filter').addEventListener('change', (e) => { ui.filter = e.target.value; refresh(); });
    }

    if (path === '/receipts') {
      const input = $('#file'), drop = $('#drop');
      const take = (file) => {
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { toast('Please choose a file under 5 MB.'); return; }
        if (ui.upload && !ui.upload.kept) URL.revokeObjectURL(ui.upload.url);
        ui.upload = { file, name: file.name, type: file.type || '', size: file.size, url: URL.createObjectURL(file) };
        $('#preview').innerHTML = previewHtml(ui.upload);
        $('#aiBtn').disabled = !isCloud();
        if (isCloud()) readWithAI();
        else { const v = $('#receiptForm [name=vendor]'); if (!v.value) v.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '); }
      };
      input.addEventListener('change', () => take(input.files[0]));
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
      drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('drag'); take(e.dataTransfer.files[0]); });
      $('#aiBtn').addEventListener('click', readWithAI);
      $('#receiptForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const submitMode = e.submitter && e.submitter.value;
        const f = Object.fromEntries(new FormData(e.target));
        const txn = { id: newId('RF', state.transactions), date: f.date, vendor: f.vendor, description: f.description || `${f.kind} upload`, category: f.category, method: f.method, amount: Number(f.amount), type: f.type, status: submitMode === 'confirm' ? 'Matched' : 'Needs review', reference: f.reference || '' };
        const doc = { id: newId('DOC', state.documents), name: `${f.vendor} ${f.kind.toLowerCase()}`, kind: f.kind, date: f.date, vendor: f.vendor, amount: Number(f.amount), txn: submitMode === 'confirm' ? txn.id : null };
        const upload = ui.upload;
        if (upload) { upload.kept = true; fileUrls[doc.id] = { url: upload.url, name: upload.name, image: upload.type.startsWith('image/') }; doc.file_type = upload.type; }
        state.transactions.push(txn); state.documents.push(doc);
        ui.upload = null;
        route();
        toast(submitMode === 'confirm' ? 'Saved and linked to a new transaction' : 'Saved for review');
        await persist(async () => {
          if (upload) {
            const safe = upload.name.replace(/[^\w.\-]+/g, '_').slice(-80);
            doc.file_path = `${wsId}/${doc.id}-${safe}`;
            check(await sb.storage.from('documents').upload(doc.file_path, upload.file, { contentType: upload.type || undefined }));
          }
          check(await sb.from('transactions').insert(txnRow(txn)));
          check(await sb.from('documents').insert(docRow(doc)));
        });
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
          if (rows.length > 1000) { toast('Please import at most 1,000 lines at a time.'); return; }
          ui.importRows = { file: file.name, source: $('#source').value, rows };
          route();
        };
        reader.readAsText(file);
      });
    }

    if (path === '/categories') {
      $('#catForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = String(new FormData(e.target).get('name')).trim();
        if (!name) return;
        if (state.categories.some((c) => c.toLowerCase() === name.toLowerCase())) { toast('That category already exists'); return; }
        state.categories.push(name); route(); toast('Category added');
        await persist(async () => check(await sb.from('categories').insert({ workspace_id: wsId, name })));
      });
    }

    if (path === '/team' && $('#inviteForm')) {
      $('#inviteForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        f.email = f.email.trim().toLowerCase();
        if (state.team.some((m) => m.email.toLowerCase() === f.email)) { toast('That person is already on the team'); return; }
        const m = { id: uuid(), ...f, status: 'Invited' };
        state.team.push(m); route();
        if (!isCloud()) { saveDemo(); toast(`${f.name} added as invited`); return; }
        const ok = await persist(async () => check(await sb.from('members').insert({ id: m.id, workspace_id: wsId, email: f.email, name: f.name, role: f.role, status: 'Invited' })));
        if (ok) sendEmail('invite', { member_id: m.id }, `Invite sent to ${f.email}`);
      });
    }

    if (path === '/settings') {
      $('#settingsForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        Object.assign(state.business, f);
        route(); toast('Settings saved');
        await persist(async () => check(await sb.from('workspaces').update({ name: f.name, owner_name: f.owner, currency: f.currency, fiscal_start: f.fiscalStart }).eq('id', wsId)));
      });
    }

    if (path === '/documents' && isCloud()) loadThumbs();

    view.onclick = async (e) => {
      const el = e.target.closest('[data-action],[data-txn],[data-open],[data-verify],[data-confirm],[data-reject],[data-unmatch],[data-make-txn],[data-doc],[data-docfilter],[data-remove-cat],[data-remove-member],[data-resend],[data-checkout]');
      if (!el) return;
      const d = el.dataset;
      if (d.txn) return openTxn(d.txn);
      if (d.open) return openTxn(d.open);
      if (d.verify) {
        const t = findTxn(d.verify); t.status = 'Verified'; route(); toast('Marked as verified');
        return persist(async () => check(await sb.from('transactions').update({ status: 'Verified' }).eq('id', t.id)));
      }
      if (d.confirm || d.reject) {
        const [docId, txnId] = (d.confirm || d.reject).split('|');
        if (d.confirm) {
          findDoc(docId).txn = txnId; findTxn(txnId).status = 'Matched'; route(); toast('Matched');
          return persist(async () => { check(await sb.from('documents').update({ txn_id: txnId }).eq('id', docId)); check(await sb.from('transactions').update({ status: 'Matched' }).eq('id', txnId)); });
        }
        state.rejected.push(docId + '|' + txnId); route(); toast('Suggestion rejected');
        return persist(async () => check(await sb.from('rejected_matches').insert({ workspace_id: wsId, document_id: docId, txn_id: txnId })));
      }
      if (d.unmatch) {
        const doc = findDoc(d.unmatch); const t = findTxn(doc.txn);
        if (t && t.status === 'Matched') t.status = 'Needs review';
        doc.txn = null; route(); toast('Unlinked');
        return persist(async () => { check(await sb.from('documents').update({ txn_id: null }).eq('id', doc.id)); if (t) check(await sb.from('transactions').update({ status: t.status }).eq('id', t.id)); });
      }
      if (d.makeTxn) {
        const doc = findDoc(d.makeTxn);
        const t = { id: newId('RF', state.transactions), date: doc.date, vendor: doc.vendor || doc.name, description: doc.name, category: 'Other', method: 'M-Pesa', amount: doc.amount, type: 'expense', status: 'Matched', reference: '' };
        state.transactions.push(t); doc.txn = t.id; route(); toast('Transaction created and matched');
        return persist(async () => { check(await sb.from('transactions').insert(txnRow(t))); check(await sb.from('documents').update({ txn_id: t.id }).eq('id', doc.id)); });
      }
      if (d.doc) return openDoc(d.doc);
      if (d.docfilter) { ui.docFilter = d.docfilter; return route(); }
      if (d.removeCat) {
        state.categories = state.categories.filter((c) => c !== d.removeCat); route(); toast('Category removed');
        return persist(async () => check(await sb.from('categories').delete().eq('workspace_id', wsId).eq('name', d.removeCat)));
      }
      if (d.removeMember) {
        const m = state.team[Number(d.removeMember)];
        state.team.splice(Number(d.removeMember), 1); route(); toast('Member removed');
        return persist(async () => check(await sb.from('members').delete().eq('id', m.id)));
      }
      if (d.resend) { const m = state.team[Number(d.resend)]; return sendEmail('invite', { member_id: m.id }, `Invite sent again to ${m.email}`); }
      if (d.checkout) return startCheckout(d.checkout);

      switch (d.action) {
        case 'add-txn': return openTxn(null);
        case 'export-txns': {
          const rows = [['Date', 'Vendor', 'Description', 'Category', 'Payment method', 'Amount', 'Type', 'Status', 'Reference']]
            .concat(state.transactions.map((t) => [t.date, t.vendor, t.description, t.category, t.method, t.amount, t.type, t.status, t.reference]));
          return download('receiptflow-transactions.csv', toCSV(rows));
        }
        case 'export-report': {
          const rows = [['Section', 'Item', `Amount (${cur()})`], ['Summary', 'Income', sum(income())], ['Summary', 'Expenses', sum(expenses())], ['Summary', 'Net profit', sum(income()) - sum(expenses())]]
            .concat(categoryTotals().filter((c) => c.total).map((c) => ['Expenses by category', c.name, c.total]));
          return download('receiptflow-report.csv', toCSV(rows));
        }
        case 'export-json': return download('receiptflow-data.json', JSON.stringify(state, null, 2), 'application/json');
        case 'print': return window.print();
        case 'email-report': return sendEmail('report', {}, 'Report sent to your email');
        case 'email-reminder': return sendEmail('review-reminder', {}, 'Reminder sent to your email');
        case 'change-password': return passwordModal('Change password');
        case 'sample-csv':
          return download('sample-mpesa-statement.csv', toCSV([['date', 'description', 'amount'], [today(), 'Naivas Supermarket', '-3450'], [today(), 'Payment from Zawadi Events', '42000'], [today(), 'Total Energies fuel', '-5200'], [today(), 'Airtime top-up', '-500']]));
        case 'cancel-import': ui.importRows = null; return route();
        case 'do-import': {
          const p = ui.importRows;
          const added = p.rows.map((r) => ({ id: uuid(), date: r.date, vendor: r.description, description: `Imported from ${p.source}`, category: 'Other', method: p.source.startsWith('M-Pesa') ? 'M-Pesa' : 'Bank transfer', amount: Math.abs(r.amount), type: r.amount > 0 ? 'income' : 'expense', status: 'Needs review', reference: '' }));
          if (!isCloud()) added.forEach((t, i) => { t.id = `RF-${2000 + state.transactions.length + i}`; });
          state.transactions.push(...added);
          const imp = { id: newId('IMP', state.imports), source: p.source, file: p.file, date: today(), rows: p.rows.length };
          state.imports.unshift(imp);
          ui.importRows = null; route(); toast(`${added.length} transactions imported for review`);
          return persist(async () => {
            check(await sb.from('transactions').insert(added.map(txnRow)));
            check(await sb.from('imports').insert({ id: imp.id, workspace_id: wsId, source: imp.source, file: imp.file, rows: imp.rows }));
          });
        }
        case 'load-sample': return loadSampleIntoCloud();
        case 'reset':
          if (window.confirm('Reset the demo to the sample data? Your demo changes in this browser will be lost.')) { state = freshDemo(); saveDemo(); route(); toast('Sample data restored'); }
          return;
      }
    };
  }

  async function sendEmail(kind, extra, okMsg) {
    toast('Sending…');
    const { error } = await sb.functions.invoke('send-email', { body: { kind, workspace_id: wsId, ...extra } });
    if (error) return toast(await errorMessage(error), 4500);
    toast(okMsg);
  }

  async function loadSampleIntoCloud() {
    const s = window.RF_DATA;
    const idMap = {};
    const txns = s.transactions.map((t) => { const id = uuid(); idMap[t.id] = id; return { ...t, id }; });
    const docs = s.documents.map((d) => ({ ...d, id: uuid(), txn: d.txn ? idMap[d.txn] : null, name: d.name }));
    state.transactions.push(...txns); state.documents.push(...docs);
    route(); toast('Sample data added');
    await persist(async () => { check(await sb.from('transactions').insert(txns.map(txnRow))); check(await sb.from('documents').insert(docs.map(docRow))); });
  }

  // ---------- Paddle ----------
  let paddleReady = false;
  function initPaddle() {
    if (paddleReady || !window.Paddle || !cfg.paddleClientToken) return paddleReady;
    try {
      if (cfg.paddleEnv !== 'production') window.Paddle.Environment.set('sandbox');
      window.Paddle.Initialize({
        token: cfg.paddleClientToken,
        eventCallback: (ev) => { if (ev && ev.name === 'checkout.completed') { toast('Payment received. Updating your plan…', 5000); waitForPlanChange(); } }
      });
      paddleReady = true;
    } catch (e) { console.error(e); }
    return paddleReady;
  }
  function startCheckout(planId) {
    const priceId = cfg.prices && cfg.prices[planId];
    if (!isCloud() || !priceId || !initPaddle()) { toast('Checkout isn’t available yet. Please try again later.', 4000); return; }
    window.Paddle.Checkout.open({
      items: [{ priceId, quantity: 1 }],
      customer: { email: session.user.email },
      customData: { workspace_id: wsId },
      settings: { displayMode: 'overlay', theme: 'light', successUrl: location.origin + '/#/billing' }
    });
  }
  async function waitForPlanChange() {
    const before = state.business.plan;
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const { data } = await sb.from('workspaces').select('plan, plan_status').eq('id', wsId).single();
      if (data && data.plan !== before) {
        state.business.plan = data.plan; state.business.planStatus = data.plan_status;
        route(); toast(`You’re on the ${data.plan} plan now. Thank you!`, 5000);
        return;
      }
    }
    toast('Payment done. Your plan will update in a minute; refresh if it doesn’t.', 6000);
  }

  // ---------- Start ----------
  let entering = false;
  async function enterCloud() {
    if (entering) return;
    entering = true;
    $('#loading').hidden = false; $('#landing').hidden = true;
    try {
      await loadCloud();
      mode = 'cloud';
      try { localStorage.removeItem(MODE_KEY); } catch (e) { /* ignore */ }
      if (LANDING_PATHS.includes(currentPath())) location.hash = '#/';
      route();
    } catch (e) {
      console.error(e);
      $('#loading').hidden = true;
      mode = null;
      ui.authTab = 'signin';
      showLanding();
      renderAuth(esc('Could not load your workspace: ' + (e.message || 'please try again')));
    } finally { entering = false; }
  }
  function enterDemo() {
    mode = 'demo';
    state = loadDemo();
    try { localStorage.setItem(MODE_KEY, 'demo'); } catch (e) { /* ignore */ }
    location.hash = '#/';
    route();
  }
  function leaveDemo() {
    mode = null; state = null;
    try { localStorage.removeItem(MODE_KEY); } catch (e) { /* ignore */ }
    location.hash = '#/signup';
    showLanding();
  }

  // Global events
  $('#modalClose').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(); document.body.classList.remove('nav-open'); $('#accountMenu').hidden = true; } });
  $('#menuBtn').addEventListener('click', () => document.body.classList.add('nav-open'));
  $('#scrim').addEventListener('click', () => document.body.classList.remove('nav-open'));
  $('#avatarBtn').addEventListener('click', (e) => { e.stopPropagation(); $('#accountMenu').hidden = !$('#accountMenu').hidden; });
  document.addEventListener('click', (e) => { if (!e.target.closest('.account')) $('#accountMenu').hidden = true; });
  $('#modePill').addEventListener('click', () => { if (!isCloud()) leaveDemo(); });
  $('#signOutBtn').addEventListener('click', async () => {
    if (!isCloud()) return leaveDemo();
    await sb.auth.signOut();
  });
  window.addEventListener('hashchange', () => {
    window.scrollTo(0, 0);
    if (currentPath() === '/demo') return enterDemo();
    route();
  });
  $('#contactLink').href = 'mailto:' + (cfg.contactEmail || 'hello@usereceiptflow.com');

  (async function start() {
    if (currentPath() === '/demo') return enterDemo();
    if (cloudReady) {
      sb.auth.onAuthStateChange((event, s) => {
        if (event === 'PASSWORD_RECOVERY') { session = s; setTimeout(() => passwordModal('Set a new password'), 300); }
        if (event === 'SIGNED_IN' && (!session || !mode || mode === 'demo')) { session = s; enterCloud(); }
        if (event === 'SIGNED_OUT') { session = null; mode = null; state = null; wsId = null; location.hash = '#/signin'; showLanding(); }
        if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') session = s;
      });
      const { data } = await sb.auth.getSession();
      if (data.session) { session = data.session; return enterCloud(); }
    }
    let wasDemo = false;
    try { wasDemo = localStorage.getItem(MODE_KEY) === 'demo'; } catch (e) { /* ignore */ }
    if (wasDemo || !cloudReady) {
      mode = 'demo'; state = loadDemo(); return route();
    }
    showLanding();
  })();
})();
