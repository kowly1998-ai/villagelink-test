-- v2.10.1 : corrections de relecture (PR 43 de la vraie app) sur owner_activate_quote.
--   * un devis payé reste activable si l'association est redescendue entre 201 et 500 membres avant l'activation ;
--   * la nouvelle date de fin ne peut pas raccourcir un abonnement déjà payé.
-- Retour arrière complet de v2.10.0 + v2.10.1 : remettre tier_for, sub_quote, plan_label, request_subscription et
-- owner_insights (copie sauvegarde_AAAAMMJJ._fonctions), drop function owner_activate_quote(uuid, date), et
-- « or (select public.am_owner()) » dans subreq_select. Garder « devis » dans associations_plan_check si une association l'utilise.
create or replace function public.owner_activate_quote(p_assoc uuid, p_until date) returns void
language plpgsql security definer set search_path = public as $$
declare a associations; n int;
begin
  if not public.owner_mfa_ok() then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  select * into a from associations where id = p_assoc for update;
  if a.id is null then raise exception 'Association introuvable.'; end if;
  select count(*) into n from members m where m.association_id = p_assoc and m.active and not m.pending;
  if tier_for(n) not in ('grande', 'devis') then
    raise exception 'Cette association a 200 membres ou moins : elle paie une formule normale.';
  end if;
  if exists (select 1 from subscription_requests where association_id = p_assoc and status in ('pending','verifying','confirmed')) then
    raise exception 'Un paiement déclaré attend déjà : activez-le ou refusez-le d’abord.';
  end if;
  if p_until is null or p_until <= current_date or p_until > current_date + 1100 then
    raise exception 'Choisissez une date de fin à venir, dans 3 ans au plus.';
  end if;
  if a.paid_until is not null and p_until < a.paid_until then
    raise exception 'L’abonnement est déjà payé jusqu’au % : choisissez une date plus tardive.', to_char(a.paid_until, 'DD/MM/YYYY');
  end if;
  perform set_config('vl.system', 'on', true);
  update associations set plan = 'devis', paid_until = p_until where id = p_assoc;
  insert into activity_log(association_id, actor_id, actor_label, message)
  values (p_assoc, null, 'VillageLink', format('a activé l’abonnement (tarif sur devis) jusqu’au %s. Merci !', to_char(p_until, 'DD/MM/YYYY')));
  perform set_config('vl.system', '', true);
end $$;
revoke execute on function public.owner_activate_quote(uuid, date) from public, anon;
grant execute on function public.owner_activate_quote(uuid, date) to authenticated;
