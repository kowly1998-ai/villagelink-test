-- VillageLink 2.12.0 : cotisations individuelles réservées au bureau (réglage de chaque association).
-- Par défaut rien ne change : chaque membre voit tous les paiements. Quand le président active
-- « dues_private », un simple membre ne lit plus que SES paiements (et le trésorier de section, ceux de
-- sa section). Le bureau (président, vice-présidents, secrétaire général, trésoriers) voit toujours tout.
-- Les totaux, eux, restent justes et visibles par tous : ils sont calculés sur toutes les opérations.

-- ---------------------------------------------------------------------
-- 1. Le réglage, et sa trace dans le journal
-- ---------------------------------------------------------------------
-- Modifiable par le président seulement (règle assoc_update, déjà en place).
alter table public.associations add column if not exists dues_private boolean not null default false;

create or replace function public.associations_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.expense_approval <> old.expense_approval then
    perform write_log(new.id, case when new.expense_approval
      then 'a activé la double validation des dépenses.'
      else 'a désactivé la double validation des dépenses.' end);
  end if;
  if new.dues_private <> old.dues_private then
    perform write_log(new.id, case when new.dues_private
      then 'a réservé au bureau le détail des cotisations de chaque membre. Les totaux restent visibles par tous.'
      else 'a rendu visible par tous les membres le détail des cotisations de chacun.' end);
  end if;
  return null;
end $$;
revoke execute on function public.associations_log() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Qui a une lecture limitée, et ce qu'il garde le droit de voir
-- ---------------------------------------------------------------------
-- Calculées une fois par requête, comme my_assoc_ids (v2.2.10).
create or replace function public.my_limited_assoc_ids() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(m.association_id), '{}'::uuid[])
  from members m join associations a on a.id = m.association_id
  where m.user_id = auth.uid() and m.active and not m.pending and a.dues_private
    and m.role not in ('president', 'vice_president', 'secretaire', 'tresorier');
$$;

-- Sa propre fiche, et les membres des sections dont on est le trésorier.
create or replace function public.my_dues_member_ids() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(t.id), '{}'::uuid[])
  from members me join members t on t.association_id = me.association_id
  where me.user_id = auth.uid() and me.active and not me.pending
    and (t.id = me.id or t.section_id in (select s.id from sections s where s.treasurer_member_id = me.id));
$$;

revoke all on function public.my_limited_assoc_ids() from public, anon;
revoke all on function public.my_dues_member_ids() from public, anon;
grant execute on function public.my_limited_assoc_ids() to authenticated;
grant execute on function public.my_dues_member_ids() to authenticated;

-- ---------------------------------------------------------------------
-- 3. Règles de lecture
-- ---------------------------------------------------------------------
-- Une opération sans membre (dépense, don, solde de départ) reste visible par tous.
alter policy tx_select on public.transactions
  using (association_id = any ((select public.my_assoc_ids())::uuid[])
    and (member_id is null
      or not (association_id = any ((select public.my_limited_assoc_ids())::uuid[]))
      or member_id = any ((select public.my_dues_member_ids())::uuid[])));

alter policy claims_select on public.payment_claims
  using (association_id = any ((select public.my_assoc_ids())::uuid[])
    and (not (association_id = any ((select public.my_limited_assoc_ids())::uuid[]))
      or member_id = any ((select public.my_dues_member_ids())::uuid[])));

alter policy exemptions_select on public.member_exemptions
  using (association_id = any ((select public.my_assoc_ids())::uuid[])
    and (not (association_id = any ((select public.my_limited_assoc_ids())::uuid[]))
      or member_id = any ((select public.my_dues_member_ids())::uuid[])));

-- Le journal garde tout ; un simple membre n'y lit pas les lignes sur l'argent des autres membres.
-- ATTENTION : tout nouveau message de write_log qui parle du paiement ou de la dispense d'un membre doit
-- être ajouté à cette liste, sinon les simples membres le liront malgré le réglage. (Écrit ici et pas
-- dans une fonction : avec 60 000 lignes, la lecture reste rapide.)
alter policy log_select on public.activity_log
  using (association_id = any ((select public.my_assoc_ids())::uuid[])
    and (not (association_id = any ((select public.my_limited_assoc_ids())::uuid[]))
      -- L'annulation d'une opération suit l'opération : visible si l'opération l'est (dépense, don…).
      or (message like 'a annulé l''opération TX-%' and exists (select 1 from public.transactions t
           where t.id = substring(message from '^a annulé l''opération TX-([0-9]{1,18}) ')::bigint))
      -- Ses propres déclarations de paiement.
      or (actor_id = (select auth.uid()) and (message like 'a déclaré avoir payé %' or message like 'a annulé sa déclaration de paiement %'))
      or not (message like 'a enregistré une cotisation de %' or message like 'a enregistré une recette de %'
        or message like 'a annulé l''opération TX-%' or message like 'a annulé sa déclaration de paiement %'
        or message like 'a refusé le paiement déclaré par %' or message like 'a dispensé %'
        or message like 'a mis fin à la dispense de %' or message like 'a annulé la dispense de %'
        or (message like 'a déclaré avoir payé %' and message like '%À confirmer par le trésorier.'))));

