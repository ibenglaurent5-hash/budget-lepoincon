'use strict';

/* =========================================================
   Budget Mission — web app installable (PWA)
   Données stockées localement sur l'appareil (IndexedDB).
   ========================================================= */

const CATS = [
  { id: 'transport',   label: 'Transport',   icon: '🚆' },
  { id: 'hebergement', label: 'Hébergement', icon: '🏨' },
  { id: 'repas',       label: 'Repas',       icon: '🍽️' },
  { id: 'taxi',        label: 'Taxi / VTC',  icon: '🚕' },
  { id: 'carburant',   label: 'Carburant',   icon: '⛽' },
  { id: 'divers',      label: 'Divers',      icon: '📦' },
];
const catOf = id => CATS.find(c => c.id === id) || CATS[CATS.length - 1];

const CURRENCIES = [
  ['XAF', 'Franc CFA – Afrique centrale (BEAC)'], ['XOF', 'Franc CFA – Afrique de l’Ouest (BCEAO)'], ['EUR', 'Euro (€)'],
  ['USD', 'Dollar US ($)'], ['CAD', 'Dollar canadien'], ['CHF', 'Franc suisse'],
  ['GBP', 'Livre sterling (£)'], ['MAD', 'Dirham marocain'], ['TND', 'Dinar tunisien'], ['DZD', 'Dinar algérien'],
];

/* ---------------- Base de données (IndexedDB) ---------------- */
const db = (() => {
  let opening;
  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const req = indexedDB.open('budget-mission', 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          d.createObjectStore('missions', { keyPath: 'id' });
          d.createObjectStore('expenses', { keyPath: 'id' }).createIndex('mission', 'missionId');
          d.createObjectStore('photos');   // clé = id de la dépense, valeur = Blob
          d.createObjectStore('settings'); // clé = 'app'
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return opening;
  }
  async function run(stores, mode, fn) {
    const d = await open();
    return new Promise((resolve, reject) => {
      const t = d.transaction(stores, mode);
      const out = fn(t);
      t.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Transaction annulée'));
    });
  }
  return {
    all: s => run(s, 'readonly', t => t.objectStore(s).getAll()),
    get: (s, k) => run(s, 'readonly', t => t.objectStore(s).get(k)),
    put: (s, v, k) => run(s, 'readwrite', t => k === undefined ? t.objectStore(s).put(v) : t.objectStore(s).put(v, k)),
    del: (s, k) => run(s, 'readwrite', t => t.objectStore(s).delete(k)),
    photoKeys: () => run('photos', 'readonly', t => t.objectStore('photos').getAllKeys()),
    byMission: id => run('expenses', 'readonly', t => t.objectStore('expenses').index('mission').getAll(id)),
    deleteMission: (id, expenseIds) => run(['missions', 'expenses', 'photos'], 'readwrite', t => {
      t.objectStore('missions').delete(id);
      for (const e of expenseIds) { t.objectStore('expenses').delete(e); t.objectStore('photos').delete(e); }
    }),
    clearAll: () => run(['missions', 'expenses', 'photos'], 'readwrite', t => {
      t.objectStore('missions').clear(); t.objectStore('expenses').clear(); t.objectStore('photos').clear();
    }),
  };
})();

let settings = { currency: 'XAF', name: '' };
const NO_DECIMALS = ['XOF', 'XAF'];
const decimals = () => NO_DECIMALS.includes(settings.currency) ? 0 : 2;
const curLabel = () => NO_DECIMALS.includes(settings.currency) ? 'FCFA' : settings.currency;
const amountPlaceholder = () => decimals() ? '0,00' : '0';
async function loadSettings() {
  const s = await db.get('settings', 'app');
  if (s) settings = { ...settings, ...s };
}

/* ---------------- Utilitaires ---------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const parseAmount = v => {
  const n = parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
  const f = 10 ** decimals();
  return Number.isFinite(n) ? Math.round(n * f) / f : NaN;
};
function money(n) {
  const d = decimals();
  if (!d) return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(n || 0)) + ' FCFA';
  try { return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: settings.currency }).format(n || 0); }
  catch { return (n || 0).toFixed(2) + ' ' + settings.currency; }
}
function plainNumber(n) { // pour le CSV (virgule décimale, sans séparateur de milliers)
  return (n || 0).toFixed(decimals()).replace('.', ',');
}
function fmtDate(iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', opts);
}
function dayCount(m) {
  if (!m.start || !m.end) return 0;
  const a = new Date(m.start), b = new Date(m.end);
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}
const sum = list => list.reduce((s, e) => s + (e.amount || 0), 0);

let objectUrls = [];
function blobUrl(blob) { const u = URL.createObjectURL(blob); objectUrls.push(u); return u; }
function revokeUrls() { objectUrls.forEach(u => URL.revokeObjectURL(u)); objectUrls = []; }

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

function compressImage(file, max = 1600, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? resolve(b) : reject(new Error('Compression impossible')), 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible')); };
    img.src = url;
  });
}

function showPhoto(src) {
  const v = document.createElement('div');
  v.className = 'viewer';
  v.innerHTML = `<button type="button">Fermer</button><img alt="Justificatif" src="${src}">`;
  v.addEventListener('click', () => v.remove());
  document.body.appendChild(v);
}

async function shareOrDownload(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// Budget d'une mission = budget initial + ajouts de budget (compléments reçus en cours de mission)
const topupsOf = m => [...(m.topups || [])].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
const totalBudget = m => (m.budget || 0) + sum(m.topups || []);
const overrunOf = (m, spent) => Math.max(0, spent - totalBudget(m));

// Bandeau d'alerte : dépassement (rouge) ou budget presque épuisé (orange)
function budgetAlert(m, spent) {
  const b = totalBudget(m);
  const over = overrunOf(m, spent);
  if (over > 0) {
    return `<div class="alert over">⚠️ <div><b>Budget dépassé de ${money(over)}</b><br>
      ${b > 0 ? `Dépenses à ${Math.round(spent / b * 100)} % du budget.` : ''} Ajoute un complément de budget ou signale-le à ton responsable.</div></div>`;
  }
  if (b > 0 && spent / b >= 0.85) {
    return `<div class="alert warn">⚠️ <div><b>Attention : ${Math.round(spent / b * 100)} % du budget utilisé</b><br>Il reste ${money(b - spent)}.</div></div>`;
  }
  return '';
}

function budgetBar(spent, budget) {
  const pct = budget > 0 ? spent / budget : 0;
  const cls = pct > 1 ? 'over' : pct > 0.85 ? 'warn' : '';
  return `<div class="bar ${cls}"><span style="width:${Math.min(100, pct * 100).toFixed(1)}%"></span></div>`;
}

/* ---------------- Mise en page ---------------- */
function layout({ title, back, right = '', body, fab }) {
  app.innerHTML = `
    <header class="topbar">
      <div class="left">${back ? `<a class="linkbtn" href="${back}">‹ Retour</a>` : `<a class="linkbtn" href="#/reglages" aria-label="Réglages">⚙︎</a>`}</div>
      <h1>${esc(title)}</h1>
      <div class="right">${right}</div>
    </header>
    <main>${body}</main>
    ${fab ? `<a class="fab" href="${fab}" aria-label="Ajouter">+</a>` : ''}`;
  window.scrollTo(0, 0);
}

