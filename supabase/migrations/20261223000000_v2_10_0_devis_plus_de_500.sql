-- v2.10.0 : au-delà de 500 membres, le tarif est sur devis (décision d'Alpha du 22/12/2026).
-- Premium = 201 à 500 membres, même prix. À partir de 501 : pas de paiement en ligne, l'association demande un devis
-- et le propriétaire active l'abonnement à la main (owner_activate_quote). Rien n'est bloqué par le nombre de membres.
-- + la lecture des demandes d'abonnement par le propriétaire exige aussi le code à 6 chiffres (owner_mfa_ok).
-- Retour arrière : remettre tier_for, sub_quote et plan_label de la v2.9.1, drop function owner_activate_quote(uuid, date),
-- et « or (select public.am_owner()) » dans la règle subreq_select.

alter table public.associations drop constraint if exists associations_plan_check;
alter table public.associations add constraint associations_plan_check
  check (plan = any (array['decouverte','association','federation','petite','moyenne','grande','devis']));

create or replace function public.plan_label(p_plan text) returns text
language sql immutable set search_path = public as $$
  select case p_plan when 'petite' then 'Starter' when 'moyenne' then 'Pro' when 'grande' then 'Premium'
                     when 'association' then 'Pro' when 'federation' then 'Premium' when 'devis' then 'sur devis'
                     else initcap(coalesce(p_plan, '')) end $$;

create or replace function public.tier_for(n int) returns text
language sql immutable set search_path = public as $$
  select case when n is null or n < 0 then null
              when n <= 30 then 'petite' when n <= 200 then 'moyenne' when n <= 500 then 'grande' else 'devis' end $$;

-- Sur devis : pas de montant (null) ni de remise fondatrice. plan_price refuse toujours la formule « devis ».
create or replace function public.sub_quote(p_assoc uuid, p_months int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a associations; n int; t text; disc boolean;
begin
  if not (has_role(p_assoc, array['president','vice_president','tresorier']) or am_owner()) then
    raise exception 'Seuls le président, le vice-président et le trésorier gèrent l’abonnement.';
  end if;
  if p_months not in (1, 12) then raise exception 'Durée invalide.'; end if;
  select * into a from associations where id = p_assoc;
  select count(*) into n from members m where m.association_id = p_assoc and m.active and not m.pending;
  t := tier_for(n);
  if t = 'devis' then
    return jsonb_build_object('members', n, 'plan', t, 'months', p_months, 'amount', null, 'discounted', false);
  end if;
  disc := coalesce(a.founder, false) and not coalesce(a.founder_used, false) and p_months = 12;
  return jsonb_build_object('members', n, 'plan', t, 'months', p_months, 'amount', plan_price(t, p_months, disc), 'discounted', disc);
end $$;

-- Le propriétaire active à la main l'abonnement d'une association de plus de 500 membres, une fois le prix convenu payé.
create or replace function public.owner_activate_quote(p_assoc uuid, p_until date) returns void
language plpgsql security definer set search_path = public as $$
declare a associations; n int;
begin
  if not public.owner_mfa_ok() then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  select * into a from associations where id = p_assoc for update;
  if a.id is null then raise exception 'Association introuvable.'; end if;
  select count(*) into n from members m where m.association_id = p_assoc and m.active and not m.pending;
  if tier_for(n) is distinct from 'devis' then
    raise exception 'Cette association a 500 membres ou moins : elle paie une formule normale.';
  end if;
  if exists (select 1 from subscription_requests where association_id = p_assoc and status in ('pending','verifying','confirmed')) then
    raise exception 'Un paiement déclaré attend déjà : activez-le ou refusez-le d’abord.';
  end if;
  if p_until is null or p_until <= current_date or p_until > current_date + 1100 then
    raise exception 'Choisissez une date de fin à venir, dans 3 ans au plus.';
  end if;
  perform set_config('vl.system', 'on', true);
  update associations set plan = 'devis', paid_until = p_until where id = p_assoc;
  insert into activity_log(association_id, actor_id, actor_label, message)
  values (p_assoc, null, 'VillageLink', format('a activé l’abonnement (tarif sur devis) jusqu’au %s. Merci !', to_char(p_until, 'DD/MM/YYYY')));
  perform set_config('vl.system', '', true);
end $$;
revoke execute on function public.owner_activate_quote(uuid, date) from public, anon;
grant execute on function public.owner_activate_quote(uuid, date) to authenticated;

-- Petites retouches dans deux fonctions longues : message à 500 membres, et alerte du propriétaire à l'approche de 500.
do $$
declare d text; r record;
begin
  for r in select * from (values
    ('request_subscription', 'Plus de 300 membres', 'Plus de 500 membres'),
    ('owner_insights', $x$case tier_for(a.n) when 'petite' then 30 when 'moyenne' then 200 end)$x$,
                       $x$case tier_for(a.n) when 'petite' then 30 when 'moyenne' then 200 when 'grande' then 500 end)$x$),
    ('owner_insights', $x$tier_for(a.n) in ('petite','moyenne')$x$, $x$tier_for(a.n) in ('petite','moyenne','grande')$x$),
    ('owner_insights', $x$(case tier_for(a.n) when 'petite' then 30 else 200 end)$x$,
                       $x$(case tier_for(a.n) when 'petite' then 30 when 'moyenne' then 200 else 500 end)$x$)
  ) v(fn, old_txt, new_txt) loop
    select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn;
    if d is null or position(r.old_txt in d) = 0 then raise exception 'Texte introuvable dans % : %', r.fn, r.old_txt; end if;
    execute replace(d, r.old_txt, r.new_txt);
  end loop;
end $$;

-- Demandes d'abonnement : les membres de l'association, ou le propriétaire avec son code à 6 chiffres.
alter policy subreq_select on public.subscription_requests
  using (association_id = any ((select public.my_assoc_ids())::uuid[]) or (select public.owner_mfa_ok()));