-- Numéro d'opération complet dans le journal : lpad(…, 5) coupait les numéros à partir de 100 000.
create or replace function public.tx_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur text; who text;
begin
  if coalesce(current_setting('vl.approving', true), '') = 'on' then return null; end if;
  select currency into cur from associations where id = new.association_id;
  if new.reversal_of is not null then
    perform write_log(new.association_id, format('a annulé l''opération TX-%s (%s) par contre-écriture. Motif : %s',
      lpad(new.reversal_of::text, greatest(5, length(new.reversal_of::text)), '0'), fmt_money(new.amount, cur), new.comment));
  elsif new.category = 'Cotisations' then
    select full_name into who from members where id = new.member_id;
    perform write_log(new.association_id, format('a enregistré une cotisation de %s de %s (%s).',
      fmt_money(new.amount, cur), who, new.period));
  else
    perform write_log(new.association_id, format('a enregistré %s de %s : %s.',
      case new.kind when 'in' then 'une recette' else 'une dépense' end,
      fmt_money(new.amount, cur), new.description));
  end if;
  return null;
end $$;
revoke execute on function public.tx_log() from public, anon, authenticated;

-- Droit de saisir vérifié AVANT les autres contrôles (le nom en « a_ » le fait passer en premier). Sans cela, les
-- messages « déjà payé » et « la caisse contient … » répondaient à n'importe quel compte, même étranger à
-- l'association, qui essayait une fausse saisie. Mêmes rôles que tx_insert, qui reste la règle de référence.
create or replace function public.tx_rights_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or has_role(new.association_id, array['tresorier', 'president', 'vice_president']) then return new; end if;
  if new.kind = 'in' and new.member_id is not null and is_section_treasurer(new.member_id)
     and exists (select 1 from members m where m.id = new.member_id and m.association_id = new.association_id) then return new; end if;
  raise exception 'Vous n''avez pas le droit d''enregistrer cette opération.' using errcode = '42501';
end $$;
revoke execute on function public.tx_rights_check() from public, anon, authenticated;
create trigger a_tx_rights before insert on public.transactions
  for each row execute function public.tx_rights_check();

-- is_exempt répondait à tout membre pour n'importe quelle fiche ; elle ne sert qu'aux fonctions de la base.
revoke execute on function public.is_exempt(uuid, text) from authenticated;

-- ---------------------------------------------------------------------
-- 4. Totaux : calculés sur toutes les opérations de MES associations, sans aucun nom de membre
-- ---------------------------------------------------------------------
create or replace function public.tx_totals()
returns table(association_id uuid, month text, kind text, category text, section_id uuid, orig_currency text, of_member boolean, total numeric, orig_total numeric)
language sql stable security definer set search_path = public as $$
  select t.association_id, to_char(t.occurred_on, 'YYYY-MM'), t.kind, t.category, t.section_id, t.orig_currency, t.member_id is not null,
         sum(t.amount), coalesce(sum(t.orig_amount), 0)
  from transactions t
  where t.association_id = any (my_assoc_ids())
  group by 1, 2, 3, 4, 5, 6, 7;
$$;

-- Le solde est demandé à chaque ouverture de l'app : calcul séparé, plus rapide que tx_totals.
create or replace function public.tx_balances()
returns table(association_id uuid, total_in numeric, total_out numeric)
language sql stable security definer set search_path = public as $$
  select t.association_id,
         coalesce(sum(t.amount) filter (where t.kind = 'in'), 0),
         coalesce(sum(t.amount) filter (where t.kind = 'out'), 0)
  from transactions t
  where t.association_id = any (my_assoc_ids())
  group by 1;
$$;

create or replace function public.tx_link_totals()
returns table(association_id uuid, project_id uuid, collection_id uuid, total_in numeric, total_out numeric, contributions bigint)
language sql stable security definer set search_path = public as $$
  select t.association_id, t.project_id, t.collection_id,
         coalesce(sum(t.amount) filter (where t.kind = 'in'), 0),
         coalesce(sum(t.amount) filter (where t.kind = 'out'), 0),
         count(*) filter (where t.kind = 'in' and t.reversal_of is null)
  from transactions t
  where t.association_id = any (my_assoc_ids()) and (t.project_id is not null or t.collection_id is not null)
  group by 1, 2, 3;