/* ---------------- Écran : liste des missions ---------------- */
async function viewHome() {
  const [missions, expenses] = await Promise.all([db.all('missions'), db.all('expenses')]);
  missions.sort((a, b) => (b.start || '').localeCompare(a.start || '') || b.createdAt - a.createdAt);

  const allBudgets = missions.reduce((s, m) => s + totalBudget(m), 0);
  const hero = `
    <div class="brand-hero">
      <img class="bh-logo" src="report/logo.png" alt="">
      <div style="min-width:0">
        <img class="bh-nom" src="report/nom.png" alt="Lepoinçon">
        <div class="bh-sub">Budget de mission</div>
      </div>
      ${missions.length ? `<div class="bh-stats">${missions.length} mission${missions.length > 1 ? 's' : ''}<b>${money(allBudgets)}</b></div>` : ''}
    </div>`;

  const body = hero + (missions.length ? missions.map(m => {
    const spent = sum(expenses.filter(e => e.missionId === m.id));
    const b = totalBudget(m);
    const rest = b - spent;
    const dates = m.start ? `${fmtDate(m.start)}${m.end && m.end !== m.start ? ' → ' + fmtDate(m.end) : ''}` : '';
    return `
      <a class="card mission-card${rest < 0 ? ' is-over' : ''}" href="#/mission/${m.id}">
        <div class="head"><h2>${esc(m.name)}</h2><span class="${rest < 0 ? 'neg' : 'pos'}" style="font-weight:600">${money(rest)}</span></div>
        <div class="meta">${esc([m.place, dates].filter(Boolean).join(' · ')) || '&nbsp;'}</div>
        ${rest < 0 ? `<div class="badge-over">⚠️ Dépassement de ${money(-rest)}</div>` : ''}
        ${budgetBar(spent, b)}
        <div class="bar-legend"><span>Dépensé ${money(spent)}</span><span>Budget ${money(b)}</span></div>
      </a>`;
  }).join('') : `
    <div class="empty">
      <div class="big">🧳</div>
      <p><b>Aucune mission pour l'instant</b></p>
      <p>Appuie sur <b>+</b> pour créer ta première mission et définir son budget.</p>
    </div>`);

  layout({ title: 'Mes missions', body, fab: '#/mission/nouvelle' });
}

/* ---------------- Écran : formulaire mission ---------------- */
async function viewMissionForm(id) {
  const m = id ? await db.get('missions', id) : null;
  if (id && !m) return go('#/');
  const v = m || { name: '', place: '', start: today(), end: today(), budget: '', notes: '' };

  layout({
    title: m ? 'Modifier la mission' : 'Nouvelle mission',
    back: m ? `#/mission/${m.id}` : '#/',
    right: `<button class="linkbtn" form="f" type="submit"><b>OK</b></button>`,
    body: `
      <form id="f" autocomplete="off">
        <div class="list">
          <label class="field"><span>Nom de la mission *</span><input name="name" required value="${esc(v.name)}" placeholder="ex. Mission de supervision"></label>
          <label class="field"><span>Destination</span><input name="place" value="${esc(v.place)}" placeholder="Ville, pays"></label>
          <div class="two">
            <label class="field"><span>Début</span><input type="date" name="start" value="${esc(v.start)}"></label>
            <label class="field"><span>Fin</span><input type="date" name="end" value="${esc(v.end)}"></label>
          </div>
        </div>
        <div class="list">
          <label class="field big"><span>Budget initial alloué (${curLabel()}) *</span><input name="budget" inputmode="decimal" required value="${v.budget === '' ? '' : esc(String(v.budget).replace('.', ','))}" placeholder="${amountPlaceholder()}"></label>
        </div>
        <div class="list">
          <label class="field"><span>Notes</span><textarea name="notes" placeholder="Ordre de mission, référence projet…">${esc(v.notes)}</textarea></label>
        </div>
        <button class="btn" type="submit">${m ? 'Enregistrer' : 'Créer la mission'}</button>
      </form>`,
  });

  $('#f').addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const budget = parseAmount(f.get('budget'));
    if (!f.get('name').trim()) return toast('Indique un nom de mission');
    if (!(budget >= 0)) return toast('Budget invalide');
    if (f.get('start') && f.get('end') && f.get('end') < f.get('start')) return toast('La date de fin est avant le début');
    const rec = {
      ...(m || { id: uid(), createdAt: Date.now() }),
      name: f.get('name').trim(), place: f.get('place').trim(),
      start: f.get('start'), end: f.get('end'), budget, notes: f.get('notes').trim(),
    };
    await db.put('missions', rec);
    toast(m ? 'Mission enregistrée' : 'Mission créée');
    go(`#/mission/${rec.id}`, true);
  });
}

