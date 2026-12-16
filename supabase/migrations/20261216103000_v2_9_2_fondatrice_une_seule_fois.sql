-- v2.9.2 (test) : l'offre fondatrice ne sert qu'une fois, même si deux demandes remisées arrivent en même temps
-- (relecture de la PR 38). owner_activate refuse une demande remisée si la remise a déjà servi ; le reste est inchangé.
create or replace function public.owner_activate(p_request bigint, p_until date default null) returns void
language plpgsql security definer set search_path = public as $$
declare r subscription_requests; a associations; st date; en date;
begin
  if not public.owner_mfa_ok() then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  select * into r from subscription_requests where id = p_request for update;
  if r.id is null or r.status not in ('pending','verifying','confirmed') then raise exception 'Demande introuvable ou déjà traitée.'; end if;
  if r.expected_amount is not null and r.amount < r.expected_amount then
    raise exception 'Montant insuffisant : % reçu, % attendu.', fmt_money(r.amount, 'XOF'), fmt_money(r.expected_amount, 'XOF');
  end if;
  select * into a from associations where id = r.association_id for update;
  if coalesce(r.discounted, false) and coalesce(a.founder_used, false) then
    raise exception 'L’offre fondatrice de cette association a déjà servi : refusez cette demande.';
  end if;
  -- Début : le plus tardif entre la fin de l'abonnement actuel, la fin de l'essai et aujourd'hui
  -- (renouveler avant la fin ne fait rien perdre ; payer après la fin repart d'aujourd'hui).
  st := greatest(a.paid_until, a.trial_ends, current_date);
  en := (st + make_interval(months => r.months))::date;
  perform set_config('vl.system', 'on', true);
  update associations set plan = r.plan, paid_until = en, founder_used = founder_used or r.discounted where id = r.association_id;
  update subscription_requests set status = 'activated', decided_at = now(), period_start = st, period_end = en where id = r.id;
  insert into activity_log(association_id, actor_id, actor_label, message)
  values (r.association_id, null, 'VillageLink', format('a activé l’abonnement (formule %s) jusqu’au %s. Merci !',
    plan_label(r.plan), to_char(en, 'DD/MM/YYYY')));
  perform set_config('vl.system', '', true);
end $$;
