-- v2.11.0 : finances par section (antenne), dalasi (GMD) et kwanza (AOA). Demande de l'AMDS (six antennes, plusieurs monnaies).
--   * chaque recette et chaque dépense peut porter une section ; vide = bureau central ;
--   * une cotisation prend toujours la section du membre au moment du paiement (jamais celle envoyée par le téléphone),
--     donc un membre qui change de section ne déplace pas ses anciens paiements ;
--   * la caisse reste unique (tx_balance_check inchangé) : le solde d'une section est une répartition, il peut être négatif ;
--   * une section qui a des opérations ne se supprime plus : les opérations sont définitives (tx_no_update).
-- Les opérations d'avant cette version restent sans section (affichées au bureau central) : aucun UPDATE sur transactions.
-- Retour arrière : drop view v_section_totals ; drop trigger transactions_section_check / expense_requests_section_check ;
-- drop function tx_section_check(), expense_section_check() ; remettre reverse_transaction, approve_expense (v1.x collectes) et
-- sections_release (v1.10) ; drop column section_id. Les monnaies GMD / AOA ne se retirent que si personne ne les utilise.

-- 1. Monnaies
alter table public.associations drop constraint if exists associations_currency_check;
alter table public.associations add constraint associations_currency_check
  check (currency in ('XOF','GNF','EUR','USD','XAF','CAD','GBP','GMD','AOA'));

alter table public.transactions drop constraint if exists transactions_fx;
alter table public.transactions add constraint transactions_fx check (
  (orig_currency = '' and orig_amount is null and fx_rate is null) or
  (orig_currency in ('XOF','GNF','EUR','USD','XAF','CAD','GBP','GMD','AOA') and orig_amount <> 0 and abs(orig_amount) <= 1000000000000
   and fx_rate > 0 and fx_rate <= 1000000));

alter table public.expense_requests drop constraint if exists expense_requests_fx;
alter table public.expense_requests add constraint expense_requests_fx check (
  (orig_currency = '' and orig_amount is null and fx_rate is null) or
  (orig_currency in ('XOF','GNF','EUR','USD','XAF','CAD','GBP','GMD','AOA') and orig_amount > 0 and orig_amount <= 1000000000000
   and fx_rate > 0 and fx_rate <= 1000000));

-- 2. Section d'une opération et d'une dépense proposée
alter table public.transactions add column if not exists section_id uuid references public.sections(id);
alter table public.expense_requests add column if not exists section_id uuid references public.sections(id) on delete set null;
create index if not exists tx_section_idx on public.transactions (section_id) where section_id is not null;
create index if not exists expense_requests_section_id_idx on public.expense_requests (section_id) where section_id is not null;

create or replace function public.tx_section_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Contre-écriture : reverse_transaction recopie la section de l'opération annulée.
  if coalesce(current_setting('vl.reversing', true), '') = 'on' then return new; end if;
  -- Cotisation : la section du membre, toujours. Autre recette d'un membre (collecte, don) : la sienne par défaut.
  if new.member_id is not null and (new.category = 'Cotisations' or new.section_id is null) then
    select m.section_id into new.section_id from members m where m.id = new.member_id and m.association_id = new.association_id;
  end if;
  if new.section_id is not null and not exists
     (select 1 from sections s where s.id = new.section_id and s.association_id = new.association_id) then
    raise exception 'Section inconnue dans cette association.';
  end if;
  return new;
end $$;
revoke execute on function public.tx_section_check() from public, anon, authenticated;
drop trigger if exists transactions_section_check on public.transactions;
create trigger transactions_section_check before insert on public.transactions
  for each row execute function public.tx_section_check();

create or replace function public.expense_section_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.section_id is not null and not exists
     (select 1 from sections s where s.id = new.section_id and s.association_id = new.association_id) then
    raise exception 'Section inconnue dans cette association.';
  end if;
  return new;
end $$;
revoke execute on function public.expense_section_check() from public, anon, authenticated;
drop trigger if exists expense_requests_section_check on public.expense_requests;
create trigger expense_requests_section_check before insert on public.expense_requests
  for each row execute function public.expense_section_check();

-- 3. Une section qui a des opérations garde son nom dans les comptes : elle ne se supprime plus.
create or replace function public.sections_release() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from transactions where section_id = old.id) then
    raise exception 'Cette section a des opérations dans la caisse : elle ne peut plus être supprimée. Vous pouvez la renommer ou changer ses membres de section.';
  end if;
  perform set_config('vl.system', 'on', true);
  update members set section_id = null where section_id = old.id;
  perform set_config('vl.system', 'off', true);
  return old;