/* ---------------- Écran : détail d'une mission ---------------- */
async function viewMission(id) {
  const m = await db.get('missions', id);
  if (!m) return go('#/');
  const expenses = await db.byMission(id);
  expenses.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const photoIds = new Set(await db.photoKeys());

  const spent = sum(expenses);
  const budget = totalBudget(m);
  const rest = budget - spent;
  const days = dayCount(m);
  const tops = topupsOf(m);
  const toRefund = sum(expenses.filter(e => e.personal));

  const byCat = CATS.map(c => ({ ...c, total: sum(expenses.filter(e => e.category === c.id)) })).filter(c => c.total > 0)
    .sort((a, b) => b.total - a.total);

  const rows = await Promise.all(expenses.map(async e => {
    const c = catOf(e.category);
    let lead = `<div class="ico">${c.icon}</div>`;
    if (photoIds.has(e.id)) {
      const blob = await db.get('photos', e.id);
      if (blob) lead = `<img class="thumb" alt="" src="${blobUrl(blob)}">`;
    }
    return `
      <a class="row" href="#/depense/${e.id}">
        ${lead}
        <div class="main">
          <div class="title">${esc(e.description || c.label)}</div>
          <div class="sub">${fmtDate(e.date, { day: 'numeric', month: 'short' })} · ${c.label}${e.personal ? ' · à rembourser' : ''}</div>
        </div>
        <div class="amount">${money(e.amount)}</div>
      </a>`;
  }));

  layout({
    title: m.name,
    back: '#/',
    right: `<a class="linkbtn" href="#/mission/${m.id}/modifier">Modifier</a>`,
    fab: `#/mission/${m.id}/depense`,
    body: `
      ${budgetAlert(m, spent)}
      <div class="card summary-card">
        <div class="small" style="margin-bottom:10px">${esc([m.place, m.start ? fmtDate(m.start) + (m.end && m.end !== m.start ? ' → ' + fmtDate(m.end) : '') : ''].filter(Boolean).join(' · '))}</div>
        <div class="stats">
          <div><div class="lbl">Budget</div><div class="val">${money(budget)}</div></div>
          <div><div class="lbl">Dépensé</div><div class="val">${money(spent)}</div></div>
          <div><div class="lbl">${rest < 0 ? 'Dépassement' : 'Reste'}</div><div class="val ${rest < 0 ? 'neg' : 'pos'}">${money(rest < 0 ? -rest : rest)}</div></div>
        </div>
        ${budgetBar(spent, budget)}
        <div class="bar-legend">
          <span>${budget > 0 ? Math.round(spent / budget * 100) + ' % utilisé' : ''}</span>
          <span>${days ? `${days} j · ${money(budget / days)}/j prévu` : ''}</span>
        </div>
        ${toRefund > 0 ? `<div class="small" style="margin-top:10px">Avancé personnellement (à rembourser) : <b>${money(toRefund)}</b></div>` : ''}
      </div>

      <div class="section-title">Budget</div>
      <div class="list">
        <a class="row" href="#/mission/${m.id}/modifier">
          <div class="ico">💼</div>
          <div class="main"><div class="title">Budget initial</div><div class="sub">${m.start ? fmtDate(m.start) : 'Alloué à la création'}</div></div>
          <div class="amount">${money(m.budget)}</div>
        </a>
        ${tops.map(t => `
          <a class="row" href="#/mission/${m.id}/budget/${t.id}">
            <div class="ico">➕</div>
            <div class="main"><div class="title">${esc(t.note || 'Complément de budget')}</div><div class="sub">${fmtDate(t.date)}</div></div>
            <div class="amount pos">+${money(t.amount)}</div>
          </a>`).join('')}
        ${tops.length ? `<div class="row"><div class="main"><b>Budget total</b></div><div class="amount">${money(budget)}</div></div>` : ''}
      </div>
      <a class="btn secondary" href="#/mission/${m.id}/budget">➕ Ajouter au budget</a>

      ${byCat.length ? `
        <div class="section-title">Par catégorie</div>
        <div class="card">
          ${byCat.map(c => `
            <div class="cat-line">
              <div class="top"><span>${c.icon} ${c.label}</span><b>${money(c.total)}</b></div>
              <div class="bar"><span style="width:${(c.total / spent * 100).toFixed(1)}%"></span></div>
            </div>`).join('')}
        </div>` : ''}

      <div class="section-title">Dépenses (${expenses.length})</div>
      ${expenses.length ? `<div class="list">${rows.join('')}</div>` : `
        <div class="empty"><div class="big">🧾</div><p>Aucune dépense. Appuie sur <b>+</b> pour en ajouter une.</p></div>`}

      ${expenses.length ? `
        <div class="section-title">Note de frais</div>
        <div class="btn-grid" style="margin-bottom:10px">
          <button class="btn secondary" id="pdf" type="button">📄 PDF</button>
          <button class="btn secondary" id="csv" type="button">📊 Excel (CSV)</button>
        </div>` : ''}

      <button class="btn danger" id="del" type="button" style="margin-top:24px">Supprimer la mission</button>`,
  });

  app.querySelectorAll('img.thumb').forEach(img => img.addEventListener('click', ev => {
    ev.preventDefault(); showPhoto(img.src);
  }));
  $('#del').addEventListener('click', async () => {
    if (!confirm(`Supprimer « ${m.name} » et ses ${expenses.length} dépense(s) ? Cette action est définitive.`)) return;
    await db.deleteMission(m.id, expenses.map(e => e.id));
    toast('Mission supprimée');
    go('#/', true);
  });
  $('#csv')?.addEventListener('click', () => exportCsv(m, expenses));
  $('#pdf')?.addEventListener('click', () => printReport(m, expenses));
}

