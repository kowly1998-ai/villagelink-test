// VillageLink — test de tous les écrans (audit B8), lancé par GitHub Actions, jamais en production.
// Ouvre chaque écran à 360 px avec une FAUSSE association « difficile » (noms très longs, montants
// au milliard en francs guinéens, lien sans espace dans une annonce), comme président en clair et
// en sombre, puis quelques écrans comme simple membre. Pour chaque écran : pas d'erreur de code,
// pas de message « Impossible d'afficher », rien qui dépasse de l'écran ni de sa carte.
// Usage : node tests/ecrans.cjs   (Playwright installé ; CHROME_PATH et ROOT facultatifs ;
//         CAPTURES=1 pour garder une capture de chaque écran, sinon seulement des écrans en échec)
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(process.env.ROOT || path.join(__dirname, '..'));
const OUT = path.join(__dirname, 'captures', 'ecrans');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
let failed = 0;
const ok = m => console.log('  ✓ ' + m);
const ko = m => { failed++; console.log('  ✗ ' + m); };

// ---------- Fausse association (aucune vraie donnée) ----------
const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const UID = id(1), UID2 = id(2), AID = id(10), ME = id(20), M2 = id(21), M3 = id(22);
const PID = id(30), RID = id(40), VID = id(50), O1 = id(51), O2 = id(52), CID = id(60), SID = id(70), KID = id(80), DID = id(90), SID2 = id(71);
const now = new Date(), YM = now.toISOString().slice(0, 7), TODAY = now.toISOString().slice(0, 10);
const ago = d => new Date(now - d * 864e5).toISOString();
const LONG = 'Mamadou Saliou Bah Diallo de Kansaghel-Ndantari Wouri';
const BIG = 1234567890;
const ASSOC = { id: AID, name: 'Association des ressortissants et amis de Kansaghel-Ndantari pour le développement', origin_country: 'Guinée', region: 'Labé', prefecture: 'Lélouma', village: 'Kansaghel-Ndantari', residence_country: 'Sénégal', residence_city: 'Dakar-Pikine-Guédiawaye', description: 'Association de test.', founded_on: '2020-01-01', currency: 'GNF', fee_amount: 150000, fee_due_day: 5, dues_start: '2026-01-01', invite_code: 'ABCD1234', plan: 'federation', created_by: UID, created_at: '2026-01-01T00:00:00Z', expense_approval: true, dues_private: false, trial_ends: '2099-01-01', paid_until: null, blocked_at: null, blocked_reason: null, cover_path: null };
const mem = (mid, uid, name, role, extra) => Object.assign({ id: mid, association_id: AID, user_id: uid, full_name: name, phone: '+224 620 00 00 00', email: 'membre.avec.une.adresse.tres.longue@exemple-de-domaine.org', city: 'Conakry-Ratoma-Kaloum', country: 'Guinée', role, joined_on: '2026-01-01', active: true, created_at: '2026-01-01T00:00:00Z', pending: false, created_by_join: false, section_id: SID, category_id: KID }, extra || {});
const MEMBERS = [mem(ME, UID, 'Alpha Test Président', 'president'), mem(M2, null, LONG, 'membre'), mem(M3, UID2, 'Woury Diallo Trésorière de section', 'tresorier')];
const TX = [
  { id: 1, association_id: AID, kind: 'in', category: 'Cotisations', amount: BIG, occurred_on: TODAY, description: 'Cotisation de ' + LONG + ' pour plusieurs mois de l’année', member_id: M2, period: YM, project_id: null, payment_method: 'Orange Money', comment: 'Référence MP251028.1234.A12345 très longue sans espace pour voir', proof_path: null, reversal_of: null, created_by: UID, created_at: ago(1), approved_label: null, requested_label: null, orig_amount: null, orig_currency: null, fx_rate: null, collection_id: null },
  { id: 3, association_id: AID, kind: 'in', category: 'Dons', amount: 15031310, occurred_on: TODAY, description: 'Don reçu à Banjul', member_id: null, period: null, project_id: null, payment_method: 'Espèces', comment: '', proof_path: null, reversal_of: null, created_by: UID, created_at: ago(1), approved_label: '', requested_label: '', orig_amount: 125000.5, orig_currency: 'GMD', fx_rate: 120.25, section_id: SID2 },
  { id: 2, association_id: AID, kind: 'out', category: 'Projets', amount: 987654321, occurred_on: TODAY, description: 'Achat de ciment et de fer pour le forage du quartier haut de Kansaghel', member_id: null, period: null, project_id: PID, payment_method: 'Virement', comment: '', proof_path: null, reversal_of: null, created_by: UID, created_at: ago(2), approved_label: 'Alpha Test Président', requested_label: 'Woury Diallo', orig_amount: null, orig_currency: null, fx_rate: null, collection_id: null }
];
const T = {
  associations: [ASSOC], members: MEMBERS, transactions: TX,
  v_balances: [{ association_id: AID, total_in: BIG * 9, total_out: 987654321 }],
  v_member_paid: [{ association_id: AID, member_id: M2, period: YM, paid: 150000 }],
  v_category_totals: [{ association_id: AID, kind: 'in', category: 'Cotisations', total: BIG * 9 }, { association_id: AID, kind: 'out', category: 'Projets', total: 987654321 }],
  // Finances par section (v2.11.0) : deux sections et le bureau central, paiements en dalasis et kwanzas
  v_section_totals: [
    { association_id: AID, section_id: SID, year: now.getUTCFullYear(), orig_currency: '', total_in: BIG * 5, total_out: 0, orig_in: 0, orig_out: 0 },
    { association_id: AID, section_id: SID2, year: now.getUTCFullYear(), orig_currency: 'GMD', total_in: BIG, total_out: 0, orig_in: 10288065.75, orig_out: 0 },
    { association_id: AID, section_id: SID2, year: now.getUTCFullYear() - 1, orig_currency: 'AOA', total_in: 0, total_out: BIG * 2, orig_in: 0, orig_out: 259912818 },
    { association_id: AID, section_id: null, year: now.getUTCFullYear(), orig_currency: '', total_in: BIG * 3, total_out: 987654321, orig_in: 0, orig_out: 0 }],
  // Totaux par mois (v2.12.0) : ils servent aux rapports du mois et de l'année
  v_month_totals: [
    { association_id: AID, month: YM, kind: 'in', category: 'Cotisations', section_id: SID, total: BIG * 5, of_members: BIG * 5 },
    { association_id: AID, month: YM, kind: 'in', category: 'Contributions exceptionnelles', section_id: SID2, total: BIG, of_members: BIG },
    { association_id: AID, month: YM, kind: 'out', category: 'Projets', section_id: null, total: 987654321, of_members: 0 }],
  v_project_totals: [{ project_id: PID, collected: BIG * 3, spent: 987654321 }],
  v_collection_totals: [{ collection_id: CID, collected: BIG, given: 500000000, contributions: 42 }],
  projects: [{ id: PID, association_id: AID, name: 'Forage et château d’eau du quartier haut de Kansaghel-Ndantari', type: 'Eau', description: 'Un forage avec pompe solaire pour 2 000 habitants.', goal: BIG * 5, lead_member_id: M2, status: 'En cours', start_on: '2026-01-01', end_on: '2026-12-31', created_by: UID, created_at: ago(30), public_slug: 'forage-kansaghel', public_contact: '+224 620 00 00 00' }],
  project_updates: [{ id: id(31), association_id: AID, project_id: PID, body: 'Les travaux ont commencé : https://exemple.org/un/lien/tres/long/sans/aucun/espace/pour/tester/le/debordement', created_by: UID, created_at: ago(3) }],
  announcements: [{ id: id(32), association_id: AID, kind: 'Nouvelles du village', title: 'Grande nouvelle pour tout le village de Kansaghel-Ndantari et ses environs', body: 'Voir https://exemple.org/un/lien/tres/long/sans/aucun/espace/pour/tester/le/debordement/de/la/page/entiere', created_by: UID, created_at: ago(1), audio_path: null, audio_seconds: null }],
  meetings: [{ id: RID, association_id: AID, title: 'Assemblée générale extraordinaire des ressortissants de Kansaghel', starts_at: new Date(now.getTime() + 3 * 864e5).toISOString(), place: 'Salle polyvalente de Pikine-Guédiawaye, à côté du marché', agenda: '1. Bilan\n2. Forage\n3. Divers', status: 'Prévue', minutes: '', created_by: UID, created_label: 'Alpha Test Président', created_at: ago(5), updated_at: ago(5) }],
  meeting_attendance: [{ meeting_id: RID, member_id: M2, association_id: AID, present: true, marked_by: 'Alpha Test', marked_at: ago(1) }],
  polls: [{ id: VID, association_id: AID, question: 'Faut-il augmenter la cotisation mensuelle pour financer le forage du quartier haut ?', description: 'Vote important.', anonymous: false, status: 'Ouvert', closes_at: null, created_by: UID, created_label: 'Alpha Test Président', created_at: ago(2), closed_at: null }],
  poll_options: [{ id: O1, poll_id: VID, association_id: AID, label: 'Oui, augmenter à 200 000 GNF par mois', position: 1 }, { id: O2, poll_id: VID, association_id: AID, label: 'Non', position: 2 }],
  poll_votes: [],
  messages: [{ id: 1, association_id: AID, kind: 'Idée', body: 'Une idée avec un lien https://exemple.org/un/lien/tres/long/sans/aucun/espace/pour/tester', author_id: UID2, author_label: LONG, hidden: false, hidden_by: null, created_at: ago(1), audio_path: null, audio_seconds: null }, { id: 2, association_id: AID, kind: 'Message', body: 'Message masqué', author_id: UID, author_label: 'Alpha Test Président', hidden: true, hidden_by: 'Alpha Test Président', created_at: ago(1), audio_path: null, audio_seconds: null }],
  documents: [{ id: DID, association_id: AID, title: 'Procès-verbal de l’assemblée générale du 10 octobre 2026 à Pikine', category: 'Procès-verbal', file_path: AID + '/pv.pdf', file_name: 'proces-verbal-assemblee-generale-2026-10-10-pikine-version-finale.pdf', mime: 'application/pdf', size: 123456, uploaded_by: UID, uploaded_label: 'Alpha Test Président', created_at: ago(10) }],
  collections: [{ id: CID, association_id: AID, kind: 'Solidarité', title: 'Soutien à la famille de notre frère hospitalisé à Conakry-Donka', beneficiary: LONG, description: 'Collecte de solidarité.', goal: BIG * 2, suggested: 100000, ends_on: '2026-12-31', status: 'Ouverte', created_by: UID, created_label: 'Alpha Test Président', created_at: ago(4), closed_at: null }],
  expense_requests: [{ id: 1, association_id: AID, category: 'Projets', amount: BIG, occurred_on: TODAY, description: 'Achat d’une pompe solaire pour le forage du quartier haut', project_id: PID, comment: '', proof_path: null, status: 'En attente', requested_by: UID2, requested_label: 'Woury Diallo Trésorière de section', decided_by: null, decided_label: null, decided_at: null, decision_note: null, tx_id: null, created_at: ago(1), orig_amount: null, orig_currency: null, fx_rate: null, collection_id: null }],
  payment_claims: [{ id: 1, association_id: AID, member_id: M3, period: YM, amount: 150000, method: 'Orange Money', sent_to: '620000000 (Association de Kansaghel)', reference: 'MP251028.1234.A12345', status: 'pending', created_by: UID2, created_at: ago(1), decided_by: null, decided_label: null, decided_at: null, reason: null, transaction_id: null }],
  sections: [{ id: SID, association_id: AID, name: 'Section de Dakar-Pikine-Guédiawaye et banlieue', city: 'Dakar', country: 'Sénégal', treasurer_member_id: M3, created_at: ago(40) }, { id: SID2, association_id: AID, name: 'Antenne de Banjul et de toute la Gambie', city: 'Banjul', country: 'Gambie', treasurer_member_id: null, created_at: ago(39) }],
  member_categories: [{ id: KID, association_id: AID, name: 'Membres actifs résidant à l’étranger hors Afrique de l’Ouest', fee_amount: 150000, created_at: ago(40) }],
  member_exemptions: [], member_category_history: [], push_subscriptions: [], subscription_requests: [],
  fee_history: [{ id: 1, association_id: AID, category_id: null, from_period: '2026-01', fee_amount: 150000, created_at: ago(40) }],
  pay_numbers: [{ association_id: AID, holder: 'Association des ressortissants de Kansaghel', wave: '', orange: '620000000', free: '', updated_by: UID2, updated_at: ago(1), wave_link: '', changed_at: ago(1), changed_by: UID2, changed_what: 'Orange Money, nom du titulaire' }],
  activity_log: [{ id: 5, association_id: AID, actor_id: UID2, actor_label: LONG, message: 'a déclaré avoir payé 150 000 GNF par Orange Money pour novembre 2026.', created_at: ago(1) }]
};
let NOPROG = false, DEVIS = false, QUOTED = null;
const RPC = {
  my_memberships: () => [{ association_id: AID, name: ASSOC.name, village: ASSOC.village, residence_city: ASSOC.residence_city, pending: false, active: true }],
  member_contacts: () => MEMBERS.map(m => ({ id: m.id, phone: m.phone, email: m.email })),
  poll_results: () => [{ option_id: O1, votes: 12 }, { option_id: O2, votes: 3 }],
  server_now: () => new Date().toISOString(),
  dues_progress: () => NOPROG ? [] : [{ section_id: null, is_total: true, due: 48, paid: 30, collected: BIG, expected: BIG * 2 }, { section_id: SID, is_total: false, due: 40, paid: 25, collected: BIG, expected: BIG * 2 }],
  assoc_status: () => 'trial', am_owner: () => false, exemption_reasons: () => [],
  // Tableau de bord du propriétaire (#/admin), avec de longs noms et des montants au milliard
  owner_stats: () => ({ generated_at: now.toISOString(), associations: 1234, associations_30d: 56, members: 98765, members_on_app: 54321, accounts: 77777, accounts_30d: 999, active_users_7d: 4321, active_users_30d: 8765, tx_30d: 123456, push_devices: 42,
    volume: [{ currency: 'GNF', total_in: BIG * 9 }], weekly: [0, 1, 2].map(i => ({ week: ago(7 * (2 - i)).slice(0, 10), actions: 10 * i, users: 3 * i + 1 })),
    list: [{ id: AID, name: ASSOC.name, village: ASSOC.village, residence_city: ASSOC.residence_city, currency: 'GNF', plan: 'grande', created_at: ago(40), members: 307, on_app: 7, pending: 2, last_activity: ago(20), actions_30d: 12345, tx: 9, balance: BIG * 8 }] }),
  owner_subscriptions: () => ({ requests: [{ id: 1, association_id: AID, assoc_name: ASSOC.name, plan: 'moyenne', months: 12, amount: 37500, expected_amount: 37500, discounted: true, reference: 'TX-ABCD1234567890', created_at: ago(1), created_label: LONG, status: 'pending' }], assocs: [{ id: AID, name: ASSOC.name, plan: 'grande', trial_ends: TODAY, paid_until: null, status: 'trial', blocked_reason: null, founder: false, founder_used: false, members: 307, tier: 'devis' }] }),
  owner_insights: () => ({ generated_at: now.toISOString(),
    money: { month: BIG, year: BIG * 12, total: BIG * 30, mrr: BIG, monthly: Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, amount: BIG * (i % 4) })), status: { trial: 12, active: 1234, grace: 3, readonly: 2, blocked: 1 },
      trials_ending: [{ id: AID, name: ASSOC.name, trial_ends: TODAY, days: 0, members: 307, president: LONG, phone: '+224 620 00 00 00' }, { id: id(11), name: ASSOC.name, trial_ends: TODAY, days: 3, members: 12, president: null, phone: null }], trials_done: 40, converted: 13 },
    usage: { features: [{ k: 'Cotisations et opérations', rows: 123456, assocs: 1234 }, { k: 'Documents', rows: 0, assocs: 0 }], dormant: [{ id: AID, name: ASSOC.name, members: 307, last: ago(20), days: 20 }, { id: id(11), name: ASSOC.name, members: 1, last: null, days: null }],
      never_total: 98765, never: [{ id: AID, name: ASSOC.name, never: 300, members: 307 }], signups: Array.from({ length: 12 }, (_, i) => ({ week: ago(7 * (11 - i)).slice(0, 10), assocs: i % 3, accounts: i * 7 })) },
    alerts: { no_treasurer: [{ id: AID, name: ASSOC.name, members: 307 }], stuck_expenses: [{ assoc: ASSOC.name, amount: BIG, currency: 'GNF', category: 'Projets', days: 12 }], near_tier: [{ id: AID, name: ASSOC.name, members: 29, tier: 'petite', limit: 30 }], unpaid: [{ id: AID, name: ASSOC.name, status: 'grace', members: 307 }, { id: id(11), name: ASSOC.name, status: 'readonly', members: 3 }] },
    where: { origin: [{ k: 'Guinée', n: 1200 }, { k: 'Non renseigné', n: 34 }], residence: [{ k: 'Sénégal', n: 900 }], city: [{ k: 'Dakar-Pikine-Guédiawaye', n: 800 }], currency: [{ k: 'GNF', n: 1000 }, { k: 'XOF', n: 234 }] },
    health: { db_bytes: 450 * 1048576, db_limit: 500 * 1048576, files_bytes: 12345678, files_limit: 1073741824, files: [{ bucket: 'proofs', bytes: 12000000, n: 345 }, { bucket: 'voice', bytes: 345678, n: 1 }], last_backup: ago(12), backups_30d: 2 } }),
  // DEVIS : association de plus de 500 membres (v2.10.0), tarif sur devis, sans montant
  owner_activate_quote: (b) => { QUOTED = b; return null; },
  sub_quote: (b) => DEVIS ? { plan: 'devis', amount: null, months: b && b.p_months || 12, members: 620, discounted: false } : ({ plan: 'moyenne', amount: b && b.p_months === 1 ? 7500 : 37500, months: b && b.p_months || 12, members: 60, discounted: !(b && b.p_months === 1) })
};