$$;

revoke all on function public.tx_totals() from public, anon;
revoke all on function public.tx_balances() from public, anon;
revoke all on function public.tx_link_totals() from public, anon;
grant execute on function public.tx_totals() to authenticated;
grant execute on function public.tx_balances() to authenticated;
grant execute on function public.tx_link_totals() to authenticated;

create or replace view public.v_balances with (security_invoker = true) as
select association_id, total_in, total_out from public.tx_balances();

create or replace view public.v_category_totals with (security_invoker = true) as
select association_id, kind, category, sum(total) as total
from public.tx_totals() group by association_id, kind, category;

create or replace view public.v_section_totals with (security_invoker = true) as
select association_id, section_id, left(month, 4)::int as year, orig_currency,
       coalesce(sum(total) filter (where kind = 'in'), 0) as total_in,
       coalesce(sum(total) filter (where kind = 'out'), 0) as total_out,
       coalesce(sum(orig_total) filter (where kind = 'in'), 0) as orig_in,
       coalesce(sum(orig_total) filter (where kind = 'out'), 0) as orig_out
from public.tx_totals() group by association_id, section_id, left(month, 4)::int, orig_currency;

create or replace view public.v_project_totals with (security_invoker = true) as
select project_id, coalesce(sum(total_in), 0) as collected, coalesce(sum(total_out), 0) as spent
from public.tx_link_totals() where project_id is not null group by project_id;

create or replace view public.v_collection_totals with (security_invoker = true) as
select collection_id, coalesce(sum(total_in), 0) as collected, coalesce(sum(total_out), 0) as given,
       sum(contributions)::bigint as contributions
from public.tx_link_totals() where collection_id is not null group by collection_id;

-- Entrées et sorties par mois, catégorie et section : sert aux rapports du mois et de l'année.
create or replace view public.v_month_totals with (security_invoker = true) as
select association_id, month, kind, category, section_id, sum(total) as total,
       coalesce(sum(total) filter (where of_member), 0) as of_members   -- part liée à un membre (cotisations, contributions)
from public.tx_totals() group by association_id, month, kind, category, section_id;
revoke all on public.v_month_totals from public, anon, authenticated;
grant select on public.v_month_totals to authenticated;

-- ---------------------------------------------------------------------
-- 5. Combien de membres sont à jour, sans dire lesquels
-- ---------------------------------------------------------------------
-- Même calcul que dueIn / feeOf / paidFor dans app.js : si l'un change, changer l'autre.
-- Une ligne pour toute l'association (is_total) et une par section, jamais pour un groupe de moins de
-- 3 membres : avec 1 ou 2 membres, le nombre dirait qui a payé. Et si les sections cachées ne comptent
-- ensemble que 1 ou 2 membres (total moins le reste), la plus petite section affichée est cachée aussi.
create or replace function public.dues_progress(p_assoc uuid, p_period text)
returns table(section_id uuid, is_total boolean, due int, paid int, collected bigint, expected bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_assoc) then raise exception 'Association introuvable.' using errcode = '42501'; end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Mois invalide.'; end if;
  return query
  with m as (
    select x.id, x.section_id as sid, fee_of(x.id, p_period) as fee
    from members x join associations a on a.id = x.association_id
    where x.association_id = p_assoc and x.active and not x.pending
      and to_char(a.dues_start, 'YYYY-MM') <= p_period and to_char(x.joined_on, 'YYYY-MM') <= p_period
      and not is_exempt(x.id, p_period)
  ), p as (
    select t.member_id, sum(t.amount) as got from transactions t
    where t.association_id = p_assoc and t.category = 'Cotisations' and t.period = p_period group by t.member_id
  ), g as (
    select m.sid, grouping(m.sid) = 1 as tot, count(*)::int as n, (count(*) filter (where coalesce(p.got, 0) >= m.fee))::int as ok,
           coalesce(sum(least(coalesce(p.got, 0), m.fee)), 0)::bigint as got, coalesce(sum(m.fee), 0)::bigint as fee
    from m left join p on p.member_id = m.id where m.fee > 0
    group by grouping sets ((m.sid), ())
  ), h as (
    select coalesce(sum(g.n) filter (where not g.tot and g.n < 3), 0) as cache from g
  ), r as (
    select g.*, row_number() over (partition by g.tot order by g.n, g.sid) as rang from g where g.n >= 3
  )
  select r.sid, r.tot, r.n, r.ok, r.got, r.fee from r, h
  where r.tot or not (h.cache between 1 and 2 and r.rang = 1);
end $$;
revoke all on function public.dues_progress(uuid, text) from public, anon;
grant execute on function public.dues_progress(uuid, text) to authenticated;