/* ---------------- Écran : ajout / modification d'un complément de budget ---------------- */
async function viewTopupForm(missionId, topupId) {
  const m = await db.get('missions', missionId);
  if (!m) return go('#/');
  const t = topupId ? (m.topups || []).find(x => x.id === topupId) : null;
  if (topupId && !t) return go(`#/mission/${m.id}`);
  const v = t || { amount: '', date: today(), note: '' };

  layout({
    title: t ? 'Modifier l’ajout' : 'Ajouter au budget',
    back: `#/mission/${m.id}`,
    right: `<button class="linkbtn" form="f" type="submit"><b>OK</b></button>`,
    body: `
      <p class="small" style="margin:0 4px 12px">Budget actuel de « ${esc(m.name)} » : <b>${money(totalBudget(m))}</b></p>
      <form id="f" autocomplete="off">
        <div class="list">
          <label class="field big"><span>Montant ajouté (${curLabel()}) *</span><input name="amount" inputmode="decimal" required value="${v.amount === '' ? '' : esc(String(v.amount).replace('.', ','))}" placeholder="${amountPlaceholder()}"></label>
          <label class="field"><span>Date</span><input type="date" name="date" value="${esc(v.date)}"></label>
          <label class="field"><span>Motif</span><input name="note" value="${esc(v.note)}" placeholder="ex. Complément accordé par la direction"></label>
        </div>
        <button class="btn" type="submit">${t ? 'Enregistrer' : 'Ajouter au budget'}</button>
        ${t ? '<button class="btn danger" type="button" id="del">Supprimer cet ajout</button>' : ''}
      </form>`,
  });

  $('#f').addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const amount = parseAmount(f.get('amount'));
    if (!(amount > 0)) return toast('Indique un montant valide');
    const rec = { ...(t || { id: uid() }), amount, date: f.get('date') || today(), note: f.get('note').trim() };
    const fresh = await db.get('missions', m.id);
    fresh.topups = [...(fresh.topups || []).filter(x => x.id !== rec.id), rec];
    await db.put('missions', fresh);
    toast(`Budget porté à ${money(totalBudget(fresh))}`);
    go(`#/mission/${m.id}`, true);
  });
  $('#del')?.addEventListener('click', async () => {
    if (!confirm('Supprimer cet ajout de budget ?')) return;
    const fresh = await db.get('missions', m.id);
    fresh.topups = (fresh.topups || []).filter(x => x.id !== t.id);
    await db.put('missions', fresh);
    toast('Ajout supprimé');
    go(`#/mission/${m.id}`, true);
  });
}

/* ---------------- Écran : formulaire dépense ---------------- */
async function viewExpenseForm({ missionId, expenseId }) {
  let e = null;
  if (expenseId) {
    e = await db.get('expenses', expenseId);
    if (!e) return go('#/');
    missionId = e.missionId;
  }
  const m = await db.get('missions', missionId);
  if (!m) return go('#/');
  const existingPhoto = e ? await db.get('photos', e.id) : null;

  let defaultDate = today();
  if (m.start && defaultDate < m.start) defaultDate = m.start;
  if (m.end && defaultDate > m.end) defaultDate = m.end;
  const v = e || { amount: '', date: defaultDate, category: 'repas', description: '', personal: false };

  // état de la photo : undefined = inchangée, null = supprimée, Blob = nouvelle
  let newPhoto;
  let saving = false;

  layout({
    title: e ? 'Modifier la dépense' : 'Nouvelle dépense',
    back: `#/mission/${m.id}`,
    right: `<button class="linkbtn" form="f" type="submit"><b>OK</b></button>`,
    body: `
      <form id="f" autocomplete="off">
        <div class="list">
          <label class="field big"><span>Montant (${curLabel()}) *</span><input name="amount" inputmode="decimal" required value="${v.amount === '' ? '' : esc(String(v.amount).replace('.', ','))}" placeholder="${amountPlaceholder()}"></label>
          <label class="field"><span>Date</span><input type="date" name="date" value="${esc(v.date)}"></label>
        </div>
        <div class="section-title">Catégorie</div>
        <div class="list"><div class="chips">
          ${CATS.map(c => `<label><input type="radio" name="category" value="${c.id}" ${v.category === c.id ? 'checked' : ''}><span class="chip"><b>${c.icon}</b>${c.label}</span></label>`).join('')}
        </div></div>
        <div class="list">
          <label class="field"><span>Description</span><input name="description" value="${esc(v.description)}" placeholder="ex. Car aller, hôtel 2 nuits…"></label>
          <label class="field check"><span>Avancé personnellement (à rembourser)</span><input type="checkbox" name="personal" ${v.personal ? 'checked' : ''}></label>
        </div>
        <div class="section-title">Justificatif</div>
        <div class="list"><div class="photo-box">
          <div id="preview">${existingPhoto ? `<img alt="Justificatif" src="${blobUrl(existingPhoto)}">` : ''}</div>
          <div class="photo-actions">
            <label>📷 ${existingPhoto ? 'Remplacer' : 'Ajouter une photo'}<input type="file" accept="image/*" id="photo"></label>
            <button type="button" id="rmphoto" ${existingPhoto ? '' : 'hidden'}>Retirer</button>
          </div>
        </div></div>
        <button class="btn" type="submit">${e ? 'Enregistrer' : 'Ajouter la dépense'}</button>
        ${e ? '<button class="btn danger" type="button" id="del">Supprimer la dépense</button>' : ''}
      </form>`,
  });

  const preview = $('#preview');
  preview.addEventListener('click', ev => { if (ev.target.tagName === 'IMG') showPhoto(ev.target.src); });
  $('#photo').addEventListener('change', async ev => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      toast('Traitement de la photo…');
      newPhoto = await compressImage(file);
      preview.innerHTML = `<img alt="Justificatif" src="${blobUrl(newPhoto)}">`;
      $('#rmphoto').hidden = false;
    } catch (err) { toast(err.message); }
    ev.target.value = '';
  });
  $('#rmphoto').addEventListener('click', () => {
    newPhoto = null; preview.innerHTML = ''; $('#rmphoto').hidden = true;
  });

  $('#f').addEventListener('submit', async ev => {
    ev.preventDefault();
    if (saving) return;
    const f = new FormData(ev.target);
    const amount = parseAmount(f.get('amount'));
    if (!(amount > 0)) return toast('Indique un montant valide');
    saving = true;
    const rec = {
      ...(e || { id: uid(), missionId: m.id, createdAt: Date.now() }),
      amount, date: f.get('date') || today(), category: f.get('category') || 'divers',
      description: f.get('description').trim(), personal: f.get('personal') === 'on',
    };
    await db.put('expenses', rec);
    if (newPhoto) await db.put('photos', newPhoto, rec.id);
    else if (newPhoto === null) await db.del('photos', rec.id);
    const over = overrunOf(m, sum(await db.byMission(m.id)));
    toast(over > 0 ? `⚠️ Budget dépassé de ${money(over)}` : (e ? 'Dépense enregistrée' : 'Dépense ajoutée'));
    go(`#/mission/${m.id}`, true);
  });

  $('#del')?.addEventListener('click', async () => {
    if (!confirm('Supprimer cette dépense ?')) return;
    await db.del('expenses', e.id);
    await db.del('photos', e.id);
    toast('Dépense supprimée');
    go(`#/mission/${m.id}`, true);
  });
}

