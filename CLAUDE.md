# VillageLink — contexte du projet pour Claude

## En bref

VillageLink est une application web installable (PWA) pour les associations de ressortissants
qui financent le développement de leur village d'origine : membres, cotisations, finances
transparentes, projets, annonces, réunions et discussion.

- Le propriétaire, Alpha, n'est pas développeur et travaille uniquement depuis son téléphone.
  Claude écrit, vérifie et met en ligne le code.
- Répondre en français simple, sans jargon. À la fin de chaque changement, dire précisément
  quoi tester sur le téléphone.
- Version actuelle : **2.12.0 sur le site de test (24/12/2026 : cotisations individuelles réservées au bureau, réglage `dues_private` du président, décoché par défaut, migration v2_12_0 ; règles à respecter dans `docs/historique.md`) ; 2.11.0 (23/12/2026 : finances par section, dalasi et kwanza, migration v2_11_0) ; 2.10.1 (23/12/2026 : plus de 500 membres = tarif sur devis, `owner_activate_quote`, règle `subreq_select` protégée par le code à 6 chiffres, migrations v2_10_0 et v2_10_1 ; numéro WhatsApp des devis dans `VL_WA` de app.js) ; 2.9.2 (16/12/2026 : offre fondatrice une seule fois, Wave en bouton principal sans lien SasPay ; 2.9.1 : offre fondatrice −50 % la 1re année, 3 formules, 10 places, jusqu’au 30/04/2027 ; 2.9.0, 13/12/2026 : un simple membre ajouté par le bureau entre directement en se connectant avec son numéro, `claim_by_phone` ; 2.8.2 : l’écran « Nouveau mot de passe » demande le code à 6 chiffres quand le compte en a un ; 2.8.1 : 2.8.1 corrige les trous « vider puis remettre » et « ajout du lien Wave », compare les chiffres seulement ; 2.8.0 : alerte quand les numéros de paiement changent vraiment : `changed_at`/`changed_by`/`changed_what` dans `pay_numbers`, carte pour tout le bureau, bandeau 7 jours pour les membres et sur l'écran Payer) ; 2.7.0 (10/12/2026 : connexion par numéro de téléphone avec code WhatsApp, fonction `send-sms`) ; 2.6.0 (10/12/2026 : rappels de cotisation justes, carte « Recevez vos rappels », relance WhatsApp en série ; 2.5.1 : code à 6 chiffres pour le tableau du propriétaire) ; vraie app en 2.8.1 (31/12/2026, PR 45 : pages légales réécrites, textes seulement, sans la phrase sur `dues_private` à remettre quand ce réglage y arrivera) ; avant 2.8.0 (24/12/2026, PR 44 = 2.11.0 du test : finances par section, dalasi et kwanza ; migration v2_11_0 appliquée avant la fusion, copie `sauvegarde_20261224`) ; avant 2.7.0 (23/12/2026, PR 43 = 2.10.1 du test : tarif sur devis ; migrations v2_10_0 et v2_10_1 appliquées avant la fusion, copie `sauvegarde_20261223`) ; avant 2.6.0 (22/12/2026, PR 40 à 42 : code à 6 chiffres du tableau propriétaire, membre ajouté qui entre par son numéro, connexion par numéro présente mais masquée par `phone: false`) ; avant 2.5.4 (18/12/2026, PR 39 : rappels de cotisation justes, carte « Recevez vos rappels », relance WhatsApp en série ; migration v2_5_4_rappels_justes, copie `sauvegarde_20261217._fonctions`) ; avant 2.5.3 (16/12/2026, PR 38 : offre fondatrice −50 % la 1re année, migrations v2_5_3, copie `sauvegarde_20261216`) ; avant 2.5.2 (12/12/2026, PR 37 : alerte numéros de paiement, migrations v2_8_0 et v2_8_1) ; avant 2.5.0 (03/12/2026, PR 35)** (design v2, suspension d'association, photo de couverture, nouvelle icône, export CSV, rapport annuel, feuille de présence, verrou par code).