end $$;

-- 4. Annulation et approbation : la section suit l'argent.
create or replace function public.reverse_transaction(p_id bigint, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare t transactions; new_id bigint;
begin
  select * into t from transactions where id = p_id;
  if t.id is null then raise exception 'Opération introuvable.'; end if;
  if not has_role(t.association_id, array['tresorier']) then
    raise exception 'Seul le trésorier peut annuler une opération.';
  end if;
  if t.reversal_of is not null then raise exception 'Une contre-écriture ne s''annule pas.'; end if;
  if exists (select 1 from transactions where reversal_of = p_id) then
    raise exception 'Cette opération est déjà annulée.';
  end if;
  if length(trim(coalesce(p_reason,''))) < 4 then raise exception 'Indiquez le motif de l''annulation.'; end if;
  perform set_config('vl.reversing', 'on', true);
  insert into transactions(association_id, kind, category, amount, occurred_on, description,
                           member_id, period, project_id, payment_method, comment, reversal_of,
                           orig_amount, orig_currency, fx_rate, collection_id, section_id)
  values (t.association_id, t.kind, t.category, -t.amount, current_date,
          'Contre-écriture de TX-' || lpad(t.id::text, 5, '0'),
          t.member_id, t.period, t.project_id, '', trim(p_reason), t.id,
          -t.orig_amount, t.orig_currency, t.fx_rate, t.collection_id, t.section_id)
  returning id into new_id;
  perform set_config('vl.reversing', 'off', true);
  return new_id;
end $$;

create or replace function public.approve_expense(p_id bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare r expense_requests; tid bigint; bal bigint; cur text;
begin
  select * into r from expense_requests where id = p_id for update;
  if r.id is null or not has_role(r.association_id, array['president','vice_president']) then
    raise exception 'Réservé au président et au vice-président.';
  end if;
  if r.status <> 'En attente' then raise exception 'Cette dépense a déjà été traitée.'; end if;
  if r.requested_by = auth.uid() then raise exception 'La personne qui propose une dépense ne peut pas l''approuver.'; end if;
  select coalesce(sum(amount) filter (where kind = 'in'), 0) - coalesce(sum(amount) filter (where kind = 'out'), 0)
    into bal from transactions where association_id = r.association_id;
  select currency into cur from associations where id = r.association_id;
  if r.amount > bal then
    raise exception 'Solde insuffisant : la caisse contient %.', fmt_money(bal, cur);
  end if;
  perform set_config('vl.approving', 'on', true);
  insert into transactions(association_id, kind, category, amount, occurred_on, description, project_id,
                           comment, proof_path, created_by, approved_label, requested_label,
                           orig_amount, orig_currency, fx_rate, collection_id, section_id)
  values (r.association_id, 'out', r.category, r.amount, r.occurred_on, r.description, r.project_id,
          r.comment, r.proof_path, r.requested_by, actor_label(r.association_id), r.requested_label,
          r.orig_amount, r.orig_currency, r.fx_rate, r.collection_id, r.section_id)
  returning id into tid;
  perform set_config('vl.approving', 'off', true);
  update expense_requests set status = 'Approuvée', decided_by = auth.uid(), decided_label = actor_label(r.association_id),
    decided_at = now(), tx_id = tid where id = r.id;
  perform write_log(r.association_id, format('a approuvé la dépense de %s : %s (proposée par %s).',
    fmt_money(r.amount, cur), r.description, r.requested_label));
  return tid;
end $$;

-- 5. Totaux par section, par année et par monnaie d'origine ('' = monnaie de la caisse). Section vide = bureau central.
create or replace view public.v_section_totals with (security_invoker = true) as
  select association_id, section_id, extract(year from occurred_on)::int as year, orig_currency,
         coalesce(sum(amount) filter (where kind = 'in'), 0)       as total_in,
         coalesce(sum(amount) filter (where kind = 'out'), 0)      as total_out,
         coalesce(sum(orig_amount) filter (where kind = 'in'), 0)  as orig_in,
         coalesce(sum(orig_amount) filter (where kind = 'out'), 0) as orig_out
  from transactions group by association_id, section_id, extract(year from occurred_on)::int, orig_currency;
revoke all on public.v_section_totals from anon, authenticated;
grant select on public.v_section_totals to authenticated;