/* ---------------- Exports ---------------- */
async function exportCsv(m, expenses) {
  const withPhoto = new Set(await db.photoKeys());
  const q = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const d = iso => iso ? iso.split('-').reverse().join('/') : '';
  const spent = sum(expenses);
  const budget = totalBudget(m);
  const over = overrunOf(m, spent);
  const lines = [
    [q('NOTE DE FRAIS'), q(m.name)].join(';'),
    [q('Missionnaire'), q(settings.name)].join(';'),
    [q('Destination'), q(m.place)].join(';'),
    [q('Période'), q(m.start ? `du ${d(m.start)} au ${d(m.end || m.start)}` : '')].join(';'),
    [q('Durée (jours)'), dayCount(m) || ''].join(';'),
    [q('Notes'), q(m.notes)].join(';'),
    '',
    [q('BUDGET'), q('Date'), q('Désignation'), q(`Montant (${curLabel()})`)].join(';'),
    ['', q(d(m.start)), q('Budget initial'), plainNumber(m.budget)].join(';'),
    ...topupsOf(m).map(t => ['', q(d(t.date)), q(t.note || 'Complément de budget'), plainNumber(t.amount)].join(';')),
    ['', '', q('Budget total'), plainNumber(budget)].join(';'),
    '',
    ['N°', 'Date', 'Catégorie', 'Description', 'Avancé personnellement', 'Justificatif', `Montant (${curLabel()})`].map(q).join(';'),
    ...[...expenses].sort((a, b) => a.date.localeCompare(b.date)).map((e, i) => [
      i + 1, q(d(e.date)), q(catOf(e.category).label), q(e.description),
      q(e.personal ? 'Oui' : 'Non'), q(withPhoto.has(e.id) ? 'Oui' : 'Non'), plainNumber(e.amount),
    ].join(';')),
    '',
    [q('RÉCAPITULATIF'), '', '', '', '', '', ''].join(';'),
    [q('Budget total'), '', '', '', '', '', plainNumber(budget)].join(';'),
    [q('Total dépensé'), '', '', '', '', '', plainNumber(spent)].join(';'),
    [q('Total à rembourser'), '', '', '', '', '', plainNumber(sum(expenses.filter(e => e.personal)))].join(';'),
    [q('Reste'), '', '', '', '', '', plainNumber(budget - spent)].join(';'),
    ...(over > 0 ? [[q('DÉPASSEMENT DE BUDGET'), '', '', '', '', '', plainNumber(over)].join(';')] : []),
  ];
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  shareOrDownload(blob, `note-de-frais-${slug(m.name)}.csv`);
}
const slug = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'mission';

// En-tête et pied de page de l'entreprise (repris du modèle Word « ENTETE LEPOINCON »)
const REPORT_HEADER = `
  <header class="rh">
    <div class="rh-top">
      <img class="rh-logo" src="report/logo.png" alt="">
      <img class="rh-nom" src="report/nom.png" alt="Lepoinçon">
      <span class="rh-sarl">SARL</span>
      <span class="rh-slogan">L’Ingénierie au service de la Performance</span>
    </div>
    <div class="rh-activites">Études Stratégiques – Ingénierie Industrielle – Sécurité Incendie – Formation</div>
  </header>`;
const REPORT_FOOTER = `
  <footer class="rf">
    <div>LEPOINÇON SARL Tel : (+237) 698 778 772 / 677 339 908 Email : <span class="rf-mail">contact@lepoin.com</span> BP. : 4621 Douala, Cameroun face centrale thermique</div>
    <div>RC/DLN/2023/B/1377- CC No: M062318327357E Agrément MINMIDT N° : AR 000025/A/MINMIDT/SG/DI DU 03/02/2023</div>
  </footer>`;

