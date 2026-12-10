-- ---------------------------------------------------------------------
-- VillageLink 2.6.0 — Rappels de cotisation justes
-- Les rappels partent toujours aux mêmes jours (3 jours avant l'échéance, le jour même,
-- 7 jours après). Ce qui change :
--   1. le montant suit fee_of (catégorie et historique des tarifs), comme dues() dans app.js ;
--   2. le rappel compte TOUS les mois non payés depuis le début du suivi (arriérés compris),
--      pas seulement le mois en cours : un membre à jour ce mois-ci mais en retard sur un
--      mois plus ancien reçoit encore un rappel ;
--   3. un mois dont le paiement est déclaré et attend la confirmation n'est pas rappelé.
-- Aucun changement de table ni de droits. Seule la fonction est remplacée.
-- Si dues() change dans app.js (mois dus, dispenses), changer aussi cette fonction.
-- ---------------------------------------------------------------------
create or replace function public.due_reminders(p_date date)
returns table(endpoint text, p256dh text, auth text, title text, body text, url text, tag text)
language sql stable security definer set search_path = public as $$
  with cal as (
    select distinct on (a.id, to_char(r.ref, 'YYYY-MM'))
           a.id, a.name, a.currency, a.dues_start, to_char(r.ref, 'YYYY-MM') as period,
           make_date(extract(year from r.ref)::int, extract(month from r.ref)::int, a.fee_due_day) as due
    from associations a cross join (values (p_date - 7), (p_date), (p_date + 3)) r(ref)
  ), hit as (
    select * from cal where p_date in (due - 3, due, due + 7)
  ), mem as (
    select h.id as assoc_id, h.name, h.currency, h.period, h.due, m.id as member_id, m.user_id,
           greatest(to_char(h.dues_start, 'YYYY-MM'), to_char(m.joined_on, 'YYYY-MM')) as start_p
    from hit h join members m on m.association_id = h.id
    where m.active and not m.pending and m.user_id is not null
  ), months as (
    select mem.*, to_char(g, 'YYYY-MM') as p
    from mem cross join lateral generate_series(to_date(mem.start_p || '-01', 'YYYY-MM-DD'),
                                                to_date(mem.period || '-01', 'YYYY-MM-DD'),
                                                interval '1 month') g
  ), owed as (
    select x.*, x.fee - x.paid as rem
    from (
      select mo.*, public.fee_of(mo.member_id, mo.p) as fee,
             coalesce((select sum(t.amount) from transactions t
                        where t.member_id = mo.member_id and t.category = 'Cotisations' and t.period = mo.p), 0) as paid
      from months mo
      where not public.is_exempt(mo.member_id, mo.p)
        and not exists (select 1 from payment_claims c
                         where c.member_id = mo.member_id and c.period = mo.p and c.status = 'pending')
    ) x
    where x.fee > 0 and x.paid < x.fee
  ), agg as (
    select assoc_id, name, currency, period, due, member_id, user_id,
           count(*) as n, sum(rem)::bigint as total,
           min(p) as first_p, max(p) as last_p,
           coalesce(sum(rem) filter (where p = period), 0)::bigint as cur_rem
    from owed
    group by assoc_id, name, currency, period, due, member_id, user_id
  )
  select s.endpoint, s.p256dh, s.auth,
         g.name,
         case
           -- Seulement le mois de l'échéance : mêmes phrases qu'avant.
           when g.n = 1 and g.cur_rem > 0 and p_date = g.due - 3 then
             format('Votre cotisation de %s (%s) est à régler avant le %s.', public.pfr(g.period), fmt_money(g.total, g.currency), to_char(g.due, 'DD/MM'))
           when g.n = 1 and g.cur_rem > 0 and p_date = g.due then
             format('C''est aujourd''hui l''échéance de votre cotisation : %s.', fmt_money(g.total, g.currency))
           when g.n = 1 and g.cur_rem > 0 then
             format('Votre cotisation de %s (%s) est en retard. Pensez à la régler auprès du trésorier.', public.pfr(g.period), fmt_money(g.total, g.currency))
           -- Un seul mois dû, plus ancien que l'échéance.
           when g.n = 1 then
             format('Votre cotisation de %s (%s) reste à régler. Pensez à la régler auprès du trésorier.', public.pfr(g.first_p), fmt_money(g.total, g.currency))
           -- Plusieurs mois.
           when p_date = g.due - 3 then
             format('%s mois de cotisation à régler (de %s à %s), soit %s. Prochaine échéance le %s.', g.n, public.pfr(g.first_p), public.pfr(g.last_p), fmt_money(g.total, g.currency), to_char(g.due, 'DD/MM'))
           else
             format('%s mois de cotisation restent à régler (de %s à %s), soit %s. Pensez à les régler auprès du trésorier.', g.n, public.pfr(g.first_p), public.pfr(g.last_p), fmt_money(g.total, g.currency))
         end,
         '#/a/' || g.assoc_id || '/m/' || g.member_id,
         'cotisation-' || g.assoc_id || '-' || g.period
  from agg g join push_subscriptions s on s.user_id = g.user_id
  where g.total > 0;
$$;

revoke execute on function public.due_reminders(date) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.due_reminders(date) to service_role;
  end if;
end $$;