// Cotisations réservées au bureau (v2.12.0) : ce que la base donne alors à un simple membre (voir la migration v2_12_0).
let PRIV = false;
const PRIV_ROW = { transactions: r => !r.member_id || r.member_id === M3, v_member_paid: r => r.member_id === M3, payment_claims: r => r.member_id === M3, member_exemptions: r => r.member_id === M3, activity_log: r => !/cotisation|avoir payé/.test(r.message) };

// Lecture des filtres simples de l'API (col=eq.x, col=in.(a,b), limit) pour servir les fiches.
function query(table, u) {
  let list = (T[table] || []).slice();
  if (PRIV && PRIV_ROW[table]) list = list.filter(PRIV_ROW[table]);
  for (const [k, v] of u.searchParams) {
    if (k === 'select' || k === 'order' || k === 'offset') continue;
    if (k === 'limit') { list = list.slice(0, Number(v)); continue; }
    const m = /^(eq|in)\.(.*)$/.exec(v); if (!m) continue;
    const vals = m[1] === 'in' ? m[2].replace(/^\(|\)$/g, '').split(',').map(x => x.replace(/^"|"$/g, '')) : [m[2]];
    list = list.filter(r => !(k in r) || vals.includes(String(r[k])));
  }
  return list;
}
function mock(route) {
  const req = route.request(), u = new URL(req.url()), p = u.pathname, accept = req.headers()['accept'] || '';
  const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (p.startsWith('/auth/v1/user')) return json({ id: route.__uid || UID, aud: 'authenticated', role: 'authenticated', email: 'test@exemple.fr', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
  if (p.startsWith('/auth/v1/')) return json({});
  if (p.startsWith('/storage/v1/object/sign/')) return json({ signedURL: p.replace('/storage/v1', '') + '?token=test' });
  if (p.startsWith('/storage/v1/')) return route.fulfill({ status: 404, body: '' });
  const rpc = /^\/rest\/v1\/rpc\/(\w+)/.exec(p);
  if (rpc) { let body = null; try { body = JSON.parse(req.postData() || 'null'); } catch (e) { /* corps vide */ } return json(RPC[rpc[1]] ? RPC[rpc[1]](body) : []); }
  const tb = /^\/rest\/v1\/(\w+)/.exec(p);
  if (tb) {
    if (req.method() !== 'GET' && req.method() !== 'HEAD') return json({ message: 'test en lecture seule' }, 403);
    const list = query(tb[1], u);
    if (accept.includes('vnd.pgrst.object')) return list.length ? json(list[0]) : json({ code: 'PGRST116', message: '0 rows', details: null, hint: null }, 406);
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': `0-${Math.max(list.length - 1, 0)}/${list.length}` }, body: JSON.stringify(list) });
  }
  return json({});
}

// Ce qui dépasse : de l'écran, ou de sa carte (sauf dans une zone qui défile exprès).
const OVERFLOW = () => {
  const W = window.innerWidth, out = [];
  if (document.documentElement.scrollWidth > W + 1) out.push(`la page est plus large que l’écran (${document.documentElement.scrollWidth - W} px)`);
  const scrolls = el => { for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) { const ox = getComputedStyle(e).overflowX; if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') return true; } return false; };
  for (const el of document.querySelectorAll('#app *, .auth *')) {
    if (!el.childNodes.length || el.closest('.no-print[hidden], [hidden], .sr-only')) continue;
    const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!hasText) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const card = el.closest('.card, .item, .hero');
    const limit = card && card !== el ? card.getBoundingClientRect().right : W;
    if (r.right > limit + 1 && !scrolls(el)) out.push(`« ${el.textContent.trim().slice(0, 40)} » dépasse de ${Math.round(r.right - limit)} px`);
    if (out.length >= 4) break;
  }
  return out;
};

const PRES = ['', 'vie', 'caisse', 'membres', 'membres?f=late', `m/${M2}`, 'cotisations', 'cotisations?f=late', 'cotisations?f=claims', 'encaisser', `encaisser?m=${M2}`, 'abonnement', 'abonnement?devis=1', 'payer', 'finances', `finances?s=${SID}`, 'finances?s=central', 'parsection', `parsection?y=${now.getUTCFullYear()}`, 'operation?type=in', 'operation?type=out', 'op/1', 'op/1?recu=1', 'op/2', 'sections', 'collectes', `collecte/${CID}`, 'depenses', 'depense/1', 'transparence', 'projets', `p/${PID}`, 'annonces', 'reunions', `r/${RID}`, `r/${RID}/feuille`, 'votes', `vote/${VID}`, 'documents', `rapport?m=${YM}`, 'rapportannuel', 'notifications', 'discussion', 'journal', 'plus', 'parametres', '#/admin'];
const MEMB = ['', 'cotisations', 'payer', 'finances', 'plus'];
const PRIVE = ['', 'membres', 'membres?f=late', `m/${M2}`, `m/${M3}`, 'cotisations', 'cotisations?f=late', 'finances', `finances?s=${SID}`, 'op/1', 'sections', `collecte/${CID}`, 'transparence', `p/${PID}`, `rapport?m=${YM}`, 'rapportannuel', 'journal', 'notifications', 'parametres', 'cotisations?panne=1', `rapport?m=${YM}&panne=1`];
// Trésorier de section, réglage activé : personne d'une autre section ne doit apparaître (relance d'un membre à jour, relecture v2.12.0)
const TRES_SEC = ['', 'membres', 'cotisations?f=late', 'cotisations?f=recent', 'sections'];
PRES.splice(1, 0, 'membres?fin=1');   // fin d'abonnement proche avec trop de membres pour la formule (v2.10.1)
PRES.push('#/rejoindre/AB12CD34');   // lien d'invitation (v2.4.0) : le code est prérempli
// FIRSTSTEPS=1 : association toute neuve (sans numéro Wave ni Orange Money) pour voir la carte « Premiers pas ».
if (process.env.FIRSTSTEPS) { T.pay_numbers = []; }

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = http.createServer((req, rsp) => {
    let f = decodeURIComponent(req.url.split('?')[0]); if (f.endsWith('/')) f += 'index.html';
    const file = path.join(ROOT, f);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
    rsp.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }); rsp.end(fs.readFileSync(file));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const ref = (fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8').match(/https:\/\/(\w+)\.supabase/) || [])[1];
  const { chromium } = require('playwright');
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const runs = [['président', UID, 'light', PRES], ['président', UID, 'dark', PRES], ['membre', UID2, 'light', MEMB], ['membre (cotisations réservées)', UID2, 'light', PRIVE], ['membre trésorier de section (cotisations réservées)', UID2, 'light', TRES_SEC]];
  for (const [who, uid, theme, screens] of runs) {
    console.log(`Écrans du ${who}, thème ${theme === 'light' ? 'clair' : 'sombre'} (360 px)`);
    PRIV = who.includes('réservées'); ASSOC.dues_private = PRIV; const TSEC = who.includes('section'); if (PRIV) T.sections[0].treasurer_member_id = TSEC ? M3 : null;
    if (TSEC) { MEMBERS[0].section_id = SID2; const y = YM.slice(0, 4); T.v_member_paid = []; for (let k = 1; k <= Number(YM.slice(5)); k++) for (const x of [M2, M3]) T.v_member_paid.push({ association_id: AID, member_id: x, period: `${y}-${String(k).padStart(2, '0')}`, paid: 150000 }); PRIV_ROW.v_member_paid = () => true; }
    if (who.startsWith('membre')) { MEMBERS[2].role = 'membre'; } else { MEMBERS[2].role = 'tresorier'; }
    const exp = Math.floor(Date.now() / 1000) + 3600 * 5;
    const jwt = [b64u({ alg: 'HS256', typ: 'JWT' }), b64u({ sub: uid, role: 'authenticated', aud: 'authenticated', aal: 'aal2', exp }), 'sig'].join('.');
    const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 18000, expires_at: exp, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'test@exemple.fr', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } };
    const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, colorScheme: theme, serviceWorkers: 'block' });
    await ctx.addInitScript(([key, val, th]) => { try { localStorage.setItem(key, val); localStorage.setItem('vl:theme', th); } catch (e) { /* ignoré */ } }, [`sb-${ref}-auth-token`, JSON.stringify(session), theme]);
    await ctx.route(url => url.hostname.endsWith('.supabase.co'), r => { r.__uid = uid; return mock(r); });
    const page = await ctx.newPage();
    let errors = [];
    page.on('pageerror', e => errors.push(String(e.message || e).slice(0, 160)));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::|fonts\.g/i.test(m.text())) errors.push(m.text().slice(0, 160)); });
    for (const s of screens) {
      errors = []; DEVIS = s === 'abonnement?devis=1'; NOPROG = /panne=1/.test(s);
      const TRES = s === 'operation?type=out'; MEMBERS[0].role = TRES ? 'tresorier' : 'president';   // seul le trésorier dépense
      const FIN = s === 'membres?fin=1', keepAssoc = Object.assign({}, ASSOC), keepN = MEMBERS.length;
      if (FIN) { Object.assign(ASSOC, { plan: 'petite', paid_until: ago(-3).slice(0, 10) }); for (let i = 0; i < 40; i++) MEMBERS.push(Object.assign({}, MEMBERS[2], { id: id(500 + i), user_id: null, role: 'membre' })); }
      await page.goto(base + (s.startsWith('#') ? s : `#/a/${AID}/${s}`), { waitUntil: 'domcontentloaded' });
      if (FIN || TRES || NOPROG || page.__fin) { page.__fin = FIN || TRES || NOPROG; await page.reload({ waitUntil: 'domcontentloaded' }); errors = []; }   // l'app garde ses données 15 s ; le rechargement coupe des lectures en cours (fausses erreurs)
      await page.waitForTimeout(700);
      try { await page.waitForFunction(() => !document.querySelector('.loading'), null, { timeout: 8000 }); } catch (e) { /* vérifié plus bas */ }
      await page.waitForTimeout(250);
      const txt = await page.evaluate(() => document.body.innerText);
      const pb = [...errors];
      if (/Impossible d’afficher|Configuration incomplète/.test(txt)) pb.push('message d’erreur à l’écran');
      if (/Chargement…/.test(txt) && txt.length < 200) pb.push('l’écran reste sur « Chargement… »');
      pb.push(...await page.evaluate(OVERFLOW));
      if (s === '#/admin' && who === 'président') {   // les 5 rubriques du tableau du propriétaire, et la barre du bas
        for (const k of ['money', 'usage', 'assoc', 'health']) {
          await page.click(`[data-act=adm-tab][data-k=${k}]`); await page.waitForTimeout(150);
          pb.push(...(await page.evaluate(OVERFLOW)).map(x => `rubrique ${k} : ${x}`));
        }
        if (await page.evaluate(() => { const n = document.querySelector('.adm-nav'); return n.scrollWidth > n.clientWidth + 1 || [...n.querySelectorAll('.tl')].some(e => e.scrollWidth > e.clientWidth + 1); })) pb.push('la barre du bas déborde');
        if (await page.locator('.adm-todo').count() !== 1) pb.push('le bandeau « paiements à vérifier » manque');
        if (await page.locator('[data-act=own-act]').count() < 1) pb.push('le bouton « Activer » manque');
        if (await page.locator('[data-act=own-quote]').count() !== 1) pb.push('le bouton « Activer sur devis » manque');
        await page.click('[data-act=adm-tab][data-k=money]'); await page.click('[data-act=own-quote]');
        await page.click('form[data-form=ownquote] button[type=submit]'); await page.waitForTimeout(1200);
        if (!QUOTED || QUOTED.p_assoc !== AID || !(QUOTED.p_until > TODAY)) pb.push('« Activer sur devis » n’envoie pas la bonne demande');
      }
      const name = (s || 'accueil').replace(/[^\w-]+/g, '_').slice(0, 40);
      if (FIN) {
        if (!/L’abonnement se termine le/.test(txt) || await page.locator('.sub-banner a[href$="/abonnement"]').count() !== 1) pb.push('la date de fin proche et le bouton « Renouveler » manquent');
        for (const k of Object.keys(ASSOC)) delete ASSOC[k]; Object.assign(ASSOC, keepAssoc); MEMBERS.length = keepN;
      }
      if (s === 'parsection') {   // les totaux par section et le total général doivent concorder
        const n = await page.locator('.sec-fin').count(); if (n !== 3) pb.push(`3 cartes attendues (2 sections et le bureau central), ${n} trouvées`);
        if (!/10.288.065,75.GMD/.test(txt) || !/259.912.818.AOA/.test(txt)) pb.push('les montants d’origine (GMD, AOA) manquent');
        if (!txt.replace(/\s/g, '').includes(String(BIG * 9 - BIG * 2 - 987654321))) pb.push('le total de toutes les sections est faux');
      }
      if (s.startsWith('operation?') && await page.locator('#op-s option').count() !== 3) pb.push('le choix de la section manque');
      if (s === 'parametres' && who === 'président') {   // export Excel : section, montant et monnaie d’origine
        const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('[data-act=exp][data-what=operations]')]);
        const csv = dl ? fs.readFileSync(await dl.path(), 'utf8') : '';
        if (!/"Section";"Montant d’origine";"Monnaie d’origine";"Taux"/.test(csv) || !/;"Antenne de Banjul et de toute la Gambie";125000,5;"GMD";120,25/.test(csv)) pb.push('l’export des opérations n’a pas la section ou la monnaie d’origine');
      }
      if (PRIV && who.includes('section')) {
        const flat = txt.replace(/\s+/g, ' ');
        if (s === 'cotisations?f=late' && (/Alpha Test Président|Relancer tout le monde/.test(flat) || !/Tout le monde est à jour/.test(flat))) pb.push('le trésorier de section est invité à relancer une autre section');
        if (s === 'membres' && await page.locator('#mlist .pill').count() !== 2) pb.push('le trésorier de section doit voir l’état de ses 2 membres seulement');
      } else if (PRIV && NOPROG) {
        if (!/Chiffre indisponible/.test(txt) || /0\/0|Tout le monde a payé/.test(txt)) pb.push('un chiffre indisponible est affiché comme zéro');
        if (s.startsWith('rapport') && /membre%20sur%200|0%20membre/.test(await page.locator('a[href*="text="]').first().getAttribute('href') || '')) pb.push('le résumé WhatsApp donne un faux nombre');
      } else if (PRIV) {   // aucun paiement, retard ni reste à payer d'un autre membre ne doit apparaître, et les totaux restent là
        const flat = txt.replace(/\s+/g, ' ');
        if (!['membres', `m/${M2}`, 'sections', `collecte/${CID}`, 'parametres', `p/${PID}`, 'membres?f=late'].includes(s) && flat.includes(LONG)) pb.push('le nom d’un autre membre apparaît');
        if (/^membres/.test(s) && await page.locator('#mlist .pill').count() > 1) pb.push('l’état de cotisation d’un autre membre apparaît dans la liste');
        if (s === 'membres' && /En retard \(/.test(flat)) pb.push('le filtre « En retard » apparaît');
        if (s === `m/${M2}` && (!/réservé au bureau/.test(flat) || /Total dû|Reste |payé/.test(flat))) pb.push('la fiche d’un autre membre montre ses cotisations');
        if (s === `m/${M3}` && !/Total dû/.test(flat)) pb.push('le membre ne voit plus ses propres cotisations');
        if (s.startsWith('cotisations') && (!/30\/48 membres/.test(flat) || !/Mes paiements/.test(flat) || /Relancer|En retard \(/.test(flat))) pb.push('l’écran des cotisations n’est pas celui d’un simple membre');
        if (s.startsWith('finances') && !flat.replace(/\s/g, '').includes(String(BIG * 5))) pb.push('le total des cotisations manque dans les mouvements');
        if (s === 'op/1' && !/réservé au bureau/.test(flat)) pb.push('l’opération d’un autre membre s’affiche');
        if (s.startsWith('rapport?') && (!/30\/48 à jour/.test(flat) || !/18 membres\. Les noms sont réservés/.test(flat))) pb.push('le rapport ne donne pas le nombre de membres à jour sans les noms');
        if (s === 'parametres' && await page.locator('input[name=dues_private]:checked:disabled').count() !== 1) pb.push('le réglage n’est pas visible (et bloqué) pour un membre');
      }
      if (PRIV && s === '' && !who.includes('section')) {   // activer le réglage vide les données gardées, pas le code de verrouillage du téléphone
        await page.evaluate(id => { localStorage.setItem('vl:pin:try', '0'); localStorage.setItem('vl:prive:' + id, ''); }, AID);
        await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(900); errors = [];
        const st = await page.evaluate(id => [localStorage.getItem('vl:pin:try'), localStorage.getItem('vl:prive:' + id)], AID);
        if (st[0] !== '0') pb.push('activer le réglage efface le code de verrouillage du téléphone');
        if (!/^1:/.test(st[1] || '')) pb.push('les données gardées hors ligne ne sont pas vidées quand le réglage est activé');
      }
      if (s === 'parametres' && who === 'président' && await page.locator('input[name=dues_private]:not([disabled]):not(:checked)').count() !== 1) pb.push('le réglage « Réserver au bureau » manque');
      if (s === 'abonnement' && (await page.locator('.pcard').count() !== 4 || await page.locator('a[href^="mailto:"][href*="Devis"]').count() !== 0)) pb.push('4 formules attendues, sans bouton de devis');
      if (s === 'abonnement?devis=1') {
        if (await page.locator('.pcard.own a[href^="mailto:"][href*="Devis"]').count() !== 1) pb.push('le bouton « Demander un devis par email » manque');
        if (await page.locator('.pcard.own a[href^="https://wa.me/221707380321?text="]').count() !== 1) pb.push('le bouton WhatsApp du devis manque');
        if (await page.locator('[data-act=sub-pick]:not([disabled]), form[data-form=subreq]').count() !== 0) pb.push('un paiement en ligne reste possible au-delà de 500 membres');
      }
      if (s.startsWith('#/rejoindre/')) {
        const v = await page.locator('#jn-code').inputValue().catch(() => '');
        if (v !== 'AB12CD34') pb.push(`le code d’invitation n’est pas prérempli (« ${v} »)`);
        const first = await page.evaluate(() => { const f = document.querySelector('form'); return f ? f.dataset.form : ''; });
        if (first !== 'join') pb.push('le formulaire « Rejoindre » n’est pas en premier');
      }
      if (!s && who === 'président' && !process.env.FIRSTSTEPS && await page.locator('.first-steps').count() !== 0) pb.push('la carte « Premiers pas » s’affiche alors que tout est fait');
      if (!s && who === 'président' && process.env.FIRSTSTEPS && await page.locator('.first-steps').count() !== 1) pb.push('la carte « Premiers pas » manque');
      if (!s && !process.env.FIRSTSTEPS) {   // Alerte « numéros de paiement changés » (audit S9) : chez le président seulement
        const n = await page.locator('.pay-alert').count();
        if (who === 'président' && n !== 1) pb.push('l’alerte « Numéros de paiement changés » manque');
        if (who.startsWith('membre') && n !== 0) pb.push('l’alerte des numéros s’affiche chez un simple membre');
        if (who === 'président' && n === 1 && theme === 'dark') {
          await page.click('.pay-alert [data-act=paynum-ok]'); await page.waitForTimeout(1200);
          if (await page.locator('.pay-alert').count() !== 0) pb.push('l’alerte des numéros ne disparaît pas après confirmation');
        }
      }
      if (pb.length || process.env.CAPTURES) await page.screenshot({ path: path.join(OUT, `${who}-${theme}-${name}.png`), fullPage: true });
      if (pb.length) ko(`${s || 'accueil'} : ${pb.join(' ; ')}`); else ok(s || 'accueil');
    }
    await ctx.close();
  }
  await browser.close(); srv.close();
  console.log(failed ? `\n${failed} écran(s) en échec (captures dans tests/captures/ecrans/).` : '\nTout est bon.');
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
