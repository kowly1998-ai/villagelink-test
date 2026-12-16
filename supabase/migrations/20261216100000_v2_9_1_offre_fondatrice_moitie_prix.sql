-- v2.9.1 (test) : offre fondatrice corrigée (décision d'Alpha du 16/12/2026).
-- Avant (v2.4.1) : Pro à 50 000 FCFA / an chaque année (« prix bloqué à vie »), 20 places.
-- Maintenant : -50 % sur la 1re année payée à l'année, pour les 3 formules (Starter 15 000, Pro 37 500,
-- Premium 75 000 FCFA), puis le prix normal. 10 places. Plus d'association rendue fondatrice après le 30/04/2027.
-- La 1re année seulement : founder_used passe à vrai quand le propriétaire active un paiement remisé (owner_activate, inchangée).

create or replace function public.plan_price(p_plan text, p_months int, p_founder boolean default false) returns bigint
language plpgsql immutable set search_path = public as $$
declare base bigint;
begin
  base := case p_plan when 'petite' then 3000 when 'moyenne' then 7500 when 'grande' then 15000 end;
  if base is null then raise exception 'Formule invalide.'; end if;
  if p_months = 1 then return base;
  elsif p_months = 12 then
    if p_founder then return base * 5; end if;  -- offre fondatrice : moitié prix de l'année (1re année seulement, voir sub_quote)
    return base * 10;                           -- 10 mois payés, 2 mois offerts
  else raise exception 'Durée invalide.'; end if;
end $$;

-- Devis : la remise fondatrice s'applique une seule fois, à la 1re année payée à l'année, toutes formules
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
  disc := coalesce(a.founder, false) and not coalesce(a.founder_used, false) and p_months = 12;
  return jsonb_build_object('members', n, 'plan', t, 'months', p_months, 'amount', plan_price(t, p_months, disc), 'discounted', disc);
end $$;
revoke execute on function public.sub_quote(uuid, int) from public, anon;
grant execute on function public.sub_quote(uuid, int) to authenticated;

-- 10 places d'association fondatrice, jusqu'au 30/04/2027 (retirer l'offre reste possible après)
create or replace function public.owner_set_founder(p_assoc uuid, p_value boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.owner_mfa_ok() then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  if p_value is null then raise exception 'Valeur invalide.'; end if;
  if p_value and current_date > date '2027-04-30' then
    raise exception 'L’offre fondatrice est terminée depuis le 30 avril 2027.';
  end if;
  perform pg_advisory_xact_lock(hashtext('founders'));
  if p_value and (select count(*) from associations where founder and id <> p_assoc) >= 10 then
    raise exception 'Les 10 places d’association fondatrice sont prises.';
  end if;
  perform set_config('vl.system', 'on', true);
  update associations set founder = p_value where id = p_assoc;
  perform set_config('vl.system', '', true);
end $$;