/* ---------------- Graphiques du rapport (SVG, imprimables) ---------------- */
const CH = { ink: '#10213a', muted: '#5f6f82', grid: '#e3e9ef', bar: '#0084c7', budget: '#002060', over: '#d1242f', overSoft: '#fde7e9' };
const svgText = (x, y, t, o = {}) => `<text x="${x}" y="${y}" font-size="${o.size || 11}" fill="${o.fill || CH.ink}" text-anchor="${o.anchor || 'start'}" font-weight="${o.weight || 'normal'}" font-family="Arial, Helvetica, sans-serif">${esc(t)}</text>`;
function shortMoney(n) {
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  if (a >= 1e6) return s + (a / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' M';
  if (a >= 1e3) return s + Math.round(a / 1e3).toLocaleString('fr-FR') + ' k';
  return s + Math.round(a).toLocaleString('fr-FR');
}
function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(k => k * p).find(x => x >= v);
}
// barre horizontale avec extrémité droite arrondie (4px), ancrée à gauche
const hbar = (x, y, w, h, fill) => w <= 0 ? '' : w < 5
  ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`
  : `<path d="M${x},${y}H${x + w - 4}Q${x + w},${y} ${x + w},${y + 4}V${y + h - 4}Q${x + w},${y + h} ${x + w - 4},${y + h}H${x}Z" fill="${fill}"/>`;

// 1. Budget total vs dépensé (la part en dépassement en rouge)
function chartBudget(budget, spent) {
  const W = 640, L = 120, R = 130, bh = 22, max = Math.max(budget, spent) || 1, sc = (W - L - R) / max;
  const over = Math.max(0, spent - budget);
  const inBudget = spent - over;
  let s = `<svg viewBox="0 0 ${W} 96" width="100%" role="img" aria-label="Budget total ${money(budget)}, dépensé ${money(spent)}">`;
  s += svgText(L - 8, 30, 'Budget total', { anchor: 'end' }) + hbar(L, 15, budget * sc, bh, CH.budget) + svgText(L + budget * sc + 6, 30, money(budget), { weight: 'bold' });
  s += svgText(L - 8, 72, 'Total dépensé', { anchor: 'end' });
  if (over > 0) {
    s += `<rect x="${L}" y="57" width="${inBudget * sc}" height="${bh}" fill="${CH.bar}"/>`;
    s += hbar(L + inBudget * sc + 2, 57, over * sc - 2, bh, CH.over);
  } else s += hbar(L, 57, spent * sc, bh, CH.bar);
  s += svgText(L + spent * sc + 6, 72, money(spent), { weight: 'bold' });
  s += `<line x1="${L + budget * sc}" x2="${L + budget * sc}" y1="8" y2="88" stroke="${CH.budget}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
  return s + '</svg>';
}

// 2. Dépenses par catégorie, triées
function chartCategories(list, spent) {
  const rows = CATS.map(c => ({ c, t: sum(list.filter(e => e.category === c.id)) })).filter(x => x.t > 0).sort((a, b) => b.t - a.t);
  const W = 640, L = 120, R = 150, bh = 16, gap = 10, H = rows.length * (bh + gap) + 6, sc = (W - L - R) / (rows[0]?.t || 1);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Dépenses par catégorie">`;
  rows.forEach((r, i) => {
    const y = 4 + i * (bh + gap);
    s += svgText(L - 8, y + 12, r.c.label, { anchor: 'end' }) + hbar(L, y, r.t * sc, bh, CH.bar)
      + svgText(L + r.t * sc + 6, y + 12, `${money(r.t)} (${spent > 0 ? Math.round(r.t / spent * 100) : 0} %)`, { fill: CH.muted });
  });
  return s + '</svg>';
}

// 3. Évolution cumulée des dépenses jour par jour, avec la ligne du budget
function chartCumulative(m, list, budget) {
  const dates = list.map(e => e.date).sort();
  const start = m.start && m.start < dates[0] ? m.start : dates[0];
  const endCand = [m.end, dates[dates.length - 1]].filter(Boolean).sort();
  const end = endCand[endCand.length - 1];
  const toDay = iso => { const [y, mo, d] = iso.split('-').map(Number); return Date.UTC(y, mo - 1, d) / 864e5; };
  const d0 = toDay(start), nDays = Math.max(1, toDay(end) - d0);
  const W = 640, H = 220, L = 58, R = 16, T = 14, B = 34;
  const total = sum(list);
  const yMax = niceMax(Math.max(budget, total) * 1.05);
  const x = iso => L + (toDay(iso) - d0) / nDays * (W - L - R);
  const y = v => T + (1 - v / yMax) * (H - T - B);
  // cumul par date
  const byDate = {};
  list.forEach(e => { byDate[e.date] = (byDate[e.date] || 0) + e.amount; });
  let cum = 0;
  const pts = [[start, 0], ...Object.keys(byDate).sort().map(dt => [dt, cum += byDate[dt]])];
  let path = `M${x(pts[0][0])},${y(0)}`;
  pts.slice(1).forEach(([dt, v], i) => { path += `H${x(dt)}V${y(v)}`; });
  path += `H${x(end)}`;
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Évolution cumulée des dépenses">`;
  for (let k = 0; k <= 4; k++) {
    const v = yMax * k / 4;
    s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${CH.grid}" stroke-width="1"/>` + svgText(L - 6, y(v) + 4, shortMoney(v), { anchor: 'end', size: 10, fill: CH.muted });
  }
  if (total > budget) s += `<rect x="${L}" y="${T}" width="${W - L - R}" height="${y(budget) - T}" fill="${CH.overSoft}"/>`;
  s += `<path d="${path}V${y(0)}H${x(pts[0][0])}Z" fill="${CH.bar}" fill-opacity=".12"/>`;
  s += `<path d="${path}" fill="none" stroke="${CH.bar}" stroke-width="2"/>`;
  pts.slice(1).forEach(([dt, v]) => { s += `<circle cx="${x(dt)}" cy="${y(v)}" r="4" fill="${v > budget ? CH.over : CH.bar}" stroke="#fff" stroke-width="2"/>`; });
  s += `<line x1="${L}" x2="${W - R}" y1="${y(budget)}" y2="${y(budget)}" stroke="${CH.budget}" stroke-width="1.5" stroke-dasharray="5 4"/>`;
  s += `<rect x="${L + 4}" y="${y(budget) - 15}" width="118" height="13" fill="#fff" fill-opacity=".85"/>`
    + svgText(L + 6, y(budget) - 5, `Budget ${money(budget)}`, { size: 10, weight: 'bold', fill: CH.budget });
  const last = pts[pts.length - 1];
  s += svgText(Math.min(x(last[0]) + 8, W - R - 4), y(last[1]) + (last[1] > budget * 0.92 && last[1] < budget * 1.08 ? 16 : -8), `Dépensé ${money(last[1])}`, { anchor: x(last[0]) > W - 160 ? 'end' : 'start', size: 10, weight: 'bold', fill: last[1] > budget ? CH.over : CH.ink });
  // axe des dates : début, fin, et quelques repères
  const ticks = Math.min(nDays, 6);
  for (let k = 0; k <= ticks; k++) {
    const dd = new Date((d0 + Math.round(nDays * k / ticks)) * 864e5);
    const iso = dd.toISOString().slice(0, 10);
    s += svgText(x(iso), H - B + 16, fmtDate(iso, { day: '2-digit', month: '2-digit' }), { anchor: k === 0 ? 'start' : k === ticks ? 'end' : 'middle', size: 10, fill: CH.muted });
  }
  s += `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="${CH.muted}" stroke-width="1"/>`;
  return s + '</svg>';
}