## Stack

- HTML, CSS et JavaScript **sans compilation** : pas de npm, pas de framework, pas de build.
- **Supabase** (projet `ncghmfwfnzgdddnqgnnl`) : connexion email + mot de passe, Google, ou numéro de téléphone avec code WhatsApp (v2.7.0 test : hook « Send SMS » → fonction `send-sms`, API WhatsApp Cloud de Meta) (client OAuth du projet Google Cloud `villagelink-512200`, `signInWithOAuth`), Postgres avec
  RLS, stockage de fichiers.
- `supabase-js` **2.45.4** chargé depuis jsDelivr (version figée).
- Hébergement : **GitHub Pages** depuis la branche `main`. Un push sur `main` = mise en ligne.
- Police **Inter** hébergée dans `fonts/` (depuis v2.2.12, plus de Google Fonts ; licence OFL dans `fonts/OFL.txt`). Thème **clair par défaut**, sombre ou automatique au choix dans « Mon profil » (`data-theme` sur `<html>`, réglage `vl:theme`).

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Coquille de la page, politique de sécurité (CSP), chargement des scripts avec `?v=N` |
| `config.js` | URL et clé publique (anon) Supabase. Jamais la clé `service_role` |
| `app.js` | Toute l'application (environ 2 750 lignes) |
| `styles.css` | Styles du design v2 : jetons (`--color-primary`…), composants, version ordinateur. **Une seule couleur de marque (#1B3A8C), aucun dégradé, aucun flou.** Les anciens noms de variables (`--accent`, `--muted`…) restent comme alias |
| `manifest.webmanifest`, `icon*` | Installation sur l'écran d'accueil |
| `sw.js` | Service worker du mode hors ligne (réseau d'abord, copie de secours) |
| `confidentialite.html`, `conditions.html`, `legal.css` | Politique de confidentialité et conditions d'utilisation (exigées par Google et le Play Store) |
| `supabase/schema.sql` | Structure complète de la base, à jour (vérifiée le 12/11/2026, version 2.2.4 : 27 tables, 5 vues, 90 fonctions identiques à la base) : référence et secours |

## Organisation de `app.js`

Une seule fonction auto-exécutée (`'use strict'`), découpée en sections dans cet ordre :
Démarrage → Outils → Rôles et droits → Contexte d'une association → Routeur → Connexion →
Accueil sans association → Cadre d'une association → Écrans → Formulaires → Événements → Session.

- **Routage par hash** : `#/`, `#/bienvenue`, `#/mot-de-passe`, `#/a/<id>/<écran>`.
- **Liens courts** (partage WhatsApp, `shortLink`) : `#/r/<8 car.>` réunion, `#/v/<8 car.>` vote, `#/rapport/<8 car. de l'asso>?m=AAAA-MM`. `openShort` retrouve la ligne (la RLS filtre) puis ouvre l'adresse complète. Lien gardé pendant la connexion Google (`sessionStorage vl:next`).
- **Écrans** : objet `V` (`home`, `membres`/`m`, `cotisations`, `encaisser`, `finances`,
  `operation`/`op`, `transparence`, `projets`/`p`, `annonces`, `reunions`/`r`, `discussion`,
  `journal`, `plus`, `parametres`). Code à lancer après l'affichage : `AFTER[écran]`.
- **Formulaires** : attribut `data-form="…"`, traités par l'objet `FORMS`.
  **Boutons d'action** : attribut `data-act="…"`.
- **Contexte** : `loadCtx(id)` charge l'association, les membres, les paiements et les soldes
  dans `S.ctx`. Rechargé si les données ont plus de 15 secondes.
- **Navigation v2** : barre du bas à 5 onglets (Accueil, Membres, Cotisations, Caisse, Vie) ; sur ordinateur (≥ 900 px) barre latérale de 272 px avec sous-pages. Le modèle est `NAV` / `SUBS` dans `app.js` : une page se rattache à un onglet par sa clé. Caisse = Mouvements, Dépenses à valider, Projets, Solidarité, Transparence, Rapport, Journal. Vie = Annonces, Discussion, Réunions, Votes, Documents (écran `vie`). Le profil (`plus`) contient Paramètres, Abonnement, Mes associations, rappels, langue, apparence.
- **Accueil selon le rôle** (`V.home`) : président / vice-président (caisse en grand, dépenses à valider, où va l'argent), trésorier ou trésorier de section (tâches, retardataires, raccourcis, bouton « Encaisser » fixe), autres membres (leur situation de cotisation d'abord).
- Pas de temps réel Supabase.
- **Service worker** `sw.js` : réseau d'abord pour tout ; sans connexion, renvoie la dernière copie. Données : seulement les lectures `/rest/v1/` (GET) et les fonctions de lecture `my_memberships`, `poll_results` ; jamais les écritures. Cache des données vidé à la déconnexion (`clearOfflineData`). Changer `SHELL`/`DATA` dans `sw.js` pour forcer un nouveau cache.

## Données (Supabase, schéma `public`)

- **27 tables** (au 12/11/2026), par thème :
  - association et membres : `associations`, `members`, `sections`, `member_categories`,
    `member_category_history`, `member_exemptions`, `join_attempts` (essais de code d'invitation) ;
  - argent : `transactions`, `fee_history` (montant de cotisation par mois de départ), `pay_numbers`
    (numéros Wave / Orange / Free), `payment_claims` (paiements déclarés par les membres),
    `expense_requests` (dépenses à valider), `collections` (solidarité, collectes) ;
  - projets : `projects`, `project_updates` ;
  - vie de l'association : `announcements`, `meetings`, `meeting_attendance`, `polls`, `poll_options`,
    `poll_votes`, `documents`, `messages` ;
  - système : `activity_log`, `push_subscriptions`, `subscription_requests`, `app_admins`.
- **Vues** (toutes en `security_invoker = true`) : `v_balances`, `v_member_paid`,
  `v_project_totals`, `v_category_totals`, `v_collection_totals`.
- **Fonctions** : 90 au 12/11/2026, liste complète dans `supabase/schema.sql`. Les plus utilisées par l'app :
  `create_association`, `join_association`, `review_join`, `regenerate_invite_code`, `my_memberships`,
  `member_contacts`, `reverse_transaction`, `declare_payment`, `confirm_payment_claim`, `hide_message`,
  `create_poll`, `cast_vote`, `close_poll`, `poll_results`, `transfer_presidency` (un seul président), `server_now` (heure du serveur pour les retards)
  (votes : aucune écriture directe dans les tables).
- **Stockage** : buckets privés `proofs` (justificatifs de paiement, 5 Mo maximum), `docs`
  (documents de l'association, 10 Mo maximum), `voice` (messages vocaux, 3 Mo) et `covers` (photo de couverture, 2 Mo, réduite sur le téléphone avant l'envoi). Chemin : `<id association>/<fichier>`.
- **Définition exacte** de chaque table, fonction et règle : `supabase/schema.sql`. Le lire avant
  de toucher à la base.

## Rôles et droits

Rôles : `president`, `vice_president`, `secretaire`, `tresorier`, `projets`, `membre`. Limites (v2.4.3-2.4.4, vérifiées par la base) : 1 président, 3 vice-présidents, 3 trésoriers actifs ; la présidence se transmet avec `transfer_presidency`.

| Droit (`CAN` dans `app.js`) | Rôles autorisés |
|---|---|
| Gérer les membres | président, vice-président, secrétaire, trésorier |
| Changer les rôles, paramètres | président |
| Encaisser des cotisations | trésorier, président, vice-président |
| Dépenser, annuler une opération | trésorier |
| Projets | président, vice-président, responsable des projets |
| Annonces, réunions, votes | président, vice-président, secrétaire |
| Documents (déposer, retirer) | président, vice-président, secrétaire, trésorier |

## Règles de sécurité — non négociables

1. **La base décide.** Chaque droit est vérifié par la RLS et les triggers `*_guard` / `*_check`.
   `can()` dans `app.js` ne fait que cacher des boutons. Un changement de droit se fait dans la
   base **d'abord**, puis dans `CAN`.
2. Toute nouvelle table : RLS activée et politiques limitées aux membres de l'association
   (`has_role` pour écrire ; pour lire, `association_id = any ((select public.my_assoc_ids())::uuid[])`, calculé une fois par requête, depuis v2.2.10).
3. Fonctions `security definer` : toujours `set search_path = public`, et vérifier l'appartenance
   ou le rôle à l'intérieur de la fonction.
4. Toute nouvelle vue : `with (security_invoker = true)`.
5. **Les opérations financières sont définitives** (trigger `tx_no_update`) : jamais de UPDATE ni
   de DELETE sur `transactions`. Une erreur se corrige par contre-écriture avec
   `reverse_transaction`.
6. `activity_log` est en ajout seul (trigger `log_no_update`).
7. Tout texte venant d'un utilisateur ou de la base passe par `esc()` avant `innerHTML`.
8. Tout nouveau domaine externe doit être ajouté à la CSP de `index.html`, sinon il est bloqué.
9. Le dépôt est **public** : aucune clé `service_role`, mot de passe ou jeton dedans.

## Mettre en ligne un changement

1. **Base de données** : écrire la migration dans
   `supabase/migrations/<AAAAMMJJHHMMSS>_vX_Y_description.sql`, puis l'appliquer avec
   `apply_migration` (même nom, même contenu, ex. `v1_5_...`). La base d'abord, le code ensuite.
   Ajouter aussi le même SQL à la fin de `supabase/schema.sql`, qui doit rester la photo complète de la base.
2. **Cache** : augmenter le numéro `?v=` dans `index.html` pour chaque fichier modifié
   (les numéros actuels se lisent dans `index.html` et `projet.html`, ne pas les recopier ici). Sinon les téléphones gardent
   l'ancienne version.
3. **Vérification** : `node tests/verification.cjs` (avec Playwright, préparé au démarrage de chaque session cloud par `.claude/hooks/session-start.sh`, qui met aussi la branche à jour depuis `main` ou prévient si elle a du travail non fusionné) contrôle l'écriture du code, les fichiers appelés et leur `?v=` (rouge si un fichier a changé depuis `main` sans nouveau numéro), l'absence de clé secrète dans le dépôt, les empreintes SRI, le lecteur de reçus et l'ouverture des pages à 360 px. GitHub Actions (`.github/workflows/verification.yml`) la lance sur chaque demande de fusion et chaque envoi vers `main` : ne pas fusionner si elle est rouge. Ajouter un contrôle quand une nouvelle fonction le mérite.
4. **Commit** sur `main`, en français : `Version X.Y : <ce qui change>`.
5. **Push** : GitHub Pages met en ligne en quelques minutes.
6. Dire à Alpha quoi tester sur son téléphone.
7. **Site de test** : `test.villagelinkafrica.com` (dépôt `kowly1998-ai/villagelink-test`, base Supabase de test `phkiovzhlmozpdoiigpf`). Toute nouveauté y passe d'abord ; `tests/affichage.cjs` (GitHub Actions) l'ouvre à 360 px avec une fausse base, et `tests/ecrans.cjs` ouvre les 39 écrans (président en clair et en sombre, membre) avec de longs noms et des montants au milliard : rouge si une erreur apparaît ou si un texte dépasse de l'écran ou de sa carte (`CAPTURES=1` garde une capture de chaque écran). Ajouter à sa liste `PRES` tout nouvel écran.

## Conventions produit

- Interface 100 % en français, phrases courtes. Utilisateurs non techniciens, souvent sur
  téléphone d'entrée de gamme avec une connexion lente.
- Mobile d'abord. Partage par WhatsApp (`waShare`, `waTo`).
- Montants entiers, format `fr-FR`, devise de l'association (FCFA par défaut ; aussi GNF, EUR,
  USD, XAF, CAD, GBP).
- Paiements saisis à la main avec leur mode : Espèces, Wave, Orange Money, Free Money,
  MTN Mobile Money, Virement, Autre.
- Cotisation mensuelle : `fee_amount`, `fee_due_day`, `dues_start`. Le calcul des retards est
  dans `dues()`.

## Design v2 (2.0)

- Source : canevas « VillageLink v2 — Design system et maquettes » et guide de développement (jetons, composants, règles de rédaction, checklist de recette).
- Règles : fond clair, textes ≥ 16 px, cibles tactiles ≥ 48 px, statuts toujours avec un mot (et une icône), entrées en vert avec +, sorties en rouge avec −, animations ≤ 200 ms, pas de `backdrop-filter`.
- Ne pas réintroduire de dégradé, de verre dépoli ni de couleur de marque supplémentaire.

## Feuille de route (résumé)

- Fait : réunions, votes, documents, rapports (mensuel, annuel), notifications, hors ligne, Google, design v2, export CSV, verrou par code, audits de sécurité et d'argent (v2.2.x, v2.3.x), lien d'invitation, « Premiers pas », grille d'offres et paiement (v2.4.x). Le numéro exact et l'état test / vraie app sont dans « Version actuelle » plus haut.
- **Historique détaillé de chaque version et des règles qui en découlent : `docs/historique.md`.** À lire avant de toucher au calcul des cotisations (`feeOf` / `fee_of`, `spread` / `confirm_payment_claim`), à la caisse, aux droits, aux offres / paiements ou à `public_project`.
- Règles à retenir : tout nouveau formulaire qui crée de l'argent porte `refField()` ; toute nouvelle colonne de `members` va dans le `grant select (...)` ; tout nouveau champ de `public_project` devient public ; toute nouvelle donnée personnelle va dans la politique de confidentialité et la suppression de compte.
- **Ensuite** : pilote réel avec Kansaghel, page de présentation, Play Store.

## Agents et compétence (dans `.claude/`)

- Agents (davila7/claude-code-templates, licence MIT) : `ux-researcher` (pilote Kansaghel, questionnaires WhatsApp, noms anonymisés), `legal-advisor` (loi sénégalaise 2008-12 d'abord, puis RGPD ; toujours un brouillon à faire relire), `product-strategist` (offres, lancement ; aucun chiffre inventé : « à sourcer »), `customer-support` (FAQ et réponses WhatsApp en français très simple ; erreur d'argent ou suppression de compte : renvoyer vers Alpha), `database-architect` (tout changement de base ; ses tests sur la base de test `phkiovzhlmozpdoiigpf` seulement).
- Compétence `supabase-postgres-best-practices` : à lire avant tout changement de base. **Les règles de ce fichier passent avant les siennes** (`set search_path = public`, identifiants uuid, pas de `FORCE ROW LEVEL SECURITY` sans test, triggers `*_check`, nommage des migrations, ajout à `schema.sql`).

## Points d'attention connus

- **Espaces parasites dans la base** : le code des fonctions stocké dans Supabase commence par des
  centaines d'espaces sur chaque ligne. Sans effet sur le fonctionnement, mais illisible : lire
  plutôt `supabase/schema.sql`, où il est ré-aligné.
- **Empreintes d'intégrité (SRI)** sur `supabase-js` (`index.html`) et `tesseract.js` (`TESS_SRI` dans `receipt.js`). Si une version change, recalculer : `curl -sL <url> | openssl dgst -sha384 -binary | openssl base64 -A`, et changer `SHELL` dans `sw.js`. Le moteur interne de Tesseract (worker, wasm, langue) reste chargé sans empreinte.
- `app.js` est long : faire des modifications ciblées, ne jamais le réécrire en entier.
