/* VillageLink — application web (sans compilation).
   Données : Supabase. Sécurité : règles de la base (voir supabase/schema.sql). */
'use strict';
(function () {
  const CFG = window.VILLAGELINK_CONFIG || {};
  const root = document.getElementById('root');
  const NB = ' ';

  /* ------------------------------------------------------------------
     Démarrage
  ------------------------------------------------------------------ */
  if (!window.supabase || !CFG.supabaseUrl || /COLLEZ/.test(CFG.supabaseUrl + CFG.supabaseAnonKey)) {
    root.innerHTML = `<div class="auth"><div class="brand"><img class="logo brand-ic" src="icon.svg" alt="" width="44" height="44"><b>VillageLink</b></div>
      <section class="card stack"><h2>Configuration incomplète</h2>
      <p class="muted" style="margin:0">${!window.supabase
        ? 'La bibliothèque Supabase n’a pas pu se charger. Vérifiez votre connexion internet puis rechargez la page.'
        : 'Ouvrez le fichier <b>config.js</b> et collez l’adresse et la clé publique de votre projet Supabase.'}</p></section></div>`;
    return;
  }
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  const S = { session: null, user: null, ctx: null, authMode: 'login', authMsg: '', adminTab: 'ov', phone: { step: 'num', cc: '+221', num: '', full: '', sentAt: 0 } };

  /* ------------------------------------------------------------------
     Outils
  ------------------------------------------------------------------ */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = s => document.querySelector(s);
  const pad = n => String(n).padStart(2, '0');
  const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const MOISL = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  const CUR_LABEL = { XOF: 'FCFA', XAF: 'FCFA', GNF: 'GNF', EUR: '€', USD: '$', CAD: '$ CA', GBP: '£', GMD: 'GMD', AOA: 'AOA' };
  const num = n => nf.format(Math.round(Number(n) || 0)).replace(/[   ]/g, NB);
  // Grand chiffre trop long pour l'écran (souvent en GNF) : taille réduite.
  const fit = n => { const l = num(n).length; return l >= 16 ? ' xl' : l >= 12 ? ' lg' : ''; };
  const money = (n, cur) => num(n) + NB + (CUR_LABEL[cur || (S.ctx && S.ctx.assoc.currency)] || 'FCFA');
  const moneyW = n => money(n).replace(/\u00a0(\S+)$/, ' $1');
  const nf2 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
  const moneyD = (n, cur) => nf2.format(Number(n) || 0).replace(/[\u202f\u00a0 ]/g, NB) + NB + (CUR_LABEL[cur] || cur);
  const rateFmt = r => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 }).format(Number(r)).replace(/[\u202f\u00a0 ]/g, NB);
  const origTag = t => (t && t.orig_currency ? moneyD(Math.abs(t.orig_amount), t.orig_currency) : '');
  // Écart entre l'horloge du téléphone et celle du serveur (audit B6) : un téléphone mal réglé
  // ne doit pas afficher de faux retards. Mis à jour par loadCtx, gardé tel quel hors connexion.
  let clockSkew = 0;
  const todayISO = () => { const d = new Date(Date.now() + clockSkew); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const curYM = () => todayISO().slice(0, 7);
  const ym = d => String(d || '').slice(0, 7);
  const dFR = d => { if (!d) return ''; const s = String(d); if (s.length > 10) { const x = new Date(s); return `${x.getDate()}${NB}${MOIS[x.getMonth()]} ${x.getFullYear()}`; } const [y, m, da] = s.split('-').map(Number); return `${da}${NB}${MOIS[m - 1]} ${y}`; };
  const hm = ts => { const x = new Date(ts); return `${pad(x.getHours())}h${pad(x.getMinutes())}`; };
  const localDay = ts => { const x = new Date(ts); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
  const whenTx = t => !t.created_at ? dFR(t.occurred_on) : (localDay(t.created_at) === String(t.occurred_on)
    ? `${dFR(t.occurred_on)} à ${hm(t.created_at)}` : `${dFR(t.occurred_on)} (saisi le ${dFR(localDay(t.created_at))} à ${hm(t.created_at)})`);
  const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const dLong = ts => { const x = new Date(ts); return `${JOURS[x.getDay()]} ${x.getDate()}${NB}${MOISL[x.getMonth()]} ${x.getFullYear()} à ${hm(ts)}`; };
  const pFR = p => { const [y, m] = String(p).split('-').map(Number); return `${MOISL[m - 1]} ${y}`; };
  const addMonth = (p, k) => { let [y, m] = p.split('-').map(Number); m += k; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${pad(m)}`; };
  const monthsBetween = (a, b) => { const out = []; let p = a; let guard = 0; while (p <= b && guard++ < 600) { out.push(p); p = addMonth(p, 1); } return out; };
  const initials = n => String(n || '?').split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  const txRef = id => 'TX-' + String(id).padStart(5, '0');
  const digits = s => String(s || '').replace(/\D/g, '');
  const waShare = text => 'https://wa.me/?text=' + encodeURIComponent(text);
  const waTo = (phone, text) => { const p = String(phone || '').trim(); const d = digits(p); return (p.startsWith('+') || p.startsWith('00')) && d.length >= 10 ? `https://wa.me/${d.replace(/^00/, '')}?text=${encodeURIComponent(text)}` : waShare(text); };
  const go = h => { if (location.hash === h) route(); else location.hash = h; };
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } } };

  /* Thème : clair par défaut (fond lisible en plein soleil) ; sombre ou automatique au choix dans « Mon profil » */
  const THEMES = [['clair', 'Clair'], ['sombre', 'Sombre'], ['auto', 'Automatique']];
  const themeNow = () => { const t = store.get('vl:theme'); return THEMES.some(x => x[0] === t) ? t : 'clair'; };
  const applyTheme = () => {
    const t = themeNow(), dark = t === 'sombre' || (t === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.setAttribute('content', dark ? '#0E1320' : '#1B3A8C');
  };
  applyTheme();
  if (window.matchMedia) { try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme); } catch (e) { /* ancien navigateur */ } }

  function errMsg(e) {
    const m = (e && (e.message || e.error_description)) || String(e);
    if (/row-level security|permission denied/i.test(m)) return 'Vous n’avez pas le droit de faire cette action.';
    if (/Invalid login credentials/i.test(m)) return 'Email ou mot de passe incorrect.';
    if (/provider is not enabled|Unsupported provider/i.test(m)) return 'La connexion avec Google n’est pas encore activée. Utilisez votre email pour l’instant.';
    if (/already registered/i.test(m)) return 'Un compte existe déjà avec cet email. Connectez-vous.';
    if (/Email not confirmed/i.test(m)) return 'Confirmez d’abord votre email avec le lien reçu, puis connectez-vous.';
    if (/Password should be at least/i.test(m)) return 'Le mot de passe doit faire au moins 8 caractères.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Pas de connexion internet. Réessayez dans un instant.';
    if (/phone.*(provider|disabled|not enabled)|Unsupported phone|sms_send_failed.*provider|signups? (are|is) disabled for phone/i.test(m)) return 'La connexion par numéro n’est pas encore ouverte. Utilisez votre email ou Google pour l’instant.';
    if (/Token has expired or is invalid|otp_expired|invalid.*otp/i.test(m)) return 'Code incorrect ou expiré. Vérifiez les 6 chiffres ou demandez un nouveau code.';
    if (/Invalid phone|phone number.*invalid|invalid.*phone/i.test(m)) return 'Ce numéro n’est pas valide. Vérifiez l’indicatif et le numéro.';
    if (/only request this after|security purposes/i.test(m)) return 'Patientez une minute avant de demander un nouveau code.';
    if (/Error sending (sms|confirmation)|Error running hook|sms_send_failed/i.test(m)) return 'Le code n’a pas pu être envoyé sur WhatsApp. Réessayez dans un instant, ou utilisez votre email.';
    if (/rate limit|too many/i.test(m)) return 'Trop de tentatives. Patientez quelques minutes.';
    if (/duplicate key/i.test(m)) return 'Cet élément existe déjà.';
    return m;
  }
  function must(res) { if (res.error) throw res.error; return res.data; }
  // Numéro de saisie (audit B7) : tiré au hasard quand un formulaire d'argent s'affiche. Si le même
  // formulaire est envoyé deux fois (connexion coupée, double appui), la base refuse le doublon.
  const newRef = () => { const b = new Uint8Array(16); crypto.getRandomValues(b); return Array.from(b, x => x.toString(16).padStart(2, '0')).join(''); };
  const refField = () => `<input type="hidden" name="client_ref" value="${newRef()}">`;
  const isDup = e => !!e && e.code === '23505' && /client_ref/.test(e.message || '');
  async function fetchAll(make, size = 1000) {
    const out = [];
    for (let from = 0; from < 100000; from += size) {
      const rows = must(await make().range(from, from + size - 1));
      out.push(...rows);
      if (rows.length < size) break;
    }
    return out;
  }
  let toastT;
  function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 2800); }

  const I = {
    plus: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.9.7 3.1 2.4 3.5 5.2"/></svg>',
    wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="6" width="18" height="14" rx="2.5"/><path d="M3 10.5h18M16 15h2"/></svg>',
    drop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/><path d="M9.5 15a2.6 2.6 0 0 0 2.5 2.5" stroke-linecap="round"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
    bell: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20.5a2 2 0 0 0 4 0" stroke-linecap="round"/></svg>',
    back: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5-7 7 7 7"/></svg>',
    chev: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>',
    mega: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M3 10v4h4l7 5V5L7 10z"/><path d="M18 9a4 4 0 0 1 0 6" stroke-linecap="round"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    vote: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="M4 13h16v7H4z"/><path d="M8 13V5h8v8"/><path d="m10 9 1.5 1.5L14 8"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>',
    report: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="M5 3h14v18H5z"/><path d="M9 16v-3M12 16V9M15 16v-5"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4" stroke-linecap="round"/><path d="m9 15 2 2 4-4" stroke-linecap="round"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" stroke-linecap="round"/></svg>',
    swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h12l-3-3M17 17H5l3 3"/></svg>',
    out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/></svg>',
    chat: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5" stroke-linecap="round"/></svg>',
    mic: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
    bank: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 3l8 5H4z"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c.8-4 4-6 8-6s7.2 2 8 6"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M12 20s-7.5-4.6-9-9.3C1.9 7.2 4.1 4 7.4 4c2 0 3.6 1.1 4.6 2.7C13 5.1 14.6 4 16.6 4c3.3 0 5.5 3.2 4.4 6.7C19.5 15.4 12 20 12 20z"/></svg>',
    wa: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.6.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .2-1.2c-.1-.1-.3-.2-.5-.3z"/></svg>'
  };

  /* ------------------------------------------------------------------
     Rôles et droits (la base les vérifie aussi)
  ------------------------------------------------------------------ */
  // Limites de rôles (v2.4.4, même règle que role_cap dans la base) : 1 président, 3 vice-présidents, 3 trésoriers.
  const ROLE_CAP = { president: 1, vice_president: 3, tresorier: 3 };
  const ROLES = { president: 'Président', vice_president: 'Vice-président', secretaire: 'Secrétaire général', tresorier: 'Trésorier', projets: 'Responsable des projets', membre: 'Membre' };
  const ROLE_HELP = {
    president: 'Tous les droits : membres, rôles, paramètres, argent, projets, annonces, réunions, votes. Valide les dépenses.',
    vice_president: 'Presque comme le président : encaisse, valide les dépenses, gère projets, annonces, réunions et votes. Ne change pas les rôles ni les paramètres.',
    secretaire: 'Gère les membres, les annonces, les réunions, les votes et les documents. Ne touche pas à l’argent.',
    tresorier: 'Encaisse les cotisations, enregistre les dépenses et annule une opération. Vous pouvez nommer plusieurs trésoriers : ils ont les mêmes droits.',
    projets: 'Gère les projets et leurs nouvelles du chantier. Rien d’autre.',
    membre: 'Voit la situation de l’association, vote et participe à la discussion. Déclare ses propres paiements.'
  };
  const CAN = {
    members: ['president', 'vice_president', 'secretaire', 'tresorier'],
    roles: ['president'],
    collect: ['tresorier', 'president', 'vice_president'],
    spend: ['tresorier'],
    reverse: ['tresorier'],
    approve: ['president', 'vice_president'],
    projects: ['president', 'vice_president', 'projets'],
    announce: ['president', 'vice_president', 'secretaire'],
    meetings: ['president', 'vice_president', 'secretaire'],
    polls: ['president', 'vice_president', 'secretaire'],
    docs: ['president', 'vice_president', 'secretaire', 'tresorier'],
    collections: ['president', 'vice_president', 'secretaire', 'tresorier'],
    sections: ['president', 'vice_president', 'secretaire'],
    categories: ['president', 'vice_president'],
    settings: ['president'],
    cover: ['president', 'vice_president', 'secretaire']
  };
  /* Essai gratuit et abonnement --------------------------------------- */
  // v2.3.1 : plus de limite. Le prix suit le nombre de membres (même grille que la base : tier_for / plan_price).
  // Grille Starter / Pro / Premium (v2.4.1). Les clés internes restent petite / moyenne / grande ; le serveur (tier_for, plan_price) fait foi.
  const TIERS = [{ k: 'petite', label: 'Starter', max: 30, month: 3000, year: 30000 }, { k: 'moyenne', label: 'Pro', max: 200, month: 7500, year: 75000 }, { k: 'grande', label: 'Premium', max: 500, month: 15000, year: 150000 }];
  // v2.10.0 : à partir de 501 membres, le tarif est sur devis (tier_for renvoie « devis », sans montant).
  const VL_WA = '+221707380321'; // numéro WhatsApp public de VillageLink pour les devis ; vide = email seulement
  const VL_MAIL = 'contact@villagelinkafrica.com';
  // Liens de paiement SasPay de VillageLink : un par formule et par durée (f12 = offre fondatrice, 1re année à moitié prix).
  // v2.9.1 : l'ancien lien fondateur (Pro à 50 000) est retiré ; sans lien f12 au bon montant, seul le paiement Wave direct est proposé.
  const SASPAY = 'https://link.saspay.me/';
  // Chaque lien a un montant fixé dans SasPay : il n'est proposé que si ce montant est exactement celui calculé par le serveur.
  const SAS_LINKS = { petite: { 1: ['ridtoocsl0y', 3000], 12: ['jxzsiwxhzry', 30000] }, moyenne: { 1: ['fugx5vfwqoi', 7500], 12: ['wjowhgsrx_u', 75000] }, grande: { 1: ['s0x06yuxyem', 15000], 12: ['w7hknplskv8', 150000] } };
  const sasLink = (plan, months, founder, amount) => { const l = SAS_LINKS[plan] || {}; const x = months === 12 && founder && l.f12 ? l.f12 : l[months]; return x && x[1] === Number(amount) ? SASPAY + x[0] : ''; };
  const tierFor = n => TIERS.find(t => n <= t.max) || null;
  const PLANS = { association: { label: 'Pro', max: 200, month: 7500, year: 75000 }, federation: { label: 'Premium', max: 500, month: 15000, year: 150000 }, devis: { label: 'sur devis', max: Infinity } };
  TIERS.forEach(t => { PLANS[t.k] = { label: t.label, max: t.max, month: t.month, year: t.year }; });
  const VL_WAVE = 'https://pay.wave.com/m/M_Ec4ZLH3AZsSi/c/sn/'; // lien Wave de VillageLink pour les abonnements
  const IS_TWA = (() => { try { if (document.referrer.startsWith('android-app://')) sessionStorage.setItem('vl:twa', '1'); return sessionStorage.getItem('vl:twa') === '1'; } catch (e) { return false; } })();
  const plusDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const daysUntil = iso => Math.round((Date.parse(iso + 'T12:00:00Z') - Date.parse(todayISO() + 'T12:00:00Z')) / 864e5);
  const subStatus = a => {
    if (a && a.blocked_at) return 'blocked';
    if (!a || !a.trial_ends) return 'trial';
    const t = todayISO();
    if (a.paid_until && a.paid_until >= t) return 'active';
    if (!a.paid_until && a.trial_ends >= t) return 'trial';
    const end = [a.paid_until, a.trial_ends].filter(Boolean).sort().pop();
    return plusDays(end, 7) >= t ? 'grace' : 'readonly';
  };
  // Formule Village : sans sections, catégories ni plusieurs monnaies, 50 membres au plus. Essai et Diaspora : tout.
  // v2.3.1 : toutes les fonctions pour tout le monde (plus de limite selon la formule).
  const fullPlan = () => true;
  const upsell = what => canManageSub() && !IS_TWA ? `<a class="card stack upsell" href="${B()}/abonnement" style="text-decoration:none"><span class="eyebrow">Formule Diaspora</span><b>${what}</b><span class="muted" style="font-size:14px">Disponible avec la formule Diaspora : toutes les fonctionnalités, jusqu’à 200 membres.</span></a>` : `<p class="note">${what} : disponible avec la formule Diaspora. Parlez-en au président.</p>`;
  const isRO = () => !!(S.ctx && ['readonly', 'blocked'].includes(subStatus(S.ctx.assoc)));
  const canManageSub = () => !!(S.ctx && S.ctx.me && ['president', 'vice_president', 'tresorier'].includes(S.ctx.me.role));
  const can = a => !!(S.ctx && S.ctx.me && CAN[a].includes(S.ctx.me.role)) && !isRO();
  // Trésorier de section : encaisse les cotisations des membres de sa section seulement.
  const mySections = () => (S.ctx.sections || []).filter(x => S.ctx.me && x.treasurer_member_id === S.ctx.me.id).map(x => x.id);
  const canCollectFor = m => can('collect') || !!(m && m.section_id && mySections().includes(m.section_id));
  const canCollectAny = () => can('collect') || (mySections().length > 0 && !isRO());
  // Mobile money : numéros de réception de l'association et déclarations à confirmer
  const MM = [['Wave', 'wave'], ['Orange Money', 'orange'], ['Free Money', 'free']];
  const mmAvail = () => { const p = S.ctx.payNums; return p ? MM.filter(([, k]) => p[k]) : []; };
  const claimsToConfirm = () => (S.ctx.claims || []).filter(c => canCollectFor(S.ctx.byId.get(c.member_id)));
  // Cotisations réservées au bureau (v2.12.0, réglage du président) : la base ne donne à un simple membre que SES
  // paiements, et au trésorier de section ceux de sa section (my_limited_assoc_ids). Ici on adapte seulement l'affichage.
  const duesHidden = () => !!(S.ctx && S.ctx.assoc.dues_private && S.ctx.me && !['president', 'vice_president', 'secretaire', 'tresorier'].includes(S.ctx.me.role));
  const seesDues = m => !duesHidden() || !!(m && (m.id === S.ctx.me.id || (m.section_id && mySections().includes(m.section_id))));
  const DUES_NOTE = 'Dans votre association, le détail des cotisations de chaque membre est réservé au bureau. Les totaux restent visibles par tous.';
  const NA_TXT = 'Chiffre indisponible : il faut une connexion, et au moins 3 membres concernés.';
  const canSetPayNums = () => !!(S.ctx && S.ctx.me && ['president', 'tresorier'].includes(S.ctx.me.role));
  const secName = id => ((S.ctx.sections || []).find(x => x.id === id) || {}).name || '';
  const CAT_IN = ['Dons', 'Contributions exceptionnelles', 'Autres'];
  const CAT_OUT = ['Projet', 'Transport', 'Réunion', 'Communication', 'Administration', 'Autres'];
  const MODES = ['Espèces', 'Wave', 'Orange Money', 'Free Money', 'MTN Mobile Money', 'Virement', 'Autre'];
  const PROJECT_TYPES = ['École', 'Forage', 'Mosquée', 'Route', 'Électrification', 'Centre de santé', 'Matériel agricole', 'Autre'];
  const STATUSES = ['En préparation', 'En cours', 'Suspendu', 'Terminé'];
  const COL_KINDS = ['Décès', 'Maladie', 'Mariage', 'Naissance', 'Accident', 'Autre'];
  const ANN_KINDS = ['Annonce', 'Information', 'Convocation', 'Nouvelles du village', 'Urgence'];
  const CURRENCIES = [['XOF', 'Franc CFA (XOF)'], ['GNF', 'Franc guinéen (GNF)'], ['EUR', 'Euro'], ['USD', 'Dollar US'], ['XAF', 'Franc CFA (XAF)'], ['CAD', 'Dollar canadien'], ['GBP', 'Livre sterling'], ['GMD', 'Dalasi gambien (GMD)'], ['AOA', 'Kwanza angolais (AOA)']];

  /* ------------------------------------------------------------------
     Contexte d'une association
  ------------------------------------------------------------------ */
  async function loadCtx(id) {
    // Tout est demandé en même temps : sur une connexion lente, l'attente est celle de la demande la plus longue, pas leur somme.
    const soft = q => q.then(r => (r.error ? null : r.data), () => null);
    const MCOLS = 'id,association_id,user_id,full_name,city,country,role,joined_on,active,created_at,pending,created_by_join,section_id,category_id';
    const seenKey = 'vl:notif:' + id, seen = Number(store.get(seenKey) || 0);
    const t0 = Date.now(), clockP = sb.rpc('server_now').then(r => (r.error ? null : r.data), () => null);
    const [a, members, paid, bal, contacts, msg, log, newLog, sectionsR, catsR, exemptsR, payNumsR, claimsR, expR, feeH, catH] = await Promise.all([
      sb.from('associations').select('*').eq('id', id).maybeSingle().then(must),
      fetchAll(() => sb.from('members').select(MCOLS).eq('association_id', id).order('full_name').order('id')),
      fetchAll(() => sb.from('v_member_paid').select('member_id,period,paid').eq('association_id', id).order('period').order('member_id')),
      sb.from('v_balances').select('*').eq('association_id', id).maybeSingle().then(must),
      soft(sb.rpc('member_contacts', { p_assoc: id })),
      soft(sb.from('messages').select('id').eq('association_id', id).order('id', { ascending: false }).limit(1)),
      soft(sb.from('activity_log').select('id').eq('association_id', id).order('id', { ascending: false }).limit(1)),
      store.get(seenKey) ? soft(sb.from('activity_log').select('id').eq('association_id', id).gt('id', seen).neq('actor_id', S.user.id).limit(99)) : Promise.resolve(null),
      soft(sb.from('sections').select('*').eq('association_id', id).order('name')),
      soft(sb.from('member_categories').select('*').eq('association_id', id).order('fee_amount', { ascending: false })),
      soft(sb.from('member_exemptions').select('id,member_id,from_period,to_period,created_label,created_at,ended_label').eq('association_id', id).order('from_period')),
      soft(sb.from('pay_numbers').select('*').eq('association_id', id).maybeSingle()),
      soft(sb.from('payment_claims').select('*').eq('association_id', id).eq('status', 'pending').order('id', { ascending: true }).limit(99)),
      soft(sb.from('expense_requests').select('id').eq('association_id', id).eq('status', 'En attente').limit(99)),
      fetchAll(() => sb.from('fee_history').select('category_id,from_period,fee_amount').eq('association_id', id).order('from_period').order('id')).catch(() => null),
      fetchAll(() => sb.from('member_category_history').select('member_id,category_id,from_period').eq('association_id', id).order('from_period').order('id')).catch(() => null)
    ]);
    if (!a) { S.ctx = null; return null; }
    const srv = Date.parse(await clockP || '');
    if (srv) { const skew = srv - (t0 + Date.now()) / 2; clockSkew = Math.abs(skew) > 120000 ? skew : 0; }
    // Téléphone et e-mail : seulement ceux que la base autorise (bureau : tous ; membre : sa fiche et le bureau).
    const cmap = new Map((contacts || []).map(c => [c.id, c]));
    members.forEach(m => { const c = cmap.get(m.id); m.phone = c ? c.phone || '' : ''; m.email = c ? c.email || '' : ''; });
    const lastMsg = msg && msg[0] ? msg[0].id : 0, lastLog = log && log[0] ? log[0].id : 0;
    let notif = 0;
    if (!store.get(seenKey)) store.set(seenKey, String(lastLog));
    else if (lastLog > seen && newLog) notif = newLog.length;
    const group = (rows, key) => { const g = new Map(); (rows || []).forEach(r => { const k = key(r); if (!g.has(k)) g.set(k, []); g.get(k).push(r); }); return g; };
    const feeHist = group(feeH, r => r.category_id || ''), catHist = group(catH, r => r.member_id);
    const sections = sectionsR || [], cats = catsR || [], exempts = exemptsR || [], payNums = payNumsR || null, claims = claimsR || [], expPending = (expR || []).length;
    try { if (navigator.setAppBadge) { if (notif) navigator.setAppBadge(notif); else navigator.clearAppBadge(); } } catch (e) { /* non pris en charge */ }
    const paidMap = new Map();
    paid.forEach(r => paidMap.set(r.member_id + '|' + r.period, Number(r.paid)));
    const me = members.find(m => m.user_id === S.user.id) || null;
    S.ctx = { loadedAt: Date.now(), feeHist, catHist, lastMsg, notif, expPending, payNums, claims, exempts, sections, cats, lastLog, assoc: a, me, members, byId: new Map(members.map(m => [m.id, m])), paidMap,
      bal: { in: Number(bal ? bal.total_in : 0), out: Number(bal ? bal.total_out : 0) } };
    if (duesHidden()) {
      S.ctx.prog = await duesProgress(id, curYM());
      // Le réglage vient d'être activé, ou mes sections ont changé : on efface de ce téléphone les paiements des autres gardés pour le mode hors ligne.
      const scope = '1:' + mySections().sort().join(',');
      if (store.get('vl:prive:' + id) !== scope) { clearDataCache(); store.set('vl:prive:' + id, scope); }
    } else if (store.get('vl:prive:' + id)) store.set('vl:prive:' + id, '');
    store.set('vl:last', id);
    return S.ctx;
  }
  // Combien de membres sont à jour pour un mois, sans dire lesquels : calculé par la base (dues_progress).
  async function duesProgress(id, period) {
    const r = await sb.rpc('dues_progress', { p_assoc: id, p_period: period }).then(x => (x.error ? null : x.data), () => null);
    // na : la base ne donne pas le chiffre (pas de connexion, ou moins de 3 membres concernés). Ne jamais l'afficher comme 0.
    const row = x => (x ? { due: Number(x.due), paid: Number(x.paid), collected: Number(x.collected), expected: Number(x.expected) } : { na: true, due: 0, paid: 0, collected: 0, expected: 0 });
    return { total: row((r || []).find(x => x.is_total)), secs: new Map((r || []).filter(x => !x.is_total).map(x => [x.section_id || '', row(x)])) };
  }
  // Même résumé pour tout le monde : calculé sur le téléphone, ou par la base quand le détail est réservé au bureau.
  const duesCount = async p => {
    if (duesHidden()) return ((S.ctx.prog && p === curYM()) ? S.ctx.prog : await duesProgress(S.ctx.assoc.id, p)).total;
    const l = activeMembers().filter(m => dueIn(m, p));
    return { due: l.length, paid: l.filter(m => paidFor(m.id, p) >= feeOf(m, p)).length, collected: l.reduce((s, m) => s + Math.min(paidFor(m.id, p), feeOf(m, p)), 0), expected: l.reduce((s, m) => s + feeOf(m, p), 0) };
  };
  const refresh = () => loadCtx(S.ctx.assoc.id);
  /* Photo de couverture : réduite sur le téléphone avant l'envoi (environ 150 Ko) */
  async function shrinkImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('Photo illisible. Essayez une autre photo (JPG ou PNG).')); i.src = url; });
      const w = Math.min(1280, img.naturalWidth), h = Math.round(img.naturalHeight * w / img.naturalWidth);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      let blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.78));
      if (blob && blob.size > 350000) blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.6));
      return blob;
    } finally { URL.revokeObjectURL(url); }
  }
  async function coverUrl(a) {
    if (!a || !a.cover_path) return '';
    try { const r = await sb.storage.from('covers').createSignedUrl(a.cover_path, 3600); return (r.data && r.data.signedUrl) || ''; } catch (e) { return ''; }
  }
  const paidFor = (mid, p) => S.ctx.paidMap.get(mid + '|' + p) || 0;
  // Cotisation mensuelle d'un membre : celle de sa catégorie, sinon la cotisation générale.
  const catOf = m => (m && m.category_id ? (S.ctx.cats || []).find(c => c.id === m.category_id) : null) || null;
  // Historique (v2.2.3) : un mois passé garde la catégorie et le montant valables à ce moment-là.
  const lastFrom = (rows, p) => { let r = null; for (const x of rows || []) if (x.from_period <= p && (!r || x.from_period > r.from_period)) r = x; return r; };
  const feeOf = (m, p) => {
    if (!m) return 0;
    const h = p ? lastFrom(S.ctx.catHist && S.ctx.catHist.get(m.id), p) : null;
    const cid = h ? h.category_id : m.category_id;
    const c = cid ? (S.ctx.cats || []).find(x => x.id === cid) || null : null;
    const now = Number(c ? c.fee_amount : S.ctx.assoc.fee_amount) || 0;
    if (!p) return now;
    const f = lastFrom(S.ctx.feeHist && S.ctx.feeHist.get(c ? c.id : ''), p);
    return f ? Number(f.fee_amount) || 0 : now;
  };
  const hasFees = () => Number(S.ctx.assoc.fee_amount) > 0 || (S.ctx.cats || []).some(c => Number(c.fee_amount) > 0);
  const exemptOf = (m, p) => (S.ctx.exempts || []).find(e => e.member_id === m.id && e.from_period <= p && (!e.to_period || e.to_period >= p)) || null;
  const dueIn = (m, p) => feeOf(m, p) > 0 && [ym(S.ctx.assoc.dues_start), ym(m.joined_on)].sort().pop() <= p && !exemptOf(m, p);
  function dues(m) {
    const a = S.ctx.assoc, cur = curYM();
    if (!m.active || m.pending) return { owed: [], late: [], remaining: 0, isLate: false };
    const start = [ym(a.dues_start), ym(m.joined_on)].sort().pop();
    const periods = start <= cur ? monthsBetween(start, cur).filter(p => !exemptOf(m, p) && feeOf(m, p) > 0) : [];
    const owed = periods.filter(p => paidFor(m.id, p) < feeOf(m, p));
    // Un mois est en retard quand son échéance est passée. Pour les mois suivis depuis la
    // création de l'association dans l'app, l'échéance doit aussi tomber après l'adhésion
    // et après cette création (sinon tout le monde serait en retard dès le premier jour).
    const created = String(a.created_at || '').slice(0, 10) || todayISO();
    const since = [created, String(m.joined_on || '')].sort().pop();
    const isLate = p => {
      const due = `${p}-${pad(a.fee_due_day)}`;
      if (due >= todayISO()) return false;
      if (p < ym(created)) return true;
      return due >= since;
    };
    const late = owed.filter(isLate);
    return { owed, late, remaining: owed.reduce((s, p) => s + feeOf(m, p) - paidFor(m.id, p), 0), isLate: late.length > 0 };
  }
  // Liste de mois lisible : jusqu'à 3 mois en entier, au-delà « premier → dernier (N mois) » (v2.4.5).
  const monthsLabel = ps => ps.length > 3 ? `${pFR(ps[0])} → ${pFR(ps[ps.length - 1])} (${ps.length} mois)` : ps.map(pFR).join(', ');
  // Un paiement plus grand que le reste du mois est réparti sur les mois suivants (v2.2.3).
  function spread(m, period, amount) {
    const rows = []; let rem = amount, p = period;
    for (let k = 0; rem > 0 && k < 24; k++, p = addMonth(p, 1)) {
      if (exemptOf(m, p)) continue;
      const left = feeOf(m, p) - paidFor(m.id, p);
      if (left <= 0) continue;
      const take = Math.min(rem, left); rows.push({ period: p, amount: take }); rem -= take;
    }
    return rem > 0 ? null : rows;
  }
  const activeMembers = () => S.ctx.members.filter(m => m.active && !m.pending);
  const pendingMembers = () => S.ctx.members.filter(m => m.pending);
  const lateMembers = () => activeMembers().filter(m => seesDues(m) && dues(m).isLate);
  const memberName = id => (S.ctx.byId.get(id) || {}).full_name || 'Membre retiré';
  const statusPill = m => {
    if (m.pending) return '<span class="pill p-late">Demande en attente</span>';
    if (!m.active) return '<span class="pill p-blue">Retiré</span>';
    if (!seesDues(m)) return '';
    if (!feeOf(m)) return hasFees() ? '<span class="pill p-blue">Dispensé</span>' : '';
    const d = dues(m);
    if (!d.isLate && exemptOf(m, curYM())) return '<span class="pill p-blue">Dispensé</span>';
    if (d.isLate) return `<span class="pill p-late">${d.late.length > 1 ? d.late.length + ' mois de retard' : 'En retard'}</span>`;
    if (d.owed.length) return '<span class="pill p-blue">À payer</span>';
    return '<span class="pill p-ok">À jour</span>';
  };

  /* ------------------------------------------------------------------
     Routeur
  ------------------------------------------------------------------ */
  function parseHash() {
    const h = location.hash.replace(/^#/, '') || '/';
    const [path, qs] = h.split('?');
    return { parts: path.split('/').filter(Boolean), q: new URLSearchParams(qs || '') };
  }

  async function route() {
    if (/^#(access_token|error)=/.test(location.hash)) {
      const p = new URLSearchParams(location.hash.slice(1));
      if (p.get('error')) { S.authMsg = 'Ce lien a expiré ou a déjà servi. Demandez-en un nouveau.'; history.replaceState(null, '', location.pathname); }
      else return;
    }
    const { parts, q } = parseHash();
    try {
      // Lien d'invitation (v2.4.0) : #/rejoindre/<code>. Le code est gardé sur le téléphone
      // pendant la création du compte, la confirmation par email ou la connexion Google.
      if (parts[0] === 'rejoindre') {
        const c = String(parts[1] || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
        if (c.length >= 4) store.set('vl:join', c);
        history.replaceState(null, '', location.pathname + '#/');
        if (!S.session) {
          S.authMode = 'signup';
          S.authMsg = 'Vous êtes invité à rejoindre une association. Créez votre compte (ou connectez-vous si vous en avez déjà un) : le code d’invitation sera déjà rempli.';
          return renderAuth();
        }
        return go('#/bienvenue');
      }
      if (!S.session) { if (!document.querySelector('form[data-form=auth],form[data-form=phone],form[data-form=phonecode]')) renderAuth(); return; }
      if (parts[0] === 'mot-de-passe') return renderNewPassword();
      if (parts[0] === 'bienvenue') return await renderWelcome();
      if (parts[0] === 'admin') return await renderAdmin();
      if (parts[0] === 'a' && parts[1]) return await renderAssoc(parts[1], parts.slice(2), q);
      if (SHORT[parts[0]] && /^[0-9a-f]{8}$/i.test(parts[1] || '')) return await openShort(parts[0], parts[1].toLowerCase(), q);
      return await goHome();
    } catch (e) {
      console.error(e);
      root.innerHTML = `<div class="auth"><section class="card stack"><h2>Impossible d’afficher la page</h2><p class="muted" style="margin:0">${esc(errMsg(e))}</p><button class="btn primary" data-act="reload">Réessayer</button><a class="link" href="#/bienvenue">Revenir à mes associations</a></section></div>`;
    }
  }

  // v2.9.0 : un simple membre ajouté par le bureau avec son numéro entre directement dans
  // l'association quand il se connecte avec ce numéro (code WhatsApp). La base décide (claim_by_phone).
  let phoneClaimedFor = '';
  async function claimPhone() {
    const u = S.user;
    if (!u || !u.phone || !u.phone_confirmed_at || phoneClaimedFor === u.id) return;
    phoneClaimedFor = u.id;
    try {
      const r = await sb.rpc('claim_by_phone');
      if (r.error) { phoneClaimedFor = ''; return; }   // on réessaiera au prochain écran
      if (r.data > 0) toast(r.data > 1 ? `Vous êtes connecté à ${r.data} associations` : 'Vous êtes connecté à votre association');
    } catch (e) { /* hors ligne : on réessaiera à la prochaine connexion */ phoneClaimedFor = ''; }
  }

  async function goHome() {
    await claimPhone();
    if (store.get('vl:join')) return go('#/bienvenue');
    const last = store.get('vl:last');
    let rows;
    try { rows = must(await sb.rpc('my_memberships')); }
    catch (e) { if (last) return go('#/a/' + last); throw e; }   // hors ligne : on rouvre la dernière association
    const list = rows.filter(a => a.active && !a.pending).map(a => ({ id: a.association_id, name: a.name }));
    if (list.length === 1) return go('#/a/' + list[0].id);
    if (last && list.some(a => a.id === last)) return go('#/a/' + last);
    return go('#/bienvenue');
  }

  // Liens courts partagés sur WhatsApp : #/r/<8 premiers caractères de l'id>. La base ne renvoie
  // que ce que la personne a le droit de voir ; on retrouve la page complète puis on l'ouvre.
  const SHORT = {
    r: { table: 'meetings', cols: 'id,association_id', path: x => `/a/${x.association_id}/r/${x.id}` },
    v: { table: 'polls', cols: 'id,association_id', path: x => `/a/${x.association_id}/vote/${x.id}` },
    rapport: { table: 'associations', cols: 'id', path: (x, q) => `/a/${x.id}/rapport${String(q) ? '?' + q : ''}` }
  };
  async function openShort(kind, p, q) {
    const t = SHORT[kind];
    const rows = must(await sb.from(t.table).select(t.cols).gte('id', p + '-0000-0000-0000-000000000000').lte('id', p + '-ffff-ffff-ffff-ffffffffffff').limit(2));
    if (rows.length !== 1) {
      root.innerHTML = `<div class="auth"><section class="card stack"><h2>Lien introuvable</h2><p class="muted" style="margin:0">Cette page n’existe plus, ou elle appartient à une association dont vous n’êtes pas membre.</p><a class="btn primary" href="#/">Mes associations</a></section></div>`;
      return;
    }
    history.replaceState(null, '', '#' + t.path(rows[0], q));
    return route();
  }

  /* ------------------------------------------------------------------
     Connexion
  ------------------------------------------------------------------ */
  // Connexion par numéro (v2.7.0) : code à 6 chiffres envoyé sur WhatsApp par la fonction send-sms (hook « Send SMS » de Supabase).
  const PHONE_CC = [['+221', 'Sénégal'], ['+224', 'Guinée'], ['+223', 'Mali'], ['+225', 'Côte d’Ivoire'], ['+222', 'Mauritanie'], ['+220', 'Gambie'], ['+245', 'Guinée-Bissau'], ['+33', 'France'], ['+34', 'Espagne'], ['+39', 'Italie'], ['+32', 'Belgique'], ['+49', 'Allemagne'], ['+44', 'Royaume-Uni'], ['+1', 'États-Unis / Canada'], ['', 'Autre pays (tapez +indicatif)']];
  const phoneOn = () => (window.VILLAGELINK_CONFIG || {}).phone !== false;
  // Numéro complet au format +XXXXXXXX : un numéro qui commence par + ou 00 garde son indicatif.
  function phoneFull(cc, num) {
    const raw = String(num || '').trim();
    if (/^(\+|00)/.test(raw)) return '+' + digits(raw).replace(/^00/, '');
    const d = digits(raw).replace(/^0+/, '');
    return cc ? cc + d : '';
  }
  const phoneShow = f => { const d = digits(f); return f ? '+' + d.replace(/^(221|224|223|225|222|220|245)(\d+)$/, '$1 $2').replace(/^(33|34|39|32|49|44|1)(\d+)$/, '$1 $2') : ''; };
  const accountLabel = () => S.user ? (S.user.email || (S.user.phone ? phoneShow('+' + S.user.phone) : '')) : '';
  function renderPhoneAuth() {
    const P = S.phone;
    root.innerHTML = `<div class="auth">
      <div class="brand"><img class="logo brand-ic" src="icon.svg" alt="" width="44" height="44"><b>VillageLink</b></div>
      <p class="lead">Connexion avec votre numéro de téléphone.</p>
      ${S.authMsg ? `<p class="note">${esc(S.authMsg)}</p>` : ''}
      ${P.step === 'code' ? `<form class="card stack" data-form="phonecode" novalidate>
        <p style="margin:0">Nous avons envoyé un code à 6 chiffres sur <b>WhatsApp</b> au <b class="num">${esc(phoneShow(P.full))}</b>.</p>
        <div class="field"><label for="ph-code">Code reçu</label><input id="ph-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" required></div>
        <p class="err" hidden></p>
        <button class="btn primary block" type="submit">Me connecter</button>
        <div class="row" style="flex-wrap:wrap;justify-content:space-between"><button class="link" type="button" data-act="phone-resend">Renvoyer le code</button><button class="link" type="button" data-act="phone-back">Changer de numéro</button></div>
        <p class="help">Le code reste valable quelques minutes. Ne le donnez à personne, même pas au bureau.</p>
      </form>` : `<form class="card stack" data-form="phone" novalidate>
        <div class="field"><label for="ph-cc">Pays</label><select id="ph-cc" name="cc">${PHONE_CC.map(([c, n]) => `<option value="${esc(c)}"${c === P.cc ? ' selected' : ''}>${esc(n)}${c ? ' (' + esc(c) + ')' : ''}</option>`).join('')}</select></div>
        <div class="field"><label for="ph-num">Votre numéro WhatsApp</label><input id="ph-num" name="num" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="77 000 00 00" value="${esc(P.num)}" required><p class="help">Le numéro sur lequel vous utilisez WhatsApp. Un compte est créé automatiquement la première fois.</p></div>
        <p class="err" hidden></p>
        <button class="btn wa block" type="submit">${I.wa} Recevoir le code sur WhatsApp</button>
      </form>`}
      <button class="link" type="button" data-act="auth-mode" data-mode="login">Utiliser mon email ou Google</button>
      <p class="help">En continuant, vous acceptez les <a class="link" href="conditions.html">conditions d’utilisation</a> et la <a class="link" href="confidentialite.html">politique de confidentialité</a>.</p>
    </div>`;
    const first = root.querySelector(P.step === 'code' ? '#ph-code' : '#ph-num'); if (first) first.focus();
  }

  function renderAuth() {
    const m = S.authMode;
    if (m === 'phone') return renderPhoneAuth();
    root.innerHTML = `<div class="auth">
      <div class="brand"><img class="logo brand-ic" src="icon.svg" alt="" width="44" height="44"><b>VillageLink</b></div>
      <p class="lead">L’argent de l’association, visible par tous les membres.</p>
      ${m !== 'reset' ? `<div class="seg" role="group"><button data-act="auth-mode" data-mode="login" aria-pressed="${m === 'login'}">Se connecter</button><button data-act="auth-mode" data-mode="signup" aria-pressed="${m === 'signup'}">Créer un compte</button></div>` : ''}
      ${S.authMsg ? `<p class="note">${esc(S.authMsg)}</p>` : ''}
      ${m !== 'reset' && phoneOn() ? `<button class="btn wa block" type="button" data-act="auth-mode" data-mode="phone">${I.wa} Continuer avec mon numéro</button>` : ''}
      ${m !== 'reset' && (window.VILLAGELINK_CONFIG || {}).google !== false ? `<button class="btn ghost block google-btn" type="button" data-act="google"><svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg> Continuer avec Google</button><div class="or"><span>ou avec votre email</span></div>` : ''}
      <form class="card stack" data-form="auth" novalidate>
        <div class="field"><label for="au-email">Email</label><input id="au-email" name="email" type="email" autocomplete="email" inputmode="email" required></div>
        ${m !== 'reset' ? `<div class="field"><label for="au-pw">Mot de passe</label><input id="au-pw" name="password" type="password" autocomplete="${m === 'signup' ? 'new-password' : 'current-password'}" minlength="8" required>${m === 'signup' ? '<p class="help">8 caractères minimum.</p>' : ''}</div>` : ''}
        <p class="err" hidden></p>
        <button class="btn primary block" type="submit">${m === 'login' ? 'Se connecter' : m === 'signup' ? 'Créer mon compte' : 'Recevoir le lien'}</button>
        ${m === 'login' ? '<button class="link" type="button" data-act="auth-mode" data-mode="reset">Mot de passe oublié ?</button>' : ''}
        ${m === 'reset' ? '<button class="link" type="button" data-act="auth-mode" data-mode="login">Retour à la connexion</button>' : ''}
      </form>
      <p class="help">Les membres sans smartphone n’ont pas besoin de compte : le trésorier enregistre leurs paiements.</p>
      <p class="help">En continuant, vous acceptez les <a class="link" href="conditions.html">conditions d’utilisation</a> et la <a class="link" href="confidentialite.html">politique de confidentialité</a>.</p>
    </div>`;
  }

  function renderNewPassword() {
    root.innerHTML = `<div class="auth"><div class="brand"><img class="logo brand-ic" src="icon.svg" alt="" width="44" height="44"><b>VillageLink</b></div>
      <form class="card stack" data-form="newpw" novalidate><h2>Nouveau mot de passe</h2>
      <div class="field"><label for="np-pw">Mot de passe</label><input id="np-pw" name="password" type="password" autocomplete="new-password" minlength="8" required></div>
      <div class="field" id="np-mfa" hidden><label for="np-code">Code à 6 chiffres affiché dans l'appli de codes</label><input id="np-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" style="letter-spacing:6px;text-align:center"></div>
      <p class="err" hidden></p><button class="btn primary block" type="submit">Enregistrer</button></form></div>`;
    // Compte protégé par le code à 6 chiffres (v2.5.1) : Supabase refuse un nouveau mot de passe
    // tant que la session n'est pas au niveau aal2, on demande donc le code sur le même écran.
    sb.auth.mfa.getAuthenticatorAssuranceLevel().then(lv => {
      const d = lv && lv.data, box = document.getElementById('np-mfa');
      if (box && d && d.nextLevel === 'aal2' && d.currentLevel !== 'aal2') box.hidden = false;
    }).catch(() => { /* ignoré */ });
  }

  /* ------------------------------------------------------------------
     Accueil sans association : créer ou rejoindre
  ------------------------------------------------------------------ */
  // Tableau de bord du propriétaire : totaux globaux, aucune donnée personnelle.
  // Code à 6 chiffres (MFA TOTP de Supabase) avant le tableau du propriétaire : la base refuse
  // les fonctions owner_* tant que la session n'est pas au niveau aal2 (v2.5.1, owner_mfa_ok).
  const adminDenied = () => { root.innerHTML = `<div class="auth"><section class="card stack"><h2>Accès réservé</h2><p class="muted" style="margin:0">Ce tableau de bord est réservé au propriétaire de VillageLink.</p><a class="btn primary" href="#/bienvenue">Mes associations</a></section></div>`; };
  async function ownerMfaGate() {
    const lv = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (!lv.error && lv.data && lv.data.currentLevel === 'aal2') return true;
    const own = await sb.rpc('am_owner');
    if (own.error || !own.data) { adminDenied(); return false; }
    const fl = await sb.auth.mfa.listFactors();
    if (fl.error) { adminDenied(); return false; }
    const done = (fl.data.totp || []).find(f => f.status === 'verified');
    let factorId = done && done.id, setup = '';
    if (!done) {
      // La clé reste la même si l'on quitte la page pour l'appli de codes puis qu'on revient :
      // on garde l'inscription en cours (vl:mfa) tant que Supabase la connaît encore.
      let keep = null;
      try { keep = JSON.parse(sessionStorage.getItem('vl:mfa') || 'null'); } catch (e) { keep = null; }
      const pending = (fl.data.all || []).filter(f => f.status !== 'verified');
      let t;
      if (keep && keep.id && pending.some(f => f.id === keep.id)) {
        factorId = keep.id; t = keep.totp || {};
      } else {
        for (const f of pending) await sb.auth.mfa.unenroll({ factorId: f.id });
        const en = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'VillageLink propriétaire' });
        if (en.error) { root.innerHTML = `<div class="auth"><section class="card stack"><h2>Code de sécurité</h2><p class="muted" style="margin:0">Impossible de préparer le code : ${esc(en.error.message)}</p><a class="btn" href="#/bienvenue">Retour</a></section></div>`; return false; }
        factorId = en.data.id; t = en.data.totp || {};
        try { sessionStorage.setItem('vl:mfa', JSON.stringify({ id: factorId, totp: { secret: t.secret, uri: t.uri, qr_code: t.qr_code } })); } catch (e) { /* ignoré */ }
      }
      const qrRaw = String(t.qr_code || ''), qrSvg = qrRaw.replace(/^data:image\/svg\+xml;utf-?8,/, '');
      const qrSrc = qrSvg.startsWith('<') ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qrSvg) : qrRaw;
      setup = `<p style="margin:0">Pour protéger ce tableau, installez une appli de codes (Google Authenticator ou Microsoft Authenticator), puis ajoutez VillageLink :</p>
        <a class="btn" href="${esc(t.uri || '')}">Ouvrir dans l'appli de codes</a>
        <p class="muted" style="margin:0;font-size:14px">Ou, dans l'appli, choisissez « Saisir une clé » et copiez cette clé :</p>
        <code class="num" style="word-break:break-all;font-size:16px;padding:10px;border:1px solid var(--line);border-radius:10px">${esc(t.secret || '')}</code>
        ${qrSrc ? `<p class="muted" style="margin:0;font-size:14px">Depuis un autre appareil, vous pouvez aussi scanner ce code :</p><img alt="Code QR à scanner" src="${esc(qrSrc)}" width="180" height="180" style="background:#fff;border-radius:8px;padding:6px">` : ''}`;
    }
    root.innerHTML = `<div class="auth"><form class="card stack" id="mfaForm"><h2>Code de sécurité</h2>${setup}
      <label for="mfaCode">Code à 6 chiffres affiché dans l'appli</label>
      <input id="mfaCode" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required style="font-size:24px;letter-spacing:6px;text-align:center">
      <p class="muted" style="margin:0;font-size:14px">Le code change toutes les 30 secondes : tapez celui affiché en ce moment.</p>
      <p class="muted" id="mfaMsg" style="margin:0" role="status"></p>
      <button class="btn primary" type="submit">Valider</button>
      <a class="btn" href="#/bienvenue">Annuler</a></form></div>`;
    const form = document.getElementById('mfaForm');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const code = document.getElementById('mfaCode').value.replace(/\D/g, ''), msg = document.getElementById('mfaMsg');
      if (code.length !== 6) { msg.textContent = 'Entrez les 6 chiffres.'; return; }
      msg.textContent = 'Vérification…';
      const v = await sb.auth.mfa.challengeAndVerify({ factorId, code });
      if (v.error) { msg.textContent = 'Code incorrect ou expiré. Réessayez avec le code affiché maintenant.'; return; }
      try { sessionStorage.removeItem('vl:mfa'); } catch (e) { /* ignoré */ }
      renderAdmin();
    });
    document.getElementById('mfaCode').focus();
    return false;
  }

  async function renderAdmin() {
    root.innerHTML = '<div class="loading">Chargement du tableau de bord…</div>';
    if (!(await ownerMfaGate())) return;
    const r = await sb.rpc('owner_stats');
    if (r.error) { adminDenied(); return; }
    const d = r.data, N = n => num(n), pc = (a, b) => (b ? Math.round(a / b * 100) : 0);
    const [subs, ins] = await Promise.all([
      sb.rpc('owner_subscriptions').then(x => x.error ? null : x.data, () => null),
      sb.rpc('owner_insights').then(x => x.error ? null : x.data, () => null)]);
    const SUBST = { trial: ['p-blue', 'Essai'], active: ['p-ok', 'Abonnée'], grace: ['p-late', 'Grâce'], readonly: ['p-red', 'Lecture seule'], blocked: ['p-red', 'Bloquée'] };
    const plusYear = iso => { const dd = new Date(iso + 'T12:00:00Z'); dd.setUTCFullYear(dd.getUTCFullYear() + 1); return dd.toISOString().slice(0, 10); };
    const untilFor = q => { const ax = subs.assocs.find(x => x.id === q.association_id) || {}, base = [ax.paid_until, ax.trial_ends, todayISO()].filter(Boolean).sort().pop(); const dd = new Date(base + 'T12:00:00Z'); dd.setUTCMonth(dd.getUTCMonth() + q.months); return dd.toISOString().slice(0, 10); };
    const subsHtml = sd => `<section class="card stack"><h2>Abonnements</h2>
        ${sd.requests.length ? sd.requests.map(q => `<div class="stack" style="gap:8px;border-bottom:1px solid var(--line);padding-bottom:12px"><b>${esc(q.assoc_name)}</b><span class="num">${money(q.amount, 'XOF')} · formule ${esc((PLANS[q.plan] || {}).label || q.plan)} · ${q.months === 12 ? '1 an' : '1 mois'}</span><span class="muted" style="font-size:14px">Déclaré le ${dFR(localDay(q.created_at))} par ${esc(q.created_label)}${q.reference ? ' · réf. ' + esc(q.reference) : ''}</span><span class="help" style="margin:0">Montant attendu : <b class="num">${money(q.expected_amount || q.amount, 'XOF')}</b>${q.discounted ? ' (offre fondatrice)' : ''}. Vérifiez dans SasPay (Liens de paiement → transactions) ou dans Wave que ce montant exact est arrivé${q.reference ? ', avec la référence ' + esc(q.reference) : ''}, avant d’activer.</span>
          <div class="row" style="flex-wrap:wrap"><button class="btn primary sm" data-act="own-act" data-id="${q.id}" data-until="${untilFor(q)}">Activer jusqu’au ${dFR(untilFor(q))}</button><button class="btn ghost sm" data-act="own-rej" data-id="${q.id}">Refuser</button></div>
          <form class="stack" data-form="ownreject" data-id="${q.id}" id="orj-${q.id}" hidden novalidate><input name="note" placeholder="Motif (ex. rien reçu sur Wave)"><p class="err" hidden></p><button class="btn danger sm" type="submit">Refuser ce paiement</button></form></div>`).join('') : '<span class="muted">Aucun paiement à valider.</span>'}
        <div class="list">${sd.assocs.map(x => { const [c, l] = SUBST[x.status] || ['p-blue', x.status]; return `<div class="item"><div class="body"><div class="t">${esc(x.name)}</div><div class="s wrap num">${N(x.members)} membre${x.members > 1 ? 's' : ''} · ${x.paid_until ? 'payé jusqu’au ' + dFR(x.paid_until) : 'essai jusqu’au ' + dFR(x.trial_ends)}</div><button class="btn ghost sm" style="margin-top:6px" data-act="own-trial" data-id="${x.id}" data-te="${x.trial_ends}" data-pu="${x.paid_until || ''}">+30 jours d’essai</button> <button class="btn ${x.founder ? 'primary' : 'ghost'} sm" style="margin-top:6px" data-act="own-founder" data-id="${x.id}" data-v="${x.founder ? '0' : '1'}" aria-pressed="${x.founder ? 'true' : 'false'}">${x.founder ? 'Fondatrice ✓' : 'Rendre fondatrice'}</button> ${['grande', 'devis'].includes(x.tier) ? `<button class="btn ghost sm" style="margin-top:6px" data-act="own-quote" data-id="${x.id}">Activer sur devis</button><form class="stack" data-form="ownquote" data-id="${x.id}" id="oqt-${x.id}" hidden novalidate><div class="field"><label for="oqd-${x.id}">Prix convenu payé : actif jusqu’au</label><input id="oqd-${x.id}" name="until" type="date" min="${[x.paid_until, plusDays(todayISO(), 1)].filter(Boolean).sort().pop()}" value="${plusYear([x.paid_until, x.trial_ends, todayISO()].filter(Boolean).sort().pop())}"></div><p class="err" hidden></p><button class="btn primary sm" type="submit">Activer l’abonnement</button></form>` : ''} ${x.status === 'blocked' ? `<button class="btn primary sm" style="margin-top:6px" data-act="own-unblock" data-id="${x.id}">Débloquer</button><div class="s wrap">Motif : ${esc(x.blocked_reason || '')}</div>` : `<button class="btn ghost sm" style="margin-top:6px" data-act="own-block" data-id="${x.id}">Bloquer</button><form class="stack" data-form="ownblock" data-id="${x.id}" id="obk-${x.id}" hidden novalidate><input name="note" placeholder="Motif (ex. abonnement non payé)"><p class="err" hidden></p><button class="btn danger sm" type="submit">Bloquer cette association</button></form>`}</div><span class="pill ${c}">${l}</span></div>`; }).join('')}</div></section>`;
    const insightsHtml = x => {
      const m = x.money || {}, u = x.usage || {}, al = x.alerts || {}, wh = x.where || {}, h = x.health || {};
      const st = m.status || {}, fcfa = v => money(v || 0, 'XOF');
      // 12 barres : une étiquette sur trois (et la dernière) pour que tout tienne sur un petit écran
      const bars = (rows, val, lab, aria, showN) => { const mx = Math.max(1, ...rows.map(val)); return `<div class="wkbars" role="img" aria-label="${aria}">${rows.map((r, i) => `<div class="wk"><span class="n num">${showN && val(r) ? N(val(r)) : ''}</span><i style="height:${Math.max(4, Math.round(val(r) / mx * 100))}%"></i><small>${i % 3 === 0 || i === rows.length - 1 ? lab(r) : NB}</small></div>`).join('')}</div>`; };
      const mo = k => MOIS[Number(k.slice(5, 7)) - 1].replace('.', ''), wd = w => { const t = new Date(w + 'T12:00:00'); return t.getDate() + '/' + (t.getMonth() + 1); };
      const mb = b => (b / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + NB + 'Mo';
      const gauge = (used, lim, lab) => { const p = Math.min(100, Math.round(used / lim * 100)); return `<div class="stack" style="gap:4px"><div class="between num"><span>${lab}</span><b>${mb(used)} sur ${mb(lim)} (${p}${NB}%)</b></div><div class="bar"><i style="width:${Math.max(1, p)}%"></i></div>${p >= 80 ? '<p class="err" style="margin:0">Bientôt plein : passez à l’offre payante de Supabase.</p>' : ''}</div>`; };
      const TIER = { petite: 'Starter (1 à 30)', moyenne: 'Pro (31 à 200)', grande: 'Premium (201 à 500)', devis: 'Sur devis (plus de 500)' };
      const rowsOf = (list, f) => list.length ? `<div class="list">${list.map(f).join('')}</div>` : '';
      const line = (t, s2, pill) => `<div class="item"><div class="body"><div class="t">${t}</div>${s2 ? `<div class="s wrap num">${s2}</div>` : ''}</div>${pill || ''}</div>`;
      const nAl = (al.no_treasurer || []).length + (al.stuck_expenses || []).length + (al.near_tier || []).length + (al.unpaid || []).length;
      const relance = t => `Bonjour ${t.president || ''}, c’est Alpha de VillageLink. L’essai gratuit de « ${t.name} » se termine le ${dFR(t.trial_ends)}. Pour continuer sans rien perdre, choisissez votre formule dans Mon profil → Abonnement. Je reste disponible si vous avez une question.`;
      const kv = (list) => (list || []).map(r => `<div class="between num"><span>${esc(CUR_LABEL[r.k] && CUR_LABEL[r.k] !== r.k ? r.k + ' (' + CUR_LABEL[r.k] + ')' : r.k)}</span><b>${N(r.n)}</b></div>`).join('');
      const pl = (n, w) => N(n) + NB + w + (n > 1 ? 's' : '');
      const best = (m.monthly || []).reduce((t, r) => (r.amount > t.amount ? r : t), { amount: 0 });
      return [`<section class="card stack"><h2>L’argent qui vous revient</h2>
        <div class="stack" style="gap:8px">
          <div class="between num wrap"><span>Encaissé ce mois-ci</span><b>${fcfa(m.month)}</b></div>
          <div class="between num wrap"><span>Revenu régulier par mois</span><b>${fcfa(m.mrr)}</b></div>
          <div class="between num wrap"><span>Sur 12 mois</span><b>${fcfa(m.year)}</b></div>
          <div class="between num wrap"><span>Depuis le début</span><b>${fcfa(m.total)}</b></div>
          <div class="between num wrap"><span>Essais devenus payants</span><b>${m.trials_done ? pc(m.converted, m.trials_done) + NB + '% (' + N(m.converted) + ' sur ' + N(m.trials_done) + ')' : 'aucun essai terminé'}</b></div>
        </div>
        <div class="row" style="flex-wrap:wrap;gap:8px">${[['active', 'p-ok', 'Abonnées'], ['trial', 'p-blue', 'En essai'], ['grace', 'p-late', 'En retard'], ['readonly', 'p-red', 'Lecture seule'], ['blocked', 'p-red', 'Bloquées']].map(([k, c, l]) => `<span class="pill ${c}">${l} : ${N(st[k] || 0)}</span>`).join('')}</div>
        ${(m.monthly || []).some(r => r.amount) ? bars(m.monthly, r => r.amount, r => mo(r.month), 'Revenus des abonnements par mois sur 12 mois') + `<p class="help num" style="margin:0">Meilleur mois : ${mo(best.month)} ${best.month.slice(0, 4)}, ${fcfa(best.amount)}.</p>` : '<p class="help" style="margin:0">Aucun abonnement payé pour l’instant : le graphique des revenus apparaîtra au premier paiement.</p>'}
        <h3>Essais qui finissent dans 7 jours</h3>
        ${rowsOf(m.trials_ending || [], t => `<div class="item"><div class="body"><div class="t">${esc(t.name)}</div><div class="s wrap num">${t.days ? 'dans ' + pl(t.days, 'jour') : 'aujourd’hui'} · ${dFR(t.trial_ends)} · ${pl(t.members, 'membre')}${t.president ? ' · président : ' + esc(t.president) : ''}</div>${t.phone ? `<a class="btn primary sm" style="margin-top:6px" target="_blank" rel="noopener" href="${esc(waTo(t.phone, relance(t)))}">Relancer sur WhatsApp</a>` : '<div class="s">Numéro du président non renseigné</div>'}</div></div>`) || '<span class="muted">Aucun essai ne finit cette semaine.</span>'}
      </section>`,
      `<section class="card stack"><h2>Alertes${nAl ? ` <span class="pill p-red">${N(nAl)}</span>` : ''}</h2>
        ${nAl ? '' : '<span class="muted">Rien à signaler.</span>'}
        ${(al.no_treasurer || []).length ? `<h3>Sans trésorier</h3>${rowsOf(al.no_treasurer, a => line(esc(a.name), pl(a.members, 'membre') + ' · personne ne peut enregistrer les dépenses. Le président peut nommer un ou plusieurs trésoriers', ''))}` : ''}
        ${(al.stuck_expenses || []).length ? `<h3>Dépenses bloquées depuis plus de 7 jours</h3>${rowsOf(al.stuck_expenses, e => line(esc(e.assoc), money(e.amount, e.currency) + ' · ' + esc(e.category || '') + ' · en attente depuis ' + N(e.days) + ' jours', ''))}` : ''}
        ${(al.unpaid || []).length ? `<h3>Essai fini sans paiement</h3>${rowsOf(al.unpaid, a => line(esc(a.name), pl(a.members, 'membre'), `<span class="pill ${a.status === 'grace' ? 'p-late' : 'p-red'}">${a.status === 'grace' ? 'En retard' : 'Lecture seule'}</span>`))}` : ''}
        ${(al.near_tier || []).length ? `<h3>Proche de la taille supérieure</h3>${rowsOf(al.near_tier, a => line(esc(a.name), N(a.members) + ' membres sur ' + N(a.limit) + ' · taille ' + (TIER[a.tier] || a.tier), ''))}` : ''}
      </section>`,
      `<section class="card stack"><h2>L’usage réel</h2>
        <h3>Fonctions utilisées en 30 jours</h3>
        <div class="list">${(u.features || []).slice().sort((p, q) => q.rows - p.rows).map(f => line(esc(f.k), N(f.rows) + ' fois · ' + N(f.assocs) + ' association' + (f.assocs > 1 ? 's' : ''), f.rows ? '' : '<span class="pill p-late">Jamais utilisé</span>')).join('')}</div>
        <h3>Associations endormies (rien depuis 14 jours)</h3>
        ${rowsOf(u.dormant || [], a => line(esc(a.name), pl(a.members, 'membre') + ' · ' + (a.last ? 'dernière action il y a ' + pl(a.days, 'jour') : 'aucune action'), '')) || '<span class="muted">Aucune : toutes ont bougé ces 14 derniers jours.</span>'}
        <h3>Membres jamais connectés : ${N(u.never_total || 0)}</h3>
        ${rowsOf(u.never || [], a => line(esc(a.name), N(a.never) + ' sur ' + N(a.members) + ' membres n’ont pas encore ouvert l’application', '')) || '<span class="muted">Tous les membres ont un compte.</span>'}
        <p class="help" style="margin:0">Ce sont des membres inscrits par le bureau, sans compte. Le trésorier encaisse pour eux, mais ils ne voient pas la caisse.</p>
        <h3>Nouveaux comptes par semaine</h3>
        ${bars(u.signups || [], r => r.accounts, r => wd(r.week), 'Nouveaux comptes par semaine sur 12 semaines', true)}
        <p class="help" style="margin:0">Nouvelles associations sur 12 semaines : <b>${N((u.signups || []).reduce((t, r) => t + r.assocs, 0))}</b>.</p>
      </section>`,
      `<section class="card stack"><h2>Où sont vos clients</h2>
        <h3>Pays d’origine</h3>${kv(wh.origin)}
        <h3>Pays où vit l’association</h3>${kv(wh.residence)}
        <h3>Villes</h3>${kv(wh.city)}
        <h3>Monnaies</h3>${kv(wh.currency)}
      </section>`,
      `<section class="card stack"><h2>Santé du service</h2>
        ${gauge(h.db_bytes || 0, h.db_limit || 1, 'Base de données')}
        ${gauge(h.files_bytes || 0, h.files_limit || 1, 'Fichiers (photos, reçus, vocaux)')}
        ${(h.files || []).length ? (h.files || []).map(f => `<div class="between num"><span>${esc({ proofs: 'Reçus', docs: 'Documents', voice: 'Messages vocaux', covers: 'Photos de couverture' }[f.bucket] || f.bucket)}</span><span>${N(f.n)} fichier${f.n > 1 ? 's' : ''} · ${mb(f.bytes)}</span></div>`).join('') : ''}
        <p class="help" style="margin:0">Limites de l’offre gratuite de Supabase : 500 Mo pour la base et 1 Go pour les fichiers.</p>
        <div class="between num"><span>Dernière sauvegarde</span>${h.last_backup ? `<b>${dFR(h.last_backup)} à ${hm(h.last_backup)}</b>` : '<span class="pill p-late">Aucune enregistrée</span>'}</div>
        ${h.last_backup && (Date.now() - new Date(h.last_backup)) > 9 * 864e5 ? '<p class="err" style="margin:0">Plus de 9 jours sans sauvegarde : vérifiez GitHub.</p>' : ''}
        <span class="muted" style="font-size:14px">${N(h.backups_30d || 0)} sauvegarde${h.backups_30d > 1 ? 's' : ''} en 30 jours (une par semaine prévue).</span>
      </section>`];
    };
    const wk = d.weekly || [], maxA = Math.max(1, ...wk.map(w => w.users));
    const ago = ts => { if (!ts) return 'jamais'; const h = (Date.now() - new Date(ts)) / 3600e3; return h < 1 ? 'il y a moins d’1 h' : h < 24 ? `il y a ${Math.round(h)} h` : `il y a ${Math.round(h / 24)} j`; };
    const health = a => { const h = a.last_activity ? (Date.now() - new Date(a.last_activity)) / 864e5 : 999; return h <= 7 ? ['p-ok', 'Active'] : h <= 30 ? ['p-late', 'Ralentit'] : ['p-red', 'Endormie']; };
    const tile = (v, l, s2) => `<div class="stat"><span class="v num">${v}</span><span class="l">${l}</span>${s2 ? `<span class="l">${s2}</span>` : ''}</div>`;
    const P = ins ? insightsHtml(ins) : ['', '', '', '', ''], m0 = (ins && ins.money) || {}, mon = m0.monthly || [];
    const spark = vals => { const mx = Math.max(1, ...vals), n = Math.max(1, vals.length - 1); const pts = vals.map((v, i) => `${Math.round(i / n * 100)},${Math.round(30 - v / mx * 28)}`).join(' '); return `<svg class="spark" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg>`; };
    const kpi = (ic, l, v, s2, sp) => `<div class="kpi"><div class="kpi-h"><span class="ic">${ic}</span><span class="l">${l}</span></div><span class="v num">${v}</span>${s2 ? `<span class="s">${s2}</span>` : ''}${sp || ''}</div>`;
    const fc = v => money(v || 0, 'XOF');
    const TABS = [['ov', 'Accueil', I.home], ['money', 'Argent', I.wallet], ['usage', 'Usage', I.users], ['assoc', 'Assos', I.list], ['health', 'Service', I.gear]];
    const cur = TABS.some(t => t[0] === S.adminTab) ? S.adminTab : 'ov';
    const nReq = subs && subs.requests ? subs.requests.length : 0;
    const pan = (k, html) => `<div class="adm-pan stack" data-pan="${k}"${k === cur ? '' : ' hidden'}>${html}</div>`;
    root.innerHTML = `<div class="admin adm-wrap">
      <nav class="adm-nav" aria-label="Rubriques du tableau"><a class="adm-brand" href="#/bienvenue"><img class="logo brand-ic" src="icon.svg" alt="" width="40" height="40"><span><b>VillageLink</b><small>Propriétaire</small></span></a>
        ${TABS.map(t => `<button class="adm-tab" data-act="adm-tab" data-k="${t[0]}"${t[0] === cur ? ' aria-current="page"' : ''}><span class="ic">${t[2]}</span><span class="tl">${t[1]}</span>${t[0] === 'money' && nReq ? `<span class="adm-badge">${N(nReq)}</span>` : ''}</button>`).join('')}
        <a class="adm-back" href="#/bienvenue">Mes associations</a></nav>
      <div class="adm-main stack">
        <div class="between"><div><h1 class="adm-h">Tableau du propriétaire</h1><p class="muted" style="margin:0;font-size:14px">Chiffres de toutes les associations, au ${dFR(d.generated_at)} à ${hm(d.generated_at)}.</p></div><button class="btn ghost sm" data-act="reload">Actualiser</button></div>
        <div class="kpis">
          ${kpi(I.bank, 'Associations', N(d.associations), d.associations_30d ? '+' + N(d.associations_30d) + ' en 30 jours' : 'aucune nouvelle en 30 jours')}
          ${kpi(I.wallet, 'Encaissé ce mois-ci', fc(m0.month), 'Abonnements reçus', mon.length ? spark(mon.map(r => r.amount)) : '')}
          ${kpi(I.clock, 'Essais en cours', N((m0.status || {}).trial || 0), (m0.trials_ending || []).length ? N(m0.trials_ending.length) + ' finissent dans 7 jours' : 'aucun ne finit cette semaine')}
          ${kpi(I.swap, 'Revenu régulier', fc(m0.mrr), 'par mois')}
        </div>
        ${nReq ? `<button class="adm-todo" data-act="adm-tab" data-k="money"><b>${N(nReq)} paiement${nReq > 1 ? 's' : ''} à vérifier</b><span>Touchez pour activer ou refuser</span></button>` : ''}
        ${pan('ov', `<div class="grid2">
          ${tile(N(d.members), 'Membres', N(d.members_on_app) + ' sur l’application (' + pc(d.members_on_app, d.members) + NB + '%)')}
          ${tile(N(d.active_users_7d), 'Actifs cette semaine', N(d.active_users_30d) + ' sur 30 jours')}
          ${tile(N(d.accounts), 'Comptes créés', d.accounts_30d ? '+' + N(d.accounts_30d) + ' en 30 jours' : '')}
          ${tile(N(d.tx_30d), 'Opérations en 30 jours', N(d.push_devices) + ' téléphones avec rappels')}
        </div>
        <section class="card stack"><h2>Personnes actives par semaine</h2>
          ${wk.length ? `<div class="wkbars" role="img" aria-label="Personnes actives par semaine sur 12 semaines">${wk.map(w => `<div class="wk"><span class="n num">${w.users}</span><i style="height:${Math.max(4, Math.round(w.users / maxA * 100))}%"></i><small>${new Date(w.week + 'T12:00:00').getDate()}/${new Date(w.week + 'T12:00:00').getMonth() + 1}</small></div>`).join('')}</div>` : '<span class="muted">Pas encore d’activité.</span>'}
          <p class="help">Une personne est active quand elle fait une action (paiement, message, vote…) dans la semaine.</p></section>
        ${P[1]}`)}
        ${pan('money', `${P[0]}${(d.volume || []).length ? `<section class="card stack"><h2>Argent suivi dans VillageLink</h2>${d.volume.map(v => `<div class="between num"><span>Encaissé en ${esc(CUR_LABEL[v.currency] || v.currency)}</span><b>${money(v.total_in || 0, v.currency)}</b></div>`).join('')}</section>` : ''}${subs ? subsHtml(subs) : ''}`)}
        ${pan('usage', `${P[2]}${P[3]}`)}
        ${pan('assoc', `<h2>Associations</h2><div class="list">${(d.list || []).map(a => { const [cl, lb] = health(a); return `<div class="item"><div class="body"><div class="t">${esc(a.name)}</div><div class="s wrap num">${N(a.members)} membre${a.members > 1 ? 's' : ''} · ${N(a.on_app)} sur l’app${a.pending ? ' · ' + N(a.pending) + ' en attente' : ''} · ${N(a.actions_30d)} actions en 30 j · dernière ${ago(a.last_activity)}</div><div class="s wrap num">${esc([a.village, a.residence_city].filter(Boolean).join(' · '))} · créée le ${dFR(a.created_at)} · solde ${money(a.balance, a.currency)}</div></div><span class="pill ${cl}">${lb}</span></div>`; }).join('') || '<div class="empty">Aucune association.</div>'}</div>`)}
        ${pan('health', P[4])}
      </div></div>`;
  }

  const delAcctBox = () => `<details class="card more" id="del-acct"><summary>Supprimer mon compte</summary>
      <form class="stack" data-form="delacct" novalidate style="margin-top:10px">
        <p class="muted" style="margin:0;font-size:14px">Votre compte de connexion (${esc(accountLabel())}) sera supprimé définitivement, avec vos rappels sur ce téléphone. Votre fiche de membre et les opérations déjà enregistrées restent dans l’historique de l’association, pour la transparence des comptes ; le bureau peut retirer votre fiche.</p>
        <div class="field"><label for="da-c">Tapez SUPPRIMER pour confirmer</label><input id="da-c" name="confirm" autocomplete="off" autocapitalize="characters" spellcheck="false"></div>
        <p class="err" hidden></p><button class="btn danger block" type="submit">Supprimer définitivement mon compte</button>
        <p class="help">Vous pouvez aussi écrire à contact@villagelinkafrica.com.</p></form></details>`;

  async function renderWelcome() {
    await claimPhone();
    const list = must(await sb.rpc('my_memberships')).filter(a => a.active || a.pending);
    const joinCode = store.get('vl:join') || ''; if (joinCode) store.set('vl:join', '');   // utilisé une seule fois
    const owner = await sb.rpc('am_owner').then(r => !r.error && r.data === true, () => false);
    root.innerHTML = `<div class="auth" style="max-width:520px">
      ${owner ? `<a class="card between" href="#/admin" style="border-color:var(--gold)"><span><span class="eyebrow">Propriétaire</span><br><b>Tableau de bord VillageLink</b></span><span class="chev">${I.chev}</span></a>` : ''}
      <div class="between"><div class="brand"><img class="logo brand-ic" src="icon.svg" alt="" width="44" height="44"><b>VillageLink</b></div><button class="btn ghost sm" data-act="signout">Déconnexion</button></div>
      ${list.some(a => a.pending) ? '<button class="btn ghost block" data-act="reload">Actualiser : ma demande a-t-elle été validée ?</button>' : ''}
      ${joinCode ? '<div id="join-first"></div>' : ''}
      ${list.length ? `<section class="stack"><span class="eyebrow">Mes associations</span><div class="list">${list.map(a => a.pending
        ? `<div class="item"><div class="logo letter">${esc(initials(a.name).slice(0, 1))}</div><div class="body"><div class="t">${esc(a.name)}</div><div class="s wrap">Demande envoyée. Un membre du bureau doit la valider.</div></div><span class="pill p-late">En attente</span></div>`
        : `<a class="item" href="#/a/${a.association_id}"><div class="logo letter">${esc(initials(a.name).slice(0, 1))}</div><div class="body"><div class="t">${esc(a.name)}</div><div class="s">${esc([a.village, a.residence_city].filter(Boolean).join(' · '))}</div></div><span class="chev">${I.chev}</span></a>`).join('')}</div></section>` : '<p class="lead">Bienvenue. Rejoignez votre association avec le code donné par le bureau, ou créez-la si vous en êtes le président.</p>'}
      <form class="card stack${joinCode ? ' join-hi' : ''}" data-form="join" novalidate><h2>Rejoindre une association</h2>
        ${joinCode ? '<p class="note" style="margin:0">Votre code d’invitation est déjà rempli. Ajoutez votre nom et votre téléphone, puis appuyez sur « Rejoindre ».</p>' : ''}
        <div class="field"><label for="jn-code">Code d’invitation</label><input id="jn-code" name="code" autocapitalize="characters" placeholder="Ex. 7K2P9QXA" value="${esc(joinCode)}" required></div>
        <div class="field"><label for="jn-name">Votre nom complet</label><input id="jn-name" name="full_name" autocomplete="name" required></div>
        <div class="field"><label for="jn-phone">Votre téléphone</label><input id="jn-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+221 77 000 00 00" value="${esc(S.user && S.user.phone ? '+' + S.user.phone : '')}"><p class="help">Si le trésorier vous a déjà inscrit avec ce numéro, votre historique de cotisations vous suit. Le bureau valide chaque demande.</p></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit">Rejoindre</button></form>
      <form class="card stack" data-form="create" novalidate><h2>Créer une association</h2><p class="help">Vous en deviendrez le président. Vous pourrez ensuite nommer le trésorier et le reste du bureau.</p>
        <div class="field"><label for="cr-name">Nom de l’association</label><input id="cr-name" name="name" placeholder="Ex. Ressortissants de Kansaghel au Sénégal" required></div>
        <div class="field"><label for="cr-you">Votre nom complet</label><input id="cr-you" name="full_name" autocomplete="name" required></div>
        <div class="field"><label for="cr-phone">Votre téléphone</label><input id="cr-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" value="${esc(S.user && S.user.phone ? '+' + S.user.phone : '')}"></div>
        <span class="eyebrow">Village d’origine</span>
        <div class="row2"><div class="field"><label for="cr-village">Village ou ville</label><input id="cr-village" name="village" required></div><div class="field"><label for="cr-ocountry">Pays</label><input id="cr-ocountry" name="origin_country" placeholder="Ex. Guinée"></div></div>
        <div class="row2"><div class="field"><label for="cr-region">Région</label><input id="cr-region" name="region"></div><div class="field"><label for="cr-pref">Préfecture</label><input id="cr-pref" name="prefecture"></div></div>
        <span class="eyebrow">Où vit l’association</span>
        <div class="row2"><div class="field"><label for="cr-rcity">Ville</label><input id="cr-rcity" name="residence_city" placeholder="Ex. Dakar"></div><div class="field"><label for="cr-rcountry">Pays</label><input id="cr-rcountry" name="residence_country" placeholder="Ex. Sénégal"></div></div>
        <span class="eyebrow">Cotisation</span>
        <div class="row2"><div class="field"><label for="cr-cur">Monnaie</label><select id="cr-cur" name="currency">${CURRENCIES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div><div class="field"><label for="cr-fee">Montant par mois</label><input id="cr-fee" name="fee" type="number" inputmode="numeric" min="0" step="1" placeholder="Ex. 5000"></div></div>
        <div class="field"><label for="cr-due">Jour d’échéance chaque mois</label><input id="cr-due" name="due_day" type="number" inputmode="numeric" min="1" max="28" value="5"></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit">Créer l’association</button></form>
      ${delAcctBox()}
    </div>`;
    if (joinCode) {
      const jf = root.querySelector('form[data-form=join]'), ph = $('#join-first');
      if (jf && ph) ph.replaceWith(jf);
      const nm = $('#jn-name'); if (nm) nm.focus();
    }
  }

  /* ------------------------------------------------------------------
     Cadre d'une association
  ------------------------------------------------------------------ */
  /* Navigation v2 : 5 onglets. Chaque onglet regroupe ses pages : barre de segments sur téléphone, sous-menu à gauche sur ordinateur. */
  const LOGO = '<img class="logo" src="icon.svg" alt="VillageLink" width="40" height="40">';
  const NAV = [
    { tab: '', label: 'Accueil', icon: I.home, keys: ['home'] },
    { tab: 'membres', label: 'Membres', icon: I.users, keys: ['membres', 'm', 'sections'] },
    { tab: 'cotisations', label: 'Cotisations', icon: I.wallet, keys: ['cotisations', 'encaisser', 'payer'] },
    { tab: 'caisse', label: 'Caisse', icon: I.bank, keys: ['caisse', 'finances', 'operation', 'op', 'recu', 'depenses', 'depense', 'projets', 'p', 'collectes', 'collecte', 'parsection', 'transparence', 'rapport', 'rapportannuel', 'journal'] },
    { tab: 'vie', label: 'Vie', icon: I.heart, keys: ['vie', 'annonces', 'discussion', 'reunions', 'r', 'votes', 'vote', 'documents'] }
  ];
  const SUBS = group => {
    const A = S.ctx.assoc, nPend = can('members') ? pendingMembers().length : 0, nClaims = claimsToConfirm().length;
    if (group === 'membres') return [{ href: 'membres', label: 'Liste', keys: ['membres', 'm'], notF: 'pending', mobile: 1 }, { href: 'sections', label: 'Sections', keys: ['sections'], mobile: 1 }].concat(nPend ? [{ href: 'membres?f=pending', label: 'Demandes', keys: ['membres'], f: 'pending', n: nPend, mobile: 1 }] : []);
    if (group === 'cotisations') return [{ href: 'cotisations', label: 'Ce mois', keys: ['cotisations', 'encaisser', 'payer'], notF: 'claims' }].concat(nClaims ? [{ href: 'cotisations?f=claims', label: 'Paiements à confirmer', keys: ['cotisations'], f: 'claims', n: nClaims }] : []);
    if (group === 'caisse') return [{ href: 'finances', label: 'Mouvements', keys: ['caisse', 'finances', 'operation', 'op', 'recu'], mobile: 1 }].concat(A.expense_approval || S.ctx.expPending ? [{ href: 'depenses', label: 'Dépenses à valider', keys: ['depenses', 'depense'], n: S.ctx.expPending }] : [], hasSections() ? [{ href: 'parsection', label: 'Par section', keys: ['parsection'] }] : [], [{ href: 'projets', label: 'Projets', keys: ['projets', 'p'], mobile: 1 }, { href: 'collectes', label: 'Solidarité', keys: ['collectes', 'collecte'], mobile: 1 }, { href: 'transparence', label: 'Transparence', keys: ['transparence'], mobile: 1 }, { href: 'rapport', label: 'Rapport mensuel', keys: ['rapport'] }, { href: 'journal', label: 'Journal d’activité', keys: ['journal'] }]);
    if (group === 'vie') return [['annonces', 'Annonces'], ['discussion', 'Discussion'], ['reunions', 'Réunions', ['reunions', 'r']], ['votes', 'Votes', ['votes', 'vote']], ['documents', 'Documents']].map(([h, l, k]) => ({ href: h, label: l, keys: k || [h] }));
    return [];
  };
  const subOn = (s, key, q) => s.keys.includes(key) && (s.f ? q.get('f') === s.f : !(s.notF && q.get('f') === s.notF));
  const HUB_KEYS = ['membres', 'sections', 'caisse', 'finances', 'projets', 'collectes', 'transparence'];
  const hubTop = (grp, key, sub, q) => {
    if (!grp || !HUB_KEYS.includes(key) || sub[1]) return '';
    const items = SUBS(grp.tab).filter(x => x.mobile);
    return `<h1>${grp.label}</h1><nav class="hubnav" aria-label="${grp.label}">${items.map(x => `<a href="${B()}/${x.href}" ${subOn(x, key, q) ? 'aria-current="page"' : ''}>${x.label}${x.n ? `<span class="cnt">${x.n}</span>` : ''}</a>`).join('')}</nav>`;
  };
  // Barre d'action fixe au-dessus de la navigation (téléphone) : l'action principale du rôle
  const ctaFor = (key, sub) => {
    if (isRO() || sub[1] || !canCollectAny()) return '';
    if (key === 'home') return `<a class="btn primary" href="${B()}/encaisser">${I.plus} Encaisser une cotisation</a>`;
    if (key === 'cotisations') return `<a class="btn ghost" href="${B()}/cotisations?f=late">Relancer</a><a class="btn primary" href="${B()}/encaisser">${I.plus} Encaisser</a>`;
    return '';
  };
  // Bouton principal en haut de page sur ordinateur
  const topAction = () => {
    if (isRO()) return '';
    const me = S.ctx.me;
    if (can('approve') && S.ctx.expPending) return `<a class="btn primary sm top-act" href="${B()}/depenses">Dépenses à valider (${S.ctx.expPending})</a>`;
    if (canCollectAny()) return `<a class="btn primary sm top-act" href="${B()}/encaisser">Encaisser une cotisation</a>`;
    if (me && hasFees() && feeOf(me) > 0 && mmAvail().length && dues(me).remaining > 0) return `<a class="btn primary sm top-act" href="${B()}/payer">Payer ma cotisation</a>`;
    return '';
  };

  async function renderAssoc(id, sub, q) {
    if (!S.ctx || S.ctx.assoc.id !== id) {
      root.innerHTML = '<div class="loading">Chargement de l’association…</div>';
      await loadCtx(id);
    } else if (Date.now() - S.ctx.loadedAt > 15000) {
      // Données de plus de 15 secondes : on recharge pour voir les nouvelles demandes, paiements, etc.
      try { await loadCtx(id); } catch (e) { console.error(e); }
    }
    if (!S.ctx) {
      const mine = (must(await sb.rpc('my_memberships')) || []).find(a => a.association_id === id);
      if (mine && mine.pending) {
        root.innerHTML = `<div class="auth"><section class="card stack"><h2>Demande en attente</h2><p class="muted" style="margin:0">Votre demande pour rejoindre « ${esc(mine.name)} » doit être validée par le président, le secrétaire ou le trésorier. Prévenez-les sur WhatsApp.</p><a class="btn primary" href="#/bienvenue">Mes associations</a></section></div>`;
        return;
      }
      root.innerHTML = `<div class="auth"><section class="card stack"><h2>Association introuvable</h2><p class="muted" style="margin:0">Elle n’existe pas, ou vous n’en êtes pas membre.</p><a class="btn primary" href="#/bienvenue">Mes associations</a></section></div>`;
      return;
    }
    if (!S.ctx.me || !S.ctx.me.active) {
      root.innerHTML = `<div class="auth"><section class="card stack"><h2>Accès suspendu</h2><p class="muted" style="margin:0">Votre fiche de membre est désactivée. Contactez le bureau de l’association.</p><a class="btn primary" href="#/bienvenue">Mes associations</a></section></div>`;
      return;
    }
    const a = S.ctx.assoc, base = '#/a/' + a.id;
    const key = sub[0] || 'home';
    const grp = NAV.find(n => n.keys.includes(key)) || null;
    const tab = grp ? grp.tab : '__';
    const cta = ctaFor(key, sub);
    const place = [a.village, a.region, a.origin_country].filter(Boolean).join(' · ');
    const sideGrp = n => `<div class="side-grp">${SUBS(n.tab).map(x => `<a href="${base}/${x.href}" ${subOn(x, key, q) ? 'aria-current="page"' : ''}>${x.label}${x.n ? `<span class="pill p-late num">${x.n}</span>` : ''}</a>`).join('')}</div>`;
    const more = [['parametres', 'Paramètres', I.gear]].concat(canManageSub() ? [['abonnement', 'Abonnement', I.wallet]] : []).concat([['plus', 'Mon profil', I.user]]);
    root.innerHTML = `<div id="app"${cta ? ' class="has-cta"' : ''}>
      <header class="top"><a class="org" href="${base}">${LOGO}<div style="min-width:0"><b>${esc(a.name)}</b><small>${esc(place)}</small></div></a><span class="spacer"></span>${topAction()}
        <a class="iconbtn" href="${base}/notifications" aria-label="Notifications${S.ctx.notif ? ' : ' + S.ctx.notif + ' nouvelle' + (S.ctx.notif > 1 ? 's' : '') : ''}">${I.bell}${S.ctx.notif ? `<span class="badge-dot num">${S.ctx.notif > 9 ? '9+' : S.ctx.notif}</span>` : ''}</a>
        <a class="iconbtn" href="${base}/plus" aria-label="Mon profil">${I.user}</a></header>
      <main id="view"><div class="loading">Chargement…</div></main>
      ${cta ? `<div class="cta-bar"><div class="in">${cta}</div></div>` : ''}
      <nav class="tabs" aria-label="Navigation principale"><div class="tabs-in"><a class="side-brand" href="#/bienvenue">${LOGO}<span><b>${esc(a.name)}</b><small>${esc(place)}</small></span></a>${NAV.map(n => `<a class="tab" href="${base}${n.tab ? '/' + n.tab : ''}" ${tab === n.tab ? 'aria-current="page"' : ''}><span class="ic">${n.icon}</span>${n.label}</a>${tab === n.tab && n.tab ? sideGrp(n) : ''}`).join('')}
        <div class="side-more">${more.map(([k, l, ic]) => `<a href="${base}/${k}" ${key === k || (k === 'plus' && ['plus', 'notifications'].includes(key)) ? 'aria-current="page"' : ''}>${ic}${l}</a>`).join('')}</div></div></nav></div>`;
    const view = Object.prototype.hasOwnProperty.call(V, key) ? V[key] : V.notfound;
    const html = await view(sub, q);
    const main = $('#view');
    if (!main) return;
    main.innerHTML = (key === 'abonnement' ? '' : subBanner()) + hubTop(grp, key, sub, q) + html;
    if (Object.prototype.hasOwnProperty.call(AFTER, key)) AFTER[key](sub, q);
    window.scrollTo(0, 0);
  }

  const B = () => '#/a/' + S.ctx.assoc.id;
  // Bandeau d'information (jamais bloquant) : le nombre de membres dépasse la formule payée. Visible du bureau seulement.
  function overflowBanner(a, st) {
    if (!canManageSub() || st !== 'active') return '';
    const cur = TIERS.find(t => t.k === a.plan); if (!cur) return '';
    const n = activeMembers().length; if (n <= cur.max) return '';
    const nt = tierFor(n);
    const txt = nt ? `Au prochain renouvellement, la formule ${nt.label} s’appliquera (${money(nt.year, 'XOF')} par an). Rien n’est bloqué d’ici là.` : 'Au prochain renouvellement, le tarif sera sur devis : demandez-le dans Mon profil → Abonnement. Rien n’est bloqué d’ici là.';
    return `<section class="card stack sub-banner sub-info"><b>${num(n)} membres : plus que les ${cur.max} de votre formule ${cur.label}.</b><span>${txt}</span></section>`;
  }
  function subBanner() {
    const a = S.ctx.assoc, st = subStatus(a), go = canManageSub() && !IS_TWA ? `<a class="btn primary sm" href="${B()}/abonnement">${st === 'active' ? 'Renouveler' : 'Activer l’abonnement'}</a>` : '';
    const end = [a.paid_until, a.trial_ends].filter(Boolean).sort().pop();
    if (st === 'blocked') return `<section class="card stack sub-banner sub-bad"><b>Association suspendue par VillageLink.</b><span>Motif : ${esc(a.blocked_reason || 'non précisé')}. Tout reste consultable, mais on ne peut plus rien enregistrer. Écrivez à contact@villagelinkafrica.com.</span></section>`;
    if (st === 'readonly') return `<section class="card stack sub-banner sub-bad"><b>L’essai gratuit est terminé : l’association est en lecture seule.</b><span>Tout reste consultable (caisse, historique, membres), mais on ne peut plus rien enregistrer.${canManageSub() ? '' : ' Prévenez le président.'}</span>${go}</section>`;
    if (st === 'grace') return `<section class="card stack sub-banner sub-warn"><b>${a.paid_until ? 'L’abonnement' : 'L’essai gratuit'} s’est terminé le ${dFR(end)}.</b><span>Plus que ${Math.max(daysUntil(plusDays(end, 7)), 0)} jour(s) avant le passage en lecture seule.</span>${go}</section>`;
    // La fin proche passe avant l'information sur la taille : sinon le bureau ne verrait ni la date ni le bouton.
    if (st === 'active' && canManageSub() && daysUntil(a.paid_until) <= 10) return `<section class="card stack sub-banner sub-warn"><b>L’abonnement se termine le ${dFR(a.paid_until)}.</b>${activeMembers().length > TIERS[TIERS.length - 1].max ? '<span>Au-delà de 500 membres, le tarif est sur devis : demandez-le dès maintenant.</span>' : ''}${go}</section>`;
    const over = overflowBanner(a, st);
    if (over && !['blocked', 'readonly', 'grace'].includes(st)) return over;
    if (st === 'trial' && canManageSub() && a.trial_ends && daysUntil(a.trial_ends) <= 15) return `<section class="card stack sub-banner sub-info"><b>Essai gratuit : plus que ${daysUntil(a.trial_ends)} jour(s).</b><span>Il se termine le ${dFR(a.trial_ends)}. Choisissez une formule pour continuer sans interruption.</span>${go}</section>`;
    return '';
  }
  const effect = t => (t.kind === 'in' ? 1 : -1) * Number(t.amount);
  const subHead = (t, back) => `<div class="subhead"><a class="iconbtn" href="${back || B()}" aria-label="Retour">${I.back}</a><h1>${t}</h1></div>`;
  const pct = (a, b) => (b > 0 ? Math.max(0, Math.min(100, Math.round(a / b * 100))) : 0);
  const txItem = (t, reversedIds) => {
    const reversed = reversedIds && reversedIds.has(t.id);
    const title = t.category === 'Cotisations' && t.member_id ? 'Cotisation · ' + memberName(t.member_id) : t.description;
    const fx = effect(t);
    return `<a class="item" href="${B()}/op/${t.id}"><div class="body"><div class="t ${reversed ? 'strike' : ''}">${esc(title)}</div><div class="s wrap">${whenTx(t)} · ${esc(t.category)}${hasSections() && t.section_id ? ' · ' + esc(sectionName(t.section_id)) : ''}${t.orig_currency ? ' · ' + origTag(t) : ''}${t.reversal_of ? ' · contre-écriture' : ''}${reversed ? ' · annulée' : ''}</div></div><span class="amt num ${fx >= 0 ? 'in' : 'out'}">${fx >= 0 ? '+' : '−'}${money(Math.abs(fx))}</span></a>`;
  };
  async function reversedSet(rows) {
    const ids = rows.filter(t => !t.reversal_of).map(t => t.id);
    if (!ids.length) return new Set();
    const r = must(await sb.from('transactions').select('reversal_of').in('reversal_of', ids));
    return new Set(r.map(x => x.reversal_of));
  }
  const logItem = l => `<div class="item"><div class="body"><div class="s wrap" style="color:var(--ink)"><b>${esc(l.actor_label)}</b> ${esc(l.message)}</div><div class="s">${dFR(l.created_at)}</div></div></div>`;
  const opt = (v, l, sel) => `<option value="${esc(v)}" ${String(v) === String(sel) ? 'selected' : ''}>${esc(l)}</option>`;

  /* ------------------------------------------------------------------
     Écrans
  ------------------------------------------------------------------ */
  const V = {};
  const AFTER = {};

  V.notfound = async () => `${subHead('Page introuvable')}<p class="muted">Cette page n’existe pas.</p>`;

  // Carte « Payer ma cotisation » (membre) et « Paiements à confirmer » (trésorier)
  const payCard = () => {
    if (isRO()) return '';
    let out = '';
    const n = claimsToConfirm().length;
    if (n) out += `<a class="card between pay-cta" href="${B()}/cotisations?f=claims"><span><span class="eyebrow">À vérifier dans votre Wave ou Orange Money</span><br><b>${n} paiement${n > 1 ? 's' : ''} à confirmer</b></span><span class="pill p-late num">${n}</span></a>`;
    const me = S.ctx.me;
    if (me && hasFees() && feeOf(me) > 0 && mmAvail().length) {
      const d = dues(me), cur = curYM(), due = d.remaining || (dueIn(me, cur) ? Math.max(feeOf(me, cur) - paidFor(me.id, cur), 0) : 0);
      const pend = (S.ctx.claims || []).some(c => c.member_id === me.id);
      if (due > 0 || pend) out += `<a class="card between pay-cta gold" href="${B()}/payer"><span><span class="eyebrow">${pend ? 'Paiement en attente de confirmation' : d.isLate ? d.late.length + ' mois en retard' : 'Cotisation de ' + esc(pFR(cur))}</span><br><b class="num">${pend && !due ? 'Voir mon paiement' : 'Payer ' + money(due)}</b><br><span class="muted" style="font-size:14px">${mmAvail().map(([l]) => l).join(' · ')}</span></span><span class="q-ico">${I.wallet}</span></a>`;
    }
    return out;
  };

  V.home = async () => {
    const a = S.ctx.assoc, me = S.ctx.me, cur = curYM(), fee = hasFees() ? 1 : 0;
    const pres = ['president', 'vice_president'].includes(me.role), trea = !pres && canCollectAny();
    const noErr = r => (r.error ? [] : r.data || []);
    const openPolls = await sb.from('polls').select('*').eq('association_id', a.id).eq('status', 'Ouvert').order('created_at', { ascending: false }).limit(5).then(noErr, () => []);
    const myVotes = openPolls.length && S.ctx.me ? await sb.from('poll_votes').select('poll_id').eq('member_id', S.ctx.me.id).then(noErr, () => []) : [];
    const toVote = openPolls.filter(p => pollOpen(p) && !myVotes.some(v => v.poll_id === p.id));
    const nextMeet = await sb.from('meetings').select('*').eq('association_id', a.id).eq('status', 'Prévue').gte('starts_at', new Date(Date.now() - 6 * 3600e3).toISOString()).order('starts_at', { ascending: true }).limit(1).then(noErr, () => []);
    const [lastOps, projects, logs] = await Promise.all([
      sb.from('transactions').select('*').eq('association_id', a.id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(5).then(must),
      sb.from('projects').select('*').eq('association_id', a.id).eq('status', 'En cours').order('created_at', { ascending: false }).limit(1).then(must),
      sb.from('activity_log').select('*').eq('association_id', a.id).order('id', { ascending: false }).limit(5).then(must)
    ]);
    const lastRev = await reversedSet(lastOps);
    const since = addMonth(curYM(), -5) + '-01';
    const recentTx = await sb.from('transactions').select('kind,amount,occurred_on').eq('association_id', a.id).gte('occurred_on', since).then(noErr, () => []);
    const catTot = pres ? await sb.from('v_category_totals').select('*').eq('association_id', a.id).then(noErr, () => []) : [];
    const openCols = await sb.from('collections').select('*').eq('association_id', a.id).eq('status', 'Ouverte').order('created_at', { ascending: false }).limit(3).then(noErr, () => []);
    const colTot = openCols.length ? await colTotals(openCols.map(c => c.id)) : new Map();
    let projCard = '';
    if (projects.length) {
      const p = projects[0];
      const t = must(await sb.from('v_project_totals').select('*').eq('project_id', p.id).maybeSingle()) || { collected: 0, spent: 0 };
      const c = Number(t.collected), pc = pct(c, p.goal);
      projCard = `<a class="card stack" href="${B()}/p/${p.id}"><div class="between"><span class="eyebrow">Projet en cours</span><span class="pill p-blue">${esc(p.status)}</span></div><h2>${esc(p.name)}</h2>
        <div class="between"><span class="pct num">${pc}${NB}%</span><span class="muted num" style="font-size:14px">objectif ${money(p.goal)}</span></div><div class="bar"><i style="width:${pc}%"></i></div>
        <div class="proj-num num"><div><small>Collecté</small><b>${moneyW(c)}</b></div><div><small>Dépensé</small><b>${moneyW(t.spent)}</b></div><div><small>Reste</small><b>${moneyW(Math.max(0, p.goal - c))}</b></div></div></a>`;
    } else if (can('projects')) {
      projCard = `<a class="card stack" href="${B()}/projets/nouveau"><span class="eyebrow">Projets</span><h2>Créer le premier projet du village</h2><span class="muted">Forage, école, mosquée… Chaque projet affiche sa barre de progression.</span></a>`;
    }
    const act = activeMembers(), late = lateMembers().length;
    const { due: dueN, paid: paidCount, collected, expected } = await duesCount(cur);
    const bal = S.ctx.bal, solde = bal.in - bal.out, CURL = esc(CUR_LABEL[a.currency] || 'FCFA');
    const inMonth = recentTx.filter(t => t.kind === 'in' && ym(t.occurred_on) === cur).reduce((x, t) => x + Number(t.amount), 0);
    const outMonth = recentTx.filter(t => t.kind === 'out' && ym(t.occurred_on) === cur).reduce((x, t) => x + Number(t.amount), 0);
    const late3 = lateMembers().sort((x, y) => dues(y).remaining - dues(x).remaining).slice(0, 3);
    const first = String(me.full_name || '').split(/\s+/)[0];
    const monthName = pFR(cur).replace(/^./, c => c.toUpperCase());

    const cvUrl = await coverUrl(a);
    const coverBanner = cvUrl ? `<div class="cover"><img src="${esc(cvUrl)}" alt="" loading="lazy"><div class="cover-t">${esc(a.name)}</div></div>` : '';
    const greet = `<div class="greet"><h1>Bonjour ${esc(first)}</h1><p>${esc(ROLES[me.role])} · ${dFR(todayISO())}</p></div>`;
    const todo = (href, ico, t, s, warn) => `<a class="todo${warn ? ' warn' : ''}" href="${href}"><span class="ico-tile">${ico}</span><span class="body" style="flex:1;min-width:0"><span class="tt" style="display:block">${t}</span><span class="ss" style="display:block">${s}</span></span><span class="chev">${I.chev}</span></a>`;
    // Ma cotisation (chacun voit d'abord SA situation)
    let status = '';
    if (hasFees() && feeOf(me) > 0 && !exemptOf(me, cur)) {
      const d = dues(me), due = d.remaining, pend = (S.ctx.claims || []).some(c => c.member_id === me.id), canPay = mmAvail().length && !isRO();
      if (due > 0 || pend) {
        status = `<section class="card status-card${d.isLate ? ' late' : ''}"><div class="between"><span class="eyebrow">Ma cotisation · ${esc(monthName)}</span>${pend && !due ? '<span class="pill p-late">En attente de confirmation</span>' : d.isLate ? '<span class="pill p-late">En retard</span>' : '<span class="pill p-blue">À payer</span>'}</div>
          ${pend && !due ? '<div class="big" style="font-size:26px">Paiement déclaré</div><span class="muted">Le trésorier va le confirmer.</span>'
            : `<div><div class="muted" style="font-size:15px">Vous devez</div><div class="big num${fit(due)}">${num(due)}<small>${CURL}</small></div><div class="muted" style="font-size:15px;margin-top:4px">${d.isLate ? d.late.length + ' mois en retard' : 'à payer avant le ' + dFR(cur + '-' + pad(a.fee_due_day))}</div></div>`}
          ${canPay ? `<a class="btn primary block" href="${B()}/payer">${I.wallet} ${pend && !due ? 'Voir mon paiement' : 'Payer ma cotisation'}</a>` : (due > 0 ? '<span class="help">Remettez votre cotisation au trésorier.</span>' : '')}</section>`;
      } else if (!pres && !trea) {
        status = `<section class="card status-card ok"><div class="between"><span class="eyebrow">Ma cotisation · ${esc(monthName)}</span><span class="pill p-ok">À jour</span></div><div class="big" style="font-size:28px">Vous êtes à jour</div><span class="muted">Merci ! Votre cotisation est payée.</span></section>`;
      }
    }
    // Premiers pas (v2.4.0) : 5 étapes cochées toutes seules ; la carte disparaît quand tout est fait.
    const firstSteps = me.role === 'president' && !isRO() ? (() => {
      const pn = S.ctx.payNums || {};
      const invited = !!store.get('vl:invited:' + a.id) || S.ctx.members.some(m => m.user_id && m.user_id !== S.user.id);
      const steps = [
        [hasFees(), 'Fixer la cotisation', 'Montant par mois et jour d’échéance.', 'parametres'],
        [!!(pn.wave || pn.orange || pn.free), 'Ajouter le numéro Wave ou Orange Money', 'Les membres y envoient leur cotisation.', 'parametres'],
        [S.ctx.members.some(m => m.role === 'tresorier' && m.active && !m.pending), 'Nommer le trésorier', 'Ouvrez sa fiche, puis « Modifier la fiche ».', 'membres'],
        [activeMembers().length > 1, 'Ajouter les membres', 'Collez la liste depuis votre cahier ou WhatsApp.', 'membres/import'],
        [invited, 'Inviter les membres', 'Envoyez le lien d’invitation sur WhatsApp.', 'parametres']
      ];
      const done = steps.filter(x => x[0]).length;
      if (done === steps.length) return '';
      return `<section class="card stack first-steps"><div class="between"><h2>Premiers pas</h2><span class="pill p-blue num">${done} sur ${steps.length}</span></div>
        <div class="bar"><i style="width:${pct(done, steps.length)}%"></i></div>
        <ol class="steps">${steps.map(([ok, t, sx, href], i) => ok
          ? `<li class="ok"><span class="st-ic" aria-hidden="true">✓</span><span class="body"><span class="tt">${t}</span><span class="ss">Fait</span></span></li>`
          : `<li><a href="${B()}/${href}"><span class="st-ic num" aria-hidden="true">${i + 1}</span><span class="body"><span class="tt">${t}</span><span class="ss">À faire · ${sx}</span></span><span class="chev">${I.chev}</span></a></li>`).join('')}</ol></section>`;
    })() : '';
    // Rappels (v2.6.0) : invitation à activer les notifications, remplie après l'affichage (drawPushAsk).
    const pushAsk = hasFees() && feeOf(me) > 0 ? '<div id="push-ask"></div>' : '';
    const nClaims = isRO() ? 0 : claimsToConfirm().length;
    const todos = [
      nClaims ? todo(`${B()}/cotisations?f=claims`, I.clock, `${nClaims} paiement${nClaims > 1 ? 's' : ''} à confirmer`, 'Vérifiez dans votre Wave ou Orange Money.', true) : '',
      S.ctx.expPending && can('approve') ? todo(`${B()}/depenses`, I.out, `${S.ctx.expPending} dépense${S.ctx.expPending > 1 ? 's' : ''} à valider`, 'Le trésorier attend votre accord avant de sortir l’argent.', true) : '',
      pendingMembers().length && can('members') ? todo(`${B()}/membres?f=pending`, I.users, `${pendingMembers().length} demande${pendingMembers().length > 1 ? 's' : ''} d’adhésion`, 'Vérifiez que ce sont bien des ressortissants du village.', true) : '',
      fee && late && (pres || trea) ? todo(`${B()}/cotisations?f=late`, I.users, `${late} membre${late > 1 ? 's n’ont' : ' n’a'} pas payé`, `Cotisation de ${esc(pFR(cur))}`, false) : '',
      act.length <= 1 && can('members') && !firstSteps ? todo(`${B()}/membres/import`, I.list, 'Ajoutez la liste des membres', 'Collez-la depuis votre cahier, Excel ou WhatsApp.', false) : ''
    ].join('');
    const monthCard = fee && (pres || trea) && dueN ? `<section class="card stack"><div class="between"><span class="eyebrow">${esc(monthName)}</span><b class="num">${paidCount} sur ${dueN} ont payé</b></div><div class="bar"><i style="width:${pct(collected, expected)}%"></i></div><span class="muted num" style="font-size:14px">${money(collected)} sur ${money(expected)} collectés</span></section>` : '';
    // Montant au milliard (francs guinéens) : chiffre plus petit, la monnaie passe à la ligne si besoin.
    const boxSm = n => (String(Math.round(Math.abs(Number(n) || 0))).length >= 10 ? ' class="sm"' : '');
    const presCash = `<section class="card hero"><span class="eyebrow">Dans la caisse</span><div class="big num${fit(solde)}">${num(solde)} <span class="cur">${CURL}</span></div>
      <div class="boxes num"><div><small>Entrées ce mois</small><b${boxSm(inMonth)}>+${NB}${moneyW(inMonth)}</b></div><div><small>Sorties ce mois</small><b${boxSm(outMonth)}>−${NB}${moneyW(outMonth)}</b></div></div>
      <div class="foot"><span>${act.length} membre${act.length > 1 ? 's' : ''} · vérifiable par tous</span><a href="${B()}/transparence">Où va l’argent</a></div></section>`;
    const cash = `<section class="card stack"><span class="eyebrow">Dans la caisse de l’association</span><div class="status-card"><div class="big num${fit(solde)}">${num(solde)}<small>${CURL}</small></div></div><a class="link" href="${B()}/transparence">Voir où va l’argent ${I.chev}</a></section>`;
    const outs = catTot.filter(c => c.kind === 'out' && Number(c.total) > 0).sort((x, y) => y.total - x.total).slice(0, 4), maxOut = outs[0] ? Number(outs[0].total) : 0;
    const where = outs.length ? `<section class="card stack"><div class="between"><h2>Où va l’argent</h2><a class="link" href="${B()}/transparence">Détail</a></div><div class="cat-list">${outs.map(c => `<div><div class="l"><span>${esc(c.category)}</span><b class="num">${money(c.total)}</b></div><div class="bar"><i style="width:${pct(c.total, maxOut)}%"></i></div></div>`).join('')}</div></section>` : '';
    const outIco = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M9 7h8v8"/></svg>';
    const shortcuts = `<nav class="shortcuts" aria-label="Raccourcis"><a class="shortcut" href="${B()}/cotisations?f=late">${I.chat}Relancer</a>${can('spend') ? `<a class="shortcut" href="${B()}/operation?type=out">${outIco}Dépense</a>` : `<a class="shortcut" href="${B()}/finances">${I.list}Mouvements</a>`}<a class="shortcut" href="${B()}/rapport">${I.report}Rapport</a></nav>`;
    const lateCard = fee && late3.length && (pres || trea) ? `<section class="card stack"><div class="between"><h2>Qui n’a pas payé</h2><a class="link" href="${B()}/cotisations?f=late">Tout voir</a></div><div class="list flat">${late3.map(m => { const d = dues(m); return `<div class="item"><div class="av">${esc(initials(m.full_name))}</div><div class="body"><a class="t" href="${B()}/m/${m.id}" style="display:block;text-decoration:none">${esc(m.full_name)}</a><div class="s wrap num">${catOf(m) ? esc(catOf(m).name) + ' · ' : ''}${d.late.length} mois de retard · ${money(d.remaining)}</div></div><a class="btn relance" target="_blank" rel="noopener" href="${waTo(m.phone, relanceText(m, d))}">Relancer</a></div>`; }).join('')}</div></section>` : '';
    const opsCard = `<section class="card stack"><div class="between"><h2>Derniers mouvements</h2><a class="link" href="${B()}/finances">Tout voir</a></div><div class="list flat" id="home-ops">${lastOps.map(t => txItem(t, lastRev)).join('') || '<div class="empty">Aucune opération pour le moment. Elles s’afficheront ici avec leur date et leur heure.</div>'}</div></section>`;
    const actCard = `<section class="card stack"><div class="between"><h2>Activité récente</h2><a class="link" href="${B()}/journal">Tout voir</a></div><div class="list flat">${logs.map(logItem).join('') || '<div class="empty">Aucune activité pour le moment.</div>'}</div></section>`;
    const pollCard = toVote.length && S.ctx.me.user_id ? `<a class="card poll-next" href="${B()}/vote/${toVote[0].id}"><span class="ico">${I.vote}</span><span class="body"><span class="eyebrow">Vote en cours${toVote.length > 1 ? ' · ' + toVote.length + ' votes' : ''}</span><b>${esc(toVote[0].question)}</b><span class="muted">Donnez votre avis</span></span><span class="chev">${I.chev}</span></a>` : '';
    const meetCard = nextMeet.length ? `<a class="card meet-next" href="${B()}/r/${nextMeet[0].id}">${dateBox(nextMeet[0].starts_at)}<span class="body"><span class="eyebrow">Prochaine réunion</span><b>${esc(nextMeet[0].title)}</b><span class="muted">${esc(hm(nextMeet[0].starts_at))}${nextMeet[0].place ? ' · ' + esc(nextMeet[0].place) : ''}</span></span><span class="chev">${I.chev}</span></a>` : '';
    const colCards = openCols.map(c => colCard(c, colTot.get(c.id), true)).join('');
    // Audit S9 + v2.8.0 : quand un numéro Wave / Orange / Free, le nom du titulaire ou le lien Wave change
    // vraiment (changed_at, posé par la base), tout le bureau le voit jusqu'à confirmation, et chaque
    // membre voit un bandeau pendant 7 jours (confirmation gardée par téléphone : vl:paynum:<asso>).
    const pn = S.ctx.payNums, pnKey = 'vl:paynum:' + a.id;
    const pnAge = pn && pn.changed_at && pn.changed_by !== S.user.id ? Date.now() - Date.parse(pn.changed_at) : Infinity;
    const bureau = me.role !== 'membre'; // tout rôle du bureau, comme ailleurs dans l'app
    const pnShow = pnAge < (bureau ? 60 : 7) * 864e5 && store.get(pnKey) !== pn.changed_at;
    const payAlert = pnShow ? (() => {
      const who = (pn.changed_by && S.ctx.members.find(m => m.user_id === pn.changed_by) || {}).full_name || 'Un membre du bureau';
      const what = pn.changed_what ? ` (${esc(pn.changed_what)})` : '';
      if (!bureau) {
        return `<section class="card stack pay-alert" role="alert"><div class="between"><h2>Numéro de paiement changé</h2><span class="pill p-late">À vérifier</span></div>
          <p style="margin:0">${esc(who)} a changé le numéro où vous envoyez votre cotisation${what}, le ${dFR(pn.changed_at)} à ${hm(pn.changed_at)}.</p>
          <p class="muted" style="margin:0;font-size:15px">Avant de payer, vérifiez auprès d’un autre membre du bureau que c’est bien le numéro de l’association.</p>
          <div class="row"><button class="btn ghost" data-act="paynum-ok" data-at="${esc(pn.changed_at)}">J’ai compris</button></div></section>`;
      }
      const rows = MM.map(([l, k]) => `<dt>${l}</dt><dd>${pn[k] ? esc(pn[k]) : '<span class="muted">aucun</span>'}</dd>`).join('')
        + `<dt>Au nom de</dt><dd>${pn.holder ? esc(pn.holder) : '<span class="muted">—</span>'}</dd>`
        + `<dt>Lien Wave</dt><dd style="overflow-wrap:anywhere">${pn.wave_link ? esc(pn.wave_link) : '<span class="muted">aucun</span>'}</dd>`;
      return `<section class="card stack pay-alert" role="alert"><div class="between"><h2>Numéros de paiement changés</h2><span class="pill p-late">À vérifier</span></div>
        <p style="margin:0">${esc(who)} a changé les numéros où les membres envoient leurs cotisations${what}, le ${dFR(pn.changed_at)} à ${hm(pn.changed_at)}.</p>
        <dl class="kv num" style="margin:0">${rows}</dl>
        <p class="muted" style="margin:0;font-size:15px">Vérifiez que ce sont bien les numéros de l’association. Sinon, ${canSetPayNums() ? 'corrigez-les dans les Paramètres et ' : ''}parlez-en tout de suite au bureau.</p>
        <div class="row" style="flex-wrap:wrap;gap:8px"><button class="btn primary" data-act="paynum-ok" data-at="${esc(pn.changed_at)}">Ce sont les bons numéros</button>${canSetPayNums() ? `<a class="btn ghost" href="${B()}/parametres">Corriger</a>` : ''}</div></section>`;
    })() : '';
    let L, R;
    if (pres) { L = [greet, firstSteps, payAlert, presCash, status, pushAsk, todos, where, monthCard]; R = [projCard, pollCard, meetCard, colCards, opsCard, actCard]; }
    else if (trea) { L = [greet, payAlert, status, pushAsk, todos, monthCard, shortcuts, pollCard, meetCard, colCards]; R = [cash, lateCard, opsCard, projCard, actCard]; }
    else { L = [greet, payAlert, status, pushAsk, todos, cash, pollCard, meetCard, colCards, projCard]; R = [opsCard, actCard]; }
    return `${coverBanner}<div class="home-grid"><div class="home-l">${L.join('')}</div><div class="home-r">${R.join('')}</div></div>`;
  };

  // Vie de l'association : le point d'entrée des annonces, de la discussion, des réunions, des votes et des documents
  V.vie = async () => {
    const unseen = S.ctx.lastMsg > Number(store.get('vl:seen:' + S.ctx.assoc.id) || 0);
    const rows = [['annonces', 'Annonces', 'Nouvelles du village', I.mega, ''], ['discussion', 'Discussion', 'Messages, idées et réclamations des membres', I.chat.replace('width="24" height="24" ', ''), unseen ? '<span class="pill p-blue">Nouveau</span>' : ''], ['reunions', 'Réunions', 'Convocations, présence et comptes rendus', I.cal, ''], ['votes', 'Votes', 'Décisions et sondages de l’association', I.vote, ''], ['documents', 'Documents', 'Statuts, règlement, procès-verbaux', I.doc, '']];
    return `<h1>Vie de l’association</h1><div class="stack">${rows.map(([k, t, sx, ic, bd]) => `<a class="todo" href="${B()}/${k}"><span class="ico-tile">${ic}</span><span class="body" style="flex:1;min-width:0"><span class="tt" style="display:block">${t}</span><span class="ss" style="display:block">${sx}</span></span>${bd}<span class="chev">${I.chev}</span></a>`).join('')}</div>`;
  };
  V.caisse = (sub, q) => V.finances(sub, q);

  /* Membres ---------------------------------------------------------- */
  V.membres = async (sub, q) => {
    if (sub[1] === 'nouveau') return memberForm(null);
    if (sub[1] === 'import') return importView();
    const f = q.get('f') || 'all';
    const late = lateMembers().length, noApp = activeMembers().filter(m => !m.user_id).length, inactive = S.ctx.members.filter(m => !m.active && !m.pending).length;
    const chips = [['all', 'Tous (' + activeMembers().length + ')'], ['bureau', 'Bureau'], ...(duesHidden() && !mySections().length ? [] : [['late', 'En retard (' + late + ')']]), ['noapp', 'Sans application (' + noApp + ')']];
    (S.ctx.cats || []).forEach(c => chips.push(['c:' + c.id, c.name + ' (' + activeMembers().filter(m => m.category_id === c.id).length + ')']));
    (S.ctx.sections || []).forEach(x => chips.push(['s:' + x.id, x.name + ' (' + activeMembers().filter(m => m.section_id === x.id).length + ')']));
    if (inactive) chips.push(['inactive', 'Retirés (' + inactive + ')']);
    if (pendingMembers().length) chips.unshift(['pending', 'Demandes (' + pendingMembers().length + ')']);
    return `<div class="between"><h2>Liste des membres</h2>${can('members') ? `<a class="btn primary sm" href="${B()}/membres/nouveau">+ Ajouter</a>` : ''}</div>
      <input class="search" id="msearch" type="search" placeholder="Rechercher un nom, une ville ou un numéro" aria-label="Rechercher un membre">
      <div class="chips" role="group" aria-label="Filtrer">${chips.map(([k, l]) => `<a class="chip" href="${B()}/membres?f=${k}" aria-pressed="${f === k}" style="text-decoration:none">${l}</a>`).join('')}</div>
      <div class="list" id="mlist"></div>
      ${can('members') ? `<a class="link" href="${B()}/membres/import">Importer une liste de membres</a>` : ''}
      <p class="note">Un membre n’a pas besoin de smartphone : le trésorier enregistre ses paiements et lui envoie le reçu par WhatsApp.</p>`;
  };
  AFTER.membres = (sub, q) => {
    if (sub[1]) { if (sub[1] === 'import') afterImport(); return; }
    const f = q.get('f') || 'all';
    const input = $('#msearch');
    const draw = () => {
      const s = input.value.trim().toLowerCase();
      let l = S.ctx.members.filter(m => f === 'pending' ? m.pending : f === 'inactive' ? (!m.active && !m.pending) : (m.active && !m.pending));
      if (f === 'bureau') l = l.filter(m => m.role !== 'membre');
      if (f === 'late') l = l.filter(m => seesDues(m) && dues(m).isLate);
      if (f === 'noapp') l = l.filter(m => !m.user_id);
      if (f.startsWith('s:')) l = l.filter(m => m.section_id === f.slice(2));
      if (f.startsWith('c:')) l = l.filter(m => m.category_id === f.slice(2));
      if (s) l = l.filter(m => (m.full_name + ' ' + m.city + ' ' + m.phone).toLowerCase().includes(s));
      l.sort((x, y) => (x.role === 'membre') - (y.role === 'membre') || x.full_name.localeCompare(y.full_name, 'fr'));
      if (f === 'pending') {
        $('#mlist').innerHTML = l.map(m => `<div class="item"><div class="av">${esc(initials(m.full_name))}</div><div class="body"><div class="t">${esc(m.full_name)}</div><div class="s">${esc(m.phone || 'Sans numéro')} · demande du ${dFR(m.created_at)}</div>${can('members') ? `<div class="row" style="margin-top:8px;flex-wrap:wrap"><button class="btn primary sm" data-act="review" data-id="${m.id}" data-ok="1">Valider</button><button class="btn danger sm" data-act="review" data-id="${m.id}" data-ok="0">Refuser</button></div>` : ''}</div></div>`).join('') || '<div class="empty">Aucune demande en attente.</div>';
        return;
      }
      $('#mlist').innerHTML = l.slice(0, 400).map(m => `<a class="item" href="${B()}/m/${m.id}"><div class="av">${esc(initials(m.full_name))}</div><div class="body"><div class="t">${esc(m.full_name)}</div><div class="s">${m.role !== 'membre' ? esc(ROLES[m.role]) + ' · ' : ''}${catOf(m) ? esc(catOf(m).name) + ' · ' : ''}${m.section_id ? esc(secName(m.section_id)) + ' · ' : ''}${esc(m.city || m.phone || '—')}${m.user_id ? '' : ' · sans application'}</div></div>${statusPill(m)}</a>`).join('') || '<div class="empty">Aucun membre ne correspond.</div>';
    };
    input.addEventListener('input', draw); draw();
  };

  V.m = async (sub) => {
    const m = S.ctx.byId.get(sub[1]);
    if (!m) return `${subHead('Membre introuvable', B() + '/membres')}`;
    if (sub[2] === 'modifier') return memberForm(m);
    const sees = seesDues(m), d = sees ? dues(m) : { owed: [], late: [], remaining: 0 }, fee = feeOf(m);
    const hist = must(await sb.from('transactions').select('*').eq('association_id', S.ctx.assoc.id).eq('member_id', m.id).order('occurred_on', { ascending: false }).order('id', { ascending: false }).limit(60));
    const rset = await reversedSet(hist);
    const start = [ym(S.ctx.assoc.dues_start), ym(m.joined_on)].sort().pop(), cur = curYM();
    // Les mois payés d'avance s'affichent aussi (paiement réparti sur plusieurs mois).
    const ahead = [...S.ctx.paidMap.keys()].filter(k => k.startsWith(m.id + '|')).map(k => k.split('|')[1]).filter(p => p > cur).sort().pop();
    const periods = sees && fee && start <= cur ? monthsBetween(start, ahead || cur).reverse().slice(0, 12 + (ahead ? monthsBetween(cur, ahead).length - 1 : 0)) : [];
    const relance = relanceText(m, d);
    return `${subHead('Fiche membre', B() + '/membres')}
      <div class="row"><div class="av lg">${esc(initials(m.full_name))}</div><div style="min-width:0"><h2 style="font-size:20px">${esc(m.full_name)}</h2><div class="row" style="flex-wrap:wrap;gap:6px;margin-top:4px"><span class="pill p-blue">${esc(ROLES[m.role])}</span>${statusPill(m)}</div></div></div>
      <section class="card"><dl class="kv num" style="margin:0"><dt>Téléphone</dt><dd>${esc(m.phone) || '<span class="muted">—</span>'}</dd><dt>Email</dt><dd>${esc(m.email) || '<span class="muted">—</span>'}</dd><dt>Résidence</dt><dd>${esc([m.city, m.country].filter(Boolean).join(', ')) || '<span class="muted">—</span>'}</dd>${m.section_id ? `<dt>Section</dt><dd>${esc(secName(m.section_id))}${(S.ctx.sections || []).some(x => x.treasurer_member_id === m.id) ? ' · trésorier de section' : ''}</dd>` : ''}${(S.ctx.cats || []).length ? `<dt>Catégorie</dt><dd>${catOf(m) ? esc(catOf(m).name) : 'Cotisation générale'}${hasFees() && sees ? ' · ' + (fee ? money(fee) + ' par mois' : 'dispensé') : ''}</dd>` : ''}<dt>Adhésion</dt><dd>${dFR(m.joined_on)}</dd><dt>Application</dt><dd>${m.user_id ? 'Oui' : 'Non, suivi par le trésorier'}</dd></dl></section>
      ${periods.length ? `<section class="card stack"><h2>Cotisations</h2>${periods.map(p => { const pd = paidFor(m.id, p), fee = feeOf(m, p); return `<div class="between num"><span>${pFR(p)}</span>${pd >= fee ? `<span class="pill p-ok">${money(pd)} payé</span>` : exemptOf(m, p) ? '<span class="pill p-blue">Dispensé</span>' : p > cur ? `<span class="pill p-blue">${pd ? money(pd) + ' payé d’avance' : 'À venir'}</span>` : `<span class="pill ${d.late.includes(p) ? 'p-late' : 'p-blue'}">Reste ${money(fee - pd)}</span>`}</div>`; }).join('')}
        ${d.remaining ? `<div class="between num" style="border-top:1px solid var(--line);padding-top:10px"><b>Total dû</b><b style="color:var(--warn)">${money(d.remaining)}</b></div>` : ''}</section>` : ''}
      ${sees ? await exemptCard(m) : `<p class="note">${DUES_NOTE}</p>`}
      <div class="stack">
        ${canCollectFor(m) && m.active && !m.pending ? `<a class="btn primary block" href="${B()}/encaisser?m=${m.id}">Enregistrer un paiement</a>` : ''}
        ${d.owed.length ? `<a class="btn wa block" target="_blank" rel="noopener" href="${waTo(m.phone, relance)}">${I.wa} Relancer sur WhatsApp</a>` : ''}
        ${can('members') && (m.role === 'membre' || can('roles')) && !m.pending ? `<a class="btn ghost block" href="${B()}/m/${m.id}/modifier">Modifier la fiche</a>` : ''}
        ${can('members') && (m.role === 'membre' || can('roles')) && !m.pending && m.id !== S.ctx.me.id ? (m.active
          ? `<button class="btn danger block" data-act="memberactive" data-id="${m.id}" data-v="0">Retirer de l’association</button><p class="help">${esc(m.full_name)} n’aura plus accès à l’application et n’aura plus de cotisation due. Ses paiements restent dans l’historique, pour la transparence.</p>`
          : `<button class="btn ghost block" data-act="memberactive" data-id="${m.id}" data-v="1">Réintégrer dans l’association</button>`) : ''}
      </div>
      ${presTransferCard(m)}
      ${hist.length ? `<section class="stack"><span class="eyebrow">Historique des paiements</span><div class="list">${hist.map(t => txItem(t, rset)).join('')}</div></section>` : ''}`;
  };
  AFTER.m = () => {};

  // Passation de la présidence : une association n'a qu'un président (v2.4.3, transfer_presidency dans la base).
  // Option de fonction : grisée si la limite est atteinte (sauf pour le rôle actuel du membre).
  const roleOpt = (k, l, cur, exceptId) => {
    const cap = ROLE_CAP[k], n = cap ? activeMembers().filter(x => x.role === k && x.id !== exceptId).length : 0, full = cap && k !== cur && n >= cap;
    return `<option value="${esc(k)}" ${k === cur ? 'selected' : ''} ${full ? 'disabled' : ''}>${esc(l)}${full ? ` (complet : ${cap})` : ''}</option>`;
  };
  function presTransferCard(m) {
    const me = S.ctx.me;
    if (!can('roles') || !me || me.role !== 'president' || m.id === me.id || m.role === 'president' || !m.active || m.pending || isRO()) return '';
    const first = esc(m.full_name.split(' ')[0]);
    if (!m.user_id) return `<section class="card stack"><h2>Passer la présidence</h2><p class="help" style="margin:0">${first} n’a pas encore de compte VillageLink relié. Il doit d’abord rejoindre l’association avec le code d’invitation, puis vous pourrez lui passer la présidence.</p></section>`;
    const mine = [['vice_president', 'Vice-président'], ['secretaire', 'Secrétaire général'], ['tresorier', 'Trésorier'], ['projets', 'Responsable des projets'], ['membre', 'Membre']];
    return `<section class="card stack"><details class="more"><summary>Passer la présidence à ${first}</summary>
      <form class="stack" data-form="transferpres" data-id="${m.id}" novalidate style="margin-top:8px">
        <p class="help" style="margin:0">${esc(m.full_name)} deviendra le président de l’association. Vous ne serez plus président et vous ne pourrez plus changer les rôles ni les paramètres.</p>
        <div class="field"><label for="tp-role">Votre nouveau rôle</label><select id="tp-role" name="my_role"><option value="" selected disabled>Choisissez…</option>${mine.map(([k, l]) => roleOpt(k, l, '', me.id)).join('')}</select></div>
        <div class="field"><label class="check"><input type="checkbox" name="ok"> Je confirme : ${esc(m.full_name)} devient président</label></div>
        <p class="err" hidden></p><button class="btn danger block" type="submit">Passer la présidence</button></form></details></section>`;
  }

  // Dispense temporaire (sans travail, au village…) : le bureau l'accorde, tout le monde la voit, seul le bureau lit le motif.
  const EX_REASONS = ['Sans travail', 'Sans travail, au village', 'Maladie', 'Études', 'Autre'];
  async function exemptCard(m) {
    if (!hasFees() || !feeOf(m) || m.pending) return '';
    const mine = (S.ctx.exempts || []).filter(e => e.member_id === m.id).sort((x, y) => y.from_period.localeCompare(x.from_period));
    const bureau = can('members');
    let reasons = new Map();
    if (bureau && mine.length) { const r = await sb.rpc('exemption_reasons', { p_assoc: S.ctx.assoc.id }); if (!r.error) reasons = new Map((r.data || []).map(x => [Number(x.id), x.reason])); }
    const cur = curYM(), now = exemptOf(m, cur);
    if (!mine.length && !bureau) return '';
    const per = e => `${pFR(e.from_period)} → ${e.to_period ? pFR(e.to_period) : 'jusqu’à nouvel ordre'}`;
    return `<section class="card stack" id="dispense"><div class="between"><h2>Dispense de cotisation</h2>${now ? '<span class="pill p-blue">Dispensé</span>' : ''}</div>
      ${mine.length ? `<div class="stack">${mine.map(e => `<div class="between" style="align-items:flex-start;gap:10px"><span style="min-width:0"><b class="num">${per(e)}</b><br><span class="muted" style="font-size:14px">Accordée par ${esc(String(e.created_label).replace(/\s*\(.*\)$/, ''))}${reasons.get(Number(e.id)) ? ' · ' + esc(reasons.get(Number(e.id))) : ''}</span></span>
        ${bureau && (!e.to_period || e.to_period >= cur) ? `<button class="btn ghost sm" data-act="ex-end" data-id="${e.id}" data-from="${esc(e.from_period)}">Il reprend</button>` : ''}</div>`).join('')}</div>` : ''}
      ${bureau && !now ? `<details class="more"><summary>Dispenser ${esc(m.full_name.split(' ')[0])}</summary>
        <form class="stack" data-form="exempt" data-id="${m.id}" novalidate style="margin-top:8px">
          <p class="help" style="margin:0">Pendant la dispense, aucun mois n’est dû ni relancé. Avant et après, la cotisation reste due normalement.</p>
          <div class="row2"><div class="field"><label for="ex-f">À partir de</label><input id="ex-f" name="from" type="month" value="${cur}"></div><div class="field"><label for="ex-t">Jusqu’à (facultatif)</label><input id="ex-t" name="to" type="month"></div></div>
          <div class="field"><label for="ex-r">Motif (visible par le bureau seulement)</label><select id="ex-r" name="reason">${EX_REASONS.map(x => opt(x, x)).join('')}</select></div>
          <p class="err" hidden></p><button class="btn primary block" type="submit">Accorder la dispense</button>
          <p class="help" style="margin:0">${S.ctx.assoc.dues_private ? 'Seuls le bureau, le trésorier de sa section et lui-même verront cette dispense.' : `Tous les membres verront que ${esc(m.full_name)} est dispensé, sans le motif.`}</p></form></details>` : ''}
      <form class="stack" data-form="exend" id="exend" hidden novalidate><div class="field"><label for="ex-l">Dernier mois dispensé</label><input id="ex-l" name="last" type="month" value="${addMonth(cur, -1)}"><p class="help">Il cotise de nouveau à partir du mois suivant.</p></div><input type="hidden" name="id"><p class="err" hidden></p><button class="btn primary block" type="submit">Mettre fin à la dispense</button></form></section>`;
  }

  // Relance en série (v2.6.0) : le bureau relance les retardataires un par un sur WhatsApp, message
  // déjà écrit. Ce téléphone retient qui a été relancé aujourd'hui (vl:relance:<asso>:<jour>).
  const relKey = () => 'vl:relance:' + S.ctx.assoc.id + ':' + todayISO();
  const relDone = () => { try { return new Set(JSON.parse(store.get(relKey()) || '[]')); } catch (e) { return new Set(); } };
  const relMark = id => { const x = relDone(); x.add(id); store.set(relKey(), JSON.stringify([...x].slice(-1000))); };
  function relanceCard(targets) {
    const done = relDone(), left = targets.filter(m => !done.has(m.id)), n = targets.length - left.length, next = left[0];
    return `<section class="card stack" id="relance-serie"><div class="between"><h2>Relancer tout le monde</h2><span class="pill ${next ? 'p-blue' : 'p-ok'} num">${n} sur ${targets.length}</span></div>
      <div class="bar"><i style="width:${pct(n, targets.length)}%"></i></div>
      ${next ? `<p class="muted" style="margin:0;font-size:15px">Chaque appui ouvre WhatsApp avec le message déjà écrit. Envoyez-le, revenez ici, puis passez au suivant.</p>
        <p class="wrap num" style="margin:0">Suivant : <b>${esc(next.full_name)}</b> · ${money(dues(next).remaining)}${next.phone ? '' : '<br><span class="muted" style="font-size:14px">Pas de numéro : choisissez son contact dans WhatsApp.</span>'}</p>
        <a class="btn wa block" target="_blank" rel="noopener" data-act="relance" data-id="${next.id}" href="${waTo(next.phone, relanceText(next, dues(next)))}">${I.wa} Relancer le suivant</a>`
      : '<p style="margin:0">Tout le monde a été relancé aujourd’hui depuis ce téléphone.</p>'}</section>`;
  }
  function relanceText(m, d) {
    const a = S.ctx.assoc;
    return `Bonjour ${m.full_name}, petit rappel de l’association « ${a.name} » : votre cotisation (${monthsLabel(d.owed)}) reste à régler, soit ${money(d.remaining)}. Merci de voir le trésorier. Merci pour le village !`;
  }

  function memberForm(m) {
    const isNew = !m, r = m ? m.role : 'membre', nPres = activeMembers().filter(x => x.role === 'president').length, soloPres = r === 'president' && nPres < 2 && m && m.active && !m.pending;
    if (!can('members')) return `${subHead('Membre')}<p class="note">Seul le bureau peut ajouter ou modifier un membre.</p>`;
    if (m && m.role !== 'membre' && !can('roles')) return `${subHead('Membre', B() + '/m/' + m.id)}<p class="note">Seul le président modifie la fiche d’un membre du bureau.</p>`;
    return `${subHead(isNew ? 'Ajouter un membre' : 'Modifier la fiche', isNew ? B() + '/membres' : B() + '/m/' + m.id)}
      <form class="stack" data-form="member" data-id="${m ? m.id : ''}" novalidate>
        <div class="field"><label for="mb-name">Nom complet</label><input id="mb-name" name="full_name" value="${esc(m && m.full_name)}" autocomplete="off" required></div>
        <div class="field"><label for="mb-phone">Téléphone</label><input id="mb-phone" name="phone" type="tel" inputmode="tel" value="${esc(m && m.phone)}" placeholder="+221 77 000 00 00"><p class="help">Avec l’indicatif (+221, +224, +33…) pour pouvoir relancer directement sur WhatsApp. S’il se connecte à VillageLink avec ce numéro, il entre directement dans l’association.</p></div>
        <div class="row2"><div class="field"><label for="mb-city">Ville de résidence</label><input id="mb-city" name="city" value="${esc(m && m.city)}"></div><div class="field"><label for="mb-country">Pays</label><input id="mb-country" name="country" value="${esc(m ? m.country : S.ctx.assoc.residence_country)}"></div></div>
        ${(S.ctx.cats || []).length ? `<div class="field"><label for="mb-cat">Catégorie</label><select id="mb-cat" name="category_id"><option value="">Cotisation générale (${money(S.ctx.assoc.fee_amount)})</option>${S.ctx.cats.map(c => opt(c.id, c.name + ' (' + (Number(c.fee_amount) ? money(c.fee_amount) : 'dispensé') + ')', m ? m.category_id : '')).join('')}</select></div>` : ''}
        ${(S.ctx.sections || []).length ? `<div class="field"><label for="mb-sec">Section</label><select id="mb-sec" name="section_id"><option value="">Aucune section</option>${S.ctx.sections.map(x => opt(x.id, x.name, m ? m.section_id : '')).join('')}</select></div>` : ''}
        <div class="field"><label for="mb-email">Email (facultatif)</label><input id="mb-email" name="email" type="email" value="${esc(m && m.email)}"></div>
        <div class="field"><label for="mb-joined">Date d’adhésion</label><input id="mb-joined" name="joined_on" type="date" value="${esc(m ? m.joined_on : todayISO())}"><p class="help">Les cotisations sont dues à partir de ce mois.</p></div>
        ${can('roles') && soloPres ? `<div class="field"><span style="font-size:14px;font-weight:500;color:var(--muted)">Fonction dans l’association</span><p style="margin:4px 0 0"><b>Président</b></p><p class="help">Une association n’a qu’un président. Pour céder ce rôle, ouvrez la fiche du futur président et touchez « Passer la présidence ».</p></div>` : ''}
        ${can('roles') && !soloPres ? `<div class="field"><label for="mb-role">Fonction dans l’association</label><select id="mb-role" name="role">${Object.entries(ROLES).filter(([k]) => k !== 'president' || r === 'president').map(([k, l]) => roleOpt(k, l, r, m && m.id)).join('')}</select><p class="help" id="mb-role-help" data-roles='${esc(JSON.stringify(ROLE_HELP))}'>${esc(ROLE_HELP[r] || '')}</p></div>` : ''}
        ${!isNew ? `<div class="field"><label class="check"><input type="checkbox" name="active" ${m.active ? 'checked' : ''}> Membre actif</label><p class="help">Décocher revient à retirer le membre de l’association : il perd l’accès et n’a plus de cotisation due. Son historique est conservé.</p></div>` : ''}
        <p class="err" hidden></p><button class="btn primary block" type="submit">${isNew ? 'Ajouter' : 'Enregistrer'}</button></form>`;
  }

  function importView() {
    if (!can('members')) return `${subHead('Importer', B() + '/membres')}<p class="note">Réservé au bureau.</p>`;
    return `${subHead('Importer des membres', B() + '/membres')}
      <p class="muted" style="margin:0">Collez une ligne par membre : <b>nom</b>, puis <b>téléphone</b>, puis <b>ville</b>. Les colonnes peuvent être séparées par une tabulation (copier depuis Excel ou Google Sheets), un point-virgule ou une virgule.</p>
      <form class="stack" data-form="import" novalidate>
        <div class="field"><label for="im-text">Liste des membres</label><textarea id="im-text" name="text" class="mono" rows="10" placeholder="Mamadou Diallo; +221 77 123 45 67; Pikine&#10;Fatoumata Bah; +221 76 234 56 78; Dakar"></textarea></div>
        <div class="field"><label for="im-file">Ou choisir un fichier CSV</label><input id="im-file" type="file" accept=".csv,.txt,text/csv,text/plain"></div>
        <div class="field"><label for="im-joined">Date d’adhésion pour tous</label><input id="im-joined" name="joined_on" type="date" value="${todayISO()}"></div>
        <p class="ok-msg" id="im-preview"></p>
        <p class="err" hidden></p><button class="btn primary block" type="submit">Importer</button></form>`;
  }
  function parseImport(text) {
    const rows = [];
    String(text || '').split(/\r?\n/).forEach(line => {
      if (!line.trim()) return;
      const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
      const c = line.split(sep).map(x => x.trim().replace(/^"|"$/g, ''));
      if (/^(nom|name|prénom)/i.test(c[0])) return;
      if (c[0] && c[0].length >= 2) rows.push({ full_name: c[0].slice(0, 120), phone: (c[1] || '').slice(0, 40), city: (c[2] || '').slice(0, 80) });
    });
    return rows;
  }
  function afterImport() {
    const ta = $('#im-text'), prev = $('#im-preview'), file = $('#im-file');
    if (!ta || !prev || !file) return;   // formulaire absent (accès réservé au bureau)
    const upd = () => { const n = parseImport(ta.value).length; prev.textContent = n ? `${n} membre${n > 1 ? 's' : ''} prêt${n > 1 ? 's' : ''} à importer.` : ''; };
    ta.addEventListener('input', upd);
    file.addEventListener('change', () => { const f = file.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { ta.value = r.result; upd(); }; r.readAsText(f); });
  }

  /* Cotisations ------------------------------------------------------ */
  V.cotisations = async (sub, q) => {
    const a = S.ctx.assoc, fee = Number(a.fee_amount) || 0, cur = curYM(), cats = S.ctx.cats || [];
    if (!hasFees()) return `<h1>Cotisations</h1><section class="card stack"><h2>Aucune cotisation définie</h2><p class="muted" style="margin:0">Fixez le montant mensuel et le jour d’échéance pour suivre qui est à jour.</p>${can('settings') ? `<a class="btn primary" href="${B()}/parametres">Définir la cotisation</a>` : '<p class="help">Seul le président peut la définir.</p>'}</section>`;
    const toConf = claimsToConfirm();
    // Détail réservé au bureau : un simple membre voit ses propres paiements et le résumé, sans aucun nom.
    const mineOnly = duesHidden() && !mySections().length;
    const f = mineOnly ? 'recent' : q.get('f') || (toConf.length ? 'claims' : 'late');
    const late = lateMembers().sort((x, y) => dues(y).remaining - dues(x).remaining || x.full_name.localeCompare(y.full_name, 'fr'));
    const dueNow = activeMembers().filter(m => dueIn(m, cur));
    const { due: dueN, paid: paidCount, collected, expected, na } = await duesCount(cur), prog = duesHidden() ? S.ctx.prog : null;
    let list = '';
    if (f === 'claims') {
      list = `<p class="note" style="margin:0"><b>Avant de confirmer</b>, ouvrez VOTRE application Wave, Orange Money ou Free Money et vérifiez que l’argent est bien arrivé. Ne vous fiez jamais à un SMS ni à une capture d’écran. Wave permet d’annuler un envoi pendant une heure : pour un paiement Wave très récent, attendez une heure avant de confirmer.</p>
        <div class="list">${toConf.map(c => { const m = S.ctx.byId.get(c.member_id) || { full_name: '?' }; return `<div class="item" style="flex-wrap:wrap"><div class="av">${esc(initials(m.full_name))}</div><div class="body"><div class="t">${esc(m.full_name)}</div><div class="s wrap num"><b style="color:var(--ink)">${money(c.amount)}</b> par ${esc(c.method)} · ${esc(pFR(c.period))}<br>Envoyé au ${esc(c.sent_to)} · déclaré le ${dFR(localDay(c.created_at))} à ${hm(c.created_at)}${c.reference ? '<br>Réf. ' + esc(c.reference) : '<br>Sans référence'}</div>
          ${m.id && feeOf(m, c.period) > 0 && paidFor(m.id, c.period) >= feeOf(m, c.period) ? `<p class="note" style="margin:8px 0 0"><b>Le mois de ${esc(pFR(c.period))} est déjà payé</b> pour ce membre. Si c’est le même argent, refusez cette déclaration.</p>` : ''}
          ${c.created_by === S.user.id || m.user_id === S.user.id ? '<p class="help" style="margin:8px 0 0">C’est votre propre paiement : un autre membre du bureau doit le confirmer.</p>' : `<div class="row" style="margin-top:8px;flex-wrap:wrap"><button class="btn primary sm" data-act="claim-ok" data-id="${c.id}">Confirmer la réception</button><button class="btn ghost sm" data-act="claim-no" data-id="${c.id}">Refuser</button></div>`}
          <form class="stack" data-form="rejectclaim" data-id="${c.id}" id="rjc-${c.id}" hidden style="margin-top:8px" novalidate><div class="field"><label for="rjc-r-${c.id}">Motif du refus</label><input id="rjc-r-${c.id}" name="reason" placeholder="Ex. rien reçu sur Wave"></div><p class="err" hidden></p><button class="btn danger sm" type="submit">Refuser ce paiement</button></form></div></div>`; }).join('') || '<div class="empty">Aucun paiement à confirmer.</div>'}</div>`;
    } else if (f === 'late') {
      const done = relDone();
      const row = (m, ps) => { const d = dues(m); return `<div class="item"><div class="av">${esc(initials(m.full_name))}</div><div class="body"><a class="t" href="${B()}/m/${m.id}" style="display:block;text-decoration:none">${esc(m.full_name)}</a><div class="s wrap num">${monthsLabel(ps(d))} · reste ${money(d.remaining)}</div><span class="pill p-ok" style="width:max-content;margin-top:6px" data-rel-pill="${m.id}"${done.has(m.id) ? '' : ' hidden'}>Relancé aujourd’hui</span><div class="row" style="margin-top:8px;flex-wrap:wrap">${canCollectFor(m) ? `<a class="btn primary sm" href="${B()}/encaisser?m=${m.id}">Encaisser</a>` : ''}<a class="btn wa sm" target="_blank" rel="noopener" data-act="relance" data-id="${m.id}" href="${waTo(m.phone, relanceText(m, d))}">${I.wa} Relancer</a></div></div></div>`; };
      const unpaid = late.length ? [] : activeMembers().filter(m => seesDues(m) && dues(m).remaining > 0);
      const targets = late.length ? late : unpaid;
      const office = ['president', 'vice_president'].includes(S.ctx.me.role) || canCollectAny();
      S.relTargets = targets.map(m => m.id);
      const serie = office && targets.length > 1 ? relanceCard(targets) : '';
      list = late.length ? `${serie}<div class="list">${late.map(m => row(m, d => d.late)).join('')}</div>`
        : unpaid.length ? `<p class="note" style="margin:0">Personne n’est en retard. ${unpaid.length > 1 ? unpaid.length + ' membres n’ont' : '1 membre n’a'} pas encore payé :</p>${serie}<div class="list">${unpaid.map(m => row(m, d => d.owed)).join('')}</div>`
        : '<div class="list"><div class="empty">Tout le monde est à jour.</div></div>';
    } else {
      const recent = must(await sb.from('transactions').select('*').eq('association_id', a.id).eq('category', 'Cotisations').order('id', { ascending: false }).limit(40));
      const rset = await reversedSet(recent);
      list = `<div class="list">${recent.map(t => txItem(t, rset)).join('') || '<div class="empty">Aucun paiement enregistré.</div>'}</div>`;
    }
    const secs = S.ctx.sections || [];
    const secRows = prog ? secs.filter(x => prog.secs.has(x.id)).map(x => { const g = prog.secs.get(x.id); return { x, n: g.due, paid: g.paid, got: g.collected, late: 0 }; }) : secs.map(x => { const ms = dueNow.filter(m => m.section_id === x.id); return { x, n: ms.length, paid: ms.filter(m => paidFor(m.id, cur) >= feeOf(m, cur)).length, got: ms.reduce((t, m) => t + Math.min(paidFor(m.id, cur), feeOf(m, cur)), 0), late: ms.filter(m => dues(m).isLate).length }; });
    const noSec = dueNow.filter(m => !m.section_id);
    const secCard = secRows.length ? `<section class="card stack"><div class="between"><h2>Par section</h2><a class="link" href="${B()}/sections">${can('sections') ? 'Gérer' : 'Voir'}</a></div>${secRows.map(r => `<a class="between num" href="${B()}/membres?f=s:${r.x.id}" style="text-decoration:none;color:inherit;gap:10px"><span style="min-width:0"><b>${esc(r.x.name)}</b><br><span class="muted" style="font-size:14px">${r.paid}/${r.n} à jour${r.late ? ' · ' + r.late + ' en retard' : ''}</span></span><b>${money(r.got)}</b></a>`).join('')}${noSec.length ? `<span class="muted" style="font-size:14px">${noSec.length} membre${noSec.length > 1 ? 's' : ''} sans section</span>` : ''}</section>` : '';
    return `<div class="between"><h1>Cotisations</h1></div>
      ${payCard()}
      <section class="card stack"><div class="between"><span class="eyebrow">${pFR(cur)}</span> ${na ? '' : `<span class="pill p-blue num">${paidCount}/${dueN} membres</span>`}</div>
        ${na ? `<span class="muted">${NA_TXT}</span>` : `<div class="num" style="font-family:var(--f-display);font-size:24px;font-weight:700">${money(collected)} <span class="muted" style="font-size:14px;font-family:var(--f-body);font-weight:500">sur ${money(expected)}</span></div>
        <div class="bar"><i style="width:${pct(collected, expected)}%"></i></div>`}
        ${prog ? `<span class="muted" style="font-size:14px">${DUES_NOTE}</span>` : `<span class="muted num" style="font-size:14px">Reste à encaisser, arriérés compris : ${money(activeMembers().reduce((s, m) => s + dues(m).remaining, 0))}</span>`}</section>
      ${mineOnly ? '<h2>Mes paiements</h2>' : `<div class="chips" role="group" aria-label="Filtrer">${toConf.length ? `<a class="chip" style="text-decoration:none" href="${B()}/cotisations?f=claims" aria-pressed="${f === 'claims'}">À confirmer (${toConf.length})</a>` : ''}<a class="chip" style="text-decoration:none" href="${B()}/cotisations?f=late" aria-pressed="${f === 'late'}">En retard (${late.length})</a><a class="chip" style="text-decoration:none" href="${B()}/cotisations?f=recent" aria-pressed="${f === 'recent'}">Derniers paiements</a></div>`}
      ${list}
      ${secCard}
      <section class="card stack"><span class="eyebrow">Règle en vigueur</span><dl class="kv num" style="margin:0">${cats.length ? cats.map(c => `<dt>${esc(c.name)}</dt><dd>${Number(c.fee_amount) ? money(c.fee_amount) : 'Dispensé'}</dd>`).join('') + (activeMembers().some(m => !m.category_id) ? `<dt>Sans catégorie</dt><dd>${fee ? money(fee) : 'Dispensé'}</dd>` : '') : `<dt>Montant</dt><dd>${money(fee)}</dd>`}<dt>Fréquence</dt><dd>Mensuelle</dd><dt>Échéance</dt><dd>Le ${a.fee_due_day} de chaque mois</dd><dt>Suivi depuis</dt><dd>${pFR(ym(a.dues_start))}</dd></dl></section>`;
  };

  V.encaisser = async (sub, q) => {
    if (!canCollectAny()) return `${subHead('Encaisser', B() + '/cotisations')}<p class="note">Seuls le trésorier, le président, le vice-président et les trésoriers de section enregistrent les cotisations.</p>`;
    const a = S.ctx.assoc;
    if (!hasFees()) return `${subHead('Encaisser', B() + '/cotisations')}<p class="note">Définissez d’abord le montant de la cotisation dans les paramètres.</p>`;
    const list = activeMembers().filter(m => canCollectFor(m) && feeOf(m) > 0).sort((x, y) => x.full_name.localeCompare(y.full_name, 'fr'));
    const sel = q.get('m') || (list.find(m => dues(m).isLate) || list[0] || {}).id || '';
    if (!list.length) return `${subHead('Encaisser', B() + '/cotisations')}<p class="note">Ajoutez d’abord des membres.</p>`;
    const sm = S.ctx.byId.get(sel) || list[0];
    return `${subHead('Encaisser une cotisation', B() + '/cotisations')}
      <form class="stack" data-form="pay" novalidate>${refField()}
        <div class="card pay-member"><div class="av" id="pay-av" aria-hidden="true">${esc(initials(sm.full_name))}</div><div style="flex:1;min-width:0"><label for="pay-m" class="sub">Membre</label><select id="pay-m" name="member_id">${list.map(m => opt(m.id, m.full_name + (dues(m).isLate ? ' · en retard' : ''), sel)).join('')}</select><div class="sub" id="pay-cat"></div></div></div>
        <div class="field"><label for="pay-p">Mois concerné</label><select id="pay-p" name="period"></select></div>
        <div class="big-amount"><label for="pay-a" class="muted" style="font-size:14px">Montant (${esc(CUR_LABEL[a.currency] || a.currency)})</label><input id="pay-a" name="amount" type="number" inputmode="decimal" min="0" step="1"><span class="muted num" id="pay-rule" style="font-size:11.5px"></span><p class="help num" id="pay-conv" hidden></p></div>
        ${fxFields('pay')}
        <div class="field"><span style="font-size:14px;font-weight:500;color:var(--muted)" id="pay-mode-l">Mode de paiement</span><div class="radios" role="radiogroup" aria-labelledby="pay-mode-l">${MODES.map((x, k) => `<label><input type="radio" name="payment_method" value="${esc(x)}" ${k === 0 ? 'checked' : ''}>${esc(x)}</label>`).join('')}</div></div>
        <details class="more"><summary>Date et commentaire</summary><div class="stack" style="margin-top:8px">
        <div class="field"><label for="pay-date">Date du paiement</label><input id="pay-date" name="occurred_on" type="date" value="${todayISO()}" max="${todayISO()}"></div>
        <div class="field"><label for="pay-c">Commentaire (facultatif)</label><input id="pay-c" name="comment" placeholder="Ex. remis en main propre à l’AG"></div></div></details>
        <dl class="card recap num" id="pay-recap" style="margin:0"></dl>
        <p class="err" hidden></p><button class="btn primary block" type="submit" style="min-height:54px;font-size:15.5px">${I.plus.replace('M12 5v14M5 12h14', 'M5 12l5 5 9-10')} Enregistrer le paiement</button>
        <p class="help">Aucun argent ne passe par l’application : vous enregistrez un paiement déjà reçu. Le reçu se partage ensuite sur WhatsApp.</p></form>`;
  };
  AFTER.encaisser = () => {
    const ms = $('#pay-m'), ps = $('#pay-p'), am = $('#pay-a');
    if (!ms) return;
    const feeSel = () => feeOf(S.ctx.byId.get(ms.value), ps.value);
    const fill = () => {
      const m = S.ctx.byId.get(ms.value); if (!m) return;
      const d = dues(m), cur = curYM(), fee = feeOf(m);
      const opts = [...new Set([...d.owed, cur, addMonth(cur, 1), addMonth(cur, 2)])].sort();
      ps.innerHTML = opts.map(p => opt(p, `${pFR(p)} · ${paidFor(m.id, p) >= feeOf(m, p) ? 'déjà payé' : 'reste ' + money(feeOf(m, p) - paidFor(m.id, p))}`)).join('');
      const first = opts.find(p => paidFor(m.id, p) < feeOf(m, p)) || cur; ps.value = first;
      const ff = feeOf(m, first); am.value = Math.max(ff - paidFor(m.id, first), 0) || ff;
      $('#pay-av').textContent = initials(m.full_name);
      const c = catOf(m); $('#pay-cat').textContent = [c ? c.name : '', d.isLate ? d.late.length + ' mois de retard' : 'à jour'].filter(Boolean).join(' · ');
      $('#pay-rule').textContent = 'Cotisation' + (c ? ' ' + c.name.toLowerCase() : '') + ' : ' + money(fee) + ' / mois';
    };
    const recap = () => {
      const m = S.ctx.byId.get(ms.value); if (!m) return;
      const base = S.ctx.assoc.currency, c = $('#pay-cur') ? $('#pay-cur').value : base, r = Number(($('#pay-rate') || {}).value), v = Number(String(am.value).replace(',', '.')) || 0;
      const got = c === base ? v : (r > 0 ? Math.round(v * r) : 0), left = Math.max(dues(m).remaining - got, 0);
      const sp = c === base && Number.isInteger(v) && v > 0 ? spread(m, ps.value, v) : null;
      $('#pay-recap').innerHTML = `<dt>${sp && sp.length > 1 ? 'Mois couverts' : 'Mois couvert'}</dt><dd>${sp && sp.length > 1 ? esc(monthsLabel(sp.map(x => x.period))) : esc(pFR(ps.value))}</dd><dt>Reste dû après</dt>${c === base && !Number.isInteger(v) ? '<dd class="due">Montant à corriger</dd>' : `<dd class="${left ? 'due' : ''}">${left ? money(left) : 'À jour'}</dd>`}${m.phone ? `<dt>Reçu à envoyer à</dt><dd>${esc(m.phone)}</dd>` : ''}`;
    };
    // Montant proposé = reste dû, converti dans la monnaie reçue.
    const due = () => Math.max(feeSel() - paidFor(ms.value, ps.value), 0) || feeSel();
    const curSel = $('#pay-cur'), rateIn = $('#pay-rate');
    const suggest = () => { const r = Number(rateIn.value); am.value = curSel.value === S.ctx.assoc.currency ? due() : (r > 0 ? Math.round(due() / r * 100) / 100 : ''); };
    const show = wireFx('pay', 'pay-a', suggest);
    ms.addEventListener('change', () => { fill(); suggest(); show(); recap(); });
    ps.addEventListener('change', () => { suggest(); show(); recap(); });
    am.addEventListener('input', recap); $('#pay-rate').addEventListener('input', recap); $('#pay-cur').addEventListener('change', () => setTimeout(recap));
    fill(); recap();
  };

  /* Abonnement VillageLink -------------------------------------------- */
  V.abonnement = async () => {
    const a = S.ctx.assoc, st = subStatus(a), head = subHead('Abonnement', B() + '/plus');
    const reqs = await sb.from('subscription_requests').select('*').eq('association_id', a.id).order('id', { ascending: false }).limit(10).then(r => r.error ? [] : r.data);
    const pend = reqs.find(r => ['pending', 'verifying', 'confirmed'].includes(r.status));
    const n = activeMembers().length;
    // Le serveur calcule la formule et le prix d'après le nombre de membres (sub_quote) : le bureau ne choisit plus.
    const [q12, q1] = await Promise.all([12, 1].map(m => sb.rpc('sub_quote', { p_assoc: a.id, p_months: m }).then(r => r.error || !r.data || !r.data.plan ? null : r.data)));
    const state = st === 'active' ? `<span class="pill p-ok">Abonnement actif</span><h2>Formule ${esc((PLANS[a.plan] || {}).label || '')}</h2><span class="muted">Jusqu’au ${dFR(a.paid_until)}</span>`
      : st === 'trial' ? `<span class="pill p-blue">Essai gratuit</span><h2>${a.trial_ends ? 'Jusqu’au ' + dFR(a.trial_ends) : 'En cours'}</h2>${a.trial_ends ? `<span class="muted">Plus que ${daysUntil(a.trial_ends)} jour(s). Toutes les fonctions sont incluses.</span>` : ''}`
      : st === 'blocked' ? `<span class="pill p-red">Suspendue</span><h2>Association suspendue par VillageLink</h2><span class="muted">Motif : ${esc(a.blocked_reason || 'non précisé')}. Tout reste consultable. Écrivez à contact@villagelinkafrica.com pour la rouvrir.</span>`
      : st === 'grace' ? '<span class="pill p-late">Essai terminé</span><h2>Quelques jours de grâce</h2><span class="muted">Activez l’abonnement pour éviter la lecture seule.</span>'
      : '<span class="pill p-red">Lecture seule</span><h2>L’essai est terminé</h2><span class="muted">Tout reste consultable. L’abonnement rouvre l’enregistrement des paiements, membres, réunions…</span>';
    const ST = { pending: ['p-late', 'En attente de VillageLink'], verifying: ['p-late', 'VillageLink vérifie'], confirmed: ['p-ok', 'Confirmé : activation en cours'], activated: ['p-ok', 'Activé'], rejected: ['p-red', 'Refusé'] };
    const hist = reqs.length ? `<section class="stack"><h2>Paiements d’abonnement</h2><div class="list">${reqs.map(r => `<div class="item" style="align-items:flex-start"><div class="body"><div class="t num" style="white-space:normal">${money(r.amount, 'XOF')} · formule ${esc((PLANS[r.plan] || {}).label || r.plan)} · ${r.months === 12 ? '1 an' : '1 mois'}</div><div class="s wrap">${dFR(localDay(r.created_at))} · ${esc(r.created_label)}${r.reference ? ' · réf. ' + esc(r.reference) : ''}${r.note ? '<br>Motif : ' + esc(r.note) : ''}</div></div><span class="pill ${ST[r.status][0]}">${ST[r.status][1]}</span></div>`).join('')}</div></section>` : '';
    const isQuote = !!q12 && q12.plan === 'devis';
    // Une carte par formule, chacune avec ses boutons. Seule celle que le serveur applique est active : les autres sont grisées avec la raison.
    const canPay = st !== 'blocked' && !IS_TWA && !pend && q12 && q12.plan !== 'devis';
    const tierCard = (t, i) => {
      const own = !!q12 && q12.plan === t.k, from = i === 0 ? 1 : TIERS[i - 1].max + 1, size = `${from} à ${t.max} membres`;
      const y = own ? q12.amount : t.year, mo = own && q1 ? q1.amount : t.month;
      const why = own ? '' : `<span class="muted" style="font-size:14px">Pas pour vous : avec ${num(n)} membre${n > 1 ? 's' : ''}, ${isQuote ? 'le tarif est sur devis' : 'c’est la formule ' + esc(((PLANS[(q12 || {}).plan]) || {}).label || '') + ' qui s’applique'}.</span>`;
      const dis = own && canPay ? '' : ' disabled';
      return `<section class="pcard${own ? ' own' : ''}"><div class="between"><b class="pname">${t.label}</b>${own ? '<span class="pill p-ok">Votre formule</span>' : ''}</div>
        <span class="muted">${size}</span>
        <div class="pprice"><span class="num">${money(y, 'XOF')}</span><span class="muted"> / an</span></div>
        ${own && q12.discounted ? `<span class="pill p-ok" style="align-self:flex-start">Offre fondatrice : −50 % la 1re année</span><span class="muted" style="font-size:14px">1re année au lieu de ${money(t.year, 'XOF')}. Ensuite ${money(t.year, 'XOF')} par an.</span>` : ''}
        <span class="muted">ou ${money(mo, 'XOF')} par mois · 2 mois offerts à l’année</span>
        ${own ? '' : why}
        <div class="row2"><button type="button" class="btn ${own ? 'primary' : 'ghost'}" data-act="sub-pick" data-m="12"${dis}>Payer 1 an</button><button type="button" class="btn ghost" data-act="sub-pick" data-m="1"${dis}>Payer 1 mois</button></div></section>`;
    };
    // Plus de 500 membres : pas de prix affiché ni de paiement en ligne, l'association demande un devis (WhatsApp, email).
    const top = TIERS[TIERS.length - 1].max;
    const askTxt = `Bonjour, je souhaite un devis VillageLink pour l’association « ${a.name} » : ${num(n)} membres actifs.`;
    const ask = isQuote && st !== 'blocked' && !IS_TWA ? `${VL_WA ? `<a class="btn wa block" target="_blank" rel="noopener" href="${esc(waTo(VL_WA, askTxt))}">${I.wa} Demander un devis</a>` : ''}
        <a class="btn ${VL_WA ? 'ghost' : 'primary'} block" href="mailto:${VL_MAIL}?subject=${encodeURIComponent('Devis VillageLink : ' + a.name)}&amp;body=${encodeURIComponent(askTxt)}">Demander un devis par email</a>
        <span class="muted" style="font-size:14px;overflow-wrap:anywhere">${VL_MAIL}. ${['trial', 'active'].includes(st) ? 'Votre association continue normalement en attendant la réponse.' : st === 'grace' ? 'Vous pouvez encore enregistrer pendant quelques jours : demandez votre devis dès maintenant.' : 'Tout reste consultable : l’enregistrement rouvre dès que l’abonnement est activé.'}</span>` : '';
    const quoteCard = `<section class="pcard${isQuote ? ' own' : ''}"><div class="between"><b class="pname">Sur devis</b>${isQuote ? '<span class="pill p-ok">Votre formule</span>' : ''}</div>
        <span class="muted">Plus de ${top} membres</span>
        <span class="muted">Le prix est fixé avec vous, selon la taille de votre association.</span>${ask}</section>`;
    const grid = `${q12 ? `<p class="help" style="margin:0">Votre association compte <b>${num(n)} membre${n > 1 ? 's' : ''} actif${n > 1 ? 's' : ''}</b>. La formule suit ce nombre au moment du renouvellement.</p>` : ''}<div class="pcards">${TIERS.map(tierCard).join('')}${quoteCard}</div><p class="help" style="margin:0">Toutes les fonctions sont incluses, quelle que soit la formule. Essai gratuit d’un mois pour toute nouvelle association.</p>`;
    const mine = '';
    const pay = st === 'blocked' ? '<p class="note" style="margin:0">L’abonnement ne peut pas être payé tant que l’association est suspendue. Contactez VillageLink : contact@villagelinkafrica.com</p>'
      : IS_TWA ? '<p class="note" style="margin:0">L’abonnement se gère depuis le site de VillageLink. Contactez-nous : contact@villagelinkafrica.com</p>'
      : !q12 ? '<p class="note" style="margin:0">Impossible de calculer le prix pour le moment. Réessayez dans un instant.</p>'
      : pend ? `<p class="note" style="margin:0">Votre paiement de ${money(pend.amount, 'XOF')} est en attente : VillageLink l’active dès qu’il l’a reçu, en général dans la journée.</p>`
      : isQuote ? ''
      : `<form class="stack" data-form="subreq" id="sub-form" hidden novalidate>
        <input type="hidden" name="plan" value="${q12 ? q12.plan : ''}">
        <div class="radios" role="radiogroup" aria-label="Durée" hidden><label><input type="radio" name="months" value="12" data-amt="${q12 ? q12.amount : 0}" data-sas="${q12 ? esc(sasLink(q12.plan, 12, q12.discounted, q12.amount)) : ''}" checked>1 an${q12 && q12.discounted ? ' (tarif fondatrice)' : ''}</label><label><input type="radio" name="months" value="1" data-amt="${q1 ? q1.amount : 0}" data-sas="${q1 ? esc(sasLink(q1.plan, 1, false, q1.amount)) : ''}">1 mois</label></div>
        <section class="card stack"><div class="between"><span class="muted" id="sub-dur">Montant à payer</span><b class="num" id="sub-amt" style="font-size:22px"></b></div>
          <a class="btn primary block" id="sub-sas" target="_blank" rel="noopener" href="#">Payer avec SasPay</a>
          <p class="help" id="sub-sas-help" style="margin:0">La page SasPay s’ouvre avec le bon montant : Wave, Orange Money ou carte. Écrivez le nom de votre association dans la case prévue, puis revenez ici.</p>
          <a class="link" id="sub-wave" target="_blank" rel="noopener" href="#" style="font-size:15px">Payer plutôt directement avec Wave</a></section>
        <div class="field"><label for="sub-r">Référence du paiement (sur le reçu SasPay ou le SMS Wave)</label><input id="sub-r" name="reference" maxlength="60" autocapitalize="characters"></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit">J’ai payé</button>
        <p class="help">VillageLink vérifie le paiement et active l’abonnement, en général dans la journée. Rien n’est supprimé pendant ce temps.</p></form>`;
    return `${head}<section class="card stack">${state}</section>${grid}${pay}
      <p class="help">Questions : contact@villagelinkafrica.com</p>${hist}`;
  };
  AFTER.abonnement = () => {
    const f = document.querySelector('form[data-form=subreq]'); if (!f) return;
    const upd = () => {
      const ch = f.querySelector('input[name=months]:checked') || { dataset: {} }, amt = Number(ch.dataset.amt || 0), sas = $('#sub-sas');
      if (ch.dataset.sas) { sas.href = ch.dataset.sas; sas.hidden = false; sas.textContent = 'Payer ' + money(amt, 'XOF') + ' avec SasPay'; } else sas.hidden = true;
      // Sans lien SasPay au bon montant (ex. offre fondatrice), Wave devient le bouton principal.
      const wv = $('#sub-wave'), help = $('#sub-sas-help'); if (help) help.hidden = !ch.dataset.sas; wv.className = ch.dataset.sas ? 'link' : 'btn primary block'; wv.style.fontSize = ch.dataset.sas ? '15px' : '';
      const mo = (f.querySelector('input[name=months]:checked') || {}).value; $('#sub-dur').textContent = 'Montant à payer · ' + (mo === '1' ? '1 mois' : '1 an'); $('#sub-amt').textContent = money(amt, 'XOF'); $('#sub-wave').href = VL_WAVE + '?amount=' + amt; $('#sub-wave').textContent = ch.dataset.sas ? 'Payer plutôt directement avec Wave (' + money(amt, 'XOF') + ')' : 'Payer ' + money(amt, 'XOF') + ' avec Wave';
    };
    f.addEventListener('change', upd); upd();
  };

  /* Payer sa cotisation par mobile money ------------------------------ */
  V.payer = async () => {
    const me = S.ctx.me, pn = S.ctx.payNums, avail = mmAvail();
    const head = subHead('Payer ma cotisation', B());
    if (!hasFees() || !me) return `${head}<p class="note">Aucune cotisation n’est définie pour le moment.</p>`;
    const fee = feeOf(me);
    if (!fee) return `${head}<p class="note">Vous êtes dispensé de cotisation.</p>`;
    if (!avail.length) return `${head}<p class="note">Le trésorier n’a pas encore indiqué de numéro Wave ou Orange Money pour recevoir les cotisations.</p>${canSetPayNums() ? `<a class="btn primary" href="${B()}/parametres">Ajouter les numéros de réception</a>` : ''}`;
    const mine = must(await sb.from('payment_claims').select('*').eq('member_id', me.id).order('id', { ascending: false }).limit(12));
    const pendP = new Set(mine.filter(c => c.status === 'pending').map(c => c.period));
    const d = dues(me), cur = curYM();
    const opts = [...new Set([...d.owed, cur, addMonth(cur, 1), addMonth(cur, 2)])].sort().filter(p => paidFor(me.id, p) < feeOf(me, p) && !pendP.has(p) && !exemptOf(me, p));
    // Pas de mois après un paiement en attente : la répartition à la confirmation passerait par ce mois (v2.4.2).
    const stopP = [...pendP].sort().find(p => opts.length && p > opts[0]); if (stopP) opts.splice(0, opts.length, ...opts.filter(p => p < stopP));
    const defSel = new Set(opts.filter(p => d.owed.includes(p)).length ? opts.filter(p => d.owed.includes(p)) : opts.slice(0, 1));
    const ST = { pending: ['p-late', 'En attente du trésorier'], confirmed: ['p-ok', 'Confirmé'], rejected: ['p-red', 'Refusé'], cancelled: ['p-blue', 'Annulé'] };
    const hist = mine.length ? `<section class="stack"><h2>Mes paiements déclarés</h2><div class="list">${mine.map(c => `<div class="item" style="align-items:flex-start"><div class="body"><div class="t num" style="white-space:normal">${money(c.amount)} · ${esc(c.method)}</div><div class="s wrap">${esc(pFR(c.period))} · ${dFR(localDay(c.created_at))} à ${hm(c.created_at)}${c.reference ? ' · réf. ' + esc(c.reference) : ''}${c.status === 'rejected' && c.reason ? '<br>Motif : ' + esc(c.reason) : ''}</div>${c.status === 'pending' ? `<button class="btn ghost sm" style="margin-top:8px" data-act="claim-cancel" data-id="${c.id}">Annuler cette déclaration</button>` : ''}${c.status === 'confirmed' && c.transaction_id ? `<a class="link" style="display:inline-block;margin-top:6px" href="${B()}/op/${c.transaction_id}?recu=1">Voir le reçu</a>` : ''}</div><span class="pill ${ST[c.status][0]}">${ST[c.status][1]}</span></div>`).join('')}</div></section>` : '';
    // v2.8.0 : numéro changé récemment par quelqu'un d'autre -> prudence avant d'envoyer l'argent.
    const pnNote = pn && pn.changed_at && pn.changed_by !== S.user.id && Date.now() - Date.parse(pn.changed_at) < 7 * 864e5
      ? `<p class="note" role="alert">Le numéro de paiement a changé le ${dFR(pn.changed_at)}${pn.changed_what ? ' (' + esc(pn.changed_what) + ')' : ''}. Avant d’envoyer, vérifiez auprès d’un membre du bureau que c’est bien le numéro de l’association.</p>` : '';
    if (!opts.length) return `${head}<p class="note">${pendP.size ? 'Votre paiement est en attente : le trésorier doit vérifier qu’il a bien reçu l’argent.' : 'Vous êtes à jour. Merci !'}</p>${hist}`;
    return `${head}${pnNote}
      <form class="stack" data-form="claim" novalidate>
        <div class="field"><span style="font-size:14px;font-weight:500;color:var(--muted)" id="cl-p-l">Mois à payer</span><input type="hidden" id="cl-p" name="period" value="${esc(opts[0])}">
          <div class="list" role="group" aria-labelledby="cl-p-l">${opts.map((p, i) => `<label class="item" style="cursor:pointer"><input type="checkbox" class="cl-mo" name="months" value="${esc(p)}" data-i="${i}" data-amt="${feeOf(me, p) - paidFor(me.id, p)}" ${defSel.has(p) ? 'checked' : ''} style="width:24px;height:24px;flex:none"><span class="body"><span class="t">${esc(pFR(p))}</span></span><b class="num">${money(feeOf(me, p) - paidFor(me.id, p))}</b></label>`).join('')}</div>
          <p class="help">Cochez un ou plusieurs mois. Les mois les plus anciens se paient en premier.</p></div>
        <div class="big-amount"><label for="cl-a" class="muted" style="font-size:14px">Montant à envoyer (${esc(CUR_LABEL[S.ctx.assoc.currency] || 'FCFA')})</label><input id="cl-a" name="amount" type="number" inputmode="numeric" min="1" step="1"></div>
        <div class="field"><span style="font-size:14px;font-weight:500;color:var(--muted)" id="cl-m-l">Payer avec</span><div class="radios" role="radiogroup" aria-labelledby="cl-m-l">${avail.map(([l], k) => `<label><input type="radio" name="method" value="${esc(l)}" ${k === 0 ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div></div>
        <section class="card stack" id="cl-dest"></section>
        <section class="card stack" id="cl-proof"><span class="eyebrow">Après avoir payé : la preuve</span>
          <p class="help" style="margin:0">Ajoutez la capture du reçu ou collez le SMS de confirmation : l’application remplit le montant et la référence, et vérifie que l’argent est parti au bon numéro.</p>
          <div class="row" style="flex-wrap:wrap"><label class="btn ghost sm" for="cl-img" style="cursor:pointer">Capture du reçu</label><input id="cl-img" type="file" accept="image/*" hidden><button type="button" class="btn ghost sm" id="cl-sms-b">Coller le SMS</button></div>
          <textarea id="cl-sms" rows="3" hidden placeholder="Collez ici le SMS ou le message de confirmation"></textarea>
          <div id="cl-check" class="stack" aria-live="polite"></div></section>
        <div class="field"><label for="cl-r">Référence de la transaction (conseillé)</label><input id="cl-r" name="reference" maxlength="60" autocapitalize="characters" placeholder="Dans le SMS ou l’historique Wave"><p class="help">Elle prouve votre paiement si le trésorier ne le retrouve pas.</p></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit" style="min-height:54px;font-size:15.5px">J’ai payé</button>
        <p class="help">Votre cotisation sera marquée payée dès que le trésorier aura vu l’argent arriver dans son application. VillageLink ne touche jamais à votre argent ni à votre code secret.</p></form>
      ${hist}`;
  };
  AFTER.payer = () => {
    const ps = $('#cl-p'), am = $('#cl-a'), box = $('#cl-dest');
    if (!ps) return;
    const me = S.ctx.me, fee = feeOf(me), pn = S.ctx.payNums;
    // Cases des mois : cocher un mois coche les plus anciens, décocher un mois décoche les suivants (v2.4.2).
    const boxes = [...document.querySelectorAll('input.cl-mo')];
    const selTotal = () => boxes.filter(b => b.checked).reduce((t, b) => t + Number(b.dataset.amt || 0), 0);
    const fill = () => { am.value = selTotal() || ''; dest(); };
    boxes.forEach(b => b.addEventListener('change', () => {
      const i = Number(b.dataset.i);
      boxes.forEach((x, j) => { if (b.checked && j < i) x.checked = true; if (!b.checked && j > i) x.checked = false; });
      fill();
    }));
    const dest = () => {
      const m = (document.querySelector('input[name=method]:checked') || {}).value || '';
      const k = (MM.find(([l]) => l === m) || [])[1], num = k ? pn[k] : '';
      const amt = Number(am.value) || 0, wl = m === 'Wave' && /^https:\/\/pay\.wave\.com\/m\//.test(pn.wave_link || '') ? pn.wave_link.replace(/\/?$/, '/') + '?amount=' + amt : '';
      const rows = amt > 0 ? spread(me, ps.value, amt) : [];
      const cover = !amt ? '<p class="help" style="margin:0">Cochez au moins un mois.</p>' : rows ? `<p class="help" style="margin:0">Ce paiement couvre : <b>${esc(monthsLabel(rows.map(x => x.period)))}</b>${(l => l && l.amount < feeOf(me, l.period) - paidFor(me.id, l.period) ? ` (${esc(pFR(l.period))} en partie)` : '')(rows[rows.length - 1])}.</p>` : '<p class="note" style="margin:0">Ce montant dépasse 24 mois de cotisation. Réduisez-le.</p>';
      const feeNote = wl ? '' : `<p class="help" style="margin:0">${m === 'Wave' ? 'Wave prend en général environ 1 % de frais à l’envoi. ' : esc(m) + ' peut prendre des frais à l’envoi, selon le montant. '}Ces frais sont à votre charge : l’association doit recevoir exactement ${money(amt)}.</p>`;
      box.innerHTML = cover + (wl ? `<a class="btn block wave-btn" href="${esc(wl)}" target="_blank" rel="noopener">Payer ${money(amt)} avec Wave</a><p class="help" style="margin:0">Wave s’ouvre avec le montant déjà rempli. Après le paiement, revenez ici et touchez « J’ai payé ».</p><span class="eyebrow" style="margin-top:4px">Ou à la main</span>` : `<span class="eyebrow">Envoyez avec votre application ${esc(m)}</span>`) + `
        <div class="between" style="flex-wrap:wrap"><span><span class="muted" style="font-size:14px">Au numéro</span><br><b class="num" style="font-size:20px">${esc(num)}</b></span><button type="button" class="btn ghost sm" data-act="copy" data-v="${esc(num.replace(/\s/g, ''))}">Copier le numéro</button></div>
        <div class="between" style="flex-wrap:wrap"><span><span class="muted" style="font-size:14px">Montant</span><br><b class="num" style="font-size:20px">${money(Number(am.value) || 0)}</b></span><button type="button" class="btn ghost sm" data-act="copy" data-v="${esc(String(Number(am.value) || 0))}">Copier le montant</button></div>
        ${feeNote}<p class="note" style="margin:0">Avant de valider dans ${esc(m)}, vérifiez que le nom affiché est bien <b>${esc(pn.holder)}</b>. Sinon, n’envoyez rien et prévenez le bureau.</p>`;
    };
    am.addEventListener('input', dest);
    document.querySelectorAll('input[name=method]').forEach(r => r.addEventListener('change', dest));
    fill();
    // Lecture du reçu (capture ou SMS)
    const chk = $('#cl-check'), img = $('#cl-img'), sms = $('#cl-sms');
    const line = ([k, t]) => `<div class="chk chk-${k}">${k === 'ok' ? '✓' : k === 'warn' ? '!' : '✗'} ${esc(t)}</div>`;
    const apply = r => {
      if (!r.amount && !r.reference) { chk.innerHTML = line(['warn', 'Aucun montant ni référence trouvés. Essayez une capture plus nette, ou collez le SMS.']); return; }
      if (r.method) { const rb = document.querySelector(`input[name=method][value="${r.method}"]`); if (rb && !rb.checked) rb.checked = true; }
      const meth = (document.querySelector('input[name=method]:checked') || {}).value || '';
      const k = (MM.find(([l]) => l === meth) || [])[1], num = k ? pn[k] : '';
      const expected = selTotal(), items = [], lbl = boxes.filter(b => b.checked).length > 1 ? 'des mois cochés' : 'de ' + pFR(ps.value);
      if (r.amount) {
        am.value = r.amount;
        if (r.sent && r.sent !== r.amount) items.push(['warn', `Vous avez envoyé ${money(r.sent)}, l’association a reçu ${money(r.amount)}${r.fee ? ` (frais ${money(r.fee)} déduits)` : ''}. C’est ${money(r.amount)} qui sera compté.`]);
        items.push(r.amount === expected ? ['ok', 'Montant reçu : ' + money(r.amount)] : r.amount < expected ? ['warn', `Il manque ${money(expected - r.amount)} pour la cotisation ${lbl} (${money(expected)}).${r.fee ? ' La prochaine fois, ajoutez les frais au montant envoyé.' : ''}`] : ['warn', `Montant reçu : ${money(r.amount)}, plus que la cotisation ${lbl} (${money(expected)}).`]);
      }
      else items.push(['warn', 'Montant non trouvé : saisissez-le à la main.']);
      if (r.reference) { $('#cl-r').value = r.reference; items.push(['ok', 'Référence : ' + r.reference]); }
      else items.push(['warn', 'Référence non trouvée : recopiez-la si vous la voyez.']);
      const dm = VLReceipt.matchesDest(r, num, pn.holder);
      items.push(dm ? ['ok', dm === 'number' ? `Envoyé au bon numéro (${num})` : `Envoyé à ${pn.holder}`] : ['bad', `Le numéro de l’association (${num}) n’apparaît pas sur le reçu. Vérifiez que l’argent est parti au bon destinataire.`]);
      if (r.date) { const days = (Date.now() - Date.parse(r.date)) / 864e5; items.push(days > 31 ? ['bad', `Ce reçu date du ${dFR(r.date)} : il est peut-être ancien.`] : ['ok', 'Date : ' + dFR(r.date)]); }
      chk.innerHTML = items.map(line).join('') + '<p class="help" style="margin:0">Vérifiez ces informations, puis touchez « J’ai payé ». Le trésorier confirmera après avoir vu l’argent dans son application.</p>';
      dest();
    };
    $('#cl-sms-b').addEventListener('click', () => { sms.hidden = false; sms.focus(); });
    let t = 0;
    sms.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { if (sms.value.trim().length > 15) apply(VLReceipt.parse(sms.value)); }, 300); });
    img.addEventListener('change', async () => {
      const f = img.files && img.files[0]; if (!f) return;
      chk.innerHTML = '<p class="muted" style="margin:0">Lecture de la capture… La première fois, le lecteur se télécharge (quelques secondes).</p>';
      try {
        const text = await VLReceipt.ocr(f, p => { chk.innerHTML = `<p class="muted" style="margin:0">Lecture de la capture… ${p} %</p>`; });
        apply(VLReceipt.parse(text));
      } catch (e) { chk.innerHTML = line(['warn', (e && e.message ? e.message + ' ' : '') + 'Collez plutôt le SMS, ou recopiez la référence à la main.']); }
      img.value = '';
    });
  };

  /* Plusieurs devises ------------------------------------------------ */
  // Parités fixes du franc CFA ; les autres taux se saisissent et sont retenus sur ce téléphone.
  const FX_FIXED = { 'EUR>XOF': 655.957, 'EUR>XAF': 655.957, 'XOF>XAF': 1, 'XAF>XOF': 1, 'XOF>EUR': 1 / 655.957, 'XAF>EUR': 1 / 655.957 };
  const fxRate = (from, to) => { if (from === to) return 1; const k = from + '>' + to; return FX_FIXED[k] || Number(store.get('vl:fx:' + k)) || 0; };
  const r6 = x => Math.round(x * 1e6) / 1e6;
  const fxFields = pfx => `<div class="row2" ${fullPlan() ? '' : 'hidden'}><div class="field"><label for="${pfx}-cur">Monnaie</label><select id="${pfx}-cur" name="pay_cur">${CURRENCIES.filter(([k]) => fullPlan() || k === S.ctx.assoc.currency).map(([k]) => opt(k, (CUR_LABEL[k] === k ? k : CUR_LABEL[k] + ' · ' + k), S.ctx.assoc.currency)).join('')}</select></div>
    <div class="field" id="${pfx}-ratebox" hidden><label for="${pfx}-rate">Taux : 1 <span data-fxcur></span> =</label><input id="${pfx}-rate" name="rate" type="number" inputmode="decimal" step="any" min="0" placeholder="en ${esc(CUR_LABEL[S.ctx.assoc.currency] || S.ctx.assoc.currency)}"></div></div>`;
  // Relie la monnaie, le taux et le montant d'un formulaire ; onCur(ancienne, nouvelle, taux) permet de recalculer le montant proposé.
  function wireFx(pfx, amountId, onCur) {
    const sel = $('#' + pfx + '-cur'), box = $('#' + pfx + '-ratebox'), rate = $('#' + pfx + '-rate'), conv = $('#' + pfx + '-conv'), am = $('#' + amountId);
    if (!sel || !am) return;
    const base = S.ctx.assoc.currency, lab = document.querySelector('label[for=' + amountId + ']');
    const show = () => {
      const c = sel.value, foreign = c !== base, r = Number(rate.value), v = Number(String(am.value).replace(',', '.'));
      box.hidden = !foreign; conv.hidden = !foreign;
      am.step = foreign ? 'any' : '1';
      if (lab) lab.textContent = `Montant (${CUR_LABEL[c] || c})`;
      box.querySelector('[data-fxcur]').textContent = CUR_LABEL[c] || c;
      if (foreign) conv.innerHTML = r > 0 && v > 0 ? `Soit <b>${money(Math.round(Math.round(v * 100) / 100 * r6(r)))}</b> enregistrés dans la caisse.` : 'Indiquez le taux pour voir le montant en ' + esc(CUR_LABEL[base] || base) + '.';
    };
    let prev = sel.value;
    sel.addEventListener('change', () => { const r = fxRate(sel.value, base); rate.value = sel.value === base ? '' : (r ? String(r6(r)) : ''); if (onCur) onCur(prev, sel.value, r); prev = sel.value; show(); });
    rate.addEventListener('input', () => { if (onCur) onCur(sel.value, sel.value, Number(rate.value)); show(); });
    am.addEventListener('input', show);
    show();
    return show;
  }
  // Lit le montant d'un formulaire : montant dans la monnaie de la caisse + infos d'origine éventuelles.
  function readAmount(fd) {
    const base = S.ctx.assoc.currency, c = val(fd, 'pay_cur') || base, raw = Number(val(fd, 'amount').replace(',', '.'));
    if (!(raw > 0)) fail('Saisissez un montant supérieur à 0.');
    if (c === base) { if (!Number.isInteger(raw)) fail('Écrivez le montant en chiffres, sans point ni virgule : 1500, pas 1.500.'); return { amount: raw, fx: {} }; }
    const rate = r6(Number(val(fd, 'rate').replace(',', '.')));
    if (!(rate > 0)) fail(`Indiquez le taux : combien vaut 1 ${CUR_LABEL[c] || c} en ${CUR_LABEL[base] || base} ?`);
    const orig = Math.round(raw * 100) / 100, amount = Math.round(orig * rate);
    if (!(amount > 0)) fail('Le montant converti est trop petit.');
    if (!FX_FIXED[c + '>' + base]) store.set('vl:fx:' + c + '>' + base, String(rate));
    return { amount, fx: { orig_amount: orig, orig_currency: c, fx_rate: rate } };
  }

  /* Sections (antennes) et argent (v2.11.0) ---------------------------- */
  // Une opération sans section appartient au bureau central. Les cotisations prennent la section du membre (la base décide).
  const CENTRAL = 'Bureau central';
  const hasSections = () => (S.ctx.sections || []).length > 0;
  const sectionName = id => (id ? ((S.ctx.sections || []).find(x => x.id === id) || {}).name || 'Section' : CENTRAL);
  const signed = n => (n < 0 ? '−' : '') + num(Math.abs(n));
  const sectionField = out => hasSections() ? `<div class="field"><label for="op-s">Section concernée</label><select id="op-s" name="section_id"><option value="">${CENTRAL}</option>${S.ctx.sections.map(x => opt(x.id, x.name)).join('')}</select><p class="help">${out ? 'La section pour laquelle l’argent est dépensé.' : 'La section qui a reçu l’argent.'}</p></div>` : '';
  const sectionLink = () => hasSections() ? `<a class="card between" href="${B()}/parsection"><span><b>Finances par section</b><br><span class="muted" style="font-size:14px">Recettes, dépenses et solde de chaque section</span></span><span class="chev">${I.chev}</span></a>` : '';
  // Entrées et sorties par section d'une liste d'opérations (rapports), le bureau central en dernier.
  const sectionTable = txs => {
    if (!hasSections()) return '';
    const m = new Map(S.ctx.sections.map(x => [x.id, [0, 0]]));
    txs.forEach(t => { const k = t.section_id || ''; if (!m.has(k)) m.set(k, [0, 0]); m.get(k)[t.kind === 'in' ? 0 : 1] += Number(t.amount); });
    const rows = [...m.entries()].map(([k, v]) => [sectionName(k), v[0], v[1]]), tot = rows.reduce((t, r) => [t[0] + r[1], t[1] + r[2]], [0, 0]);
    const tr = (n, i, o) => `<td>${n}</td><td>${signed(i)}</td><td>${signed(o)}</td><td>${signed(i - o)}</td>`;
    return `<section class="card stack"><h2>Par section</h2><div class="sheet-wrap"><table class="sheet num"><thead><tr><th>Section</th><th>Entrées</th><th>Sorties</th><th>Différence</th></tr></thead><tbody>${rows.map(r => `<tr>${tr(esc(r[0]), r[1], r[2])}</tr>`).join('')}<tr style="font-weight:700">${tr('Total', tot[0], tot[1])}</tr></tbody></table></div><span class="muted" style="font-size:14px">Montants en ${esc(CUR_LABEL[S.ctx.assoc.currency] || S.ctx.assoc.currency)}.</span></section>`;
  };
  V.parsection = async (sub, q) => {
    const a = S.ctx.assoc, head = subHead('Finances par section', B() + '/finances');
    if (!hasSections()) return `${head}<div class="empty">Aucune section. Créez d’abord vos sections (antennes) dans Membres → Sections.</div>`;
    const all = must(await sb.from('v_section_totals').select('*').eq('association_id', a.id));
    const years = [...new Set(all.map(r => Number(r.year)))].sort((x, y) => y - x), Y = years.includes(Number(q.get('y'))) ? Number(q.get('y')) : '';
    const rows = Y ? all.filter(r => Number(r.year) === Y) : all;
    const total = (k, arr) => arr.reduce((t, r) => t + Number(r[k]), 0);
    // Montants reçus ou payés dans une autre monnaie que celle de la caisse, avant conversion.
    const foreign = (arr, k) => { const m = new Map(); arr.filter(r => r.orig_currency).forEach(r => m.set(r.orig_currency, (m.get(r.orig_currency) || 0) + Number(r[k]))); return [...m].filter(e => e[1] > 0).map(([c, v]) => moneyD(v, c)).join('<br>'); };
    const card = (id, name) => {
      const mine = rows.filter(r => (r.section_id || '') === id), i = total('total_in', mine), o = total('total_out', mine), n = activeMembers().filter(m => (m.section_id || '') === id).length;
      const fi = foreign(mine, 'orig_in'), fo = foreign(mine, 'orig_out');
      return `<section class="card stack sec-fin"><div class="between"><h2 style="min-width:0">${esc(name)}</h2><span class="muted num" style="font-size:14px;white-space:nowrap">${n} membre${n > 1 ? 's' : ''}</span></div>
        <dl class="kv num" style="margin:0"><dt>Recettes</dt><dd style="color:var(--green)">${i > 0 ? '+' : ''}${money(i)}</dd>${fi ? `<dt>dont reçu en</dt><dd>${fi}</dd>` : ''}<dt>Dépenses</dt><dd style="color:var(--danger)">${o > 0 ? '−' : ''}${money(o)}</dd>${fo ? `<dt>dont payé en</dt><dd>${fo}</dd>` : ''}<dt><b>Solde</b></dt><dd><b>${i - o < 0 ? '−' : ''}${money(Math.abs(i - o))}</b></dd></dl>
        <a class="btn ghost sm" href="${B()}/finances?s=${id || 'central'}">Voir les mouvements</a></section>`;
    };
    const ti = total('total_in', rows), to = total('total_out', rows);
    return `${head}
      <div class="field"><label for="ps-y">Période</label><select id="ps-y" data-nav="parsection">${opt('', 'Depuis le début', Y)}${years.map(y => opt(y, 'Année ' + y, Y)).join('')}</select></div>
      <section class="card hero"><div class="eyebrow">Toutes les sections ensemble</div><div class="big num${fit(ti - to)}">${ti - to < 0 ? '−' : ''}${money(Math.abs(ti - to))}</div><div class="split num"><span>Recettes <b>${money(ti)}</b></span><span>Dépenses <b>${money(to)}</b></span></div></section>
      ${S.ctx.sections.map(x => card(x.id, x.name)).join('')}${rows.some(r => !r.section_id) ? card('', CENTRAL) : ''}
      <p class="note">L’association a une seule caisse. Cette page montre ce que chaque section y apporte et ce qui est dépensé pour elle. Un solde négatif veut dire que la caisse commune a payé plus que ce que la section a apporté. Une cotisation compte dans la section du membre au moment du paiement.</p>`;
  };

  /* Finances --------------------------------------------------------- */
  const PAGE = 30;
  V.finances = async (sub, q) => {
    const f = ['all', 'in', 'out', 'hors'].includes(q.get('f')) ? q.get('f') : 'all', p = Math.max(0, Math.floor(Number(q.get('p'))) || 0);
    let qy = sb.from('transactions').select('*').eq('association_id', S.ctx.assoc.id);
    if (f === 'in') qy = qy.eq('kind', 'in');
    if (f === 'out') qy = qy.eq('kind', 'out');
    if (f === 'hors') qy = qy.neq('category', 'Cotisations');
    const s = q.get('s') === 'central' || (S.ctx.sections || []).some(x => x.id === q.get('s')) ? q.get('s') : '', sq = s ? '&s=' + s : '';
    if (s) qy = s === 'central' ? qy.is('section_id', null) : qy.eq('section_id', s);
    const rows = must(await qy.order('occurred_on', { ascending: false }).order('id', { ascending: false }).range(p * PAGE, p * PAGE + PAGE));
    const more = rows.length > PAGE; if (more) rows.pop();
    const rset = await reversedSet(rows);
    const link = (np) => `${B()}/finances?f=${f}${sq}&p=${np}`;
    // Les paiements des autres membres ne sont pas dans la liste : on affiche leur total, pour que la caisse reste vérifiable.
    let memberTot = '';
    if (duesHidden() && f !== 'out' && f !== 'hors' && !p) {
      let my = sb.from('v_month_totals').select('month,category,of_members').eq('association_id', S.ctx.assoc.id).eq('kind', 'in');
      if (s) my = s === 'central' ? my.is('section_id', null) : my.eq('section_id', s);
      const mt = must(await my), sum = fn => mt.filter(fn).reduce((x, r) => x + Number(r.of_members), 0), isDue = r => r.category === 'Cotisations';
      const now = sum(r => isDue(r) && r.month === curYM()), all = sum(isDue), other = sum(r => !isDue(r));
      memberTot = `<section class="card stack"><h2>Paiements des membres</h2><dl class="kv num" style="margin:0"><dt>Cotisations de ${esc(pFR(curYM()))}</dt><dd>${money(now)}</dd><dt>Cotisations depuis le début</dt><dd>${money(all)}</dd>${other ? `<dt>Autres contributions (collectes)</dt><dd>${money(other)}</dd>` : ''}</dl><span class="muted" style="font-size:14px">Le détail par membre est réservé au bureau. Vos propres paiements sont dans la liste ci-dessous.</span><a class="link" href="${B()}/transparence">Voir tous les totaux ${I.chev}</a></section>`;
    }
    return `
      ${s ? `<div class="card between"><span style="min-width:0"><span class="muted" style="font-size:14px">Mouvements de la section</span><br><b>${esc(sectionName(s === 'central' ? '' : s))}</b></span><a class="link" style="white-space:nowrap" href="${B()}/finances">Tout voir</a></div>` : ''}
      <div class="row" style="flex-wrap:wrap">${can('collect') ? `<a class="btn primary sm" href="${B()}/operation?type=in">+ Recette</a>` : ''}${can('spend') ? `<a class="btn ghost sm" href="${B()}/operation?type=out">${S.ctx.assoc.expense_approval ? '+ Proposer une dépense' : '+ Dépense'}</a>` : ''}</div>
      ${S.ctx.assoc.expense_approval || S.ctx.expPending ? `<a class="card between" href="${B()}/depenses"><span><b>Dépenses à valider</b><br><span class="muted" style="font-size:14px">${S.ctx.expPending ? S.ctx.expPending + ' en attente d’approbation' : 'Aucune en attente · voir l’historique'}</span></span>${S.ctx.expPending ? `<span class="pill p-late num">${S.ctx.expPending}</span>` : `<span class="chev">${I.chev}</span>`}</a>` : ''}
      ${s ? '' : sectionLink()}
      <div class="chips" role="group" aria-label="Filtrer">${[['all', 'Tout'], ['hors', 'Hors cotisations'], ['in', 'Recettes'], ['out', 'Dépenses']].map(([k, l]) => `<a class="chip" style="text-decoration:none" href="${B()}/finances?f=${k}${sq}" aria-pressed="${f === k}">${l}</a>`).join('')}</div>
      ${memberTot}
      <div class="list">${rows.map(t => txItem(t, rset)).join('') || '<div class="empty">Aucune opération.</div>'}</div>
      ${p || more ? `<div class="pager">${p ? `<a class="btn ghost sm" href="${link(p - 1)}">← Plus récentes</a>` : '<span></span>'}${more ? `<a class="btn ghost sm" href="${link(p + 1)}">Plus anciennes →</a>` : ''}</div>` : ''}`;
  };

  V.operation = async (sub, q) => {
    const type = q.get('type') === 'out' ? 'out' : 'in';
    if (type === 'out' && !can('spend')) return `${subHead('Dépense', B() + '/finances')}<p class="note">Seul le trésorier enregistre les dépenses.</p>`;
    if (type === 'in' && !can('collect')) return `${subHead('Recette', B() + '/finances')}<p class="note">Seuls le trésorier et le président enregistrent les recettes.</p>`;
    const projects = must(await sb.from('projects').select('id,name,status').eq('association_id', S.ctx.assoc.id).neq('status', 'Terminé').order('created_at', { ascending: false }));
    const cats = type === 'out' ? CAT_OUT : CAT_IN;
    const pre = q.get('projet') || '';
    const approval = type === 'out' && S.ctx.assoc.expense_approval;
    const col = q.get('collecte') ? must(await sb.from('collections').select('*').eq('association_id', S.ctx.assoc.id).eq('id', q.get('collecte')).maybeSingle()) : null;
    const back = col ? B() + '/collecte/' + col.id : B() + '/finances';
    if (col) {
      const mem = activeMembers().slice().sort((x, y) => x.full_name.localeCompare(y.full_name, 'fr'));
      return `${subHead(type === 'out' ? 'Remise de la collecte' : 'Contribution', back)}
      <p class="note"><b>${esc(col.title)}</b>${col.beneficiary ? ' · ' + esc(col.beneficiary) : ''}${approval ? '<br>La remise sera envoyée au président ou au vice-président pour approbation.' : ''}</p>
      <form class="stack" data-form="op" data-type="${type}" novalidate>${refField()}<input type="hidden" name="collection_id" value="${esc(col.id)}">
        <input type="hidden" name="category" value="${type === 'out' ? 'Autres' : 'Contributions exceptionnelles'}">
        ${type === 'out' ? sectionField(true) : ''}
        ${type === 'in' ? `<div class="field"><label for="op-m">Contributeur</label><select id="op-m" name="member_id"><option value="">Une personne hors de l’association</option>${mem.map(m => opt(m.id, m.full_name)).join('')}</select></div>` : ''}
        ${fxFields('op')}
        <div class="field"><label for="op-a">Montant (${esc(CUR_LABEL[S.ctx.assoc.currency] || S.ctx.assoc.currency)})</label><input id="op-a" name="amount" type="number" inputmode="decimal" min="0" step="1" value="${type === 'in' && col.suggested ? esc(col.suggested) : ''}" required><p class="help num" id="op-conv" hidden></p></div>
        <div class="field"><label for="op-d">Description</label><input id="op-d" name="description" maxlength="300" value="${type === 'out' ? esc('Remise de la collecte à ' + (col.beneficiary || 'la famille')) : ''}" placeholder="${type === 'out' ? '' : 'Ex. contribution de la famille Bah (hors association)'}"><p class="help">${type === 'in' ? 'Laissez vide pour un membre : « Contribution de … » sera écrit pour vous.' : 'Qui a reçu l’argent, et comment.'}</p></div>
        ${type === 'in' ? `<div class="field"><label for="op-mode">Mode de paiement</label><select id="op-mode" name="payment_method">${MODES.map(x => opt(x, x)).join('')}</select></div>` : ''}
        <div class="field"><label for="op-date">Date</label><input id="op-date" name="occurred_on" type="date" value="${todayISO()}" max="${todayISO()}"></div>
        ${type === 'out' ? '<div class="field"><label for="op-f">Justificatif (photo de la remise, facultatif)</label><input id="op-f" name="proof" type="file" accept="image/*,application/pdf"></div>' : ''}
        <div class="field"><label for="op-c">Commentaire (facultatif)</label><input id="op-c" name="comment"></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit">${type === 'out' ? (approval ? 'Envoyer pour approbation' : 'Enregistrer la remise') : 'Enregistrer la contribution'}</button></form>`;
    }
    return `${subHead(approval ? 'Proposer une dépense' : type === 'out' ? 'Nouvelle dépense' : 'Nouvelle recette', B() + '/finances')}
      ${approval ? '<p class="note">Double validation : la dépense n’entrera dans la caisse qu’après l’approbation du président ou du vice-président. Joignez le reçu pour l’aider à décider.</p>' : ''}
      ${type === 'in' ? `<p class="note">Pour une cotisation mensuelle, utilisez plutôt <a class="link" href="${B()}/encaisser">Enregistrer un paiement</a> : le membre sera marqué à jour.</p>` : ''}
      <form class="stack" data-form="op" data-type="${type}" novalidate>${refField()}
        <div class="field"><label for="op-cat">Catégorie</label><select id="op-cat" name="category">${cats.map(c => opt(c, c, pre && type === 'in' ? 'Dons' : pre ? 'Projet' : '')).join('')}</select></div>
        ${fxFields('op')}
        <div class="field"><label for="op-a">Montant (${esc(CUR_LABEL[S.ctx.assoc.currency] || S.ctx.assoc.currency)})</label><input id="op-a" name="amount" type="number" inputmode="decimal" min="0" step="1" required><p class="help num" id="op-conv" hidden></p></div>
        ${sectionField(type === 'out')}
        <div class="field"><label for="op-p">Projet lié (facultatif)</label><select id="op-p" name="project_id"><option value="">Aucun, fonds général</option>${projects.map(p => opt(p.id, p.name, pre)).join('')}</select></div>
        <div class="field"><label for="op-d">Description</label><input id="op-d" name="description" maxlength="300" placeholder="${type === 'out' ? 'Ex. achat de 20 sacs de ciment' : 'Ex. don de la famille Bah'}" required></div>
        ${type === 'in' ? `<div class="field"><label for="op-mode">Mode de paiement</label><select id="op-mode" name="payment_method">${MODES.map(x => opt(x, x)).join('')}</select></div>` : ''}
        <div class="field"><label for="op-date">Date</label><input id="op-date" name="occurred_on" type="date" value="${todayISO()}" max="${todayISO()}"></div>
        <div class="field"><label for="op-f">Justificatif (photo ou PDF, facultatif)</label><input id="op-f" name="proof" type="file" accept="image/*,application/pdf"><p class="help">La photo est réduite avant l’envoi pour économiser vos données.</p></div>
        <div class="field"><label for="op-c">Commentaire (facultatif)</label><input id="op-c" name="comment"></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit">${approval ? 'Envoyer pour approbation' : 'Enregistrer'}</button></form>`;
  };

  AFTER.operation = () => wireFx('op', 'op-a');
  V.op = async (sub, q) => {
    const id = Number(sub[1]);
    const t = must(await sb.from('transactions').select('*').eq('association_id', S.ctx.assoc.id).eq('id', id).maybeSingle());
    if (!t) return `${subHead('Opération introuvable', B() + '/finances')}${duesHidden() ? '<p class="note">Cette opération n’existe pas, ou elle concerne un autre membre : son détail est alors réservé au bureau.</p>' : ''}`;
    const [rev, orig, proj] = await Promise.all([
      sb.from('transactions').select('*').eq('reversal_of', t.id).maybeSingle().then(must),
      t.reversal_of ? sb.from('transactions').select('*').eq('id', t.reversal_of).maybeSingle().then(must) : null,
      t.project_id ? sb.from('projects').select('id,name').eq('id', t.project_id).maybeSingle().then(must) : null
    ]);
    const author = S.ctx.members.find(m => m.user_id && m.user_id === t.created_by);
    const m = t.member_id ? S.ctx.byId.get(t.member_id) : null;
    const isReceipt = q.get('recu') === '1' && m;
    const receipt = receiptText(t, m, author);
    return `${subHead(isReceipt ? 'Paiement enregistré' : 'Opération ' + txRef(t.id), m ? B() + '/m/' + m.id : B() + '/finances')}
      ${isReceipt ? `<div class="receipt stack num"><div class="between"><b>Reçu ${txRef(t.id)}</b><span class="pill p-ok">Payé</span></div><dl class="kv" style="margin:0"><dt>Membre</dt><dd>${esc(m.full_name)}</dd><dt>Objet</dt><dd>${esc(t.description)}</dd><dt>Montant</dt><dd>${money(t.amount)}${t.orig_currency ? ` (${origTag(t)})` : ''}</dd><dt>Mode</dt><dd>${esc(t.payment_method || '—')}</dd><dt>Date</dt><dd>${whenTx(t)}</dd></dl>
        ${t.period && paidFor(m.id, t.period) < feeOf(m, t.period) ? `<span class="pill p-late">Reste ${money(feeOf(m, t.period) - paidFor(m.id, t.period))} pour ${pFR(t.period)}</span>` : ''}</div>
        <a class="btn wa block" target="_blank" rel="noopener" href="${waTo(m.phone, receipt)}">${I.wa} Envoyer le reçu sur WhatsApp</a>
        <a class="btn ghost block" href="${B()}/recu/${t.id}">Reçu en PDF</a>
        <a class="btn ghost block" href="${B()}/encaisser">Enregistrer un autre paiement</a>` : `
      <section class="card stack num"><div class="between"><span class="pill ${t.kind === 'in' ? 'p-ok' : 'p-red'}">${t.kind === 'in' ? 'Recette' : 'Dépense'} · ${esc(t.category)}</span><span class="amt ${effect(t) >= 0 ? 'in' : 'out'}" style="font-size:18px">${effect(t) >= 0 ? '+' : '−'}${money(Math.abs(t.amount))}</span></div>
        <dl class="kv" style="margin:0"><dt>Objet</dt><dd>${esc(t.description)}</dd>${t.orig_currency ? `<dt>Montant reçu</dt><dd>${origTag(t)}</dd><dt>Taux</dt><dd>1 ${esc(CUR_LABEL[t.orig_currency] || t.orig_currency)} = ${rateFmt(t.fx_rate)} ${esc(CUR_LABEL[S.ctx.assoc.currency] || S.ctx.assoc.currency)}</dd>` : ''}${m ? `<dt>Membre</dt><dd>${esc(m.full_name)}</dd>` : ''}${t.period ? `<dt>Mois</dt><dd>${pFR(t.period)}</dd>` : ''}${hasSections() ? `<dt>Section</dt><dd>${esc(sectionName(t.section_id))}</dd>` : ''}${proj ? `<dt>Projet</dt><dd>${esc(proj.name)}</dd>` : ''}<dt>Date</dt><dd>${dFR(t.occurred_on)}</dd>${t.payment_method ? `<dt>Mode</dt><dd>${esc(t.payment_method)}</dd>` : ''}<dt>${t.approved_label ? 'Proposé par' : 'Saisi par'}</dt><dd>${esc(author ? author.full_name : t.requested_label || '—')}</dd>${t.approved_label ? `<dt>Approuvé par</dt><dd>${esc(t.approved_label)}</dd>` : ''}<dt>Saisi le</dt><dd>${dFR(t.created_at)} à ${hm(t.created_at)}</dd>${t.comment ? `<dt>${t.reversal_of ? 'Motif' : 'Commentaire'}</dt><dd>${esc(t.comment)}</dd>` : ''}</dl>
        ${t.proof_path ? `<button class="btn ghost sm" data-act="proof" data-path="${esc(t.proof_path)}">Voir le justificatif</button><div id="proof-box"></div>` : '<span class="muted" style="font-size:14px">Aucun justificatif</span>'}</section>
      ${rev ? `<p class="note">Opération annulée le ${dFR(rev.occurred_on)} par la contre-écriture <a class="link" href="${B()}/op/${rev.id}">${txRef(rev.id)}</a>. Motif : ${esc(rev.comment)}</p>` : ''}
      ${orig ? `<p class="note">Cette ligne annule <a class="link" href="${B()}/op/${orig.id}">${txRef(orig.id)}</a>. Les deux restent visibles dans l’historique.</p>` : ''}
      ${m && !t.reversal_of ? `<a class="btn wa block" target="_blank" rel="noopener" href="${waTo(m.phone, receipt)}">${I.wa} Envoyer le reçu</a>` : ''}
      ${t.kind === 'in' && !t.reversal_of && !rev ? `<a class="btn ghost block" href="${B()}/recu/${t.id}">Reçu en PDF</a>` : ''}
      ${can('reverse') && !rev && !t.reversal_of ? `<form class="card stack" data-form="reverse" data-id="${t.id}" novalidate><h2>Corriger une erreur</h2><p class="muted" style="margin:0;font-size:14px">L’opération ne sera pas effacée. Une contre-écriture du même montant sera ajoutée, visible par ${S.ctx.assoc.dues_private && t.member_id ? 'le bureau et le membre concerné' : 'tous les membres'}.</p><div class="field"><label for="rv-r">Motif de l’annulation</label><input id="rv-r" name="reason" placeholder="Ex. montant saisi deux fois"></div><p class="err" hidden></p><button class="btn danger block" type="submit">Annuler par contre-écriture</button></form>` : ''}`}`;
  };
  // Montant en toutes lettres (règles de 1990 : traits d'union partout).
  function enLettres(n) {
    n = Math.floor(Math.abs(Number(n) || 0));
    if (n === 0) return 'zéro';
    const U = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
    const D = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];
    const below100 = x => {
      if (x < 20) return U[x];
      const d = Math.floor(x / 10), u = x % 10;
      if (d === 7 || d === 9) return D[d] + (d === 7 && u === 1 ? '-et-' : '-') + U[10 + u];
      if (d === 8) return u ? D[8] + '-' + U[u] : 'quatre-vingts';
      return D[d] + (u === 1 ? '-et-un' : u ? '-' + U[u] : '');
    };
    const below1000 = (x, last) => {
      const c = Math.floor(x / 100), r = x % 100;
      let out = c ? (c > 1 ? U[c] + '-cent' + (r === 0 && last ? 's' : '') : 'cent') : '';
      if (r) out += (out ? '-' : '') + below100(r);
      if (!last && out.endsWith('quatre-vingts')) out = out.slice(0, -1);
      return out;
    };
    const parts = [];
    [[1e9, 'milliard'], [1e6, 'million'], [1e3, 'mille']].forEach(([v, w]) => {
      const k = Math.floor(n / v); n %= v;
      if (!k) return;
      if (w === 'mille') parts.push(k === 1 ? 'mille' : below1000(k, false) + '-mille');
      else parts.push(below1000(k, true) + '-' + w + (k > 1 ? 's' : ''));
    });
    if (n) parts.push(below1000(n, true));
    return parts.join('-');
  }
  const CUR_WORDS = { XOF: 'francs CFA', XAF: 'francs CFA', GNF: 'francs guinéens', EUR: 'euros', USD: 'dollars', CAD: 'dollars canadiens', GBP: 'livres sterling', GMD: 'dalasis', AOA: 'kwanzas' };

  V.recu = async (sub) => {
    const a = S.ctx.assoc, id = Number(sub[1]);
    const t = must(await sb.from('transactions').select('*').eq('association_id', a.id).eq('id', id).maybeSingle());
    if (!t || t.kind !== 'in' || t.reversal_of) return subHead('Reçu introuvable', B() + '/finances');
    const rev = must(await sb.from('transactions').select('id').eq('reversal_of', t.id).maybeSingle());
    const m = t.member_id ? S.ctx.byId.get(t.member_id) : null;
    const author = S.ctx.members.find(x => x.user_id && x.user_id === t.created_by);
    const words = enLettres(t.amount);
    return `<div class="no-print">${subHead('Reçu ' + txRef(t.id), B() + '/op/' + t.id)}</div>
      ${rev ? '<p class="note">Ce paiement a été annulé par contre-écriture : le reçu n’est plus valable.</p>' : ''}
      <article class="receipt-doc ${rev ? 'void' : ''}">
        <header><div class="rd-logo">${esc(initials(a.name).slice(0, 1))}</div><div><b>${esc(a.name)}</b><small>${esc([a.village, a.region, a.origin_country].filter(Boolean).join(' · '))}${a.residence_city ? ' — ' + esc(a.residence_city) : ''}</small></div></header>
        <div class="rd-title"><span>Reçu de paiement</span><b class="num">N° ${txRef(t.id)}</b></div>
        <dl class="kv num"><dt>Reçu de</dt><dd>${esc(m ? m.full_name : t.description)}</dd><dt>Objet</dt><dd>${esc(t.category === 'Cotisations' && t.period ? 'Cotisation de ' + pFR(t.period) : t.description)}</dd>${t.payment_method ? `<dt>Mode</dt><dd>${esc(t.payment_method)}</dd>` : ''}<dt>Date</dt><dd>${dFR(t.occurred_on)}</dd>${t.orig_currency ? `<dt>Montant versé</dt><dd>${origTag(t)} (1 ${esc(CUR_LABEL[t.orig_currency] || t.orig_currency)} = ${rateFmt(t.fx_rate)} ${esc(CUR_LABEL[a.currency] || a.currency)})</dd>` : ''}</dl>
        <div class="rd-amount num">${money(t.amount)}</div>
        <p class="rd-words">Arrêté le présent reçu à la somme de <b>${esc(words)} ${esc(CUR_WORDS[a.currency] || a.currency)}</b>.</p>
        <footer><div><small>Enregistré par</small><b>${esc(author ? author.full_name : '—')}</b><small>${esc(author ? ROLES[author.role] || '' : '')} · le ${dFR(t.created_at)} à ${hm(t.created_at)}</small></div><div class="rd-stamp">${rev ? 'Annulé' : 'Payé'}</div></footer>
        <p class="rd-check">Reçu vérifiable ${S.ctx.assoc.dues_private && t.member_id ? 'par le bureau et par ce membre' : 'par tous les membres'} dans VillageLink, opération ${txRef(t.id)}. Aucune opération ne peut être modifiée ni effacée.</p>
      </article>
      <div class="row no-print" style="flex-wrap:wrap">${rev ? '' : '<button class="btn primary sm" data-act="print">Télécharger en PDF</button>'}${m && !rev ? `<a class="btn wa sm" target="_blank" rel="noopener" href="${waTo(m.phone, receiptText(t, m, author))}">${I.wa} Envoyer sur WhatsApp</a>` : ''}</div>
      <p class="help no-print">Sur le téléphone : « Télécharger en PDF », puis choisissez « Enregistrer au format PDF » comme imprimante.</p>`;
  };

  function receiptText(t, m, author) {
    const a = S.ctx.assoc;
    return `Reçu ${txRef(t.id)}\n${a.name}\n\n${m ? 'Membre : ' + m.full_name + '\n' : ''}${t.description}\nMontant : ${money(t.amount)}${t.orig_currency ? ' (' + origTag(t) + ')' : ''}\nMode : ${t.payment_method || '—'}\nDate : ${whenTx(t)}\nEnregistré par : ${author ? author.full_name : S.ctx.me.full_name}\n\nMerci pour votre contribution au développement de ${a.village || 'notre village'}.`;
  }

  /* Messages vocaux ------------------------------------------------- */
  const VOICE = {}; // clé du formulaire → { blob, secs, mime } ou { rec, stream, t0 }
  const fmtSecs = n => `${Math.floor(n / 60)}:${String(Math.round(n) % 60).padStart(2, '0')}`;
  const voiceBox = key => `<div class="voice" data-voice="${key}"><button type="button" class="btn ghost sm" data-act="rec" data-key="${key}">${I.mic} Message vocal</button><span class="voice-state"></span></div>`;
  const voicePlay = (path, secs) => path ? `<div class="voice-play"><button type="button" class="btn ghost sm" data-act="play" data-path="${esc(path)}">▶ Écouter${secs ? ' · ' + fmtSecs(secs) : ''}</button></div>` : '';
  function voiceMime() {
    const c = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
    return c.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  }
  function voiceDraw(key) {
    const box = document.querySelector(`[data-voice="${key}"]`); if (!box) return;
    const v = VOICE[key], btn = box.querySelector('[data-act=rec]'), st = box.querySelector('.voice-state');
    if (v && v.rec) { btn.innerHTML = '■ Arrêter'; btn.classList.add('danger'); st.innerHTML = `<span class="rec-dot"></span> ${fmtSecs((Date.now() - v.t0) / 1000)}`; return; }
    btn.classList.remove('danger'); btn.innerHTML = `${I.mic} ${v && v.blob ? 'Recommencer' : 'Message vocal'}`;
    st.innerHTML = v && v.blob ? `<audio controls preload="metadata" src="${v.url}"></audio><button type="button" class="link" data-act="recdel" data-key="${key}">Supprimer</button>` : '';
  }
  async function voiceToggle(key) {
    const v = VOICE[key];
    if (v && v.rec) { v.rec.stop(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) fail('Votre navigateur ne permet pas d’enregistrer un message vocal. Essayez avec Chrome.');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { fail('Autorisez le micro pour VillageLink dans les réglages du navigateur, puis réessayez.'); }
    const mime = voiceMime(), chunks = [];
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
    const cur = { rec, stream, t0: Date.now() };
    VOICE[key] = cur;
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      clearInterval(cur.tick); clearTimeout(cur.cap); stream.getTracks().forEach(t => t.stop());
      const type = (rec.mimeType || mime || 'audio/webm').split(';')[0];
      const blob = new Blob(chunks, { type }), secs = Math.max(1, Math.round((Date.now() - cur.t0) / 1000));
      VOICE[key] = blob.size ? { blob, secs, mime: type, url: URL.createObjectURL(blob) } : null;
      voiceDraw(key);
    };
    rec.start(1000);
    cur.tick = setInterval(() => voiceDraw(key), 500);
    cur.cap = setTimeout(() => { if (rec.state === 'recording') rec.stop(); }, 180000);
    voiceDraw(key);
  }
  // Envoie le vocal du formulaire (s'il y en a un) et renvoie { audio_path, audio_seconds }.
  async function voiceUpload(key) {
    const v = VOICE[key];
    if (v && v.rec) fail('Arrêtez d’abord l’enregistrement.');
    if (!v || !v.blob) return {};
    if (v.blob.size > 3 * 1024 * 1024) fail('Le message vocal est trop long (3 Mo maximum).');
    const ext = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/aac': 'aac' }[v.mime] || 'webm';
    const path = `${S.ctx.assoc.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    must(await sb.storage.from('voice').upload(path, v.blob, { contentType: v.mime, upsert: false }));
    return { audio_path: path, audio_seconds: Math.min(v.secs, 600) };
  }
  const voiceDone = key => { const v = VOICE[key]; if (v && v.url) URL.revokeObjectURL(v.url); delete VOICE[key]; };

  /* Sections ------------------------------------------------------- */
  V.sections = async (sub) => {
    const secs = S.ctx.sections || [], mg = can('sections');
    if (sub[1] === 'nouvelle' || (sub[1] && sub[2] === 'modifier')) {
      if (!mg) return `${subHead('Section', B() + '/sections')}<p class="note">Réservé au président, au vice-président et au secrétaire général.</p>`;
      const x = sub[1] === 'nouvelle' ? null : secs.find(y => y.id === sub[1]);
      if (sub[1] !== 'nouvelle' && !x) return subHead('Section introuvable', B() + '/sections');
      const inSec = x ? activeMembers().filter(m => m.section_id === x.id) : [];
      return `${subHead(x ? 'Modifier la section' : 'Nouvelle section', B() + '/sections')}
        <form class="stack" data-form="section" data-id="${x ? x.id : ''}" novalidate>
          <div class="field"><label for="sc-n">Nom</label><input id="sc-n" name="name" maxlength="80" value="${esc(x && x.name)}" placeholder="Ex. Section de Dakar" required></div>
          <div class="row2"><div class="field"><label for="sc-c">Ville</label><input id="sc-c" name="city" value="${esc(x && x.city)}"></div><div class="field"><label for="sc-p">Pays</label><input id="sc-p" name="country" value="${esc(x && x.country)}"></div></div>
          ${x ? `<div class="field"><label for="sc-t">Trésorier de la section</label><select id="sc-t" name="treasurer_member_id"><option value="">Aucun</option>${inSec.map(m => opt(m.id, m.full_name, x.treasurer_member_id)).join('')}</select><p class="help">Il encaisse les cotisations des membres de cette section, et rien d’autre. Rangez d’abord les membres dans la section (fiche du membre).</p></div>` : '<p class="help">Après la création, rangez les membres dans la section depuis leur fiche, puis choisissez le trésorier de la section.</p>'}
          <p class="err" hidden></p><button class="btn primary block" type="submit">${x ? 'Enregistrer' : 'Créer la section'}</button>
          ${x ? `<button class="btn danger block" type="button" data-act="delsection" data-id="${x.id}">Supprimer la section</button><p class="help">Les membres restent dans l’association, sans section. Une section qui a des opérations dans la caisse ne peut plus être supprimée : renommez-la.</p>` : ''}</form>`;
    }
    const act = activeMembers(), fee = hasFees() ? 1 : 0, cur = curYM();
    return `
      ${mg ? (fullPlan() ? `<a class="btn primary block" href="${B()}/sections/nouvelle">${I.plus} Nouvelle section</a>` : upsell('Les sections : Dakar, Conakry, France… chacune avec son trésorier')) : ''}
      <p class="note">Une section regroupe les membres d’une même ville ou d’un même pays. Son trésorier encaisse les cotisations de sa section ; le bureau central voit toutes les sections.</p>
      ${secs.map(x => { const ms = act.filter(m => m.section_id === x.id), tr = x.treasurer_member_id ? S.ctx.byId.get(x.treasurer_member_id) : null, paid = fee ? ms.filter(m => feeOf(m, cur) > 0 && paidFor(m.id, cur) >= feeOf(m, cur)).length : 0;
        const g = duesHidden() ? S.ctx.prog.secs.get(x.id) : { due: ms.length, paid }, lateN = !duesHidden() || mySections().includes(x.id) ? ms.filter(m => dues(m).isLate).length : null;
        return `<section class="card stack"><div class="between"><h2>${esc(x.name)}</h2>${mg ? `<a class="link" href="${B()}/sections/${x.id}/modifier">Modifier</a>` : ''}</div>
          <span class="muted" style="font-size:14px">${esc([x.city, x.country].filter(Boolean).join(', ') || '—')}</span>
          <dl class="kv num" style="margin:0"><dt>Membres</dt><dd>${ms.length}</dd>${fee && g ? `<dt>À jour ce mois</dt><dd>${g.paid}/${g.due}</dd>` : ''}${fee && lateN !== null ? `<dt>En retard</dt><dd>${lateN}</dd>` : ''}<dt>Trésorier</dt><dd>${tr ? esc(tr.full_name) : '<span class="muted">Aucun</span>'}</dd></dl>
          <div class="row" style="flex-wrap:wrap"><a class="btn ghost sm" href="${B()}/membres?f=s:${x.id}">Voir les membres</a><a class="btn ghost sm" href="${B()}/finances?s=${x.id}">Voir les mouvements</a></div></section>`; }).join('') || '<div class="empty">Aucune section. Une seule association suffit souvent ; créez des sections si vos membres vivent dans plusieurs villes ou pays.</div>'}
      ${secs.length ? `<p class="muted" style="font-size:14px">${act.filter(m => !m.section_id).length} membre(s) sans section.</p>${sectionLink()}` : ''}`;
  };

  /* Collectes de solidarité ----------------------------------------- */
  async function colTotals(ids) {
    if (!ids.length) return new Map();
    const r = must(await sb.from('v_collection_totals').select('*').in('collection_id', ids));
    return new Map(r.map(x => [x.collection_id, x]));
  }
  const colCard = (c, t, compact) => {
    const got = Number((t || {}).collected || 0), n = Number((t || {}).contributions || 0), pc = c.goal ? pct(got, c.goal) : 0;
    return `<a class="card stack col-card ${c.status === 'Ouverte' ? 'open' : ''}" href="${B()}/collecte/${c.id}"><div class="between"><span class="eyebrow">${I.heart} ${esc(c.kind)}</span><span class="pill ${c.status === 'Ouverte' ? 'p-late' : 'p-blue'}">${c.status === 'Ouverte' ? 'En cours' : 'Close'}</span></div>
      <h2>${esc(c.title)}</h2>${c.beneficiary && !compact ? `<span class="muted" style="font-size:14px">Pour ${esc(c.beneficiary)}</span>` : ''}
      <div class="between num"><b style="font-family:var(--f-display);font-size:20px">${money(got)}</b><span class="muted" style="font-size:14px">${n} contribution${n > 1 ? 's' : ''}${c.goal ? ' · objectif ' + money(c.goal) : ''}</span></div>
      ${c.goal ? `<div class="bar"><i style="width:${pc}%"></i></div>` : ''}</a>`;
  };
  V.collectes = async (sub) => {
    if (sub[1] === 'nouvelle') return collectionForm(null);
    const rows = must(await sb.from('collections').select('*').eq('association_id', S.ctx.assoc.id).order('created_at', { ascending: false }).limit(60));
    const tot = await colTotals(rows.map(c => c.id));
    const open = rows.filter(c => c.status === 'Ouverte'), closed = rows.filter(c => c.status !== 'Ouverte');
    return `
      ${can('collections') ? `<a class="btn primary block" href="${B()}/collectes/nouvelle">${I.plus} Lancer une collecte</a>` : ''}
      <p class="note">Un décès, une maladie, un mariage : l’association se mobilise. Chaque contribution est enregistrée par le trésorier${S.ctx.assoc.dues_private ? '. Le total est visible par tous' : ' et visible par tous'}, jusqu’à la remise à la famille.</p>
      ${open.map(c => colCard(c, tot.get(c.id))).join('')}
      ${closed.length ? `<h2>Collectes closes</h2>${closed.map(c => colCard(c, tot.get(c.id), true)).join('')}` : ''}
      ${rows.length ? '' : '<div class="empty">Aucune collecte pour le moment.</div>'}`;
  };
  function collectionForm(c) {
    if (!can('collections')) return `${subHead('Collecte', B() + '/collectes')}<p class="note">Réservé au bureau.</p>`;
    const cur = esc(CUR_LABEL[S.ctx.assoc.currency] || S.ctx.assoc.currency);
    return `${subHead(c ? 'Modifier la collecte' : 'Lancer une collecte', c ? B() + '/collecte/' + c.id : B() + '/collectes')}
      <form class="stack" data-form="collection" data-id="${c ? c.id : ''}" novalidate>
        <div class="field"><label for="cl-k">Occasion</label><select id="cl-k" name="kind">${COL_KINDS.map(k => opt(k, k, c ? c.kind : 'Décès')).join('')}</select></div>
        <div class="field"><label for="cl-t">Titre</label><input id="cl-t" name="title" maxlength="160" value="${esc(c && c.title)}" placeholder="Ex. Soutien à la famille de Thierno Bah" required></div>
        <div class="field"><label for="cl-b">Pour qui</label><input id="cl-b" name="beneficiary" maxlength="160" value="${esc(c && c.beneficiary)}" placeholder="Ex. la famille de Thierno Bah, à Kansaghel"></div>
        <div class="row2"><div class="field"><label for="cl-s">Participation conseillée (${cur})</label><input id="cl-s" name="suggested" type="number" inputmode="numeric" min="1" step="1" value="${esc(c && c.suggested)}" placeholder="Libre"></div>
        <div class="field"><label for="cl-g">Objectif (${cur})</label><input id="cl-g" name="goal" type="number" inputmode="numeric" min="1" step="1" value="${esc(c && c.goal)}" placeholder="Aucun"></div></div>
        <div class="field"><label for="cl-e">Date limite (facultatif)</label><input id="cl-e" name="ends_on" type="date" value="${esc(c && c.ends_on)}"></div>
        <div class="field"><label for="cl-d">Message aux membres</label><textarea id="cl-d" name="description" rows="4" maxlength="2000" placeholder="Ex. Nous avons appris avec tristesse le décès de… Que chacun participe selon ses moyens.">${esc(c && c.description)}</textarea></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit">${c ? 'Enregistrer' : 'Lancer la collecte'}</button></form>`;
  }
  V.collecte = async (sub) => {
    const c = must(await sb.from('collections').select('*').eq('association_id', S.ctx.assoc.id).eq('id', sub[1]).maybeSingle());
    if (!c) return subHead('Collecte introuvable', B() + '/collectes');
    if (sub[2] === 'modifier') return collectionForm(c);
    const ops = must(await sb.from('transactions').select('*').eq('association_id', S.ctx.assoc.id).eq('collection_id', c.id).order('id', { ascending: false }).limit(300));
    const rset = await reversedSet(ops);
    const t = (await colTotals([c.id])).get(c.id) || { collected: 0, given: 0, contributions: 0 };
    const got = Number(t.collected), given = Number(t.given), open = c.status === 'Ouverte';
    const tres = activeMembers().find(m => m.role === 'tresorier' && m.phone);
    const share = `🤲 ${c.title}\n${c.beneficiary ? 'Pour ' + c.beneficiary + '\n' : ''}${c.description ? '\n' + c.description + '\n' : ''}\nDéjà collecté : ${money(got)} (${t.contributions} contributions)${c.goal ? ' sur ' + money(c.goal) : ''}${c.suggested ? '\nParticipation conseillée : ' + money(c.suggested) : ''}${tres ? '\nVersez auprès du trésorier : ' + tres.full_name + ' (' + tres.phone + ')' : ''}\n\n${S.ctx.assoc.dues_private ? 'Le total de la collecte' : 'Chaque contribution'} est visible par tous dans VillageLink.`;
    const mine = S.ctx.me && ops.some(o => o.member_id === S.ctx.me.id && o.kind === 'in' && !o.reversal_of && !rset.has(o.id));
    return `${subHead('Collecte', B() + '/collectes')}
      <section class="card hero col-hero"><div class="eyebrow">${I.heart} ${esc(c.kind)}${open ? '' : ' · close'}</div><h2 style="color:inherit">${esc(c.title)}</h2>${c.beneficiary ? `<span style="opacity:.85">Pour ${esc(c.beneficiary)}</span>` : ''}
        <div class="big num${fit(got)}">${num(got)} <span class="cur">${esc(CUR_LABEL[S.ctx.assoc.currency] || '')}</span></div>
        ${c.goal ? `<div class="bar"><i style="width:${pct(got, c.goal)}%"></i></div>` : ''}
        <div class="boxes num"><div><small>Contributions</small><b>${t.contributions}</b></div><div><small>Remis</small><b>${money(given)}</b></div></div></section>
      ${c.description ? `<p class="card" style="white-space:pre-line;margin:0">${esc(c.description)}</p>` : ''}
      <dl class="kv num card" style="margin:0">${c.suggested ? `<dt>Participation conseillée</dt><dd>${money(c.suggested)}</dd>` : ''}${c.goal ? `<dt>Objectif</dt><dd>${money(c.goal)}</dd>` : ''}${c.ends_on ? `<dt>Jusqu’au</dt><dd>${dFR(c.ends_on)}</dd>` : ''}<dt>Lancée par</dt><dd>${esc(c.created_label)}</dd><dt>Le</dt><dd>${dFR(c.created_at)}</dd>${c.closed_at ? `<dt>Close le</dt><dd>${dFR(c.closed_at)}</dd>` : ''}</dl>
      <div class="stack" style="gap:10px">
        ${open && can('collect') ? `<a class="btn primary block" href="${B()}/operation?type=in&collecte=${c.id}">${I.plus} Enregistrer une contribution</a>` : ''}
        ${open && !can('collect') && tres ? `<a class="btn primary block" target="_blank" rel="noopener" href="${waTo(tres.phone, 'Salam ' + tres.full_name + ', je participe à la collecte « ' + c.title + ' ». Comment vous envoyer ma contribution ?')}">${I.wa} ${mine ? 'Participer encore' : 'Je participe'}</a>` : ''}
        <a class="btn wa block" target="_blank" rel="noopener" href="${waShare(share)}">${I.wa} Partager l’appel sur WhatsApp</a>
        ${can('spend') && got - given > 0 ? `<a class="btn ghost block" href="${B()}/operation?type=out&collecte=${c.id}">Remettre l’argent à la famille</a>` : ''}
        ${can('collections') ? `<div class="row" style="flex-wrap:wrap"><a class="btn ghost sm" href="${B()}/collecte/${c.id}/modifier">Modifier</a>${open ? `<button class="btn danger sm" data-act="colstatus" data-id="${c.id}" data-status="Close">Clore la collecte</button>` : `<button class="btn ghost sm" data-act="colstatus" data-id="${c.id}" data-status="Ouverte">Rouvrir</button>`}</div>` : ''}
      </div>
      <h2>Contributions et remises</h2>
      ${duesHidden() ? '<p class="note">Les contributions des autres membres sont réservées au bureau. Le total affiché plus haut les compte toutes.</p>' : ''}
      <div class="list">${ops.map(o => txItem(o, rset)).join('') || '<div class="empty">Aucune contribution pour le moment.</div>'}</div>`;
  };

  /* Double validation des dépenses ----------------------------------- */
  const EXP_PILL = { 'En attente': 'p-late', 'Approuvée': 'p-ok', 'Refusée': 'p-red', 'Annulée': 'p-blue' };
  V.depenses = async (sub, q) => {
    const f = q.get('f') === 'tout' ? 'tout' : 'attente';
    let qy = sb.from('expense_requests').select('*').eq('association_id', S.ctx.assoc.id);
    if (f === 'attente') qy = qy.eq('status', 'En attente');
    const rows = must(await qy.order('id', { ascending: false }).limit(60));
    return `${subHead('Dépenses à valider', B() + '/finances')}
      <p class="note">${S.ctx.assoc.expense_approval ? 'Double validation active : le trésorier propose, le président ou le vice-président approuve. Une dépense n’entre dans la caisse qu’après approbation.' : 'La double validation est désactivée : le trésorier enregistre les dépenses directement.'}</p>
      <div class="chips" role="group" aria-label="Filtrer"><a class="chip" style="text-decoration:none" href="${B()}/depenses" aria-pressed="${f === 'attente'}">En attente (${S.ctx.expPending})</a><a class="chip" style="text-decoration:none" href="${B()}/depenses?f=tout" aria-pressed="${f === 'tout'}">Historique</a></div>
      <div class="list">${rows.map(r => `<a class="item" href="${B()}/depense/${r.id}"><div class="body"><div class="t">${esc(r.description)}</div><div class="s wrap">${dFR(r.created_at)} · ${esc(r.category)} · <span class="pill ${EXP_PILL[r.status]}">${esc(r.status)}</span></div></div><span class="amt num out">−${money(r.amount)}</span></a>`).join('') || `<div class="empty">${f === 'attente' ? 'Aucune dépense en attente.' : 'Aucune proposition de dépense.'}</div>`}</div>`;
  };
  V.depense = async (sub) => {
    const r = must(await sb.from('expense_requests').select('*').eq('association_id', S.ctx.assoc.id).eq('id', Number(sub[1])).maybeSingle());
    if (!r) return subHead('Dépense introuvable', B() + '/depenses');
    const proj = r.project_id ? must(await sb.from('projects').select('id,name').eq('id', r.project_id).maybeSingle()) : null;
    const pending = r.status === 'En attente', mine = r.requested_by === S.user.id, solde = S.ctx.bal.in - S.ctx.bal.out;
    return `${subHead('Proposition de dépense', B() + '/depenses')}
      <section class="card stack num"><div class="between"><span class="pill ${EXP_PILL[r.status]}">${esc(r.status)}</span><span class="amt out" style="font-size:18px">−${money(r.amount)}</span></div>
        <dl class="kv" style="margin:0"><dt>Objet</dt><dd>${esc(r.description)}</dd>${r.orig_currency ? `<dt>Montant payé</dt><dd>${origTag(r)} (1 ${esc(CUR_LABEL[r.orig_currency] || r.orig_currency)} = ${rateFmt(r.fx_rate)})</dd>` : ''}<dt>Catégorie</dt><dd>${esc(r.category)}</dd>${hasSections() ? `<dt>Section</dt><dd>${esc(sectionName(r.section_id))}</dd>` : ''}${proj ? `<dt>Projet</dt><dd>${esc(proj.name)}</dd>` : ''}<dt>Date</dt><dd>${dFR(r.occurred_on)}</dd><dt>Proposé par</dt><dd>${esc(r.requested_label)}</dd><dt>Le</dt><dd>${dFR(r.created_at)} à ${hm(r.created_at)}</dd>${r.comment ? `<dt>Commentaire</dt><dd>${esc(r.comment)}</dd>` : ''}${r.decided_at ? `<dt>${r.status === 'Annulée' ? 'Retiré par' : r.status === 'Approuvée' ? 'Approuvé par' : 'Refusé par'}</dt><dd>${esc(r.decided_label)}, le ${dFR(r.decided_at)}</dd>` : ''}${r.decision_note ? `<dt>Motif</dt><dd>${esc(r.decision_note)}</dd>` : ''}</dl>
        ${r.proof_path ? `<button class="btn ghost sm" data-act="proof" data-path="${esc(r.proof_path)}">Voir le justificatif</button><div id="proof-box"></div>` : '<span class="muted" style="font-size:14px">Aucun justificatif joint</span>'}</section>
      ${r.tx_id ? `<a class="btn ghost block" href="${B()}/op/${r.tx_id}">Voir l’opération dans la caisse</a>` : ''}
      ${pending && can('approve') && !mine ? `<section class="card stack"><h2>Votre décision</h2><p class="muted num" style="margin:0;font-size:14px">Solde actuel de la caisse : ${money(solde)}${r.amount > solde ? ' : <b style="color:var(--danger)">insuffisant pour cette dépense</b>' : ''}.</p>
        <button class="btn primary block" data-act="approveexp" data-id="${r.id}" ${r.amount > solde ? 'disabled' : ''}>Approuver la dépense</button></section>
        <form class="card stack" data-form="rejectexp" data-id="${r.id}" novalidate><h2>Refuser</h2><div class="field"><label for="rj-r">Motif du refus</label><input id="rj-r" name="reason" placeholder="Ex. demander un deuxième devis"></div><p class="err" hidden></p><button class="btn danger block" type="submit">Refuser la dépense</button></form>` : ''}
      ${pending && mine ? `<p class="note">En attente de l’approbation du président ou du vice-président. Prévenez-les sur WhatsApp.</p><button class="btn ghost block" data-act="cancelexp" data-id="${r.id}">Retirer ma proposition</button>` : ''}
      ${pending && !mine && !can('approve') ? '<p class="note">En attente de l’approbation du président ou du vice-président.</p>' : ''}`;
  };

  /* Transparence ----------------------------------------------------- */
  V.transparence = async () => {
    const a = S.ctx.assoc;
    const [cats, projects, totals, recent] = await Promise.all([
      sb.from('v_category_totals').select('*').eq('association_id', a.id).then(must),
      sb.from('projects').select('*').eq('association_id', a.id).order('created_at', { ascending: false }).then(must),
      sb.from('v_project_totals').select('*').then(must),
      sb.from('transactions').select('*').eq('association_id', a.id).neq('category', 'Cotisations').order('occurred_on', { ascending: false }).order('id', { ascending: false }).limit(10).then(must)
    ]);
    const tot = new Map(totals.map(x => [x.project_id, x]));
    const rset = await reversedSet(recent);
    const bal = S.ctx.bal;
    const bars = (kind, total) => cats.filter(c => c.kind === kind && Number(c.total) > 0).sort((x, y) => y.total - x.total).map(c => `<div class="catbar ${kind}"><span>${esc(c.category)}</span><div class="bar"><i style="width:${Math.max(2, pct(c.total, total))}%"></i></div><span class="num" style="font-weight:600">${num(c.total)}</span></div>`).join('') || '<span class="muted">Rien pour le moment.</span>';
    return `
      <section class="card hero"><div class="eyebrow">Solde disponible</div><div class="big num${fit(bal.in - bal.out)}">${money(bal.in - bal.out)}</div><div class="split num"><span>Recettes <b>${money(bal.in)}</b></span><span>Dépenses <b>${money(bal.out)}</b></span></div></section>
      <section class="card stack"><div class="between"><h2>Recettes</h2><span class="muted num">${money(bal.in)}</span></div>${bars('in', bal.in)}</section>
      <section class="card stack"><div class="between"><h2>Dépenses</h2><span class="muted num">${money(bal.out)}</span></div>${bars('out', bal.out)}</section>
      ${sectionLink()}
      ${projects.length ? `<section class="card stack"><h2>Projets</h2>${projects.map(p => { const t = tot.get(p.id) || { collected: 0, spent: 0 }; return `<a class="item" href="${B()}/p/${p.id}" style="padding:8px 0"><div class="body"><div class="t">${esc(p.name)}</div><div class="s wrap num">Collecté ${money(t.collected)} · dépensé ${money(t.spent)}</div></div><span class="pill ${p.status === 'Terminé' ? 'p-blue' : 'p-ok'}">${esc(p.status)}</span></a>`; }).join('')}</section>` : ''}
      <p class="note">Chaque opération est datée et signée par la personne qui l’a saisie. Aucune opération ne peut être modifiée ni supprimée : une erreur se corrige par une contre-écriture, visible ici par tous les membres.${S.ctx.assoc.dues_private ? ' Le détail des cotisations de chaque membre est réservé au bureau ; les totaux les comptent toutes.' : ''}</p>
      <div class="between"><h2>Dernières opérations</h2><a class="link" href="${B()}/finances?f=hors">Tout voir</a></div>
      <div class="list">${recent.map(t => txItem(t, rset)).join('') || '<div class="empty">Aucune opération hors cotisations.</div>'}</div>
      <a class="todo" href="${B()}/rapport"><span class="ico-tile">${I.report}</span><span class="body" style="flex:1"><span class="tt" style="display:block">Rapport mensuel</span><span class="ss" style="display:block">Le bilan du mois, en PDF ou sur WhatsApp</span></span><span class="chev">${I.chev}</span></a>
      <a class="todo" href="${B()}/journal"><span class="ico-tile">${I.clock}</span><span class="body" style="flex:1"><span class="tt" style="display:block">Journal d’activité</span><span class="ss" style="display:block">Qui a fait quoi, et quand. Non modifiable.</span></span><span class="chev">${I.chev}</span></a>`;
  };

  /* Projets ---------------------------------------------------------- */
  V.projets = async (sub) => {
    if (sub[1] === 'nouveau') return projectForm(null);
    const a = S.ctx.assoc;
    const [projects, totals] = await Promise.all([
      sb.from('projects').select('*').eq('association_id', a.id).order('created_at', { ascending: false }).then(must),
      sb.from('v_project_totals').select('*').then(must)
    ]);
    const tot = new Map(totals.map(x => [x.project_id, x]));
    return `<div class="between"><h2>Projets du village</h2>${can('projects') ? `<a class="btn primary sm" href="${B()}/projets/nouveau">+ Projet</a>` : ''}</div>
      ${projects.map(p => { const t = tot.get(p.id) || { collected: 0 }; const pc = pct(t.collected, p.goal); return `<a class="card stack" href="${B()}/p/${p.id}"><div class="between"><span class="eyebrow">${esc(p.type)}</span><span class="pill ${p.status === 'Terminé' ? 'p-blue' : p.status === 'Suspendu' ? 'p-late' : 'p-ok'}">${esc(p.status)}</span></div><h2>${esc(p.name)}</h2>
        <div class="between"><span class="pct num">${pc}${NB}%</span><span class="muted num" style="font-size:14px">${money(t.collected)} / ${money(p.goal)}</span></div><div class="bar"><i style="width:${pc}%"></i></div>
        <span class="muted" style="font-size:14px">${p.lead_member_id ? 'Responsable : ' + esc(memberName(p.lead_member_id)) + ' · ' : ''}${p.end_on ? 'fin prévue ' + dFR(p.end_on) : 'début ' + dFR(p.start_on)}</span></a>`; }).join('') || `<div class="empty">Aucun projet pour le moment.${can('projects') ? '' : ' Le président ou le responsable des projets peut en créer un.'}</div>`}`;
  };

  function projectForm(p) {
    if (!can('projects')) return `${subHead('Projet', B() + '/projets')}<p class="note">Réservé au président et au responsable des projets.</p>`;
    const bureau = activeMembers().filter(m => m.role !== 'membre');
    return `${subHead(p ? 'Modifier le projet' : 'Nouveau projet', p ? B() + '/p/' + p.id : B() + '/projets')}
      <form class="stack" data-form="project" data-id="${p ? p.id : ''}" novalidate>
        <div class="field"><label for="pj-n">Nom du projet</label><input id="pj-n" name="name" value="${esc(p && p.name)}" placeholder="Ex. Forage du quartier haut" required></div>
        <div class="row2"><div class="field"><label for="pj-t">Type</label><select id="pj-t" name="type">${PROJECT_TYPES.map(x => opt(x, x, p && p.type)).join('')}</select></div>
        <div class="field"><label for="pj-g">Objectif (${esc(CUR_LABEL[S.ctx.assoc.currency] || '')})</label><input id="pj-g" name="goal" type="number" inputmode="numeric" min="1" step="1" value="${esc(p && p.goal)}" required></div></div>
        <div class="field"><label for="pj-l">Responsable</label><select id="pj-l" name="lead_member_id"><option value="">À désigner</option>${bureau.map(m => opt(m.id, m.full_name + ' · ' + ROLES[m.role], p ? p.lead_member_id : '')).join('')}</select></div>
        <div class="row2"><div class="field"><label for="pj-s">Début</label><input id="pj-s" name="start_on" type="date" value="${esc(p ? p.start_on : todayISO())}"></div><div class="field"><label for="pj-e">Fin prévue</label><input id="pj-e" name="end_on" type="date" value="${esc(p && p.end_on)}"></div></div>
        ${p ? `<div class="field"><label for="pj-st">Statut</label><select id="pj-st" name="status">${STATUSES.map(x => opt(x, x, p.status)).join('')}</select></div>` : ''}
        <div class="field"><label for="pj-d">Description</label><textarea id="pj-d" name="description" rows="4" placeholder="Ce que le projet va réaliser au village">${esc(p && p.description)}</textarea></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit">${p ? 'Enregistrer' : 'Créer le projet'}</button></form>`;
  }

  V.p = async (sub) => {
    const a = S.ctx.assoc;
    const p = must(await sb.from('projects').select('*').eq('association_id', a.id).eq('id', sub[1]).maybeSingle());
    if (!p) return `${subHead('Projet introuvable', B() + '/projets')}`;
    if (sub[2] === 'modifier') return projectForm(p);
    const [tt, updates, ops] = await Promise.all([
      sb.from('v_project_totals').select('*').eq('project_id', p.id).maybeSingle().then(must),
      sb.from('project_updates').select('*').eq('project_id', p.id).order('created_at', { ascending: false }).limit(50).then(must),
      sb.from('transactions').select('*').eq('project_id', p.id).order('occurred_on', { ascending: false }).order('id', { ascending: false }).limit(60).then(must)
    ]);
    const t = tt || { collected: 0, spent: 0 }, c = Number(t.collected), s = Number(t.spent), pc = pct(c, p.goal);
    const rset = await reversedSet(ops);
    const by = uid => { const m = S.ctx.members.find(x => x.user_id && x.user_id === uid); return m ? m.full_name : '—'; };
    const share = `${p.name}\nObjectif : ${money(p.goal)}\nCollecté : ${money(c)} (${pc} %)\nReste : ${money(Math.max(0, p.goal - c))}\n\n${a.name}`;
    return `${subHead(esc(p.type), B() + '/projets')}
      <h2 style="font-size:22px">${esc(p.name)}</h2>${p.description ? `<p style="margin:0" class="muted">${esc(p.description)}</p>` : ''}
      <section class="card stack"><div class="between"><span class="pct num">${pc}${NB}%</span><span class="pill ${p.status === 'Terminé' ? 'p-blue' : 'p-ok'}">${esc(p.status)}</span></div><div class="bar"><i style="width:${pc}%"></i></div>
        <dl class="kv num" style="margin:0"><dt>Objectif</dt><dd>${money(p.goal)}</dd><dt>Collecté</dt><dd style="color:var(--green)">${money(c)}</dd><dt>Dépensé</dt><dd style="color:var(--danger)">${money(s)}</dd><dt>Reste à collecter</dt><dd>${money(Math.max(0, p.goal - c))}</dd><dt>En caisse pour ce projet</dt><dd>${money(c - s)}</dd></dl></section>
      <section class="card"><dl class="kv" style="margin:0"><dt>Responsable</dt><dd>${p.lead_member_id ? esc(memberName(p.lead_member_id)) : '<span class="muted">À désigner</span>'}</dd><dt>Début</dt><dd>${dFR(p.start_on)}</dd><dt>Fin prévue</dt><dd>${p.end_on ? dFR(p.end_on) : '<span class="muted">—</span>'}</dd></dl></section>
      <div class="row" style="flex-wrap:wrap">${can('collect') && p.status !== 'Terminé' ? `<a class="btn primary sm" href="${B()}/operation?type=in&projet=${p.id}">+ Contribution</a>` : ''}${can('spend') && p.status !== 'Terminé' ? `<a class="btn ghost sm" href="${B()}/operation?type=out&projet=${p.id}">+ Dépense</a>` : ''}${can('projects') ? `<a class="btn ghost sm" href="${B()}/p/${p.id}/modifier">Modifier</a>` : ''}<a class="btn wa sm" target="_blank" rel="noopener" href="${waShare(share)}">${I.wa} Partager</a></div>
      ${pubCard(p, c, pc)}
      ${can('projects') ? `<form class="card stack" data-form="pupdate" data-id="${p.id}" novalidate><h2>Donner des nouvelles</h2><div class="field"><label for="pu-t">Ce qui a avancé</label><textarea id="pu-t" name="body" rows="3" placeholder="Ex. le château d’eau est monté, il reste la pompe solaire"></textarea></div><p class="err" hidden></p><button class="btn primary" type="submit">Publier</button></form>` : ''}
      <section class="stack"><span class="eyebrow">Mises à jour</span>${updates.length ? `<div class="timeline">${updates.map(u => `<div><div class="d">${dFR(u.created_at)} · ${esc(by(u.created_by))}</div><div>${esc(u.body)}</div></div>`).join('')}</div>` : '<span class="muted">Aucune mise à jour pour le moment.</span>'}</section>
      <section class="stack"><span class="eyebrow">Opérations du projet</span><div class="list">${ops.map(x => txItem(x, rset)).join('') || '<div class="empty">Aucune opération.</div>'}</div></section>`;
  };

  const pubUrl = p => location.origin + location.pathname.replace(/[^/]*$/, '') + 'projet.html?id=' + p.public_slug;
  function pubCard(p, c, pc) {
    if (p.public_slug) {
      const url = pubUrl(p), share = `${p.name} — ${S.ctx.assoc.name}\nDéjà ${money(c)} collectés sur ${money(p.goal)} (${pc} %).\nSuivez le projet en toute transparence, et participez :\n${url}`;
      return `<section class="card stack pub-card"><div class="between"><h2>Page publique</h2><span class="pill p-ok">En ligne</span></div>
        <p class="muted" style="margin:0;font-size:14px">Tout le monde peut voir ce projet avec ce lien, même sans compte : objectif, argent collecté, dépenses (catégorie, date et montant seulement) et nouvelles. Aucun nom ni numéro de membre n’y apparaît. N’écrivez pas de nom de personne dans les nouvelles : elles sont publiques.</p>
        <a class="link" style="word-break:break-all" target="_blank" rel="noopener" href="${esc(url)}">${esc(url)}</a>
        <a class="btn wa block" target="_blank" rel="noopener" href="${waShare(share)}">${I.wa} Partager la page sur WhatsApp</a>
        ${can('projects') ? `<form class="stack" data-form="ppublic" data-id="${p.id}" data-on="1" novalidate><div class="field"><label for="pp-c">Comment donner (affiché sur la page)</label><input id="pp-c" name="contact" maxlength="300" value="${esc(p.public_contact)}" placeholder="Ex. Wave ou Orange Money au +221 77 000 00 00 (trésorier)"></div><p class="err" hidden></p><button class="btn ghost sm" type="submit">Enregistrer</button></form>
        <button class="btn danger sm" data-act="unpublish" data-id="${p.id}">Retirer la page publique</button>` : ''}</section>`;
    }
    if (!can('projects')) return '';
    return `<form class="card stack" data-form="ppublic" data-id="${p.id}" novalidate><h2>Faire connaître le projet</h2>
      <p class="muted" style="margin:0;font-size:14px">Publiez une page ouverte à tous, à partager sur Facebook et WhatsApp : la diaspora et les amis du village voient l’avancement et peuvent donner. Aucune donnée de membre n’y apparaît.</p>
      <div class="field"><label for="pp-c">Comment donner</label><input id="pp-c" name="contact" maxlength="300" placeholder="Ex. Wave ou Orange Money au +221 77 000 00 00 (trésorier)"><p class="help">Ce texte sera visible par tout le monde. Mettez un numéro qui accepte d’être public.</p></div>
      <p class="err" hidden></p><button class="btn primary block" type="submit">Publier la page du projet</button></form>`;
  }

  /* Annonces, journal, plus, paramètres ------------------------------ */
  V.annonces = async () => {
    const a = S.ctx.assoc;
    const rows = must(await sb.from('announcements').select('*').eq('association_id', a.id).order('created_at', { ascending: false }).limit(50));
    const col = { Urgence: 'p-red', Convocation: 'p-late', 'Nouvelles du village': 'p-ok', Information: 'p-blue', Annonce: 'p-blue' };
    const by = uid => { const m = S.ctx.members.find(x => x.user_id && x.user_id === uid); return m ? m.full_name : '—'; };
    return `${subHead('Annonces', B() + '/vie')}
      ${can('announce') ? `<form class="card stack" data-form="announce" novalidate><h2>Publier une annonce</h2>
        <div class="field"><label for="an-k">Type</label><select id="an-k" name="kind">${ANN_KINDS.map(k => opt(k, k)).join('')}</select></div>
        <div class="field"><label for="an-t">Titre</label><input id="an-t" name="title" maxlength="160"></div>
        <div class="field"><label for="an-b">Message</label><textarea id="an-b" name="body" rows="4" placeholder="Écrivez, ou enregistrez l’annonce en vocal"></textarea></div>
        ${voiceBox('ann')}
        <p class="err" hidden></p><button class="btn primary" type="submit">Publier</button><p class="help">Pensez à la partager dans le groupe WhatsApp après publication.</p></form>` : ''}
      ${rows.map(x => `<section class="card stack"><div class="between"><span class="pill ${col[x.kind] || 'p-blue'}">${esc(x.kind)}</span><span class="muted" style="font-size:14px">${dFR(x.created_at)}</span></div><h2>${esc(x.title)}</h2>${x.audio_path && x.body === 'Annonce vocale' ? '' : `<p style="margin:0;white-space:pre-line">${esc(x.body)}</p>`}${voicePlay(x.audio_path, x.audio_seconds)}<div class="between"><span class="muted" style="font-size:14px">${esc(by(x.created_by))}</span><a class="link" target="_blank" rel="noopener" href="${waShare(x.kind + ' · ' + x.title + '\n\n' + x.body + '\n\n' + a.name)}">Partager sur WhatsApp</a></div></section>`).join('') || '<div class="empty">Aucune annonce pour le moment.</div>'}`;
  };

  /* Réunions --------------------------------------------------------- */
  const MEET_PILL = { Prévue: 'p-blue', Tenue: 'p-ok', Annulée: 'p-red' };
  const dateBox = ts => { const x = new Date(ts); return `<span class="datebox" aria-hidden="true"><small>${MOIS[x.getMonth()].replace('.', '')}</small><b>${x.getDate()}</b></span>`; };
  const appLink = path => location.origin + location.pathname + '#' + path;
  const shortLink = (kind, id, qs) => appLink('/' + kind + '/' + String(id).slice(0, 8) + (qs ? '?' + qs : ''));
  const convText = m => `CONVOCATION · ${S.ctx.assoc.name}\n\n${m.title}\nDate : ${dLong(m.starts_at)}${m.place ? '\nLieu : ' + m.place : ''}${m.agenda ? '\n\nOrdre du jour :\n' + m.agenda : ''}\n\nVotre présence est importante.\n${shortLink('r', m.id)}`;
  const meetItem = m => `<a class="card meet-row" href="${B()}/r/${m.id}">${dateBox(m.starts_at)}<span class="body"><b>${esc(m.title)}</b><span class="muted">${esc(hm(m.starts_at))}${m.place ? ' · ' + esc(m.place) : ''}</span></span><span class="pill ${MEET_PILL[m.status]}">${esc(m.status)}</span></a>`;

  V.reunions = async (sub) => {
    if (sub[1] === 'nouvelle') return meetingForm(null);
    const a = S.ctx.assoc;
    const res = await sb.from('meetings').select('*').eq('association_id', a.id).order('starts_at', { ascending: false }).limit(100);
    if (res.error) return `${subHead('Réunions', B() + '/vie')}<p class="note">Les réunions ne sont pas encore installées sur la base.</p>`;
    const limit = Date.now() - 6 * 3600e3;
    const next = res.data.filter(m => m.status === 'Prévue' && new Date(m.starts_at).getTime() >= limit).reverse();
    const past = res.data.filter(m => !next.includes(m));
    return `<div class="subhead between" style="margin-left:-8px"><span class="row" style="gap:6px"><a class="iconbtn" href="${B()}/vie" aria-label="Retour">${I.back}</a><h1>Réunions</h1></span>${can('meetings') ? `<a class="btn primary sm" href="${B()}/reunions/nouvelle">+ Convoquer</a>` : ''}</div>
      <section class="stack"><h2>À venir</h2>${next.map(meetItem).join('') || `<div class="empty">Aucune réunion prévue.${can('meetings') ? ' Convoquez la prochaine avec le bouton « + Convoquer ».' : ''}</div>`}</section>
      ${past.length ? `<section class="stack"><h2>Passées</h2>${past.map(meetItem).join('')}</section>` : ''}`;
  };

  function meetingForm(m) {
    if (!can('meetings')) return `${subHead('Réunion', B() + '/reunions')}<p class="note">Réservé au président, au vice-président et au secrétaire général.</p>`;
    const d = m ? new Date(m.starts_at) : null;
    const dv = d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : '', tv = d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '16:00';
    return `${subHead(m ? 'Modifier la convocation' : 'Convoquer une réunion', m ? B() + '/r/' + m.id : B() + '/reunions')}
      <form class="stack" data-form="meeting" data-id="${m ? m.id : ''}" novalidate>
        <div class="field"><label for="mt-t">Titre</label><input id="mt-t" name="title" maxlength="160" value="${esc(m ? m.title : 'Assemblée générale')}" required></div>
        <div class="row2"><div class="field"><label for="mt-d">Date</label><input id="mt-d" name="date" type="date" value="${esc(dv)}" required></div><div class="field"><label for="mt-h">Heure</label><input id="mt-h" name="time" type="time" value="${esc(tv)}" required></div></div>
        <div class="field"><label for="mt-p">Lieu</label><input id="mt-p" name="place" maxlength="200" value="${esc(m && m.place)}" placeholder="Ex. chez le président, à Pikine"></div>
        <div class="field"><label for="mt-a">Ordre du jour</label><textarea id="mt-a" name="agenda" rows="5" maxlength="4000" placeholder="Un point par ligne&#10;Ex. Bilan des cotisations&#10;Projet forage">${esc(m && m.agenda)}</textarea></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit">${m ? 'Enregistrer' : 'Convoquer'}</button>
        ${m ? '' : '<p class="help">Après la convocation, partagez-la dans le groupe WhatsApp de l’association.</p>'}</form>`;
  }

  V.r = async (sub) => {
    const a = S.ctx.assoc;
    const m = must(await sb.from('meetings').select('*').eq('association_id', a.id).eq('id', sub[1]).maybeSingle());
    if (!m) return `${subHead('Réunion introuvable', B() + '/reunions')}`;
    if (sub[2] === 'modifier') return meetingForm(m);
    const att = must(await sb.from('meeting_attendance').select('*').eq('meeting_id', m.id));
    if (sub[2] === 'presence') return attendanceView(m, att);
    if (sub[2] === 'feuille') return sheetView(m);
    if (sub[2] === 'compte-rendu') return minutesForm(m);
    const pres = att.filter(x => x.present), abs = att.filter(x => !x.present);
    const crText = `Compte rendu · ${m.title}\n${dLong(m.starts_at)}${m.place ? ' · ' + m.place : ''}\nPrésents : ${pres.length}\n\n${m.minutes}\n\n${a.name}`;
    const mg = can('meetings');
    return `${subHead('Réunion', B() + '/reunions')}
      <section class="card stack"><div class="between"><span class="pill ${MEET_PILL[m.status]}">${esc(m.status)}</span><span class="muted" style="font-size:14px">Convoquée par ${esc(String(m.created_label || '').replace(/\s*\(.*\)$/, '') || '—')}</span></div>
        <h2 style="font-size:22px">${esc(m.title)}</h2>
        <dl class="kv" style="margin:0"><dt>Date</dt><dd>${esc(dLong(m.starts_at))}</dd>${m.place ? `<dt>Lieu</dt><dd>${esc(m.place)}</dd>` : ''}</dl>
        ${m.agenda ? `<div class="stack" style="gap:4px"><span class="eyebrow">Ordre du jour</span><p style="margin:0;white-space:pre-line">${esc(m.agenda)}</p></div>` : ''}</section>
      <div class="row" style="flex-wrap:wrap">${m.status !== 'Annulée' ? `<a class="btn wa sm" target="_blank" rel="noopener" href="${waShare(convText(m))}">${I.wa} Envoyer la convocation</a>` : ''}${mg ? `<a class="btn ghost sm" href="${B()}/r/${m.id}/modifier">Modifier</a>` : ''}</div>
      <section class="card stack"><div class="between"><h2>Présence</h2>${mg && m.status !== 'Annulée' ? `<span class="row" style="gap:8px;flex-wrap:wrap"><a class="btn ghost sm" href="${B()}/r/${m.id}/feuille">Feuille à imprimer</a><a class="btn primary sm" href="${B()}/r/${m.id}/presence">Faire l’appel</a></span>` : ''}</div>
        ${att.length ? `<div class="row num" style="gap:8px;flex-wrap:wrap"><span class="pill p-ok">${pres.length} présent${pres.length > 1 ? 's' : ''}</span><span class="pill p-late">${abs.length} absent${abs.length > 1 ? 's' : ''}</span></div>
          ${pres.length ? `<p style="margin:0" class="muted">${pres.map(x => esc(memberName(x.member_id))).join(', ')}</p>` : ''}` : `<span class="muted">${m.status === 'Prévue' ? 'L’appel se fait le jour de la réunion.' : 'Aucune présence enregistrée.'}</span>`}</section>
      <section class="card stack"><div class="between"><h2>Compte rendu</h2>${mg && m.status !== 'Annulée' ? `<a class="btn ${m.minutes ? 'ghost' : 'primary'} sm" href="${B()}/r/${m.id}/compte-rendu">${m.minutes ? 'Modifier' : 'Rédiger'}</a>` : ''}</div>
        ${m.minutes ? `<p style="margin:0;white-space:pre-line">${esc(m.minutes)}</p><a class="link" target="_blank" rel="noopener" href="${waShare(crText)}">Partager le compte rendu sur WhatsApp</a>` : `<span class="muted">${m.status === 'Annulée' ? 'Réunion annulée.' : 'Pas encore de compte rendu.'}</span>`}</section>
      ${mg && m.status === 'Prévue' ? `<div class="row" style="flex-wrap:wrap"><button class="btn ghost sm" data-act="meetstatus" data-id="${m.id}" data-status="Tenue">Marquer comme tenue</button><button class="btn danger sm" data-act="meetstatus" data-id="${m.id}" data-status="Annulée">Annuler la réunion</button></div>` : ''}
      ${mg && m.status !== 'Prévue' ? `<button class="link" data-act="meetstatus" data-id="${m.id}" data-status="Prévue">Remettre en « Prévue »</button>` : ''}`;
  };

  function attendanceView(m, att) {
    if (!can('meetings')) return `${subHead('Présence', B() + '/r/' + m.id)}<p class="note">Réservé au président, au vice-président et au secrétaire général.</p>`;
    const st = new Map(att.map(x => [x.member_id, x.present]));
    const list = activeMembers().slice().sort((x, y) => x.full_name.localeCompare(y.full_name, 'fr'));
    const btn = (id, v, l) => `<button class="btn sm att ${v ? 'att-yes' : 'att-no'}" data-act="attend" data-meet="${m.id}" data-id="${id}" data-v="${v ? 1 : 0}" aria-pressed="${st.get(id) === v}">${l}</button>`;
    return `${subHead('Faire l’appel', B() + '/r/' + m.id)}
      <p class="muted" style="margin:0">${esc(m.title)} · ${esc(dLong(m.starts_at))}</p>
      <div class="row num" id="att-count" style="gap:8px;flex-wrap:wrap">${attCount(att)}</div>
      <div class="list" id="att-list">${list.map(x => `<div class="item" data-mid="${x.id}"><div class="av">${esc(initials(x.full_name))}</div><div class="body"><div class="t">${esc(x.full_name)}</div><div class="s">${esc(ROLES[x.role])}</div></div><div class="row" style="gap:6px">${btn(x.id, true, 'Présent')}${btn(x.id, false, 'Absent')}</div></div>`).join('') || '<div class="empty">Aucun membre actif.</div>'}</div>
      <a class="btn primary block" href="${B()}/r/${m.id}">Terminer</a>
      <p class="help">Chaque choix est enregistré tout de suite. Touchez à nouveau le même bouton pour l’effacer.</p>`;
  }
  const attCount = att => { const p = att.filter(x => x.present).length, n = att.length - p, tot = activeMembers().length; return `<span class="pill p-ok">${p} présent${p > 1 ? 's' : ''}</span><span class="pill p-late">${n} absent${n > 1 ? 's' : ''}</span><span class="pill p-blue">${Math.max(0, tot - att.length)} non noté${tot - att.length > 1 ? 's' : ''}</span>`; };

  function minutesForm(m) {
    if (!can('meetings')) return `${subHead('Compte rendu', B() + '/r/' + m.id)}<p class="note">Réservé au président, au vice-président et au secrétaire général.</p>`;
    return `${subHead('Compte rendu', B() + '/r/' + m.id)}
      <p class="muted" style="margin:0">${esc(m.title)} · ${esc(dLong(m.starts_at))}</p>
      <form class="stack" data-form="minutes" data-id="${m.id}" novalidate>
        <div class="field"><label for="cr-b">Ce qui a été dit et décidé</label><textarea id="cr-b" name="minutes" rows="12" maxlength="20000" placeholder="Décisions prises, montants votés, qui fait quoi et pour quand">${esc(m.minutes)}</textarea></div>
        ${m.status === 'Prévue' ? '<div class="field"><label class="check"><input type="checkbox" name="held" checked> Marquer la réunion comme tenue</label></div>' : ''}
        <p class="err" hidden></p><button class="btn primary block" type="submit">Publier le compte rendu</button>
        <p class="help">Tous les membres pourront le lire dans l’application.</p></form>`;
  }

  /* Votes ------------------------------------------------------------ */
  const pollOpen = p => p.status === 'Ouvert' && (!p.closes_at || new Date(p.closes_at).getTime() > Date.now());
  const pollItem = p => `<a class="card meet-row" href="${B()}/vote/${p.id}"><span class="ico-box">${I.vote}</span><span class="body"><b>${esc(p.question)}</b><span class="muted">${pollOpen(p) ? (p.closes_at ? 'Jusqu’au ' + esc(dLong(p.closes_at)) : 'Ouvert') : 'Clos le ' + esc(dFR(p.closed_at || p.closes_at))}${p.anonymous ? ' · secret' : ''}</span></span><span class="pill ${pollOpen(p) ? 'p-ok' : 'p-blue'}">${pollOpen(p) ? 'Ouvert' : 'Clos'}</span></a>`;

  V.votes = async (sub) => {
    if (sub[1] === 'nouveau') return pollForm();
    const res = await sb.from('polls').select('*').eq('association_id', S.ctx.assoc.id).order('created_at', { ascending: false }).limit(100);
    if (res.error) return `${subHead('Votes', B() + '/vie')}<p class="note">Les votes ne sont pas encore installés sur la base.</p>`;
    const open = res.data.filter(pollOpen), closed = res.data.filter(p => !pollOpen(p));
    return `<div class="subhead between" style="margin-left:-8px"><span class="row" style="gap:6px"><a class="iconbtn" href="${B()}/vie" aria-label="Retour">${I.back}</a><h1>Votes</h1></span>${can('polls') ? `<a class="btn primary sm" href="${B()}/votes/nouveau">+ Nouveau vote</a>` : ''}</div>
      <section class="stack"><h2>En cours</h2>${open.map(pollItem).join('') || `<div class="empty">Aucun vote en cours.${can('polls') ? ' Lancez-en un avec « + Nouveau vote ».' : ''}</div>`}</section>
      ${closed.length ? `<section class="stack"><h2>Terminés</h2>${closed.map(pollItem).join('')}</section>` : ''}`;
  };

  function pollForm() {
    if (!can('polls')) return `${subHead('Nouveau vote', B() + '/votes')}<p class="note">Réservé au président, au vice-président et au secrétaire général.</p>`;
    return `${subHead('Nouveau vote', B() + '/votes')}
      <form class="stack" data-form="poll" novalidate>
        <div class="field"><label for="pl-q">Question</label><input id="pl-q" name="question" maxlength="300" placeholder="Ex. Augmenter la cotisation à 2 000 FCFA ?" required></div>
        <div class="field"><label for="pl-o">Choix possibles (un par ligne)</label><textarea id="pl-o" name="options" rows="4">Oui
Non
Abstention</textarea><p class="help">Entre 2 et 10 choix.</p></div>
        <div class="field"><label for="pl-d">Explication (facultatif)</label><textarea id="pl-d" name="description" rows="3" maxlength="2000" placeholder="Ce qu’il faut savoir avant de voter"></textarea></div>
        <div class="row2"><div class="field"><label for="pl-cd">Fin du vote (facultatif)</label><input id="pl-cd" name="close_date" type="date"></div><div class="field"><label for="pl-ch">Heure</label><input id="pl-ch" name="close_time" type="time" value="20:00"></div></div>
        <div class="field"><label class="check"><input type="checkbox" name="anonymous" checked> Vote secret</label><p class="help">Secret : personne ne voit qui a voté quoi, seulement le total. Sinon, chaque membre voit les noms par choix.</p></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit">Lancer le vote</button></form>`;
  }

  V.vote = async (sub) => {
    const a = S.ctx.assoc;
    const p = must(await sb.from('polls').select('*').eq('association_id', a.id).eq('id', sub[1]).maybeSingle());
    if (!p) return `${subHead('Vote introuvable', B() + '/votes')}`;
    const [opts, res, ballots] = await Promise.all([
      sb.from('poll_options').select('*').eq('poll_id', p.id).order('position').then(must),
      sb.rpc('poll_results', { p_poll: p.id }).then(must),
      sb.from('poll_votes').select('*').eq('poll_id', p.id).then(must)
    ]);
    const count = new Map(res.map(r => [r.option_id, Number(r.votes)])), total = res.reduce((x, r) => x + Number(r.votes), 0);
    const mine = ballots.find(v => v.member_id === S.ctx.me.id), open = pollOpen(p);
    const voters = activeMembers().filter(m => m.user_id).length;
    const showRes = !!mine || !open || can('polls');
    const best = Math.max(0, ...res.map(r => Number(r.votes)));
    const canVote = open && S.ctx.me.user_id && S.ctx.me.active && !S.ctx.me.pending;
    const link = shortLink('v', p.id);
    const share = open ? `VOTE · ${a.name}\n\n${p.question}\nChoix : ${opts.map(o => o.label).join(' / ')}${p.closes_at ? '\nJusqu’au ' + dLong(p.closes_at) : ''}\n\nVotez dans l’application :\n${link}`
      : `RÉSULTAT DU VOTE · ${a.name}\n\n${p.question}\n${opts.map(o => `${o.label} : ${count.get(o.id) || 0}`).join('\n')}\n\n${total} votant${total > 1 ? 's' : ''}`;
    return `${subHead('Vote', B() + '/votes')}
      <section class="card stack"><div class="between"><span class="pill ${open ? 'p-ok' : 'p-blue'}">${open ? 'Ouvert' : 'Clos'}</span><span class="muted" style="font-size:14px">${p.anonymous ? 'Vote secret' : 'Vote à main levée'}</span></div>
        <h2 style="font-size:21px">${esc(p.question)}</h2>${p.description ? `<p style="margin:0;white-space:pre-line" class="muted">${esc(p.description)}</p>` : ''}
        <span class="muted" style="font-size:14px">Lancé par ${esc(String(p.created_label || '').replace(/\s*\(.*\)$/, '') || '—')} · ${open ? (p.closes_at ? 'jusqu’au ' + esc(dLong(p.closes_at)) : 'sans date de fin') : 'clos le ' + esc(dFR(p.closed_at || p.closes_at))}</span></section>
      ${canVote ? `<section class="stack"><h2>${mine ? 'Votre vote (vous pouvez changer)' : 'Votre vote'}</h2><div class="stack" style="gap:8px">${opts.map(o => `<button class="btn ghost block vote-opt" data-act="vote" data-poll="${p.id}" data-opt="${o.id}" aria-pressed="${mine && mine.option_id === o.id}">${esc(o.label)}</button>`).join('')}</div></section>` : ''}
      ${!canVote && open && !S.ctx.me.user_id ? '<p class="note">Il faut un compte sur l’application pour voter.</p>' : ''}
      <section class="card stack"><div class="between"><h2>Résultats</h2><span class="muted num" style="font-size:14px">${total} votant${total > 1 ? 's' : ''} sur ${voters}</span></div>
        ${showRes ? opts.map(o => { const n = count.get(o.id) || 0, pc = pct(n, total); const names = !p.anonymous ? ballots.filter(v => v.option_id === o.id).map(v => memberName(v.member_id)) : [];
          return `<div class="stack" style="gap:4px"><div class="between"><b>${esc(o.label)}${!open && n === best && n > 0 ? ' ✓' : ''}</b><span class="num">${n} · ${pc}${NB}%</span></div><div class="bar"><i style="width:${pc}%"></i></div>${names.length ? `<span class="muted" style="font-size:14px">${names.map(esc).join(', ')}</span>` : ''}</div>`; }).join('')
          : '<span class="muted">Votez pour voir les résultats.</span>'}</section>
      <div class="row" style="flex-wrap:wrap"><a class="btn wa sm" target="_blank" rel="noopener" href="${waShare(share)}">${I.wa} ${open ? 'Partager le vote' : 'Partager le résultat'}</a>
        ${open && can('polls') ? `<button class="btn danger sm" data-act="closepoll" data-id="${p.id}">Clore le vote</button>` : ''}</div>`;
  };

  /* Documents -------------------------------------------------------- */
  const DOC_CATS = ['Statuts', 'Règlement intérieur', 'Procès-verbal', 'Rapport', 'Reçu', 'Autre'];
  const DOC_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx,.xls,.xlsx';
  const fileSize = n => n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + NB + 'Mo' : Math.max(1, Math.round(n / 1024)) + NB + 'Ko';
  const docKind = (mime, name) => /pdf/.test(mime) || /\.pdf$/i.test(name) ? 'PDF' : /^image\//.test(mime) ? 'Photo' : /word|\.docx?$/i.test(mime + name) ? 'Word' : /sheet|excel|\.xlsx?$/i.test(mime + name) ? 'Excel' : 'Fichier';

  V.documents = async (sub, q) => {
    const a = S.ctx.assoc;
    const f = DOC_CATS.includes(q.get('f')) ? q.get('f') : '';
    let qy = sb.from('documents').select('*').eq('association_id', a.id);
    if (f) qy = qy.eq('category', f);
    const res = await qy.order('created_at', { ascending: false }).limit(200);
    if (res.error) return `${subHead('Documents', B() + '/vie')}<p class="note">Les documents ne sont pas encore installés sur la base.</p>`;
    const mg = can('docs');
    return `${subHead('Documents', B() + '/vie')}
      <div class="chips" role="group" aria-label="Filtrer">${[['', 'Tous'], ...DOC_CATS.map(c => [c, c])].map(([k, l]) => `<a class="chip" style="text-decoration:none" href="${B()}/documents${k ? '?f=' + encodeURIComponent(k) : ''}" aria-pressed="${f === k}">${esc(l)}</a>`).join('')}</div>
      <div class="list">${res.data.map(d => `<div class="item"><span class="doc-ico" aria-hidden="true">${esc(docKind(d.mime, d.file_name))}</span><div class="body"><button class="t link-plain" data-act="opendoc" data-path="${esc(d.file_path)}">${esc(d.title)}</button><div class="s">${esc(d.category)} · ${dFR(d.created_at)} · ${fileSize(d.size)}</div></div>${mg ? `<button class="iconbtn sm-del" data-act="deldoc" data-id="${d.id}" data-path="${esc(d.file_path)}" aria-label="Retirer le document ${esc(d.title)}">✕</button>` : ''}</div>`).join('') || `<div class="empty">Aucun document${f ? ' dans cette catégorie' : ''}.${mg ? ' Ajoutez les statuts de l’association avec le formulaire ci-dessous.' : ''}</div>`}</div>
      <div id="doc-open"></div>
      ${mg ? `<form class="card stack" data-form="doc" novalidate><h2>Ajouter un document</h2>
        <div class="field"><label for="dc-t">Titre</label><input id="dc-t" name="title" maxlength="160" placeholder="Ex. PV de l’AG du 18 octobre"></div>
        <div class="field"><label for="dc-c">Catégorie</label><select id="dc-c" name="category">${DOC_CATS.map(c => opt(c, c, f || 'Procès-verbal')).join('')}</select></div>
        <div class="field"><label for="dc-f">Fichier (PDF, photo, Word ou Excel, 10 Mo maximum)</label><input id="dc-f" name="file" type="file" accept="${DOC_ACCEPT}"></div>
        <p class="err" hidden></p><button class="btn primary block" type="submit">Ajouter</button>
        <p class="help">Tous les membres validés pourront le lire. Une photo prise avec le téléphone convient très bien.</p></form>` : ''}`;
  };

  /* Rapport mensuel -------------------------------------------------- */
  const addMonthYM = (p, k) => { const [y, m] = p.split('-').map(Number); const d = new Date(y, m - 1 + k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

  /* Export des données ------------------------------------------------ */
  const csvCell = v => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };
  function csvOut(name, head, rows) {
    const txt = '﻿' + [head].concat(rows).map(r => r.map(c => typeof c === 'number' ? String(c).replace('.', ',') : csvCell(c)).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
    const el = document.createElement('a'); el.href = url; el.download = name; document.body.appendChild(el); el.click(); el.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  const fileSlug = () => String(S.ctx.assoc.name).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40) || 'association';
  async function exportData(what) {
    if (!can('members')) fail('Réservé au bureau.');
    const a = S.ctx.assoc, day = todayISO();
    if (what === 'membres') {
      const rows = S.ctx.members.slice().sort((x, y) => x.full_name.localeCompare(y.full_name, 'fr')).map(m => [m.full_name, m.phone || '', m.email || '', m.city || '', m.country || '', ROLES[m.role] || m.role, m.joined_on || '', m.active ? 'Oui' : 'Non', m.section_id ? sectionName(m.section_id) : '']);
      csvOut(`membres-${fileSlug()}-${day}.csv`, ['Nom', 'Téléphone', 'Email', 'Ville', 'Pays', 'Rôle', 'Membre depuis', 'Actif', 'Section'], rows);
    } else {
      const txs = await fetchAll(() => sb.from('transactions').select('id,kind,category,amount,occurred_on,description,member_id,period,payment_method,reversal_of,section_id,orig_amount,orig_currency,fx_rate').eq('association_id', a.id).order('id'));
      const rows = txs.map(t => [t.occurred_on, txRef(t.id), t.kind === 'in' ? 'Entrée' : 'Sortie', t.category, (t.kind === 'in' ? 1 : -1) * Number(t.amount), t.member_id ? memberName(t.member_id) : '', t.period || '', t.description, t.payment_method || '', t.reversal_of ? txRef(t.reversal_of) : '',
        hasSections() ? sectionName(t.section_id) : '', t.orig_currency ? (t.kind === 'in' ? 1 : -1) * Number(t.orig_amount) : '', t.orig_currency || '', t.orig_currency ? Number(t.fx_rate) : '']);
      csvOut(`operations-${fileSlug()}-${day}.csv`, ['Date', 'Référence', 'Type', 'Catégorie', 'Montant (' + (CUR_LABEL[a.currency] || a.currency) + ')', 'Membre', 'Période', 'Description', 'Mode de paiement', 'Annule l’opération', 'Section', 'Montant d’origine', 'Monnaie d’origine', 'Taux'], rows);
    }
    toast('Fichier téléchargé');
  }

  /* Feuille de présence à imprimer ---------------------------------- */
  function sheetView(m) {
    const a = S.ctx.assoc;
    if (!can('meetings')) return `${subHead('Feuille de présence', B() + '/r/' + m.id)}<p class="note">Réservé au président, au vice-président et au secrétaire général.</p>`;
    const list = activeMembers().slice().sort((x, y) => x.full_name.localeCompare(y.full_name, 'fr'));
    return `<div class="no-print">${subHead('Feuille de présence', B() + '/r/' + m.id)}</div>
      <div class="row no-print" style="flex-wrap:wrap"><button class="btn primary sm" data-act="print">Imprimer ou enregistrer en PDF</button></div>
      <article class="report stack">
        <header class="report-head"><span class="eyebrow">${esc(a.name)}</span><h1>Feuille de présence</h1><span class="muted" style="font-size:15px">${esc(m.title)} · ${esc(dLong(m.starts_at))}${m.place ? ' · ' + esc(m.place) : ''}</span></header>
        <table class="sheet"><thead><tr><th>N°</th><th>Nom</th><th>Signature</th></tr></thead><tbody>${list.map((x, i) => `<tr><td class="num">${i + 1}</td><td>${esc(x.full_name)}</td><td></td></tr>`).join('')}</tbody></table>
        <p class="muted" style="margin:0;font-size:14px">${list.length} membre${list.length > 1 ? 's' : ''} convoqué${list.length > 1 ? 's' : ''}.</p>
      </article>`;
  }

  /* Rapport annuel --------------------------------------------------- */
  // Totaux par mois, catégorie et section (vue v_month_totals), avant une date : une ligne par groupe, sans aucun nom.
  // Les rapports donnent ainsi les mêmes chiffres à tout le monde, même quand le détail est réservé au bureau (v2.12.0).
  const monthTotals = async (id, before) => (await fetchAll(() => sb.from('v_month_totals').select('month,kind,category,section_id,total').eq('association_id', id).lt('month', before.slice(0, 7)).order('month').order('kind').order('category').order('section_id')))
    .map(r => ({ kind: r.kind, amount: Number(r.total), category: r.category, section_id: r.section_id, occurred_on: r.month + '-01' }));
  V.rapportannuel = async (sub, q) => {
    const a = S.ctx.assoc, cur = curYM(), cy = Number(cur.slice(0, 4));
    const first = Math.max(cy - 5, a.created_at ? new Date(a.created_at).getFullYear() : cy - 5);
    const Y = /^\d{4}$/.test(q.get('a') || '') && Number(q.get('a')) <= cy && Number(q.get('a')) >= first ? Number(q.get('a')) : cy;
    const start = Y + '-01-01', end = (Y + 1) + '-01-01';
    const txs = await monthTotals(a.id, end);
    const fx = t => (t.kind === 'in' ? 1 : -1) * Number(t.amount);
    const sum = (arr, k) => arr.filter(t => t.kind === k).reduce((x, t) => x + Number(t.amount), 0);
    const open = txs.filter(t => t.occurred_on < start).reduce((x, t) => x + fx(t), 0);
    const yr = txs.filter(t => t.occurred_on >= start);
    const inY = sum(yr, 'in'), outY = sum(yr, 'out'), close = open + inY - outY;
    let run = open; const rows = [];
    for (let k = 1; k <= 12; k++) {
      const p = Y + '-' + String(k).padStart(2, '0'); if (p > cur) break;
      const ms = yr.filter(t => t.occurred_on.slice(0, 7) === p), i = sum(ms, 'in'), o = sum(ms, 'out'); run += i - o; rows.push([p, i, o, run]);
    }
    const byCat = kind => { const m = new Map(); yr.filter(t => t.kind === kind).forEach(t => m.set(t.category, (m.get(t.category) || 0) + Number(t.amount))); return [...m.entries()].filter(e => e[1] !== 0).sort((x, y) => y[1] - x[1]); };
    const lo = new Date(start + 'T00:00:00').toISOString(), hi = new Date(end + 'T00:00:00').toISOString();
    const [meets, projects, ptot] = await Promise.all([
      sb.from('meetings').select('id,status').eq('association_id', a.id).gte('starts_at', lo).lt('starts_at', hi).then(r => r.error ? [] : r.data, () => []),
      sb.from('projects').select('*').eq('association_id', a.id).then(r => r.error ? [] : r.data, () => []),
      sb.from('v_project_totals').select('*').then(r => r.error ? [] : r.data, () => [])
    ]);
    const tot = new Map(ptot.map(x => [x.project_id, x]));
    const held = meets.filter(m => m.status === 'Tenue').length;
    const projs = projects.filter(p => p.status !== 'En préparation');
    const title = `Rapport de l’année ${Y}`;
    const wa = `${title.toUpperCase()} · ${a.name}\n\nSolde au 1er janvier : ${money(open)}\nEntrées : +${money(inY)}\nSorties : −${money(outY)}\nSolde en fin de période : ${money(close)}\n\nRéunions tenues : ${held}\n\nVérifiable par tous les membres dans VillageLink.`;
    const catList = r => r.length ? `<dl class="kv num" style="margin:0">${r.map(([c, v]) => `<dt>${esc(c)}</dt><dd>${money(v)}</dd>`).join('')}</dl>` : '<span class="muted">Aucune.</span>';
    const years = []; for (let y = cy; y >= first; y--) years.push(y);
    return `<div class="no-print">${subHead('Rapport de l’année', B() + '/rapport')}</div>
      <div class="field no-print"><label for="ra-y">Année</label><select id="ra-y" data-nav="rapportannuel">${years.map(y => opt(y, String(y), Y)).join('')}</select></div>
      <div class="row no-print" style="flex-wrap:wrap"><button class="btn primary sm" data-act="print">Télécharger en PDF</button><a class="btn wa sm" target="_blank" rel="noopener" href="${waShare(wa)}">${I.wa} Partager le résumé</a></div>
      <article class="report stack">
        <header class="report-head"><span class="eyebrow">${esc(a.name)}</span><h1>${esc(title)}</h1><span class="muted" style="font-size:14px">Établi le ${dFR(todayISO())} avec VillageLink</span></header>
        <section class="card stack"><h2>Caisse de l’année</h2><dl class="kv num" style="margin:0"><dt>Solde au 1er janvier</dt><dd>${money(open)}</dd><dt>Entrées</dt><dd style="color:var(--green)">${inY ? '+' : ''}${money(inY)}</dd><dt>Sorties</dt><dd style="color:var(--danger)">${outY ? '−' : ''}${money(outY)}</dd><dt><b>Solde en fin de période</b></dt><dd><b>${money(close)}</b></dd></dl></section>
        <section class="card stack"><h2>Mois par mois</h2><div class="sheet-wrap"><table class="sheet num"><thead><tr><th>Mois</th><th>Entrées</th><th>Sorties</th><th>Solde</th></tr></thead><tbody>${rows.map(([p, i, o, r]) => `<tr><td>${esc(pFR(p).replace(/ \d{4}$/, ''))}</td><td>${i ? '+' : ''}${num(i)}</td><td>${o ? '−' : ''}${num(o)}</td><td>${num(r)}</td></tr>`).join('')}</tbody></table></div><span class="muted" style="font-size:14px">Montants en ${esc(CUR_LABEL[a.currency] || a.currency)}.</span></section>
        <section class="card stack"><h2>Entrées par catégorie</h2>${catList(byCat('in'))}</section>
        <section class="card stack"><h2>Dépenses par catégorie</h2>${catList(byCat('out'))}</section>
        ${sectionTable(yr)}
        <section class="card stack"><h2>Vie de l’association</h2><dl class="kv num" style="margin:0"><dt>Membres actifs</dt><dd>${activeMembers().length}</dd><dt>Réunions tenues</dt><dd>${held}</dd></dl></section>
        ${projs.length ? `<section class="card stack"><h2>Projets</h2>${projs.map(p => { const t = tot.get(p.id) || { collected: 0 }; const pc = pct(t.collected, p.goal); return `<div class="stack" style="gap:4px"><div class="between"><b>${esc(p.name)}</b><span class="num">${pc}${NB}%</span></div><div class="bar"><i style="width:${pc}%"></i></div><span class="muted num">${money(t.collected)} sur ${money(p.goal)} · ${esc(p.status)}</span></div>`; }).join('')}</section>` : ''}
      </article>`;
  };

  V.rapport = async (sub, q) => {
    const a = S.ctx.assoc, cur = curYM();
    const M = /^\d{4}-\d{2}$/.test(q.get('m') || '') && q.get('m') <= cur ? q.get('m') : cur;
    const start = M + '-01', next = addMonthYM(M, 1) + '-01';
    const txs = await monthTotals(a.id, next);
    const fx = t => (t.kind === 'in' ? 1 : -1) * Number(t.amount);
    const before = txs.filter(t => t.occurred_on < start), during = txs.filter(t => t.occurred_on >= start);
    const open = before.reduce((x, t) => x + fx(t), 0);
    const inM = during.filter(t => t.kind === 'in').reduce((x, t) => x + Number(t.amount), 0), outM = during.filter(t => t.kind === 'out').reduce((x, t) => x + Number(t.amount), 0);
    const close = open + inM - outM;
    const byCat = kind => { const m = new Map(); during.filter(t => t.kind === kind).forEach(t => m.set(t.category, (m.get(t.category) || 0) + Number(t.amount))); return [...m.entries()].filter(e => e[1] !== 0).sort((x, y) => y[1] - x[1]); };
    const deM = x => { const l = pFR(x); return /^[aeiouâéèh]/i.test(l) ? 'd’' + l : 'de ' + l; };
    const fee = hasFees() ? 1 : 0;
    const dueNow = activeMembers().filter(m => dueIn(m, M));
    const { due: dueN, paid: paidN, collected, expected, na } = await duesCount(M), unpaidN = dueN - paidN;
    const unpaid = fee && !duesHidden() ? dueNow.filter(m => paidFor(m.id, M) < feeOf(m, M)) : [];
    const [meets, polls, projects, ptot] = await Promise.all([
      sb.from('meetings').select('*').eq('association_id', a.id).gte('starts_at', new Date(start + 'T00:00:00').toISOString()).lt('starts_at', new Date(next + 'T00:00:00').toISOString()).order('starts_at').then(r => r.error ? [] : r.data, () => []),
      sb.from('polls').select('*').eq('association_id', a.id).eq('status', 'Clos').gte('closed_at', new Date(start + 'T00:00:00').toISOString()).lt('closed_at', new Date(next + 'T00:00:00').toISOString()).then(r => r.error ? [] : r.data, () => []),
      sb.from('projects').select('*').eq('association_id', a.id).eq('status', 'En cours').then(r => r.error ? [] : r.data, () => []),
      sb.from('v_project_totals').select('*').then(r => r.error ? [] : r.data, () => [])
    ]);
    const pollRes = await Promise.all(polls.map(p => Promise.all([sb.from('poll_options').select('*').eq('poll_id', p.id).order('position').then(must), sb.rpc('poll_results', { p_poll: p.id }).then(must)])));
    const tot = new Map(ptot.map(x => [x.project_id, x]));
    const months = []; for (let k = 0; k < 12; k++) months.push(addMonthYM(cur, -k));
    const title = `Rapport ${deM(M)}`;
    const wa = `${title.toUpperCase()} · ${a.name}\n\nSolde au début du mois : ${money(open)}\nEntrées : +${money(inM)}\nSorties : −${money(outM)}\nSolde à la fin du mois : ${money(close)}${fee && !na ? `\n\nCotisations : ${paidN} membre${paidN > 1 ? 's' : ''} sur ${dueN} à jour (${money(collected)} sur ${money(expected)})${unpaidN ? `\nPas encore payé : ${unpaidN} membre${unpaidN > 1 ? 's' : ''}` : ''}` : ''}${meets.length ? `\nRéunions : ${meets.length}` : ''}${polls.length ? `\nVotes clos : ${polls.length}` : ''}\n\nDétails dans l’application :\n${shortLink('rapport', a.id, 'm=' + M)}`;
    // Retardataires : le nombre, 10 noms, puis la liste complète à la demande (un nom par ligne) ; toute la liste en colonnes dans le PDF
    const unpaidBlock = list => {
      const names = list.map(m => m.full_name).sort((x, y) => x.localeCompare(y, 'fr')), li = n => `<li>${esc(n)}</li>`, k = names.length;
      return `<span class="eyebrow">Pas encore payé : ${k} membre${k > 1 ? 's' : ''}</span>
        <div class="no-print stack" style="gap:4px"><ul class="names">${names.slice(0, 10).map(li).join('')}</ul>
        ${k > 10 ? `<details class="more"><summary>Voir les ${k - 10} autres</summary><ul class="names">${names.slice(10).map(li).join('')}</ul></details>` : ''}</div>
        <ul class="names cols print-only">${names.map(li).join('')}</ul>`;
    };
    const catList = rows => rows.length ? `<dl class="kv num" style="margin:0">${rows.map(([c, v]) => `<dt>${esc(c)}</dt><dd>${money(v)}</dd>`).join('')}</dl>` : '<span class="muted">Aucune.</span>';
    return `<div class="no-print">${subHead('Rapport mensuel', B() + '/transparence')}</div>
      <div class="field no-print"><label for="rp-m">Mois</label><select id="rp-m" data-nav="rapport">${months.map(x => opt(x, pFR(x).replace(/^./, c => c.toUpperCase()), M)).join('')}</select></div>
      <div class="row no-print" style="flex-wrap:wrap"><button class="btn primary sm" data-act="print">Télécharger en PDF</button><a class="btn wa sm" target="_blank" rel="noopener" href="${waShare(wa)}">${I.wa} Partager le résumé</a><a class="btn ghost sm" href="${B()}/rapportannuel">Rapport de l’année</a></div>
      <article class="report stack">
        <header class="report-head"><span class="eyebrow">${esc(a.name)}</span><h1>${esc(title)}</h1><span class="muted" style="font-size:14px">Établi le ${dFR(todayISO())} avec VillageLink</span></header>
        <section class="card stack"><h2>Caisse</h2><dl class="kv num" style="margin:0"><dt>Solde au début du mois</dt><dd>${money(open)}</dd><dt>Entrées du mois</dt><dd style="color:var(--green)">${inM ? '+' : ''}${money(inM)}</dd><dt>Sorties du mois</dt><dd style="color:var(--danger)">${outM ? '−' : ''}${money(outM)}</dd><dt><b>Solde à la fin du mois</b></dt><dd><b>${money(close)}</b></dd></dl></section>
        ${fee ? `<section class="card stack"><div class="between"><h2>Cotisations ${esc(deM(M))}</h2>${na ? '' : `<span class="pill p-blue num">${paidN}/${dueN} à jour</span>`}</div>
          ${na ? `<span class="muted">${NA_TXT}</span>` : `<div class="bar"><i style="width:${pct(collected, expected)}%"></i></div><span class="muted num">${money(collected)} encaissés sur ${money(expected)} attendus</span>
          ${unpaid.length ? unpaidBlock(unpaid) : unpaidN ? `<span>Pas encore payé : ${unpaidN} membre${unpaidN > 1 ? 's' : ''}. Les noms sont réservés au bureau.</span>` : '<span class="ok-msg">Tout le monde a payé ce mois-ci.</span>'}`}</section>` : ''}
        <section class="card stack"><h2>Entrées par catégorie</h2>${catList(byCat('in'))}</section>
        <section class="card stack"><h2>Dépenses par catégorie</h2>${catList(byCat('out'))}</section>
        ${sectionTable(during)}
        ${meets.length ? `<section class="card stack"><h2>Réunions</h2>${meets.map(m => `<div><b>${esc(m.title)}</b> · ${esc(dLong(m.starts_at))} · <span class="pill ${MEET_PILL[m.status]}">${esc(m.status)}</span>${m.minutes ? `<p class="muted" style="margin:4px 0 0;white-space:pre-line">${esc(m.minutes.slice(0, 600))}${m.minutes.length > 600 ? '…' : ''}</p>` : ''}</div>`).join('')}</section>` : ''}
        ${polls.length ? `<section class="card stack"><h2>Décisions votées</h2>${polls.map((p, i) => { const [opts, res] = pollRes[i]; const c = new Map(res.map(r => [r.option_id, Number(r.votes)])); return `<div><b>${esc(p.question)}</b><p class="muted" style="margin:2px 0 0">${opts.map(o => `${esc(o.label)} : ${c.get(o.id) || 0}`).join(' · ')}</p></div>`; }).join('')}</section>` : ''}
        ${projects.length ? `<section class="card stack"><h2>Projets en cours</h2>${projects.map(p => { const t = tot.get(p.id) || { collected: 0 }; const pc = pct(t.collected, p.goal); return `<div class="stack" style="gap:4px"><div class="between"><b>${esc(p.name)}</b><span class="num">${pc}${NB}%</span></div><div class="bar thin"><i style="width:${pc}%"></i></div><span class="muted num" style="font-size:14px">${money(t.collected)} sur ${money(p.goal)}</span></div>`; }).join('')}</section>` : ''}
      </article>`;
  };

  /* Notifications ---------------------------------------------------- */
  const NOTIF_LINKS = [[/abonnement/i, 'abonnement', I.wallet], [/dispens/i, 'membres', I.users], [/déclaré avoir payé|paiement déclaré|déclaration de paiement/i, 'cotisations?f=claims', I.wallet], [/numéros de paiement/i, 'parametres', I.gear], [/annonce/i, 'annonces', I.mega], [/réunion|compte rendu|convocation/i, 'reunions', I.cal], [/vote/i, 'votes', I.vote], [/document/i, 'documents', I.doc],
    [/collecte/i, 'collectes', I.heart], [/section/i, 'sections', I.users], [/approbation|approuvé la dépense|refusé la dépense|demande de dépense|double validation/i, 'depenses', I.list], [/cotisation|recette|dépense|opération|contre-écriture/i, 'finances', I.list], [/projet|mise à jour/i, 'projets', I.drop], [/membre|adhésion|rôle|retiré|réintégré|bureau|rejoindre|demande de/i, 'membres', I.users], [/message|discussion/i, 'discussion', I.chat]];
  V.notifications = async () => {
    const a = S.ctx.assoc, seenKey = 'vl:notif:' + a.id, seen = Number(store.get(seenKey) || 0);
    const rows = must(await sb.from('activity_log').select('*').eq('association_id', a.id).order('id', { ascending: false }).limit(40));
    if (rows[0]) store.set(seenKey, String(Math.max(rows[0].id, seen)));
    S.ctx.notif = 0;
    try { if (navigator.clearAppBadge) navigator.clearAppBadge(); } catch (e) { /* non pris en charge */ }
    const item = l => { const hit = NOTIF_LINKS.find(([re]) => re.test(l.message)) || [null, 'journal', I.clock]; const fresh = l.id > seen && l.actor_id !== S.user.id;
      return `<a class="item notif ${fresh ? 'fresh' : ''}" href="${B()}/${hit[1]}"><span class="ico">${hit[2]}</span><div class="body"><div class="s wrap" style="color:var(--ink)"><b>${esc(String(l.actor_label || '').replace(/\s*\(.*\)$/, ''))}</b> ${esc(l.message)}</div><div class="s">${dFR(localDay(l.created_at))} à ${hm(l.created_at)}${fresh ? ' · <b class="new">Nouveau</b>' : ''}</div></div></a>`; };
    return `${subHead('Notifications', B())}
      <div class="row" style="flex-wrap:wrap"><a class="btn ghost sm" href="${B()}/annonces">${I.mega.replace('<svg ', '<svg width="18" height="18" ')} Annonces</a><a class="btn ghost sm" href="${B()}/journal">Tout le journal</a></div>
      <div class="list menu">${rows.map(item).join('') || '<div class="empty">Rien de nouveau pour le moment.</div>'}</div>
      <p class="help">Les nouveautés faites par les autres membres apparaissent ici : annonces, réunions, votes, documents, paiements et membres.</p>`;
  };

  const MSG_KINDS = ['Message', 'Idée', 'Réclamation'];
  V.discussion = async (sub, q) => {
    const a = S.ctx.assoc;
    const f = MSG_KINDS.includes(q.get('f')) ? q.get('f') : '';
    let qy = sb.from('messages').select('*').eq('association_id', a.id);
    if (f) qy = qy.eq('kind', f);
    const res = await qy.order('id', { ascending: false }).limit(100);
    if (res.error) return `${subHead('Discussion', B() + '/vie')}<p class="note">La discussion n’est pas encore installée sur la base. Le président doit coller le script « migration 1.2 » dans Supabase.</p>`;
    const rows = res.data.slice().reverse();
    if (rows.length) store.set('vl:seen:' + a.id, String(Math.max(...rows.map(m => m.id), S.ctx.lastMsg || 0)));
    const canHideAll = ['president', 'vice_president', 'secretaire'].includes(S.ctx.me.role);
    const pill = { Idée: 'p-ok', Réclamation: 'p-late', Message: '' };
    return `${subHead('Discussion', B() + '/vie')}
      <div class="chips" role="group" aria-label="Filtrer">${[['', 'Tout'], ['Idée', 'Idées'], ['Réclamation', 'Réclamations']].map(([k, l]) => `<a class="chip" style="text-decoration:none" href="${B()}/discussion${k ? '?f=' + encodeURIComponent(k) : ''}" aria-pressed="${f === k}">${l}</a>`).join('')}</div>
      <div class="chat" id="chat">${rows.map(m => { const mine = m.author_id === S.user.id; return `<div class="msg ${mine ? 'mine' : ''} ${m.hidden ? 'hidden-msg' : ''}">
        <div class="msg-head"><b>${esc(mine ? 'Vous' : m.author_label)}</b>${m.kind !== 'Message' ? ` <span class="pill ${pill[m.kind]}">${esc(m.kind)}</span>` : ''}</div>
        <div class="msg-body">${m.hidden ? 'Message masqué' + (m.hidden_by ? ' par ' + esc(m.hidden_by) : '') : (m.audio_path && m.body === 'Message vocal' ? '' : esc(m.body))}${m.hidden ? '' : voicePlay(m.audio_path, m.audio_seconds)}</div>
        <div class="msg-foot"><span>${dFR(localDay(m.created_at))} à ${hm(m.created_at)}</span>${!m.hidden && (mine || canHideAll) ? `<button class="link" data-act="hidemsg" data-id="${m.id}">Masquer</button>` : ''}</div></div>`; }).join('') || `<div class="empty">Aucun message${f ? ' dans cette catégorie' : ''}. Écrivez le premier !</div>`}</div>
      <form class="card stack" data-form="message" novalidate>
        <div class="field"><label for="ms-k">Type</label><select id="ms-k" name="kind">${MSG_KINDS.map(k => opt(k, k, f || 'Message')).join('')}</select></div>
        <div class="field"><label for="ms-b">Votre message</label><textarea id="ms-b" name="body" rows="3" maxlength="1000" placeholder="Écrivez, ou enregistrez un message vocal"></textarea></div>
        ${voiceBox('msg')}
        <p class="err" hidden></p><button class="btn primary block" type="submit">Envoyer</button>
        <p class="help">Visible par tous les membres validés. Le président, le vice-président et le secrétaire peuvent masquer un message déplacé.</p></form>`;
  };
  AFTER.discussion = () => { const c = $('#chat'); if (c && c.lastElementChild) c.lastElementChild.scrollIntoView({ block: 'end' }); };

  V.journal = async (sub, q) => {
    const p = Math.max(0, Math.floor(Number(q.get('p'))) || 0), size = 50;
    const rows = must(await sb.from('activity_log').select('*').eq('association_id', S.ctx.assoc.id).order('id', { ascending: false }).range(p * size, p * size + size));
    const more = rows.length > size; if (more) rows.pop();
    return `${subHead('Journal d’activité', B() + '/transparence')}<p class="note">Le journal est en lecture seule. Personne, pas même le président, ne peut effacer une ligne.${duesHidden() ? ' Les lignes sur les recettes et sur les paiements des autres membres sont réservées au bureau.' : ''}</p>
      <div class="list">${rows.map(logItem).join('') || '<div class="empty">Aucune activité.</div>'}</div>
      ${p || more ? `<div class="pager">${p ? `<a class="btn ghost sm" href="${B()}/journal?p=${p - 1}">← Plus récent</a>` : '<span></span>'}${more ? `<a class="btn ghost sm" href="${B()}/journal?p=${p + 1}">Plus ancien →</a>` : ''}</div>` : ''}`;
  };

  V.plus = async () => {
    const a = S.ctx.assoc, me = S.ctx.me, st = subStatus(a);
    const items = [['parametres', 'Paramètres de l’association', 'Fiche, cotisation, numéros de paiement, code d’invitation', I.gear]];
    if (canManageSub()) items.push(['abonnement', 'Abonnement', st === 'blocked' ? 'Association suspendue par VillageLink' : st === 'active' ? `Formule ${(PLANS[a.plan] || {}).label || ''} jusqu’au ${dFR(a.paid_until)}` : st === 'trial' ? (a.trial_ends ? `Essai gratuit jusqu’au ${dFR(a.trial_ends)}` : 'Essai gratuit') : 'Essai terminé : activer l’abonnement', I.wallet]);
    items.push(['__assoc', 'Mes associations', 'Changer, rejoindre ou créer une association', I.swap]);
    return `<h1>Mon profil</h1>
      <div class="row"><span class="av lg" aria-hidden="true">${esc(initials(me.full_name))}</span><div style="min-width:0"><h2>${esc(me.full_name)}</h2><div class="muted" style="font-size:15px">${esc(ROLES[me.role])} · ${esc(accountLabel())}</div></div></div>
      <div class="list menu">${items.map(([k, t, sx, ic]) => `<a class="item" href="${k === '__assoc' ? '#/bienvenue' : B() + '/' + k}"><span class="ico">${ic}</span><div class="body"><div class="t">${t}</div><div class="s">${sx}</div></div><span class="chev">${I.chev}</span></a>`).join('')}</div>
      <section class="card stack" id="push-card"><h2>Rappels sur ce téléphone</h2><p class="muted" style="margin:0;font-size:15px">Recevez une notification 3 jours avant l’échéance de votre cotisation, le jour même, et en cas de retard.</p><div id="push-state" class="stack"><span class="muted">Vérification…</span></div></section>
      <section class="card stack"><h2>Langue</h2><div class="seg" role="group" aria-label="Langue">${LANGS.map(([k, l]) => `<button data-act="lang" data-lang="${k}" aria-pressed="${langNow() === k}">${l}</button>`).join('')}</div>
        <p class="help">Le pular est en essai : certains textes restent en français.</p></section>
      <section class="card stack"><h2>Apparence</h2><div class="seg seg3" role="group" aria-label="Apparence">${THEMES.map(([k, l]) => `<button data-act="theme" data-theme="${k}" aria-pressed="${themeNow() === k}">${l}</button>`).join('')}</div>
        <p class="help">Le mode clair se lit mieux en plein soleil.</p></section>
      <section class="card stack"><h2>Verrou par code</h2>${pinGet() ? `<p class="muted" style="margin:0;font-size:15px">Le code est demandé à l’ouverture de l’application, et quand vous revenez après un moment.</p><button class="btn ghost sm" data-act="pinoff">Retirer le code</button>` : `<p class="muted" style="margin:0;font-size:15px">Un code à 4 chiffres protège l’application si quelqu’un prend votre téléphone.</p><form class="stack" data-form="pinset" novalidate><div class="field"><label for="pin-a">Nouveau code (4 chiffres)</label><input id="pin-a" name="pin" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"></div><div class="field"><label for="pin-b">Répétez le code</label><input id="pin-b" name="pin2" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"></div><p class="err" hidden></p><button class="btn primary block" type="submit">Activer le verrou</button></form>`}<p class="help">Ce verrou reste sur ce téléphone. Il ne remplace pas votre mot de passe.</p></section>
      <button class="btn danger block" data-act="signout">${I.out} Se déconnecter</button>
      ${delAcctBox()}
      <p class="muted" style="font-size:14px;text-align:center">VillageLink · version 2.2 · <a class="link" href="confidentialite.html">Confidentialité</a> · <a class="link" href="conditions.html">Conditions</a></p>`;
  };

  /* Notifications sur le téléphone ----------------------------------- */
  const VAPID_PUBLIC = 'BHdpu4C4Fk4SvXgfSIzwgUIdpNPU4jLnPYFVuDVegMGDbiXhQuA5UqO5rDp3jQrCY0RFzYq2AFihYshAxKF_zY0';
  const b64u = s => { const p = '='.repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && (location.protocol === 'https:' || location.hostname === '127.0.0.1');
  async function pushSub() { if (!pushSupported()) return null; const reg = await navigator.serviceWorker.getRegistration(); return reg ? reg.pushManager.getSubscription() : null; }
  async function drawPush() {
    const box = $('#push-state'); if (!box) return;
    if (!pushSupported()) { box.innerHTML = '<p class="note" style="margin:0">Ce navigateur ne reçoit pas les notifications. Sur Android, ouvrez VillageLink dans Chrome et installez l’application. Sur iPhone, ajoutez-la d’abord à l’écran d’accueil.</p>'; return; }
    if (Notification.permission === 'denied') { box.innerHTML = '<p class="note" style="margin:0">Les notifications sont bloquées pour VillageLink. Autorisez-les dans les réglages du navigateur (cadenas à côté de l’adresse → Notifications), puis revenez ici.</p>'; return; }
    let sub = null; try { sub = await pushSub(); } catch (e) { /* rien */ }
    box.innerHTML = sub
      ? '<span class="pill p-ok" style="width:max-content">Activés sur ce téléphone</span><div class="row" style="flex-wrap:wrap"><button class="btn ghost sm" data-act="pushtest">Envoyer une notification de test</button><button class="btn ghost sm" data-act="pushoff">Désactiver</button></div>'
      : '<button class="btn primary block" data-act="pushon">Activer les rappels</button>';
  }
  async function pushOn() {
    if (!pushSupported()) fail('Ce navigateur ne reçoit pas les notifications.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') fail('Autorisez les notifications pour recevoir les rappels.');
    const reg = await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID_PUBLIC) });
    const j = sub.toJSON();
    must(await sb.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_ua: navigator.userAgent.slice(0, 300) }));
  }
  async function pushOff(silent) {
    const sub = await pushSub().catch(() => null); if (!sub) return;
    try { await sb.rpc('remove_push_subscription', { p_endpoint: sub.endpoint }); } catch (e) { if (!silent) throw e; }
    await sub.unsubscribe().catch(() => {});
  }
  async function pushTest() {
    const { data } = await sb.auth.getSession(), tok = data && data.session && data.session.access_token;
    const r = await fetch(CFG.supabaseUrl + '/functions/v1/send-reminders', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseAnonKey, Authorization: 'Bearer ' + tok }, body: '{}' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) fail(j.error || 'Envoi impossible pour le moment.');
    if (!j.sent) fail('Ce téléphone n’est plus inscrit. Désactivez puis réactivez les rappels.');
  }
  AFTER.plus = () => { drawPush(); };
  // Rappels (v2.6.0) : carte sur l'accueil tant que ce téléphone ne reçoit pas les rappels.
  // « Plus tard » la cache 30 jours (vl:pushask:<compte>). Rien si le navigateur ne sait pas
  // recevoir de notifications ou si elles sont bloquées (Mon profil l'explique).
  const pushAskKey = () => 'vl:pushask:' + (S.user ? S.user.id : '');
  async function drawPushAsk() {
    const box = $('#push-ask'); if (!box) return;
    if (!pushSupported() || Notification.permission === 'denied') return;
    const later = Number(store.get(pushAskKey()) || 0); if (later && Date.now() - later < 30 * 864e5) return;
    let sub = null; try { sub = await pushSub(); } catch (e) { return; }
    if (sub || !box.isConnected) return;
    box.innerHTML = `<section class="card stack push-ask"><h2>Recevez vos rappels de cotisation</h2><p class="muted" style="margin:0;font-size:15px">Une notification sur ce téléphone 3 jours avant l’échéance, le jour même, et en cas de retard. Vous n’oubliez plus votre cotisation.</p><div class="row" style="flex-wrap:wrap"><button class="btn primary" data-act="pushon-ask">Activer les rappels</button><button class="btn ghost" data-act="pushlater">Plus tard</button></div></section>`;
  }
  AFTER.home = () => { drawPushAsk(); };

  /* Langue : français ou pular (traduction des textes affichés) -------- */
  const LANGS = [['fr', 'Français'], ['ff', 'Pular (essai)']];
  const langNow = () => (store.get('vl:lang') === 'ff' && window.VL_FF ? 'ff' : 'fr');
  const FF_ATTRS = ['placeholder', 'aria-label', 'title'];
  function translateTree(node) {
    if (langNow() !== 'ff' || !node) return;
    const D = window.VL_FF;
    const tr = txt => { const k = txt.trim(); return k && Object.prototype.hasOwnProperty.call(D, k) ? txt.replace(k, D[k]) : null; };
    if (node.nodeType === 3) { const v = tr(node.nodeValue); if (v != null) node.nodeValue = v; return; }
    if (node.nodeType !== 1) return;
    const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.parentNode && /^(SCRIPT|STYLE|TEXTAREA)$/.test(n.parentNode.nodeName) ? 2 : 1) });
    const list = []; while (w.nextNode()) list.push(w.currentNode);
    list.forEach(n => { const v = tr(n.nodeValue); if (v != null) n.nodeValue = v; });
    [node, ...node.querySelectorAll('[placeholder],[aria-label],[title]')].forEach(el => FF_ATTRS.forEach(a => { if (el.hasAttribute && el.hasAttribute(a)) { const v = tr(el.getAttribute(a)); if (v != null) el.setAttribute(a, v); } }));
  }
  function applyLang() {
    document.documentElement.lang = langNow() === 'ff' ? 'ff' : 'fr';
    if (applyLang.obs) { applyLang.obs.disconnect(); applyLang.obs = null; }
    if (langNow() !== 'ff') return;
    translateTree(document.body);
    applyLang.obs = new MutationObserver(ms => ms.forEach(m => { if (m.type === 'characterData') translateTree(m.target); else m.addedNodes.forEach(translateTree); }));
    applyLang.obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  applyLang();

  function catsCard() {
    const cats = S.ctx.cats || [], mg = can('categories'), cur = esc(CUR_LABEL[S.ctx.assoc.currency] || S.ctx.assoc.currency);
    const count = id => activeMembers().filter(m => m.category_id === id).length;
    return `<section class="card stack" id="categories"><h2>Catégories de membres</h2>
      <p class="muted" style="margin:0;font-size:14px">Quand tous ne paient pas la même cotisation : par exemple « Gérant / propriétaire » et « Apprenti ». Un membre sans catégorie paie la cotisation générale ci-dessous. Mettez 0 pour une catégorie dispensée.</p>
      ${cats.map(c => mg ? `<form class="cat-row" data-form="category" data-id="${c.id}" novalidate><input name="name" value="${esc(c.name)}" maxlength="60" aria-label="Nom de la catégorie"><input name="fee_amount" type="number" inputmode="numeric" min="0" step="1" value="${esc(c.fee_amount)}" aria-label="Cotisation par mois (${cur})"><button class="btn ghost sm" type="submit">OK</button><button class="iconbtn sm-del" type="button" data-act="delcat" data-id="${c.id}" aria-label="Supprimer la catégorie ${esc(c.name)}">✕</button><span class="muted cat-n">${count(c.id)} membre${count(c.id) > 1 ? 's' : ''} · ${Number(c.fee_amount) ? money(c.fee_amount) + ' par mois' : 'dispensés'}</span><p class="err" hidden></p></form>`
        : `<div class="between num"><span>${esc(c.name)} <span class="muted">(${count(c.id)})</span></span><b>${Number(c.fee_amount) ? money(c.fee_amount) : 'Dispensé'}</b></div>`).join('') || '<span class="muted">Aucune catégorie : tout le monde paie la même cotisation.</span>'}
      ${mg && !fullPlan() ? upsell('Les catégories de cotisation : gérant, apprenti…') : ''}${mg && fullPlan() ? `<form class="stack" data-form="category" novalidate><div class="row2"><div class="field"><label for="ct-n">Nouvelle catégorie</label><input id="ct-n" name="name" maxlength="60" placeholder="Ex. Apprenti"></div><div class="field"><label for="ct-f">Cotisation par mois (${cur})</label><input id="ct-f" name="fee_amount" type="number" inputmode="numeric" min="0" step="1" placeholder="Ex. 1000"></div></div><p class="err" hidden></p><button class="btn ghost block" type="submit">Ajouter la catégorie</button></form>
        ${cats.length ? '<p class="help">Rangez ensuite chaque membre dans sa catégorie depuis sa fiche (Modifier la fiche).</p>' : ''}` : ''}</section>`;
  }

  const mmCard = () => {
    const p = S.ctx.payNums || {}, ed = canSetPayNums(), ro = ed ? '' : 'disabled';
    return `<form class="card stack" id="mm" data-form="paynums" novalidate><h2>Recevoir les cotisations par mobile money</h2>
      <p class="muted" style="margin:0;font-size:14px">Les membres envoient l’argent à ces numéros avec leur propre application, puis touchent « J’ai payé ». La cotisation compte quand le trésorier confirme l’avoir reçue. VillageLink ne touche jamais à l’argent.</p>
      ${ed ? '' : '<p class="help">Seuls le président et le trésorier changent ces numéros. Chaque changement est visible dans le journal.</p>'}
      <div class="field"><label for="mm-h">Nom affiché chez Wave / Orange Money</label><input id="mm-h" name="holder" value="${esc(p.holder || '')}" placeholder="Ex. Boubacar Baldé" ${ro}></div>
      <div class="field"><label for="mm-w">Numéro Wave</label><input id="mm-w" name="wave" type="tel" inputmode="tel" value="${esc(p.wave || '')}" placeholder="+221 77 000 00 00" ${ro}></div>
      <div class="field"><label for="mm-l">Lien de paiement Wave (conseillé)</label><input id="mm-l" name="wave_link" type="url" inputmode="url" value="${esc(p.wave_link || '')}" placeholder="https://pay.wave.com/m/…" ${ro}><p class="help">Dans Wave : <b>Envoi de lien</b>, puis copiez le lien. Les membres auront un bouton qui ouvre Wave avec le bon montant déjà rempli.</p></div>
      <div class="field"><label for="mm-o">Numéro Orange Money</label><input id="mm-o" name="orange" type="tel" inputmode="tel" value="${esc(p.orange || '')}" ${ro}></div>
      <div class="field"><label for="mm-f">Numéro Free Money</label><input id="mm-f" name="free" type="tel" inputmode="tel" value="${esc(p.free || '')}" ${ro}></div>
      ${ed ? '<p class="err" hidden></p><button class="btn primary block" type="submit">Enregistrer les numéros</button><p class="help">Laissez vide un service que vous n’utilisez pas. Tous les membres seront prévenus du changement.</p>' : ''}</form>`;
  };

  // Message d'invitation (v2.4.0) : un lien qui remplit le code tout seul, et le code en secours.
  const joinLink = a => location.origin + location.pathname + '#/rejoindre/' + encodeURIComponent(a.invite_code);
  const inviteText = a => `Rejoignez « ${a.name} » sur VillageLink pour suivre les cotisations et les projets du village.\n\nAppuyez sur ce lien, créez votre compte, puis appuyez sur « Rejoindre » :\n${joinLink(a)}\n\nSi le lien ne s’ouvre pas, allez sur ${location.origin + location.pathname} et entrez ce code : ${a.invite_code}`;

  V.parametres = async () => {
    const a = S.ctx.assoc, pres = can('settings');
    const invite = inviteText(a);
    const ro = pres ? '' : 'disabled';
    const cvPrev = can('cover') ? await coverUrl(a) : '';
    return `${subHead('Association', B() + '/plus')}
      <section class="card stack"><h2>Code d’invitation</h2><p class="muted" style="margin:0;font-size:14px">Les membres créent leur compte puis entrent ce code. Ceux que le trésorier a déjà inscrits retrouvent leur historique grâce à leur numéro de téléphone.</p>
        <div class="code">${esc(a.invite_code)}</div>
        <a class="btn wa block" target="_blank" rel="noopener" data-act="invited" href="${waShare(invite)}">${I.wa} Envoyer l’invitation sur WhatsApp</a>
        ${pres ? '<button class="btn ghost sm" data-act="newcode">Changer le code</button>' : ''}</section>
      ${can('members') ? `<section class="card stack"><h2>Exporter les données</h2><p class="muted" style="margin:0;font-size:14px">Téléchargez un fichier que vous ouvrez dans Excel : la liste des membres, ou toutes les opérations de la caisse.</p><div class="row" style="flex-wrap:wrap"><button class="btn ghost sm" data-act="exp" data-what="membres">Les membres</button><button class="btn ghost sm" data-act="exp" data-what="operations">Les opérations</button></div><p class="help">La liste des membres contient les numéros de téléphone : gardez le fichier pour vous.</p></section>` : ''}
      ${can('cover') ? `<form class="card stack" data-form="cover" novalidate><h2>Photo de couverture</h2><p class="muted" style="margin:0;font-size:14px">Elle s’affiche en haut de l’accueil pour tous les membres. Choisissez une belle photo du village.</p>
        ${cvPrev ? `<div class="cover cover-sm"><img src="${esc(cvPrev)}" alt=""></div>` : ''}
        <div class="field"><label for="cv-f">${cvPrev ? 'Changer la photo' : 'Choisir une photo'}</label><input id="cv-f" name="file" type="file" accept="image/*"></div>
        <button class="btn primary block" type="submit">Enregistrer la photo</button>
        ${cvPrev ? '<button class="btn ghost sm" type="button" data-act="coverdel">Retirer la photo</button>' : ''}</form>` : ''}
      ${catsCard()}
      ${mmCard()}
      <form class="stack" data-form="assoc" novalidate>
        ${pres ? '' : '<p class="note">Seul le président peut modifier ces informations.</p>'}
        <span class="eyebrow">Cotisation</span>
        <div class="row2"><div class="field"><label for="as-fee">${(S.ctx.cats || []).length ? 'Cotisation générale par mois' : 'Montant par mois'}</label><input id="as-fee" name="fee_amount" type="number" inputmode="numeric" min="0" step="1" value="${esc(a.fee_amount)}" ${ro}></div><div class="field"><label for="as-due">Jour d’échéance</label><input id="as-due" name="fee_due_day" type="number" inputmode="numeric" min="1" max="28" value="${esc(a.fee_due_day)}" ${ro}></div></div>
        <p class="help" style="margin-top:-6px">Un nouveau montant compte à partir du mois en cours. Les mois passés gardent l’ancien montant.</p>
        <div class="field"><label for="as-start">Suivre les cotisations à partir de</label><input id="as-start" name="dues_start" type="month" value="${esc(ym(a.dues_start))}" ${ro}><p class="help">Les mois précédents ne comptent pas comme des retards.</p></div>
        <div class="field"><label for="as-cur">Monnaie</label><select id="as-cur" name="currency" ${ro || (S.ctx.bal.in || S.ctx.bal.out ? 'disabled' : '')}>${CURRENCIES.map(([k, l]) => opt(k, l, a.currency)).join('')}</select>${S.ctx.bal.in || S.ctx.bal.out ? '<p class="help">La monnaie ne peut plus changer : l’association a déjà des montants enregistrés.</p>' : ''}</div>
        <div class="field"><label class="check" style="align-items:flex-start"><input type="checkbox" name="dues_private" ${a.dues_private ? 'checked' : ''} ${ro} style="margin-top:2px"> <span><b>Réserver au bureau les cotisations de chacun</b><br><span class="muted" style="font-size:14px;font-weight:400">Coché : un simple membre voit ses propres paiements et tous les totaux, mais pas qui a payé ni qui est en retard. Le président, les vice-présidents, le secrétaire général et les trésoriers voient tout ; un trésorier de section voit sa section. Décoché : chacun voit les cotisations de tous.</span></span></label></div>
        <span class="eyebrow">Dépenses</span>
        <div class="field"><label class="check" style="align-items:flex-start"><input type="checkbox" name="expense_approval" ${a.expense_approval ? 'checked' : ''} ${ro} style="margin-top:2px"> <span><b>Double validation des dépenses</b><br><span class="muted" style="font-size:14px;font-weight:400">Le trésorier propose, le président ou le vice-président approuve. Aucune sortie d’argent sans deux personnes.</span></span></label></div>
        <span class="eyebrow">Fiche de l’association</span>
        <div class="field"><label for="as-name">Nom</label><input id="as-name" name="name" value="${esc(a.name)}" ${ro}></div>
        <div class="row2"><div class="field"><label for="as-vil">Village d’origine</label><input id="as-vil" name="village" value="${esc(a.village)}" ${ro}></div><div class="field"><label for="as-oc">Pays d’origine</label><input id="as-oc" name="origin_country" value="${esc(a.origin_country)}" ${ro}></div></div>
        <div class="row2"><div class="field"><label for="as-reg">Région</label><input id="as-reg" name="region" value="${esc(a.region)}" ${ro}></div><div class="field"><label for="as-pre">Préfecture</label><input id="as-pre" name="prefecture" value="${esc(a.prefecture)}" ${ro}></div></div>
        <div class="row2"><div class="field"><label for="as-rc">Ville de résidence</label><input id="as-rc" name="residence_city" value="${esc(a.residence_city)}" ${ro}></div><div class="field"><label for="as-rco">Pays de résidence</label><input id="as-rco" name="residence_country" value="${esc(a.residence_country)}" ${ro}></div></div>
        <div class="field"><label for="as-fd">Date de création</label><input id="as-fd" name="founded_on" type="date" value="${esc(a.founded_on)}" ${ro}></div>
        <div class="field"><label for="as-desc">Description</label><textarea id="as-desc" name="description" rows="3" ${ro}>${esc(a.description)}</textarea></div>
        ${pres ? '<p class="err" hidden></p><button class="btn primary block" type="submit">Enregistrer</button>' : ''}
      </form>`;
  };

  /* ------------------------------------------------------------------
     Formulaires
  ------------------------------------------------------------------ */
  const val = (fd, k) => String(fd.get(k) ?? '').trim();
  const intVal = (fd, k) => { const v = val(fd, k); if (v === '') return NaN; const n = Number(v.replace(',', '.')); if (Number.isFinite(n) && !Number.isInteger(n)) fail('Écrivez le montant en chiffres, sans point ni virgule : 1500, pas 1.500.'); return Math.round(n); };
  const fail = m => { const e = new Error(m); e.user = true; throw e; };

  async function compress(file) {
    if (!file || !file.size) return null;
    if (file.type.startsWith('image/') && !/heic|heif/i.test(file.type) && window.createImageBitmap) {
      try {
        const bmp = await createImageBitmap(file);
        const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
        const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.8));
        if (blob) return new File([blob], 'justificatif.jpg', { type: 'image/jpeg' });
      } catch (e) { /* on envoie l'original */ }
    }
    return file;
  }

  const FORMS = {
    async auth(fd) {
      const email = val(fd, 'email'), pw = String(fd.get('password') || '');
      if (!/^\S+@\S+\.\S+$/.test(email)) fail('Saisissez une adresse email valide.');
      if (S.authMode === 'reset') {
        must(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }));
        S.authMsg = 'Si un compte existe pour cette adresse, un lien pour choisir un nouveau mot de passe vient d’être envoyé.';
        S.authMode = 'login'; return renderAuth();
      }
      if (pw.length < 8) fail('Le mot de passe doit faire au moins 8 caractères.');
      if (S.authMode === 'signup') {
        const r = must(await sb.auth.signUp({ email, password: pw, options: { emailRedirectTo: location.origin + location.pathname } }));
        if (!r.session) { S.authMsg = 'Compte créé. Ouvrez le lien reçu par email pour l’activer, puis connectez-vous.'; S.authMode = 'login'; return renderAuth(); }
      } else {
        must(await sb.auth.signInWithPassword({ email, password: pw }));
      }
      S.authMsg = '';
    },
    async phone(fd) {
      const cc = val(fd, 'cc'), num = val(fd, 'num'), full = phoneFull(cc, num), d = digits(full);
      S.phone.cc = cc; S.phone.num = num;
      if (!full || d.length < 8 || d.length > 15) fail(cc ? 'Saisissez votre numéro, sans l’indicatif.' : 'Saisissez le numéro complet avec l’indicatif, par exemple +33 6 12 34 56 78.');
      must(await sb.auth.signInWithOtp({ phone: full }));
      Object.assign(S.phone, { step: 'code', full, sentAt: Date.now() }); S.authMsg = '';
      renderPhoneAuth();
    },
    async phonecode(fd) {
      const code = digits(val(fd, 'code'));
      if (code.length !== 6) fail('Saisissez les 6 chiffres reçus sur WhatsApp.');
      must(await sb.auth.verifyOtp({ phone: S.phone.full, token: code, type: 'sms' }));
      Object.assign(S.phone, { step: 'num', full: '', sentAt: 0 }); S.authMode = 'login'; S.authMsg = '';
    },
    async newpw(fd) {
      const pw = String(fd.get('password') || '');
      if (pw.length < 8) fail('Le mot de passe doit faire au moins 8 caractères.');
      const lv = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (lv.data && lv.data.nextLevel === 'aal2' && lv.data.currentLevel !== 'aal2') {
        const box = document.getElementById('np-mfa'); if (box) box.hidden = false;
        const code = String(fd.get('code') || '').replace(/\D/g, '');
        if (code.length !== 6) fail('Entrez le code à 6 chiffres affiché dans votre appli de codes.');
        const fl = await sb.auth.mfa.listFactors();
        const f = !fl.error && (fl.data.totp || []).find(x => x.status === 'verified');
        if (!f) fail('Code de sécurité introuvable. Contactez contact@villagelinkafrica.com.');
        const v = await sb.auth.mfa.challengeAndVerify({ factorId: f.id, code });
        if (v.error) fail('Code incorrect ou expiré. Réessayez avec le code affiché maintenant.');
      }
      must(await sb.auth.updateUser({ password: pw }));
      toast('Mot de passe modifié'); go('#/');
    },
    async join(fd) {
      const code = val(fd, 'code'), name = val(fd, 'full_name');
      if (code.length < 4) fail('Saisissez le code d’invitation.');
      if (name.length < 2) fail('Saisissez votre nom complet.');
      const id = must(await sb.rpc('join_association', { p_code: code, p_full_name: name, p_phone: val(fd, 'phone') }));
      if (!id) fail('Code d’invitation inconnu. Vérifiez-le auprès du bureau.');
      S.ctx = null;
      const mine = must(await sb.rpc('my_memberships')).find(a => a.association_id === id);
      if (mine && mine.pending) { toast('Demande envoyée au bureau'); return renderWelcome(); }
      toast('Bienvenue dans l’association'); go('#/a/' + id);
    },
    async create(fd) {
      const name = val(fd, 'name'), you = val(fd, 'full_name'), fee = intVal(fd, 'fee'), due = intVal(fd, 'due_day');
      if (name.length < 3) fail('Donnez un nom à l’association.');
      if (you.length < 2) fail('Saisissez votre nom complet.');
      if (!val(fd, 'village')) fail('Indiquez le village ou la ville d’origine.');
      if (!isNaN(fee) && fee < 0) fail('La cotisation ne peut pas être négative.');
      const id = must(await sb.rpc('create_association', {
        p_name: name, p_full_name: you, p_phone: val(fd, 'phone'), p_origin_country: val(fd, 'origin_country'), p_region: val(fd, 'region'),
        p_prefecture: val(fd, 'prefecture'), p_village: val(fd, 'village'), p_residence_country: val(fd, 'residence_country'),
        p_residence_city: val(fd, 'residence_city'), p_currency: val(fd, 'currency') || 'XOF', p_fee_amount: isNaN(fee) ? 0 : fee, p_fee_due_day: isNaN(due) ? 5 : due
      }));
      S.ctx = null; toast('Association créée'); go('#/a/' + id);
    },
    async member(fd, form) {
      const id = form.dataset.id, name = val(fd, 'full_name');
      if (name.length < 2) fail('Saisissez le nom complet.');
      const email = val(fd, 'email');
      if (email && !/^\S+@\S+\.\S+$/.test(email)) fail('Adresse email invalide.');
      const row = { full_name: name, phone: val(fd, 'phone'), city: val(fd, 'city'), country: val(fd, 'country'), email, joined_on: val(fd, 'joined_on') || todayISO() };
      if (fd.has('section_id')) row.section_id = val(fd, 'section_id') || null;
      if (fd.has('category_id')) row.category_id = val(fd, 'category_id') || null;
      if (can('roles') && fd.get('role')) row.role = val(fd, 'role');
      let mid = id;
      if (id) {
        row.active = fd.get('active') === 'on';
        must(await sb.from('members').update(row).eq('id', id).select('id').single());
      } else {
        const dup = S.ctx.members.find(m => m.full_name.toLowerCase() === name.toLowerCase() && digits(m.phone).slice(-9) === digits(row.phone).slice(-9));
        if (dup) fail('Ce membre existe déjà.');
        row.association_id = S.ctx.assoc.id;
        mid = must(await sb.from('members').insert(row).select('id').single()).id;
      }
      await refresh(); toast(id ? 'Fiche enregistrée' : 'Membre ajouté'); go(B() + '/m/' + mid);
    },
    async transferpres(fd, form) {
      if (!val(fd, 'my_role')) fail('Choisissez votre nouveau rôle.');
      if (fd.get('ok') !== 'on') fail('Cochez la case pour confirmer.');
      const t = S.ctx.byId.get(form.dataset.id);
      must(await sb.rpc('transfer_presidency', { p_member: form.dataset.id, p_my_role: val(fd, 'my_role') }));
      await refresh(); toast((t ? t.full_name : 'Le membre') + ' est maintenant président'); go(B() + '/m/' + form.dataset.id);
    },
    async import(fd) {
      const rows = parseImport(fd.get('text'));
      if (!rows.length) fail('Aucun membre reconnu. Mettez un membre par ligne.');
      if (rows.length > 2000) fail('2 000 membres maximum par import.');
      const seen = new Set(S.ctx.members.map(m => m.full_name.toLowerCase() + '|' + digits(m.phone).slice(-9)));
      const joined = val(fd, 'joined_on') || todayISO();
      const fresh = rows.filter(r => { const k = r.full_name.toLowerCase() + '|' + digits(r.phone).slice(-9); if (seen.has(k)) return false; seen.add(k); return true; })
        .map(r => ({ ...r, association_id: S.ctx.assoc.id, joined_on: joined, country: S.ctx.assoc.residence_country || '' }));
      for (let i = 0; i < fresh.length; i += 200) must(await sb.from('members').insert(fresh.slice(i, i + 200)));
      await refresh();
      toast(`${fresh.length} membre${fresh.length > 1 ? 's' : ''} importé${fresh.length > 1 ? 's' : ''}${rows.length - fresh.length ? `, ${rows.length - fresh.length} déjà présent${rows.length - fresh.length > 1 ? 's' : ''}` : ''}`);
      go(B() + '/membres');
    },
    async pay(fd) {
      const mid = val(fd, 'member_id'), period = val(fd, 'period');
      const m = S.ctx.byId.get(mid); if (!m) fail('Choisissez un membre.');
      if (!/^\d{4}-\d{2}$/.test(period)) fail('Choisissez le mois concerné.');
      const fee = feeOf(m, period); if (!fee) fail('Ce membre est dispensé de cotisation.');
      const { amount, fx } = readAmount(fd);
      if (paidFor(mid, period) >= fee) fail(`${pFR(period)} est déjà réglé pour ce membre. Choisissez un autre mois.`);
      const parts = fx.orig_currency ? [{ period, amount }] : spread(m, period, amount);
      if (!parts) fail('Ce montant couvre plus de 24 mois. Vérifiez le montant.');
      const base = { association_id: S.ctx.assoc.id, kind: 'in', category: 'Cotisations', occurred_on: val(fd, 'occurred_on') || todayISO(),
        member_id: mid, payment_method: val(fd, 'payment_method') };
      const note = val(fd, 'comment'), many = parts.length > 1;
      // Une seule demande à la base : soit tous les mois sont enregistrés, soit aucun.
      const ref = val(fd, 'client_ref') || null;
      const res = await sb.from('transactions').insert(parts.map((x, i) => ({ ...base, amount: x.amount, period: x.period, description: 'Cotisation de ' + pFR(x.period),
        comment: many ? [note, `Paiement de ${money(amount)} réparti sur ${parts.length} mois.`].filter(Boolean).join(' ') : note, ...(many ? {} : fx),
        client_ref: ref && (many ? `${ref}:${i + 1}` : ref) }))).select('id');
      if (isDup(res.error)) { await refresh(); toast('Ce paiement était déjà enregistré'); return go(B() + '/m/' + mid); }
      const rows = must(res);
      await refresh();
      if (many) { toast(`Paiement réparti sur ${parts.length} mois`); return go(B() + '/m/' + mid); }
      toast('Paiement enregistré'); go(B() + '/op/' + rows[0].id + '?recu=1');
    },
    async op(fd, form) {
      const kind = form.dataset.type === 'out' ? 'out' : 'in', colId = val(fd, 'collection_id') || null, mid = val(fd, 'member_id') || null;
      let desc = val(fd, 'description');
      if (colId && kind === 'in' && !desc) { if (!mid) fail('Indiquez le nom de la personne qui contribue dans la description.'); desc = 'Contribution de ' + memberName(mid); }
      const { amount, fx } = readAmount(fd);
      if (desc.length < 2) fail('Ajoutez une description pour que les membres comprennent l’opération.');
      if (kind === 'out' && amount > S.ctx.bal.in - S.ctx.bal.out) fail(`Le montant dépasse le solde disponible (${money(S.ctx.bal.in - S.ctx.bal.out)}).`);
      const ref = val(fd, 'client_ref') || null;
      let proof_path = '';
      const file = await compress(fd.get('proof'));
      if (file) {
        if (file.size > 5 * 1024 * 1024) fail('Le justificatif dépasse 5 Mo. Prenez une photo plus légère.');
        const ext = file.type === 'application/pdf' ? 'pdf' : (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
        proof_path = `${S.ctx.assoc.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        must(await sb.storage.from('proofs').upload(proof_path, file, { contentType: file.type, upsert: false }));
      }
      if (kind === 'out' && S.ctx.assoc.expense_approval) {
        const er = await sb.from('expense_requests').insert({
          association_id: S.ctx.assoc.id, category: val(fd, 'category'), amount, occurred_on: val(fd, 'occurred_on') || todayISO(),
          description: desc, project_id: val(fd, 'project_id') || null, comment: val(fd, 'comment'), proof_path, collection_id: colId, section_id: val(fd, 'section_id') || null, client_ref: ref, ...fx
        }).select('id').single();
        if (isDup(er.error)) { await refresh(); toast('Cette dépense était déjà envoyée'); return go(B() + '/depenses'); }
        const r = must(er);
        await refresh(); toast('Dépense envoyée pour approbation'); return go(B() + '/depense/' + r.id);
      }
      const tr = await sb.from('transactions').insert({
        association_id: S.ctx.assoc.id, kind, category: val(fd, 'category'), amount, occurred_on: val(fd, 'occurred_on') || todayISO(),
        description: desc, project_id: val(fd, 'project_id') || null, payment_method: val(fd, 'payment_method'), comment: val(fd, 'comment'), proof_path, collection_id: colId, member_id: mid, section_id: val(fd, 'section_id') || null, client_ref: ref, ...fx
      }).select('*').single();
      if (isDup(tr.error)) {
        const old = await sb.from('transactions').select('id').eq('association_id', S.ctx.assoc.id).eq('client_ref', ref).maybeSingle();
        await refresh(); toast('Cette opération était déjà enregistrée');
        return go(old.data ? B() + '/op/' + old.data.id : B() + '/finances');
      }
      const t = must(tr);
      await refresh();
      if (colId) { toast(kind === 'out' ? 'Remise enregistrée' : 'Contribution enregistrée'); return go(B() + '/collecte/' + colId); }
      toast(kind === 'out' ? 'Dépense enregistrée' : 'Recette enregistrée'); go(B() + '/op/' + t.id);
    },
    async reverse(fd, form) {
      const reason = val(fd, 'reason');
      if (reason.length < 4) fail('Indiquez le motif de l’annulation.');
      const nid = must(await sb.rpc('reverse_transaction', { p_id: Number(form.dataset.id), p_reason: reason }));
      await refresh(); toast('Contre-écriture enregistrée'); go(B() + '/op/' + nid);
    },
    async ppublic(fd, form) {
      const row = { public_contact: val(fd, 'contact') };
      if (form.dataset.on !== '1') {
        const a = new Uint8Array(12); crypto.getRandomValues(a);
        row.public_slug = Array.from(a, x => 'abcdefghijkmnpqrstuvwxyz23456789'[x % 32]).join('');
      }
      must(await sb.from('projects').update(row).eq('id', form.dataset.id).select('id').single());
      toast(form.dataset.on === '1' ? 'Page mise à jour' : 'Page publique en ligne'); route();
    },
    async category(fd, form) {
      if (!can('categories')) fail('Réservé au président et au vice-président.');
      const id = form.dataset.id, name = val(fd, 'name'), fee = intVal(fd, 'fee_amount');
      if (name.length < 2) fail('Donnez un nom à la catégorie.');
      if (isNaN(fee) || fee < 0) fail('Indiquez la cotisation par mois (0 si dispensée).');
      if ((S.ctx.cats || []).some(c => c.id !== id && c.name.toLowerCase() === name.toLowerCase())) fail('Une catégorie porte déjà ce nom.');
      if (id) must(await sb.from('member_categories').update({ name, fee_amount: fee }).eq('id', id).select('id').single());
      else must(await sb.from('member_categories').insert({ association_id: S.ctx.assoc.id, name, fee_amount: fee }).select('id').single());
      await refresh(); toast(id ? 'Catégorie enregistrée' : 'Catégorie ajoutée'); await route(); const cc = $('#categories'); if (cc) cc.scrollIntoView({ block: 'start' });
    },
    async section(fd, form) {
      const id = form.dataset.id, name = val(fd, 'name');
      if (name.length < 2) fail('Donnez un nom à la section.');
      if ((S.ctx.sections || []).some(x => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) fail('Une section porte déjà ce nom.');
      const row = { name, city: val(fd, 'city'), country: val(fd, 'country') };
      if (id) { row.treasurer_member_id = val(fd, 'treasurer_member_id') || null; must(await sb.from('sections').update(row).eq('id', id).select('id').single()); }
      else { row.association_id = S.ctx.assoc.id; must(await sb.from('sections').insert(row).select('id').single()); }
      await refresh(); toast(id ? 'Section enregistrée' : 'Section créée'); go(B() + '/sections');
    },
    async collection(fd, form) {
      const id = form.dataset.id, title = val(fd, 'title'), goal = intVal(fd, 'goal'), sug = intVal(fd, 'suggested');
      if (title.length < 3) fail('Donnez un titre à la collecte.');
      if (!isNaN(goal) && goal <= 0) fail('L’objectif doit être supérieur à 0, ou laissé vide.');
      if (!isNaN(sug) && sug <= 0) fail('La participation conseillée doit être supérieure à 0, ou laissée vide.');
      const row = { title, kind: val(fd, 'kind'), beneficiary: val(fd, 'beneficiary'), description: val(fd, 'description'), goal: isNaN(goal) ? null : goal, suggested: isNaN(sug) ? null : sug, ends_on: val(fd, 'ends_on') || null };
      let cid = id;
      if (id) must(await sb.from('collections').update(row).eq('id', id).select('id').single());
      else { row.association_id = S.ctx.assoc.id; cid = must(await sb.from('collections').insert(row).select('id').single()).id; }
      toast(id ? 'Collecte enregistrée' : 'Collecte lancée'); go(B() + '/collecte/' + cid);
    },
    async rejectexp(fd, form) {
      const reason = val(fd, 'reason');
      if (reason.length < 4) fail('Indiquez le motif du refus.');
      must(await sb.rpc('reject_expense', { p_id: Number(form.dataset.id), p_reason: reason }));
      await refresh(); toast('Dépense refusée'); route();
    },
    async project(fd, form) {
      const id = form.dataset.id, name = val(fd, 'name'), goal = intVal(fd, 'goal'), start = val(fd, 'start_on'), end = val(fd, 'end_on');
      if (name.length < 3) fail('Donnez un nom au projet.');
      if (!(goal > 0)) fail('Indiquez l’objectif financier.');
      if (end && start && end < start) fail('La fin prévue doit être après le début.');
      const row = { name, type: val(fd, 'type'), goal, lead_member_id: val(fd, 'lead_member_id') || null, start_on: start || todayISO(), end_on: end || null, description: val(fd, 'description') };
      let pid = id;
      if (id) { row.status = val(fd, 'status'); must(await sb.from('projects').update(row).eq('id', id).select('id').single()); }
      else { row.association_id = S.ctx.assoc.id; row.status = 'En cours'; pid = must(await sb.from('projects').insert(row).select('id').single()).id; }
      toast(id ? 'Projet enregistré' : 'Projet créé'); go(B() + '/p/' + pid);
    },
    async pupdate(fd, form) {
      const body = val(fd, 'body');
      if (body.length < 2) fail('Décrivez l’avancement.');
      must(await sb.from('project_updates').insert({ association_id: S.ctx.assoc.id, project_id: form.dataset.id, body }));
      toast('Mise à jour publiée'); route();
    },
    async message(fd) {
      let body = val(fd, 'body'); const kind = val(fd, 'kind'), hasVoice = !!(VOICE.msg && (VOICE.msg.blob || VOICE.msg.rec));
      if (!body && !hasVoice) fail('Écrivez votre message ou enregistrez un vocal.');
      if (body.length > 1000) fail('1 000 caractères maximum.');
      const voice = await voiceUpload('msg');
      if (!body) body = 'Message vocal';
      must(await sb.from('messages').insert({ association_id: S.ctx.assoc.id, kind: MSG_KINDS.includes(kind) ? kind : 'Message', body, ...voice }));
      voiceDone('msg'); S.ctx.loadedAt = 0; toast('Message envoyé'); route();
    },
    async meeting(fd, form) {
      const title = val(fd, 'title'), date = val(fd, 'date'), time = val(fd, 'time') || '00:00';
      if (title.length < 2) fail('Donnez un titre à la réunion.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}/.test(time)) fail('Choisissez la date et l’heure.');
      const [y, mo, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number);
      const row = { title, starts_at: new Date(y, mo - 1, d, h, mi).toISOString(), place: val(fd, 'place'), agenda: val(fd, 'agenda') };
      const id = form.dataset.id;
      if (id) { must(await sb.from('meetings').update(row).eq('id', id).select('id').single()); toast('Convocation modifiée'); go(B() + '/r/' + id); }
      else { const r = must(await sb.from('meetings').insert({ association_id: S.ctx.assoc.id, ...row }).select('id').single()); toast('Réunion convoquée'); go(B() + '/r/' + r.id); }
    },
    async minutes(fd, form) {
      const minutes = val(fd, 'minutes');
      if (minutes.length < 5) fail('Écrivez le compte rendu.');
      const row = { minutes };
      if (fd.get('held')) row.status = 'Tenue';
      must(await sb.from('meetings').update(row).eq('id', form.dataset.id).select('id').single());
      toast('Compte rendu publié'); go(B() + '/r/' + form.dataset.id);
    },
    async poll(fd) {
      const question = val(fd, 'question');
      const options = String(fd.get('options') || '').split('\n').map(x => x.trim()).filter(Boolean);
      if (question.length < 3) fail('Écrivez la question.');
      if (options.length < 2 || options.length > 10) fail('Mettez entre 2 et 10 choix, un par ligne.');
      let closes = null; const cd = val(fd, 'close_date');
      if (cd) { const [y, mo, d] = cd.split('-').map(Number), [h, mi] = (val(fd, 'close_time') || '20:00').split(':').map(Number); closes = new Date(y, mo - 1, d, h, mi); if (closes <= new Date()) fail('La fin du vote doit être dans le futur.'); closes = closes.toISOString(); }
      const id = must(await sb.rpc('create_poll', { p_assoc: S.ctx.assoc.id, p_question: question, p_description: val(fd, 'description'), p_options: options, p_closes_at: closes, p_anonymous: !!fd.get('anonymous') }));
      toast('Vote lancé'); go(B() + '/vote/' + id);
    },
    async pinset(fd) {
      const a = String(fd.get('pin') || ''), b = String(fd.get('pin2') || '');
      if (!/^\d{4}$/.test(a)) fail('Le code doit faire exactement 4 chiffres.');
      if (a !== b) fail('Les deux codes ne sont pas identiques.');
      if (!window.crypto || !crypto.subtle) fail('Ce téléphone ne permet pas le verrou. Mettez à jour votre navigateur.');
      const salt = [...crypto.getRandomValues(new Uint8Array(12))].map(x => x.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(PINK, JSON.stringify({ v: 1, salt, hash: await pinHash(a, salt) }));
      tryClear();
      toast('Verrou activé'); route();
    },
    async cover(fd) {
      if (!can('cover')) fail('Réservé au président, au vice-président et au secrétaire.');
      const file = fd.get('file');
      if (!file || !file.size) fail('Choisissez une photo.');
      const blob = await shrinkImage(file);
      if (!blob || blob.size > 2097152) fail('Photo trop lourde. Essayez-en une autre.');
      const a = S.ctx.assoc, old = a.cover_path;
      const rnd = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2);
      const path = `${a.id}/cover-${rnd}.jpg`;
      must(await sb.storage.from('covers').upload(path, blob, { contentType: 'image/jpeg', upsert: false }));
      must(await sb.rpc('set_cover', { p_assoc: a.id, p_path: path }));
      if (old) { try { await sb.storage.from('covers').remove([old]); } catch (e) { /* ancienne photo : sans importance */ } }
      await refresh(); toast('Photo enregistrée'); route();
    },
    async doc(fd) {
      const title = val(fd, 'title'), category = val(fd, 'category'), file = fd.get('file');
      if (title.length < 2) fail('Donnez un titre au document.');
      if (!file || !file.size) fail('Choisissez un fichier.');
      if (file.size > 10485760) fail('Le fichier dépasse 10 Mo.');
      const ext = (String(file.name).match(/\.([a-z0-9]{1,5})$/i) || [, 'bin'])[1].toLowerCase();
      const rnd = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2);
      const path = `${S.ctx.assoc.id}/${rnd}.${ext}`;
      must(await sb.storage.from('docs').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false }));
      must(await sb.from('documents').insert({ association_id: S.ctx.assoc.id, title, category: DOC_CATS.includes(category) ? category : 'Autre', file_path: path, file_name: String(file.name).slice(0, 200), mime: String(file.type || '').slice(0, 120), size: file.size }));
      toast('Document ajouté'); route();
    },
    async announce(fd) {
      const title = val(fd, 'title'); let body = val(fd, 'body');
      const hasVoice = !!(VOICE.ann && (VOICE.ann.blob || VOICE.ann.rec));
      if (title.length < 2) fail('Ajoutez un titre.');
      if (body.length < 2 && !hasVoice) fail('Ajoutez un message, écrit ou vocal.');
      const voice = await voiceUpload('ann');
      if (body.length < 2) body = 'Annonce vocale';
      must(await sb.from('announcements').insert({ association_id: S.ctx.assoc.id, kind: val(fd, 'kind'), title, body, ...voice }));
      voiceDone('ann'); toast('Annonce publiée'); route();
    },
    async exempt(fd, form) {
      const from = val(fd, 'from'), to = val(fd, 'to');
      if (!/^\d{4}-\d{2}$/.test(from)) fail('Choisissez le mois de début.');
      if (to && to < from) fail('Le mois de fin doit venir après le mois de début.');
      must(await sb.rpc('grant_exemption', { p_member: form.dataset.id, p_from: from, p_to: to || null, p_reason: val(fd, 'reason') }));
      await refresh(); toast('Dispense accordée'); route();
    },
    async delacct(fd) {
      if (val(fd, 'confirm').trim().toUpperCase() !== 'SUPPRIMER') fail('Tapez SUPPRIMER pour confirmer.');
      // v2.2.12 : d'abord les fichiers de ses messages vocaux (la base efface ensuite les messages).
      try {
        const v = await sb.from('messages').select('audio_path').eq('author_id', S.user.id).neq('audio_path', '');
        const paths = (v.data || []).map(x => x.audio_path).filter(Boolean);
        for (let i = 0; i < paths.length; i += 100) await sb.storage.from('voice').remove(paths.slice(i, i + 100));
      } catch (e) { /* sans connexion : la base efface quand même les messages */ }
      must(await sb.rpc('delete_my_account', { p_confirm: 'SUPPRIMER' }));
      await pushOff(true).catch(() => {}); clearOfflineData();
      await sb.auth.signOut().catch(() => {});
      S.ctx = null; S.session = null; S.user = null; S.authMode = 'login';
      S.authMsg = 'Votre compte VillageLink a été supprimé. Merci de l’avoir utilisé.';
      location.hash = '#/'; renderAuth();
    },
    async exend(fd) {
      const last = val(fd, 'last'); if (!/^\d{4}-\d{2}$/.test(last)) fail('Choisissez le dernier mois dispensé.');
      must(await sb.rpc('end_exemption', { p_id: Number(val(fd, 'id')), p_last: last }));
      await refresh(); toast('Dispense terminée'); route();
    },
    async subreq(fd) {
      const months = Number(val(fd, 'months'));
      if (![1, 12].includes(months)) fail('Choisissez une durée.');
      const q = must(await sb.rpc('sub_quote', { p_assoc: S.ctx.assoc.id, p_months: months }));
      if (!q || q.plan === 'devis') fail('Au-delà de 500 membres, le tarif est sur devis : écrivez à ' + VL_MAIL + '.');
      const ref = val(fd, 'reference'); if (ref.length < 4) fail('Recopiez la référence du paiement : sur le reçu SasPay ou dans le SMS Wave.');
      must(await sb.rpc('request_subscription', { p_assoc: S.ctx.assoc.id, p_plan: q.plan, p_months: months, p_amount: q.amount, p_reference: ref }));
      toast('Paiement déclaré. VillageLink va l’activer.'); route();
    },
    async ownreject(fd, form) {
      const note = val(fd, 'note'); if (note.length < 3) fail('Indiquez le motif.');
      must(await sb.rpc('owner_reject', { p_request: Number(form.dataset.id), p_note: note }));
      toast('Demande refusée'); renderAdmin();
    },
    async ownquote(fd, form) {
      const until = val(fd, 'until'); if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until <= todayISO()) fail('Choisissez une date de fin à venir.');
      must(await sb.rpc('owner_activate_quote', { p_assoc: form.dataset.id, p_until: until }));
      toast('Abonnement activé jusqu’au ' + dFR(until)); renderAdmin();
    },
    async ownblock(fd, form) {
      const note = val(fd, 'note'); if (note.length < 3) fail('Indiquez le motif.');
      must(await sb.rpc('owner_block', { p_assoc: form.dataset.id, p_reason: note }));
      toast('Association bloquée'); renderAdmin();
    },
    async claim(fd) {
      const me = S.ctx.me, period = val(fd, 'period'), amount = Number(val(fd, 'amount').replace(',', '.')); if (Number.isFinite(amount) && !Number.isInteger(amount)) fail('Écrivez le montant en chiffres, sans point ni virgule : 1500, pas 1.500.');
      if (!/^\d{4}-\d{2}$/.test(period)) fail('Choisissez le mois à payer.');
      if (document.querySelector('input.cl-mo') && !fd.getAll('months').length) fail('Cochez au moins un mois.');
      if (amount > 0 && !spread(me, period, amount)) fail('Ce montant dépasse 24 mois de cotisation. Réduisez-le.');
      if (!(amount > 0)) fail('Saisissez le montant envoyé.');
      const method = val(fd, 'method'); if (!method) fail('Choisissez Wave, Orange Money ou Free Money.');
      must(await sb.rpc('declare_payment', { p_member: me.id, p_period: period, p_amount: amount, p_method: method, p_reference: val(fd, 'reference') }));
      await refresh(); toast('Paiement déclaré. Le trésorier va le confirmer.'); route();
    },
    async paynums(fd) {
      if (!canSetPayNums()) fail('Réservé au président et au trésorier.');
      const clean = k => val(fd, k).replace(/[^\d+ ]/g, '').trim();
      for (const k of ['wave', 'orange', 'free']) { const v = clean(k); if (v && digits(v).length < 8) fail('Un numéro semble incomplet. Vérifiez-le.'); }
      const link = val(fd, 'wave_link').split(/[?#]/)[0];
      if (link && !clean('wave')) fail('Ajoutez aussi le numéro Wave qui reçoit l’argent (il sert de preuve).');
      if (link && !/^https:\/\/pay\.wave\.com\/m\/[A-Za-z0-9_-]{4,40}\/c\/[a-z]{2}\/?$/.test(link)) fail('Le lien Wave doit commencer par https://pay.wave.com/m/ (copiez-le depuis Wave : Envoi de lien).');
      must(await sb.rpc('set_pay_numbers', { p_assoc: S.ctx.assoc.id, p_holder: val(fd, 'holder'), p_wave: clean('wave'), p_orange: clean('orange'), p_free: clean('free'), p_wave_link: link }));
      await refresh(); toast('Numéros enregistrés'); route();
    },
    async rejectclaim(fd, form) {
      const reason = val(fd, 'reason'); if (reason.length < 3) fail('Indiquez pourquoi (par exemple : rien reçu sur Wave).');
      must(await sb.rpc('reject_payment_claim', { p_id: Number(form.dataset.id), p_reason: reason }));
      await refresh(); toast('Paiement refusé'); route();
    },
    async assoc(fd) {
      if (!can('settings')) fail('Réservé au président.');
      const fee = intVal(fd, 'fee_amount'), due = intVal(fd, 'fee_due_day'), start = val(fd, 'dues_start');
      if (val(fd, 'name').length < 3) fail('Le nom est trop court.');
      if (isNaN(fee) || fee < 0) fail('Montant de cotisation invalide.');
      if (isNaN(due) || due < 1 || due > 28) fail('Le jour d’échéance doit être entre 1 et 28.');
      if (!/^\d{4}-\d{2}$/.test(start)) fail('Choisissez le mois de début du suivi.');
      const row = { fee_amount: fee, fee_due_day: due, dues_start: start + '-01', ...(val(fd, 'currency') ? { currency: val(fd, 'currency') } : {}), founded_on: val(fd, 'founded_on') || null, expense_approval: fd.get('expense_approval') === 'on', dues_private: fd.get('dues_private') === 'on' };
      ['name', 'village', 'origin_country', 'region', 'prefecture', 'residence_city', 'residence_country', 'description'].forEach(k => { row[k] = val(fd, k); });
      must(await sb.from('associations').update(row).eq('id', S.ctx.assoc.id).select('id').single());
      await refresh(); toast('Association enregistrée'); route();
    }
  };

  /* ------------------------------------------------------------------
     Événements
  ------------------------------------------------------------------ */
  document.addEventListener('submit', async e => {
    const f = e.target.closest('form[data-form]'); if (!f) return;
    e.preventDefault();
    const btn = f.querySelector('button[type=submit]'), err = f.querySelector('.err');
    if (btn) btn.disabled = true; if (err) err.hidden = true;
    try { await FORMS[f.dataset.form](new FormData(f), f); }
    catch (x) { if (x instanceof Error && !x.user) console.error(x); if (err) { err.textContent = errMsg(x); err.hidden = false; } else toast(errMsg(x)); }
    finally { if (btn && btn.isConnected) btn.disabled = false; }
  });

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    try {
      if (act === 'auth-mode') { S.authMode = b.dataset.mode; S.authMsg = ''; renderAuth(); }
      else if (act === 'phone-back') { S.phone.step = 'num'; S.authMsg = ''; renderPhoneAuth(); }
      else if (act === 'phone-resend') {
        const wait = 60 - Math.floor((Date.now() - S.phone.sentAt) / 1000);
        if (wait > 0) { toast(`Patientez encore ${wait} s avant de redemander un code.`); return; }
        b.disabled = true;
        try { must(await sb.auth.signInWithOtp({ phone: S.phone.full })); S.phone.sentAt = Date.now(); toast('Nouveau code envoyé sur WhatsApp'); }
        finally { if (b.isConnected) b.disabled = false; }
      }
      else if (act === 'paynum-ok') { store.set('vl:paynum:' + S.ctx.assoc.id, b.dataset.at); toast('Merci, c’est noté'); route(); }
      else if (act === 'google') {
        b.disabled = true;
        try { if (/^#\/(r|v|rapport|a)\//.test(location.hash)) sessionStorage.setItem('vl:next', location.hash); } catch (e) { /* stockage indisponible */ }
        const r = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
        if (r.error) { b.disabled = false; throw r.error; }
      }
      else if (act === 'signout') { await pushOff(true).catch(() => {}); clearOfflineData(); await sb.auth.signOut(); S.ctx = null; S.authMode = 'login'; S.authMsg = ''; S.session = null; S.user = null; location.hash = '#/'; renderAuth(); }
      else if (act === 'adm-tab') { S.adminTab = b.dataset.k; document.querySelectorAll('.adm-pan').forEach(x => { x.hidden = x.dataset.pan !== S.adminTab; }); document.querySelectorAll('.adm-tab').forEach(x => { if (x.dataset.k === S.adminTab) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current'); }); window.scrollTo(0, 0); }
      else if (act === 'reload') location.reload();
      else if (act === 'invited') { if (S.ctx) store.set('vl:invited:' + S.ctx.assoc.id, '1'); }   // le lien WhatsApp s'ouvre normalement
      else if (act === 'own-act') { must(await sb.rpc('owner_activate', { p_request: Number(b.dataset.id), p_until: b.dataset.until })); toast('Abonnement activé jusqu’au ' + dFR(b.dataset.until)); renderAdmin(); }
      else if (act === 'own-rej') { const f = document.getElementById('orj-' + b.dataset.id); if (f) f.hidden = false; }
      else if (act === 'own-block') { const f = document.getElementById('obk-' + b.dataset.id); if (f) f.hidden = false; }
      else if (act === 'own-quote') { const f = document.getElementById('oqt-' + b.dataset.id); if (f) f.hidden = false; }
      else if (act === 'own-founder' && b.dataset.v === '0' && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Toucher encore pour retirer l’offre fondatrice'; }
      else if (act === 'own-founder') { must(await sb.rpc('owner_set_founder', { p_assoc: b.dataset.id, p_value: b.dataset.v === '1' })); toast(b.dataset.v === '1' ? 'Association fondatrice : −50 % sur sa 1re année payée à l’année' : 'Offre fondatrice retirée'); renderAdmin(); }
      else if (act === 'own-unblock') { must(await sb.rpc('owner_unblock', { p_assoc: b.dataset.id })); toast('Association débloquée'); renderAdmin(); }
      else if (act === 'sub-pick') {
        const f = $('#sub-form'); if (!f) return;
        const r = f.querySelector(`input[name=months][value="${b.dataset.m}"]`); if (r) { r.checked = true; f.dispatchEvent(new Event('change', { bubbles: true })); }
        f.hidden = false; f.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      else if (act === 'own-trial') { must(await sb.rpc('owner_set_dates', { p_assoc: b.dataset.id, p_trial_ends: plusDays([b.dataset.te, todayISO()].sort().pop(), 30), p_paid_until: b.dataset.pu || null })); toast('Essai prolongé de 30 jours'); renderAdmin(); }
      else if (act === 'theme') { store.set('vl:theme', b.dataset.theme); applyTheme(); route(); }
      else if (act === 'lang') { store.set('vl:lang', b.dataset.lang); if (b.dataset.lang === 'fr' && langNow() === 'fr') { location.reload(); return; } applyLang(); route(); }
      else if (act === 'hidemsg') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer le masquage'; return; }
        must(await sb.rpc('hide_message', { p_id: Number(b.dataset.id) }));
        toast('Message masqué'); route();
      }
      else if (act === 'meetstatus') {
        const s2 = b.dataset.status;
        if (s2 === 'Annulée' && b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer l’annulation'; return; }
        must(await sb.from('meetings').update({ status: s2 }).eq('id', b.dataset.id).select('id').single());
        toast(s2 === 'Tenue' ? 'Réunion marquée comme tenue' : s2 === 'Annulée' ? 'Réunion annulée' : 'Réunion remise en prévue'); route();
      }
      else if (act === 'attend') {
        const row = b.closest('[data-mid]'), v = b.dataset.v === '1', on = b.getAttribute('aria-pressed') === 'true';
        row.querySelectorAll('[data-act=attend]').forEach(x => { x.disabled = true; });
        try {
          if (on) must(await sb.from('meeting_attendance').delete().eq('meeting_id', b.dataset.meet).eq('member_id', b.dataset.id));
          else must(await sb.from('meeting_attendance').upsert({ meeting_id: b.dataset.meet, member_id: b.dataset.id, association_id: S.ctx.assoc.id, present: v }, { onConflict: 'meeting_id,member_id' }));
          row.querySelectorAll('[data-act=attend]').forEach(x => x.setAttribute('aria-pressed', String(!on && x === b)));
          const att = must(await sb.from('meeting_attendance').select('*').eq('meeting_id', b.dataset.meet));
          const c = $('#att-count'); if (c) c.innerHTML = attCount(att);
        } finally { row.querySelectorAll('[data-act=attend]').forEach(x => { x.disabled = false; }); }
      }
      else if (act === 'memberactive') {
        const on = b.dataset.v === '1';
        if (!on && b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer : retirer ce membre'; return; }
        b.disabled = true;
        must(await sb.from('members').update({ active: on }).eq('id', b.dataset.id).select('id').single());
        await refresh(); toast(on ? 'Membre réintégré' : 'Membre retiré de l’association'); go(B() + (on ? '/m/' + b.dataset.id : '/membres'));
      }
      else if (act === 'vote') {
        b.disabled = true;
        must(await sb.rpc('cast_vote', { p_poll: b.dataset.poll, p_option: b.dataset.opt }));
        toast('Vote enregistré'); route();
      }
      else if (act === 'closepoll') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer : clore le vote'; return; }
        must(await sb.rpc('close_poll', { p_poll: b.dataset.id }));
        toast('Vote clos'); route();
      }
      else if (act === 'opendoc') {
        const box = $('#doc-open'); if (box) box.innerHTML = '<p class="muted">Ouverture du document…</p>';
        const r = must(await sb.storage.from('docs').createSignedUrl(b.dataset.path, 3600));
        if (box) box.innerHTML = `<a class="btn primary block" target="_blank" rel="noopener" href="${esc(r.signedUrl)}">Ouvrir « ${esc(b.textContent)} »</a>`;
        if (box) box.scrollIntoView({ block: 'center' });
      }
      else if (act === 'deldoc') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Retirer ?'; b.classList.add('confirm'); return; }
        must(await sb.from('documents').delete().eq('id', b.dataset.id));
        await sb.storage.from('docs').remove([b.dataset.path]);
        toast('Document retiré'); route();
      }
      else if (act === 'print') { window.print(); }
      else if (act === 'pushon-ask') { b.disabled = true; try { await pushOn(); toast('Rappels activés sur ce téléphone'); const x = $('#push-ask'); if (x) x.innerHTML = ''; } finally { b.disabled = false; } }
      else if (act === 'pushlater') { store.set(pushAskKey(), String(Date.now())); const x = $('#push-ask'); if (x) x.innerHTML = ''; toast('Vous pourrez les activer dans Mon profil'); }
      else if (act === 'relance') {   // le lien WhatsApp s'ouvre normalement ; la carte se met à jour juste après
        if (!S.ctx) return;
        const id = b.dataset.id; relMark(id);
        setTimeout(() => {
          document.querySelectorAll('[data-rel-pill]').forEach(x => { if (x.dataset.relPill === id) x.hidden = false; });
          const box = $('#relance-serie'); const ms = (S.relTargets || []).map(k => S.ctx && S.ctx.byId.get(k)).filter(Boolean);
          if (box && ms.length) box.outerHTML = relanceCard(ms);
        }, 400);
      }
      else if (act === 'pushon') { b.disabled = true; try { await pushOn(); toast('Rappels activés sur ce téléphone'); } finally { drawPush(); } }
      else if (act === 'pushoff') { b.disabled = true; try { await pushOff(false); toast('Rappels désactivés'); } finally { drawPush(); } }
      else if (act === 'pushtest') { b.disabled = true; try { await pushTest(); toast('Notification envoyée'); } finally { b.disabled = false; } }
      else if (act === 'rec') { await voiceToggle(b.dataset.key); }
      else if (act === 'recdel') { voiceDone(b.dataset.key); voiceDraw(b.dataset.key); }
      else if (act === 'play') {
        b.disabled = true; b.textContent = 'Chargement…';
        const r = must(await sb.storage.from('voice').createSignedUrl(b.dataset.path, 3600));
        const au = document.createElement('audio'); au.controls = true; au.autoplay = true; au.preload = 'auto'; au.src = r.signedUrl;
        b.replaceWith(au); au.play().catch(() => {});
      }
      else if (act === 'unpublish') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer : le lien ne marchera plus'; return; }
        must(await sb.from('projects').update({ public_slug: null }).eq('id', b.dataset.id).select('id').single());
        toast('Page publique retirée'); route();
      }
      else if (act === 'delcat') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Supprimer ?'; b.classList.add('confirm'); return; }
        must(await sb.from('member_categories').delete().eq('id', b.dataset.id));
        await refresh(); toast('Catégorie supprimée : ses membres paient la cotisation générale'); await route(); const cc = $('#categories'); if (cc) cc.scrollIntoView({ block: 'start' });
      }
      else if (act === 'delsection') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer la suppression'; return; }
        must(await sb.from('sections').delete().eq('id', b.dataset.id));
        await refresh(); toast('Section supprimée'); go(B() + '/sections');
      }
      else if (act === 'colstatus') {
        const st = b.dataset.status;
        if (st === 'Close' && b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer : clore la collecte'; return; }
        must(await sb.from('collections').update({ status: st }).eq('id', b.dataset.id).select('id').single());
        toast(st === 'Close' ? 'Collecte close' : 'Collecte rouverte'); route();
      }
      else if (act === 'copy') {
        try { await navigator.clipboard.writeText(b.dataset.v); toast('Copié'); } catch (err) { toast(b.dataset.v); }
      }
      else if (act === 'claim-ok') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Oui, l’argent est bien arrivé'; return; }
        b.disabled = true;
        const tid = must(await sb.rpc('confirm_payment_claim', { p_id: Number(b.dataset.id) }));
        await refresh(); toast('Paiement confirmé'); go(B() + '/op/' + tid + '?recu=1');
      }
      else if (act === 'ex-end') { const f = $('#exend'); if (f) { f.hidden = false; f.querySelector('[name=id]').value = b.dataset.id; const l = f.querySelector('[name=last]'); // Dispense qui commence ce mois ou plus tard : le mois d'avant l'annule (v2.4.6, end_exemption).
        const fromNow = b.dataset.from >= curYM(), lo = fromNow ? addMonth(b.dataset.from, -1) : b.dataset.from; l.min = lo; if (fromNow || l.value < lo) l.value = lo; l.focus(); } }
      else if (act === 'claim-no') { const f = $('#rjc-' + b.dataset.id); if (f) { f.hidden = false; f.querySelector('input').focus(); } }
      else if (act === 'claim-cancel') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer l’annulation'; return; }
        b.disabled = true;
        must(await sb.rpc('cancel_payment_claim', { p_id: Number(b.dataset.id) }));
        await refresh(); toast('Déclaration annulée'); route();
      }
      else if (act === 'approveexp') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer : la dépense sort de la caisse'; return; }
        b.disabled = true;
        const tid = must(await sb.rpc('approve_expense', { p_id: Number(b.dataset.id) }));
        await refresh(); toast('Dépense approuvée'); go(B() + '/op/' + tid);
      }
      else if (act === 'cancelexp') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer le retrait'; return; }
        b.disabled = true;
        must(await sb.rpc('cancel_expense', { p_id: Number(b.dataset.id) }));
        await refresh(); toast('Proposition retirée'); route();
      }
      else if (act === 'review') {
        const ok = b.dataset.ok === '1';
        if (!ok && b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer le refus'; return; }
        b.disabled = true;
        must(await sb.rpc('review_join', { p_member: b.dataset.id, p_accept: ok }));
        await refresh(); toast(ok ? 'Adhésion validée' : 'Demande refusée'); route();
      }
      else if (act === 'proof') {
        const box = $('#proof-box'); box.innerHTML = '<span class="muted">Chargement…</span>';
        const r = must(await sb.storage.from('proofs').createSignedUrl(b.dataset.path, 3600));
        box.innerHTML = /\.pdf$/i.test(b.dataset.path) ? `<a class="btn ghost sm" target="_blank" rel="noopener" href="${esc(r.signedUrl)}">Ouvrir le PDF</a>` : `<a href="${esc(r.signedUrl)}" target="_blank" rel="noopener"><img class="proof-img" src="${esc(r.signedUrl)}" alt="Justificatif"></a>`;
      } else if (act === 'pinoff') {
        try { localStorage.removeItem(PINK); localStorage.removeItem('vl:pin:try'); } catch (e) { /* rien */ }
        toast('Verrou retiré'); route();
      } else if (act === 'exp') {
        b.disabled = true; try { await exportData(b.dataset.what); } finally { b.disabled = false; }
      } else if (act === 'coverdel') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer : retirer la photo'; b.classList.add('danger'); return; }
        const old = S.ctx.assoc.cover_path;
        must(await sb.rpc('set_cover', { p_assoc: S.ctx.assoc.id, p_path: null }));
        if (old) { try { await sb.storage.from('covers').remove([old]); } catch (e) { /* sans importance */ } }
        await refresh(); toast('Photo retirée'); route();
      } else if (act === 'newcode') {
        if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Confirmer : l’ancien code ne marchera plus'; b.classList.add('danger'); return; }
        must(await sb.rpc('regenerate_invite_code', { p_assoc: S.ctx.assoc.id }));
        await refresh(); toast('Nouveau code créé'); route();
      }
    } catch (x) { console.error(x); toast(errMsg(x)); }
  });

  /* Mode hors ligne : un service worker garde une copie de l'application et des dernières données lues. */
  // Vide seulement les données lues ; clearOfflineData (déconnexion) efface aussi le code de verrouillage.
  function clearDataCache() {
    try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage('vl-clear'); } catch (e) { /* rien */ }
    try { if (window.caches) caches.delete('vl-data-v1'); } catch (e) { /* rien */ }
  }
  function clearOfflineData() {
    try { sessionStorage.removeItem('vl:mfa'); } catch (e) { /* ignoré */ }
    try { localStorage.removeItem('vl:pin'); localStorage.removeItem('vl:pin:try'); localStorage.removeItem('vl:join'); } catch (e) { /* rien */ }
    clearDataCache();
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { /* hors ligne indisponible */ }); });
  }
  const setOnline = () => $('#offline').classList.toggle('hidden', navigator.onLine);
  window.addEventListener('online', setOnline); window.addEventListener('offline', setOnline); setOnline();
  document.addEventListener('change', e => { const t = e.target; if (t && t.id === 'mb-role') { const h = document.getElementById('mb-role-help'); if (h) { try { h.textContent = JSON.parse(h.dataset.roles)[t.value] || ''; } catch (_) { /* aide facultative */ } } } });
  document.addEventListener('change', e => { const el = e.target; if (el && el.dataset && el.dataset.nav === 'rapport' && /^\d{4}-\d{2}$/.test(el.value)) go(B() + '/rapport?m=' + el.value); if (el && el.dataset && el.dataset.nav === 'rapportannuel' && /^\d{4}$/.test(el.value)) go(B() + '/rapportannuel?a=' + el.value); if (el && el.dataset && el.dataset.nav === 'parsection') go(B() + '/parsection' + (/^\d{4}$/.test(el.value) ? '?y=' + el.value : '')); });
  const onScroll = () => document.body.classList.toggle('scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true }); window.addEventListener('hashchange', () => setTimeout(onScroll, 50));
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !S.session) return;
    if (S.ctx) S.ctx.loadedAt = 0;
    // On ne réaffiche pas une page avec un formulaire : la saisie en cours serait perdue.
    if (!document.querySelector('#view form[data-form]')) route();
  });

  /* ------------------------------------------------------------------
     Session
  ------------------------------------------------------------------ */

  /* Verrou par code (sur ce téléphone) -------------------------------- */
  const PINK = 'vl:pin';
  const pinGet = () => { try { return JSON.parse(localStorage.getItem(PINK) || 'null'); } catch (e) { return null; } };
  const pinHash = async (pin, salt) => {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, k, 256);
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  };
  let lockP = null, hiddenAt = 0;
  // Essais ratés gardés sur le téléphone : recharger la page ne remet pas le compteur à zéro.
  const TRYK = 'vl:pin:try';
  const tryGet = () => { try { const t = JSON.parse(store.get(TRYK) || '{}'); return { n: t.n | 0, until: Number(t.until) || 0, rounds: t.rounds | 0 }; } catch (e) { return { n: 0, until: 0, rounds: 0 }; } };
  const trySet = t => store.set(TRYK, JSON.stringify(t));
  const tryClear = () => { try { localStorage.removeItem(TRYK); } catch (e) { /* rien */ } };
  function showLock() {
    if (lockP) return lockP;
    lockP = new Promise(ok => {
      const el = document.createElement('div'); el.className = 'lock'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Application verrouillée');
      el.innerHTML = `<form class="lock-box stack" novalidate>${LOGO}<h2>Entrez votre code</h2><input class="lock-in num" name="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="4" aria-label="Code à 4 chiffres"><p class="err" hidden></p><button class="btn primary block" type="submit">Ouvrir</button><button class="link" type="button" data-lock="out">Code oublié ? Se déconnecter</button></form>`;
      document.body.appendChild(el);
      const f = el.querySelector('form'), inp = el.querySelector('input'), err = el.querySelector('.err');
      const done = () => { el.remove(); lockP = null; ok(); };
      setTimeout(() => inp.focus(), 50);
      f.addEventListener('submit', async ev => {
        ev.preventDefault();
        const st = pinGet(); if (!st) return done();
        const t = tryGet(), left = Math.ceil((t.until - Date.now()) / 1000);
        if (left > 0) { err.textContent = left > 90 ? `Trop d’essais. Attendez ${Math.ceil(left / 60)} minutes.` : `Trop d’essais. Attendez ${left} secondes.`; err.hidden = false; return; }
        let good = false; try { good = (await pinHash(inp.value, st.salt)) === st.hash; } catch (x) { good = false; }
        if (good) { tryClear(); return done(); }
        inp.value = ''; t.n++;
        if (t.n >= 5) { t.rounds++; t.n = 0; const wait = Math.min(30 * 2 ** (t.rounds - 1), 3600); t.until = Date.now() + wait * 1000; err.textContent = wait > 90 ? `Trop d’essais. Attendez ${Math.ceil(wait / 60)} minutes.` : `Trop d’essais. Attendez ${wait} secondes.`; }
        else err.textContent = 'Code incorrect.';
        trySet(t);
        err.hidden = false;
      });
      el.querySelector('[data-lock=out]').addEventListener('click', async () => {
        try { localStorage.removeItem(PINK); localStorage.removeItem('vl:pin:try'); } catch (x) { /* rien */ }
        done();
        try { await pushOff(true).catch(() => {}); clearOfflineData(); await sb.auth.signOut(); } catch (x) { console.error(x); }
        S.ctx = null; S.authMode = 'login'; S.authMsg = ''; S.session = null; S.user = null; location.hash = '#/'; renderAuth();
      });
    });
    return lockP;
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    if (S.session && pinGet() && hiddenAt && Date.now() - hiddenAt > 30000) showLock();
  });
  let started = false;
  sb.auth.onAuthStateChange((event, session) => {
    const had = !!S.session;
    S.session = session; S.user = session ? session.user : null;
    if (event === 'PASSWORD_RECOVERY') { location.hash = '#/mot-de-passe'; return; }
    if (!started) return;
    if (event === 'SIGNED_IN' && !had) route();
    // Ne pas réafficher l'écran de connexion s'il est déjà là : la saisie en cours serait effacée.
    if (event === 'SIGNED_OUT') { clearOfflineData(); S.ctx = null; if (!document.querySelector('form[data-form=auth],form[data-form=phone],form[data-form=phonecode]')) renderAuth(); }
  });
  (async () => {
    try {
      const { data } = await sb.auth.getSession();
      S.session = data.session; S.user = data.session ? data.session.user : null;
    } catch (e) { console.error(e); }
    if (/^#access_token=/.test(location.hash)) history.replaceState(null, '', location.pathname + (S.session ? '#/' : ''));
    // Retour de Google : rouvrir le lien partagé (réunion, vote…) qui avait mené à la connexion.
    let next = ''; try { next = sessionStorage.getItem('vl:next') || ''; sessionStorage.removeItem('vl:next'); } catch (e) { /* stockage indisponible */ }
    if (S.session && /^#?\/?$/.test(location.hash) && /^#\/(r|v|rapport|a)\/[\w\-\/?=&]+$/.test(next)) history.replaceState(null, '', location.pathname + next);
    started = true;
    if (S.session && pinGet()) await showLock();
    route();
  })();

  window.__VL = { parseImport, monthsBetween, addMonth };
})();