function chartsPage(m, list) {
  const spent = sum(list), budget = totalBudget(m), over = overrunOf(m, spent);
  return `
    <h1>Graphiques récapitulatifs — ${esc(m.name)}</h1>
    <div class="meta">${budget > 0 ? `${Math.round(spent / budget * 100)} % du budget utilisé` : ''}${over > 0 ? ` · <b class="over-txt">⚠ dépassement de ${money(over)}</b>` : ` · reste ${money(budget - spent)}`}</div>
    <h2 class="recap-title">Budget et dépenses</h2>
    <div class="chart">${chartBudget(budget, spent)}
      <div class="legend"><span><i style="background:${CH.budget}"></i>Budget total</span><span><i style="background:${CH.bar}"></i>Dépensé dans le budget</span>${over > 0 ? `<span><i style="background:${CH.over}"></i>Dépassement</span>` : ''}</div></div>
    <h2 class="recap-title">Dépenses par catégorie</h2>
    <div class="chart">${chartCategories(list, spent)}</div>
    <h2 class="recap-title">Évolution des dépenses cumulées</h2>
    <div class="chart">${chartCumulative(m, list, budget)}
      <div class="legend"><span><i style="background:${CH.bar}"></i>Dépenses cumulées</span><span><i class="dash"></i>Budget total</span>${over > 0 ? `<span><i style="background:${CH.overSoft};border:1px solid ${CH.over}"></i>Zone de dépassement</span>` : ''}</div></div>`;
}

async function printReport(m, expenses) {
  const list = [...expenses].sort((a, b) => a.date.localeCompare(b.date));
  const spent = sum(list);
  const refund = sum(list.filter(e => e.personal));
  const budget = totalBudget(m);
  const rest = budget - spent;
  const over = overrunOf(m, spent);
  const days = dayCount(m);
  const tops = topupsOf(m);
  const d2 = iso => fmtDate(iso, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const receipts = [];
  for (const [i, e] of list.entries()) {
    const blob = await db.get('photos', e.id);
    if (blob) receipts.push({ n: i + 1, e, url: blobUrl(blob) });
  }
  const p = $('#print');
  const sheet = content => `<section class="sheet">${REPORT_HEADER}<div class="sheet-body">${content}</div>${REPORT_FOOTER}</section>`;
  p.innerHTML = sheet(`
    <h1>Note de frais — ${esc(m.name)}</h1>

    <h2 class="recap-title">Informations de la mission</h2>
    <table class="info">
      <tbody>
        <tr><th>Missionnaire</th><td>${esc(settings.name) || '—'}</td><th>Destination</th><td>${esc(m.place) || '—'}</td></tr>
        <tr><th>Période</th><td>${m.start ? `du ${d2(m.start)} au ${d2(m.end || m.start)}` : '—'}</td><th>Durée</th><td>${days ? `${days} jour${days > 1 ? 's' : ''}` : '—'}</td></tr>
        ${m.notes ? `<tr><th>Notes / ordre de mission</th><td colspan="3">${esc(m.notes).replace(/\n/g, '<br>')}</td></tr>` : ''}
        <tr><th>Date d'édition</th><td colspan="3">${fmtDate(today())}</td></tr>
      </tbody>
    </table>

    <h2 class="recap-title">Budget de la mission</h2>
    <table>
      <thead><tr><th>Date</th><th>Désignation</th><th class="n">Montant</th></tr></thead>
      <tbody>
        <tr><td>${m.start ? d2(m.start) : '—'}</td><td>Budget initial alloué</td><td class="n">${money(m.budget)}</td></tr>
        ${tops.map(t => `<tr><td>${d2(t.date)}</td><td>Complément de budget${t.note ? ' — ' + esc(t.note) : ''}</td><td class="n">+ ${money(t.amount)}</td></tr>`).join('')}
      </tbody>
      <tfoot><tr><td colspan="2">Budget total</td><td class="n">${money(budget)}</td></tr></tfoot>
    </table>

    <h2 class="recap-title">Détail des dépenses</h2>
    <table>
      <thead><tr><th>N°</th><th>Date</th><th>Catégorie</th><th>Description</th><th>Avancé perso.</th><th>Justif.</th><th class="n">Montant</th></tr></thead>
      <tbody>${list.map((e, i) => `<tr><td>${i + 1}</td><td>${d2(e.date)}</td><td>${catOf(e.category).label}</td><td>${esc(e.description) || '—'}</td><td>${e.personal ? 'Oui' : 'Non'}</td><td>${receipts.some(r => r.e === e) ? 'Oui' : 'Non'}</td><td class="n">${money(e.amount)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="6">Total des dépenses</td><td class="n">${money(spent)}</td></tr></tfoot>
    </table>

    <h2 class="recap-title">Répartition par catégorie</h2>
    <table>
      <thead><tr><th>Catégorie</th><th class="n">Nb</th><th class="n">% des dépenses</th><th class="n">Montant</th></tr></thead>
      <tbody>${CATS.map(c => { const l = list.filter(e => e.category === c.id); return { c, n: l.length, t: sum(l) }; }).filter(x => x.n > 0)
        .map(x => `<tr><td>${x.c.label}</td><td class="n">${x.n}</td><td class="n">${spent > 0 ? Math.round(x.t / spent * 100) : 0} %</td><td class="n">${money(x.t)}</td></tr>`).join('')}</tbody>
    </table>

    <h2 class="recap-title">Récapitulatif</h2>
    <div class="summary">
      <div>Budget total<br><b>${money(budget)}</b></div>
      <div>Total dépensé<br><b>${money(spent)}</b></div>
      <div>Total à rembourser<br><b>${money(refund)}</b></div>
      <div class="${rest < 0 ? 'neg-box' : ''}">Reste<br><b>${money(rest)}</b></div>
    </div>
    ${over > 0 ? `
      <div class="over-box">
        <b>⚠ DÉPASSEMENT DE BUDGET : ${money(over)}</b><br>
        Les dépenses (${money(spent)}) représentent ${budget > 0 ? Math.round(spent / budget * 100) : '—'} % du budget alloué (${money(budget)}).
      </div>` : ''}
    <div class="sign"><div>Signature du missionnaire :</div><div>Visa du responsable :</div></div>`)
    + sheet(chartsPage(m, list))
    + receipts.map(r => sheet(`
      <h2 class="recap-title">Justificatif N° ${r.n} — ${esc(m.name)}</h2>
      <div class="receipt">${fmtDate(r.e.date)} — ${esc(r.e.description || catOf(r.e.category).label)} — <b>${money(r.e.amount)}</b>
      <img src="${r.url}" alt=""></div>`)).join('');
  await Promise.all([...p.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
  toast('Choisis « Partager › Enregistrer dans Fichiers » ou une imprimante PDF');
  setTimeout(() => window.print(), 300);
}

/* ---------------- Écran : réglages ---------------- */
async function viewSettings() {
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
  layout({
    title: 'Réglages',
    back: '#/',
    body: `
      <form id="f">
        <div class="list">
          <label class="field"><span>Ton nom (affiché sur la note de frais)</span><input name="name" value="${esc(settings.name)}" placeholder="Prénom Nom"></label>
          <label class="field"><span>Devise</span><select name="currency">
            ${CURRENCIES.map(([c, l]) => `<option value="${c}" ${settings.currency === c ? 'selected' : ''}>${l}</option>`).join('')}
          </select></label>
        </div>
        <button class="btn" type="submit">Enregistrer</button>
      </form>

      <div class="section-title">Sauvegarde</div>
      <p class="small" style="margin:0 4px 10px">Les données restent uniquement sur ce téléphone. Fais régulièrement une sauvegarde (dans Fichiers / iCloud Drive) pour ne rien perdre.</p>
      <div class="btn-grid">
        <button class="btn secondary" id="backup" type="button">💾 Sauvegarder</button>
        <label class="btn secondary">📥 Restaurer<input type="file" id="restore" accept="application/json,.json" hidden></label>
      </div>
      ${persisted === false ? '<p class="small" style="margin:10px 4px">Astuce : installe l’app sur l’écran d’accueil pour que Safari conserve les données durablement.</p>' : ''}
      <p class="small" style="margin:30px 4px;text-align:center">Budget Mission · v1.0</p>`,
  });

  $('#f').addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    settings = { ...settings, name: f.get('name').trim(), currency: f.get('currency') };
    await db.put('settings', settings, 'app');
    toast('Réglages enregistrés');
    go('#/', true);
  });
  $('#backup').addEventListener('click', backup);
  $('#restore').addEventListener('change', ev => { const f = ev.target.files[0]; ev.target.value = ''; if (f) restore(f); });
}

const blobToDataUrl = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });

async function backup() {
  const [missions, expenses] = await Promise.all([db.all('missions'), db.all('expenses')]);
  const photos = {};
  for (const e of expenses) {
    const b = await db.get('photos', e.id);
    if (b) photos[e.id] = await blobToDataUrl(b);
  }
  const data = { app: 'budget-mission', version: 1, exportedAt: new Date().toISOString(), settings, missions, expenses, photos };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  await shareOrDownload(blob, `sauvegarde-budget-mission-${today()}.json`);
}

async function restore(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast('Fichier illisible'); }
  if (data?.app !== 'budget-mission' || !Array.isArray(data.missions) || !Array.isArray(data.expenses)) return toast('Ce fichier n’est pas une sauvegarde Budget Mission');
  if (!confirm(`Remplacer toutes les données actuelles par cette sauvegarde (${data.missions.length} mission(s), ${data.expenses.length} dépense(s)) ?`)) return;
  await db.clearAll();
  for (const m of data.missions) await db.put('missions', m);
  for (const e of data.expenses) await db.put('expenses', e);
  for (const [id, url] of Object.entries(data.photos || {})) await db.put('photos', await (await fetch(url)).blob(), id);
  if (data.settings) { settings = { ...settings, ...data.settings }; await db.put('settings', settings, 'app'); }
  toast('Sauvegarde restaurée');
  go('#/', true);
}

/* ---------------- Routeur ---------------- */
function go(hash, replace = false) {
  if (replace) { history.replaceState(null, '', hash); route(); }
  else location.hash = hash;
}

async function route() {
  revokeUrls();
  const parts = (location.hash.replace(/^#\/?/, '')).split('/').filter(Boolean).map(decodeURIComponent);
  try {
    if (parts[0] === 'mission' && parts[1] === 'nouvelle') return await viewMissionForm(null);
    if (parts[0] === 'mission' && parts[1] && parts[2] === 'modifier') return await viewMissionForm(parts[1]);
    if (parts[0] === 'mission' && parts[1] && parts[2] === 'budget') return await viewTopupForm(parts[1], parts[3]);
    if (parts[0] === 'mission' && parts[1] && parts[2] === 'depense') return await viewExpenseForm({ missionId: parts[1] });
    if (parts[0] === 'mission' && parts[1]) return await viewMission(parts[1]);
    if (parts[0] === 'depense' && parts[1]) return await viewExpenseForm({ expenseId: parts[1] });
    if (parts[0] === 'reglages') return await viewSettings();
    return await viewHome();
  } catch (err) {
    console.error(err);
    app.innerHTML = `<main><div class="card"><b>Erreur</b><p>${esc(err.message || err)}</p><a class="btn" href="#/">Retour à l'accueil</a></div></main>`;
  }
}

window.addEventListener('hashchange', route);
(async () => {
  await loadSettings();
  route();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW', err));
  }
})();
