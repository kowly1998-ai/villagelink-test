-- =====================================================================
-- VillageLink — schéma de base de données (Supabase / PostgreSQL 15+)
-- Photo complète de la base en ligne, vérifiée le 12/11/2026 (version 2.2.4) :
--  27 tables, 5 vues, code des 90 fonctions identique à la base (seuls des commentaires diffèrent).
--  À compléter à chaque nouvelle migration.
-- À coller une seule fois dans Supabase > SQL Editor > New query > Run.
--
-- Principes :
--  * chaque ligne appartient à une association ; un utilisateur ne voit
--    que les associations dont il est membre (Row Level Security) ;
--  * le registre financier ne se modifie jamais : on ajoute, on n'efface
--    pas ; une erreur se corrige par une contre-écriture ;
--  * chaque action importante écrit une ligne dans le journal d'activité.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

create table if not exists public.associations (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (length(trim(name)) between 3 and 140),
  origin_country    text not null default '',
  region            text not null default '',
  prefecture        text not null default '',
  village           text not null default '',
  residence_country text not null default '',
  residence_city    text not null default '',
  description       text not null default '',
  founded_on        date,
  currency          text not null default 'XOF' check (currency in ('XOF','GNF','EUR','USD','XAF','CAD','GBP')),
  fee_amount        bigint not null default 0 check (fee_amount >= 0),
  fee_due_day       int not null default 5 check (fee_due_day between 1 and 28),
  dues_start        date not null default date_trunc('month', now())::date,
  invite_code       text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
  plan              text not null default 'decouverte' check (plan in ('decouverte','association','federation')),
  created_by        uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now()
);

create table if not exists public.members (
  id              uuid primary key default gen_random_uuid(),
  association_id  uuid not null references public.associations(id) on delete cascade,
  user_id         uuid references auth.users(id) on delete set null,
  full_name       text not null check (length(trim(full_name)) between 2 and 120),
  phone           text not null default '',
  email           text not null default '',
  city            text not null default '',
  country         text not null default '',
  role            text not null default 'membre'
                  check (role in ('president','vice_president','secretaire','tresorier','projets','membre')),
  joined_on       date not null default current_date,
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);
create unique index if not exists members_assoc_user_uniq
  on public.members(association_id, user_id) where user_id is not null;
create index if not exists members_assoc_idx on public.members(association_id);

create table if not exists public.projects (
  id              uuid primary key default gen_random_uuid(),
  association_id  uuid not null references public.associations(id) on delete cascade,
  name            text not null check (length(trim(name)) between 3 and 140),
  type            text not null default 'Autre',
  description     text not null default '',
  goal            bigint not null check (goal > 0),
  lead_member_id  uuid references public.members(id) on delete set null,
  status          text not null default 'En préparation'
                  check (status in ('En préparation','En cours','Suspendu','Terminé')),
  start_on        date not null default current_date,
  end_on          date,
  created_by      uuid references auth.users(id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now()
);
create index if not exists projects_assoc_idx on public.projects(association_id);

create table if not exists public.transactions (
  id              bigint generated always as identity primary key,
  association_id  uuid not null references public.associations(id) on delete cascade,
  kind            text not null check (kind in ('in','out')),
  category        text not null check (category in (
                    'Cotisations','Dons','Contributions exceptionnelles',
                    'Projet','Transport','Réunion','Communication','Administration','Autres')),
  amount          bigint not null check (amount <> 0),
  occurred_on     date not null default current_date,
  description     text not null check (length(trim(description)) between 2 and 300),
  member_id       uuid references public.members(id) on delete restrict,
  period          text check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  project_id      uuid references public.projects(id) on delete restrict,
  payment_method  text not null default '',
  comment         text not null default '',
  proof_path      text not null default '',
  reversal_of     bigint unique references public.transactions(id) on delete restrict,
  created_by      uuid references auth.users(id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  constraint cotisation_has_member check (category <> 'Cotisations' or (member_id is not null and period is not null))
);
create index if not exists tx_assoc_idx on public.transactions(association_id, occurred_on desc, id desc);
create index if not exists tx_member_idx on public.transactions(member_id, period);
create index if not exists tx_project_idx on public.transactions(project_id);

create table if not exists public.project_updates (
  id              uuid primary key default gen_random_uuid(),
  association_id  uuid not null references public.associations(id) on delete cascade,
  project_id      uuid not null references public.projects(id) on delete cascade,
  body            text not null check (length(trim(body)) between 2 and 2000),
  created_by      uuid references auth.users(id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now()
);

create table if not exists public.announcements (
  id              uuid primary key default gen_random_uuid(),
  association_id  uuid not null references public.associations(id) on delete cascade,
  kind            text not null default 'Annonce'
                  check (kind in ('Annonce','Information','Convocation','Nouvelles du village','Urgence')),
  title           text not null check (length(trim(title)) between 2 and 160),
  body            text not null check (length(trim(body)) between 2 and 4000),
  created_by      uuid references auth.users(id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now()
);

create table if not exists public.activity_log (
  id              bigint generated always as identity primary key,
  association_id  uuid not null references public.associations(id) on delete cascade,
  actor_id        uuid,
  actor_label     text not null default '',
  message         text not null,
  created_at      timestamptz not null default now()
);
create index if not exists log_assoc_idx on public.activity_log(association_id, id desc);

-- ---------------------------------------------------------------------
-- Durcissement (version 1.1). Rejouable sur une base déjà créée.
-- ---------------------------------------------------------------------

-- Une adhésion par code reste « en attente » jusqu'à validation par le bureau.
alter table public.members add column if not exists pending boolean not null default false;
alter table public.members add column if not exists created_by_join boolean not null default false;

-- Tailles maximales (évite qu'on remplisse la base de textes géants).
alter table public.associations drop constraint if exists associations_len;
alter table public.associations add constraint associations_len check (
  length(origin_country) <= 80 and length(region) <= 80 and length(prefecture) <= 80 and length(village) <= 120
  and length(residence_country) <= 80 and length(residence_city) <= 80 and length(description) <= 2000
  and fee_amount <= 1000000000) not valid;
alter table public.members drop constraint if exists members_len;
alter table public.members add constraint members_len check (
  length(phone) <= 40 and length(email) <= 160 and length(city) <= 80 and length(country) <= 80) not valid;
alter table public.projects drop constraint if exists projects_len;
alter table public.projects add constraint projects_len check (
  length(type) <= 60 and length(description) <= 4000 and goal <= 1000000000000) not valid;
alter table public.transactions drop constraint if exists transactions_len;
alter table public.transactions add constraint transactions_len check (
  length(payment_method) <= 40 and length(comment) <= 500 and length(proof_path) <= 300
  and abs(amount) <= 1000000000000) not valid;

-- Une recette n'a que des catégories de recette, une dépense que des catégories de dépense.
-- (Sinon une « dépense » classée Cotisations compterait comme une cotisation payée.)
alter table public.transactions drop constraint if exists transactions_kind_category;
alter table public.transactions add constraint transactions_kind_category check (
  (kind = 'in'  and category in ('Cotisations','Dons','Contributions exceptionnelles','Autres')) or
  (kind = 'out' and category in ('Projet','Transport','Réunion','Communication','Administration','Autres'))) not valid;

-- ---------------------------------------------------------------------
-- Fonctions d'aide (SECURITY DEFINER : elles lisent members sans RLS)
-- ---------------------------------------------------------------------

create or replace function public.is_member(assoc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members m
                 where m.association_id = assoc and m.user_id = auth.uid() and m.active and not m.pending);
$$;

create or replace function public.has_role(assoc uuid, roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members m
                 where m.association_id = assoc and m.user_id = auth.uid()
                   and m.active and not m.pending and m.role = any(roles));
$$;

create or replace function public.actor_label(assoc uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select m.full_name || ' (' || case m.role
        when 'president' then 'président'
        when 'vice_president' then 'vice-président'
        when 'secretaire' then 'secrétaire général'
        when 'tresorier' then 'trésorier'
        when 'projets' then 'responsable des projets'
        else 'membre' end || ')'
     from members m where m.association_id = assoc and m.user_id = auth.uid() limit 1),
    'Système');
$$;

create or replace function public.fmt_money(amount bigint, cur text) returns text
language sql immutable as $$
  select replace(to_char(abs(amount), 'FM999,999,999,999,990'), ',', ' ') || ' ' ||
         case cur when 'XOF' then 'FCFA' when 'XAF' then 'FCFA' when 'GNF' then 'GNF' else cur end;
$$;

create or replace function public.write_log(assoc uuid, msg text) returns void
language sql security definer set search_path = public as $$
  insert into activity_log(association_id, actor_id, actor_label, message)
  values (assoc, auth.uid(), actor_label(assoc), msg);
$$;
revoke execute on function public.write_log(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Règles d'intégrité (triggers)
-- ---------------------------------------------------------------------

-- Registre et journal : jamais de modification ni de suppression.
create or replace function public.forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception 'Cette ligne est définitive. Corrigez par une contre-écriture.' using errcode = '42501';
end $$;

drop trigger if exists tx_no_update on public.transactions;
create trigger tx_no_update before update or delete on public.transactions
  for each row execute function public.forbid_change();
drop trigger if exists log_no_update on public.activity_log;
create trigger log_no_update before update or delete on public.activity_log
  for each row execute function public.forbid_change();

-- Une opération ne peut viser qu'un membre ou un projet de la même association,
-- et une contre-écriture ne passe que par reverse_transaction().
create or replace function public.tx_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.member_id is not null and not exists
     (select 1 from members where id = new.member_id and association_id = new.association_id) then
    raise exception 'Membre inconnu dans cette association.';
  end if;
  if new.project_id is not null and not exists
     (select 1 from projects where id = new.project_id and association_id = new.association_id) then
    raise exception 'Projet inconnu dans cette association.';
  end if;
  if new.proof_path <> '' and (new.proof_path not like new.association_id::text || '/%' or new.proof_path like '%..%') then
    raise exception 'Justificatif invalide.';
  end if;
  if new.reversal_of is null and new.amount <= 0 then
    raise exception 'Le montant doit être supérieur à 0.';
  end if;
  if new.reversal_of is not null and coalesce(current_setting('vl.reversing', true), '') <> 'on' then
    raise exception 'Une contre-écriture passe par la fonction prévue.';
  end if;
  new.created_by := auth.uid();
  new.created_at := now();
  return new;
end $$;
drop trigger if exists tx_check on public.transactions;
create trigger tx_check before insert on public.transactions
  for each row execute function public.tx_check();

create or replace function public.tx_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur text; who text;
begin
  select currency into cur from associations where id = new.association_id;
  if new.reversal_of is not null then
    perform write_log(new.association_id, format('a annulé l''opération TX-%s (%s) par contre-écriture. Motif : %s',
      lpad(new.reversal_of::text, 5, '0'), fmt_money(new.amount, cur), new.comment));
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
drop trigger if exists tx_log on public.transactions;
create trigger tx_log after insert on public.transactions
  for each row execute function public.tx_log();

-- Membres : seul le président attribue les rôles ; on garde toujours un président ;
-- l'association et le compte lié ne changent pas par une simple modification.
create or replace function public.members_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('vl.system', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.role <> 'membre' and not has_role(new.association_id, array['president']) then
      raise exception 'Seul le président attribue un rôle du bureau.';
    end if;
    new.user_id := null;           -- un compte se relie par le code d'invitation, pas à la main
    new.pending := false;
    new.created_by_join := false;
    return new;
  end if;
  if new.association_id <> old.association_id then
    raise exception 'Un membre ne change pas d''association.';
  end if;
  if new.user_id is distinct from old.user_id or new.pending <> old.pending
     or new.created_by_join <> old.created_by_join then
    raise exception 'Le compte lié et l''adhésion se gèrent avec les fonctions prévues.';
  end if;
  -- Seul le président touche à la fiche d'un membre du bureau ou donne un rôle.
  if (old.role <> 'membre' or new.role <> 'membre') and not has_role(new.association_id, array['president']) then
    raise exception 'Seul le président modifie la fiche d''un membre du bureau.';
  end if;
  if new.role <> old.role and old.role = 'president' and not exists (
     select 1 from members where association_id = old.association_id
       and role = 'president' and active and not pending and id <> old.id) then
    raise exception 'L''association doit garder un président. Nommez-en un autre d''abord.';
  end if;
  if old.role = 'president' and old.active and not new.active and not exists (
     select 1 from members where association_id = old.association_id
       and role = 'president' and active and not pending and id <> old.id) then
    raise exception 'L''association doit garder un président actif.';
  end if;
  return new;
end $$;
drop trigger if exists members_guard on public.members;
create trigger members_guard before insert or update on public.members
  for each row execute function public.members_guard();

create or replace function public.members_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('vl.system', true), '') = 'on' then return null; end if;
  if tg_op = 'INSERT' then
    perform write_log(new.association_id, format('a ajouté %s comme membre.', new.full_name));
  elsif new.role <> old.role then
    perform write_log(new.association_id, format('a changé le rôle de %s.', new.full_name));
  elsif new.active <> old.active then
    perform write_log(new.association_id, case when new.active
      then format('a réintégré %s dans l''association.', new.full_name)
      else format('a retiré %s de l''association.', new.full_name) end);
  end if;
  return null;
end $$;
drop trigger if exists members_log on public.members;
create trigger members_log after insert or update on public.members
  for each row execute function public.members_log();

create or replace function public.content_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur text; pname text;
begin
  if tg_table_name = 'projects' then
    select currency into cur from associations where id = new.association_id;
    if tg_op = 'INSERT' then
      perform write_log(new.association_id, format('a créé le projet « %s » (objectif %s).', new.name, fmt_money(new.goal, cur)));
    elsif new.status <> old.status then
      perform write_log(new.association_id, format('a changé le statut de « %s » : %s → %s.', new.name, old.status, new.status));
    end if;
  elsif tg_table_name = 'project_updates' then
    select name into pname from projects where id = new.project_id;
    perform write_log(new.association_id, format('a publié une mise à jour sur « %s ».', pname));
  elsif tg_table_name = 'announcements' then
    perform write_log(new.association_id, format('a publié l''annonce « %s ».', new.title));
  end if;
  return null;
end $$;
drop trigger if exists projects_log on public.projects;
create trigger projects_log after insert or update on public.projects
  for each row execute function public.content_log();
drop trigger if exists updates_log on public.project_updates;
create trigger updates_log after insert on public.project_updates
  for each row execute function public.content_log();
drop trigger if exists ann_log on public.announcements;
create trigger ann_log after insert on public.announcements
  for each row execute function public.content_log();

create or replace function public.project_update_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from projects where id = new.project_id and association_id = new.association_id) then
    raise exception 'Projet inconnu dans cette association.';
  end if;
  new.created_by := auth.uid();
  return new;
end $$;
drop trigger if exists project_update_check on public.project_updates;
create trigger project_update_check before insert on public.project_updates
  for each row execute function public.project_update_check();

create or replace function public.projects_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.association_id <> old.association_id then
    raise exception 'Un projet ne change pas d''association.';
  end if;
  if new.lead_member_id is not null and not exists
     (select 1 from members where id = new.lead_member_id and association_id = new.association_id) then
    raise exception 'Responsable inconnu dans cette association.';
  end if;
  return new;
end $$;
drop trigger if exists projects_guard on public.projects;
create trigger projects_guard before insert or update on public.projects
  for each row execute function public.projects_guard();

create or replace function public.associations_guard() returns trigger
language plpgsql as $$
begin
  if new.invite_code <> old.invite_code and coalesce(current_setting('vl.system', true), '') <> 'on' then
    raise exception 'Le code d''invitation se change avec la fonction prévue.';
  end if;
  if new.plan <> old.plan and coalesce(current_setting('vl.system', true), '') <> 'on' then
    raise exception 'L''offre se change par VillageLink.';
  end if;
  return new;
end $$;
drop trigger if exists associations_guard on public.associations;
create trigger associations_guard before update on public.associations
  for each row execute function public.associations_guard();

-- ---------------------------------------------------------------------
-- Fonctions appelées par l'application
-- ---------------------------------------------------------------------

-- Créer une association : le créateur en devient président.
create or replace function public.create_association(
  p_name text, p_full_name text, p_phone text,
  p_origin_country text, p_region text, p_prefecture text, p_village text,
  p_residence_country text, p_residence_city text,
  p_currency text, p_fee_amount bigint, p_fee_due_day int
) returns uuid
language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  if auth.uid() is null then raise exception 'Connexion requise.'; end if;
  if (select count(*) from associations where created_by = auth.uid()) >= 10 then
    raise exception 'Limite de 10 associations créées par compte.';
  end if;
  insert into associations(name, origin_country, region, prefecture, village,
                           residence_country, residence_city, currency, fee_amount, fee_due_day, created_by)
  values (trim(p_name), trim(p_origin_country), trim(p_region), trim(p_prefecture), trim(p_village),
          trim(p_residence_country), trim(p_residence_city), p_currency, greatest(p_fee_amount, 0),
          least(greatest(p_fee_due_day, 1), 28), auth.uid())
  returning id into a;
  perform set_config('vl.system', 'on', true);
  insert into members(association_id, user_id, full_name, phone, city, country, role)
  values (a, auth.uid(), trim(p_full_name), trim(p_phone), trim(p_residence_city), trim(p_residence_country), 'president');
  perform set_config('vl.system', 'off', true);
  perform write_log(a, format('a créé l''association « %s ».', trim(p_name)));
  return a;
end $$;

-- Rejoindre une association avec son code. La demande reste en attente jusqu'à ce
-- qu'un membre du bureau la valide. Si le trésorier avait déjà inscrit la personne
-- (simple membre, même numéro), la fiche existante lui est proposée ; une fiche du
-- bureau n'est jamais reliée automatiquement.
create or replace function public.join_association(p_code text, p_full_name text, p_phone text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare a uuid; m uuid; digits text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g');
begin
  if auth.uid() is null then raise exception 'Connexion requise.'; end if;
  if length(trim(coalesce(p_full_name,''))) < 2 then raise exception 'Saisissez votre nom complet.'; end if;
  select id into a from associations where invite_code = upper(trim(p_code));
  if a is null then raise exception 'Code d''invitation inconnu. Vérifiez-le auprès du bureau.'; end if;
  if exists (select 1 from members where association_id = a and user_id = auth.uid()) then
    return a;
  end if;
  perform set_config('vl.system', 'on', true);
  if length(digits) >= 8 then
    select id into m from members
     where association_id = a and user_id is null and role = 'membre' and active
       and right(regexp_replace(phone, '\D', '', 'g'), 9) = right(digits, 9)
     limit 1;
  end if;
  if m is not null then
    update members set user_id = auth.uid(), pending = true where id = m;
  else
    insert into members(association_id, user_id, full_name, phone, role, pending, created_by_join)
    values (a, auth.uid(), left(trim(p_full_name), 120), left(trim(p_phone), 40), 'membre', true, true);
  end if;
  perform set_config('vl.system', 'off', true);
  perform write_log(a, format('a demandé à rejoindre l''association (%s).', left(trim(p_full_name), 120)));
  return a;
end $$;

-- Valider ou refuser une demande d'adhésion (président, secrétaire, trésorier).
create or replace function public.review_join(p_member uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare m members;
begin
  select * into m from members where id = p_member;
  if m.id is null or not has_role(m.association_id, array['president','vice_president','secretaire','tresorier']) then
    raise exception 'Réservé au bureau.';
  end if;
  if not m.pending then raise exception 'Cette demande a déjà été traitée.'; end if;
  perform set_config('vl.system', 'on', true);
  if p_accept then
    update members set pending = false where id = m.id;
  elsif m.created_by_join then
    update members set pending = false, active = false, user_id = null where id = m.id;
  else
    update members set pending = false, user_id = null where id = m.id;
  end if;
  perform set_config('vl.system', 'off', true);
  perform write_log(m.association_id, format('a %s la demande d''adhésion de %s.',
    case when p_accept then 'validé' else 'refusé' end, m.full_name));
end $$;

-- Mes associations, y compris les demandes en attente.
create or replace function public.my_memberships()
returns table(association_id uuid, name text, village text, residence_city text, pending boolean, active boolean)
language sql stable security definer set search_path = public as $$
  select a.id, a.name, a.village, a.residence_city, m.pending, m.active
  from members m join associations a on a.id = m.association_id
  where m.user_id = auth.uid()
  order by a.created_at;
$$;

-- L'auteur d'une annonce ou d'un projet est toujours la personne connectée.
create or replace function public.force_creator() returns trigger
language plpgsql as $$
begin
  new.created_by := auth.uid();
  return new;
end $$;
drop trigger if exists ann_creator on public.announcements;
create trigger ann_creator before insert on public.announcements
  for each row execute function public.force_creator();
drop trigger if exists projects_creator on public.projects;
create trigger projects_creator before insert on public.projects
  for each row execute function public.force_creator();

-- Annuler une opération par contre-écriture (trésorier uniquement).
create or replace function public.reverse_transaction(p_id bigint, p_reason text)
returns bigint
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
                           member_id, period, project_id, payment_method, comment, reversal_of)
  values (t.association_id, t.kind, t.category, -t.amount, current_date,
          'Contre-écriture de TX-' || lpad(t.id::text, 5, '0'),
          t.member_id, t.period, t.project_id, '', trim(p_reason), t.id)
  returning id into new_id;
  perform set_config('vl.reversing', 'off', true);
  return new_id;
end $$;

-- Nouveau code d'invitation (président).
create or replace function public.regenerate_invite_code(p_assoc uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c text := upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
begin
  if not has_role(p_assoc, array['president']) then raise exception 'Réservé au président.'; end if;
  perform set_config('vl.system', 'on', true);
  update associations set invite_code = c where id = p_assoc;
  perform set_config('vl.system', 'off', true);
  return c;
end $$;

-- ---------------------------------------------------------------------
-- Vues de synthèse (respectent la RLS de l'utilisateur)
-- ---------------------------------------------------------------------

create or replace view public.v_balances with (security_invoker = true) as
  select association_id,
         coalesce(sum(amount) filter (where kind = 'in'), 0)  as total_in,
         coalesce(sum(amount) filter (where kind = 'out'), 0) as total_out
  from transactions group by association_id;

create or replace view public.v_member_paid with (security_invoker = true) as
  select association_id, member_id, period, sum(amount) as paid
  from transactions where category = 'Cotisations'
  group by association_id, member_id, period;

create or replace view public.v_project_totals with (security_invoker = true) as
  select project_id,
         coalesce(sum(amount) filter (where kind = 'in'), 0)  as collected,
         coalesce(sum(amount) filter (where kind = 'out'), 0) as spent
  from transactions where project_id is not null group by project_id;

create or replace view public.v_category_totals with (security_invoker = true) as
  select association_id, kind, category, sum(amount) as total
  from transactions group by association_id, kind, category;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------

alter table public.associations    enable row level security;
alter table public.members         enable row level security;
alter table public.projects        enable row level security;
alter table public.transactions    enable row level security;
alter table public.project_updates enable row level security;
alter table public.announcements   enable row level security;
alter table public.activity_log    enable row level security;

drop policy if exists assoc_select on public.associations;
create policy assoc_select on public.associations for select to authenticated
  using (is_member(id));
drop policy if exists assoc_update on public.associations;
create policy assoc_update on public.associations for update to authenticated
  using (has_role(id, array['president'])) with check (has_role(id, array['president']));

drop policy if exists members_select on public.members;
create policy members_select on public.members for select to authenticated
  using (is_member(association_id));
drop policy if exists members_insert on public.members;
create policy members_insert on public.members for insert to authenticated
  with check (has_role(association_id, array['president','vice_president','secretaire','tresorier']));
drop policy if exists members_update on public.members;
create policy members_update on public.members for update to authenticated
  using (has_role(association_id, array['president','vice_president','secretaire','tresorier']))
  with check (has_role(association_id, array['president','vice_president','secretaire','tresorier']));

drop policy if exists projects_select on public.projects;
create policy projects_select on public.projects for select to authenticated
  using (is_member(association_id));
drop policy if exists projects_insert on public.projects;
create policy projects_insert on public.projects for insert to authenticated
  with check (has_role(association_id, array['president','vice_president','projets']));
drop policy if exists projects_update on public.projects;
create policy projects_update on public.projects for update to authenticated
  using (has_role(association_id, array['president','vice_president','projets']))
  with check (has_role(association_id, array['president','vice_president','projets']));

drop policy if exists tx_select on public.transactions;
create policy tx_select on public.transactions for select to authenticated
  using (is_member(association_id));
drop policy if exists tx_insert on public.transactions;
create policy tx_insert on public.transactions for insert to authenticated
  with check (
    reversal_of is null and amount > 0 and (
      (kind = 'in'  and has_role(association_id, array['tresorier','president','vice_president'])) or
      (kind = 'out' and has_role(association_id, array['tresorier']))
    ));

drop policy if exists updates_select on public.project_updates;
create policy updates_select on public.project_updates for select to authenticated
  using (is_member(association_id));
drop policy if exists updates_insert on public.project_updates;
create policy updates_insert on public.project_updates for insert to authenticated
  with check (has_role(association_id, array['president','vice_president','projets']));

drop policy if exists ann_select on public.announcements;
create policy ann_select on public.announcements for select to authenticated
  using (is_member(association_id));
drop policy if exists ann_insert on public.announcements;
create policy ann_insert on public.announcements for insert to authenticated
  with check (has_role(association_id, array['president','vice_president','secretaire']));

drop policy if exists log_select on public.activity_log;
create policy log_select on public.activity_log for select to authenticated
  using (is_member(association_id));

-- Droits SQL : rien pour les visiteurs non connectés, le strict nécessaire pour les autres.
-- (Supabase accorde tout par défaut : on retire puis on redonne précisément.)
revoke all on all tables in schema public from anon, authenticated;
grant select on public.associations, public.members, public.projects, public.transactions,
                public.project_updates, public.announcements, public.activity_log,
                public.v_balances, public.v_member_paid, public.v_project_totals,
                public.v_category_totals to authenticated;
grant insert on public.members, public.projects, public.transactions,
                public.project_updates, public.announcements to authenticated;
grant update on public.associations, public.members, public.projects to authenticated;
revoke execute on function public.create_association(text,text,text,text,text,text,text,text,text,text,bigint,int) from public, anon;
revoke execute on function public.join_association(text,text,text) from public, anon;
revoke execute on function public.reverse_transaction(bigint,text) from public, anon;
revoke execute on function public.regenerate_invite_code(uuid) from public, anon;
revoke execute on function public.review_join(uuid,boolean) from public, anon;
revoke execute on function public.my_memberships() from public, anon;
grant execute on function public.review_join(uuid,boolean) to authenticated;
grant execute on function public.my_memberships() to authenticated;
grant execute on function public.create_association(text,text,text,text,text,text,text,text,text,text,bigint,int) to authenticated;
grant execute on function public.join_association(text,text,text) to authenticated;
grant execute on function public.reverse_transaction(bigint,text) to authenticated;
grant execute on function public.regenerate_invite_code(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Stockage des justificatifs (bucket privé « proofs »)
-- Chemin d'un fichier : <id de l'association>/<nom>.jpg
-- ---------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('proofs', 'proofs', false, 5242880,
            array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
    on conflict (id) do nothing;

    execute 'drop policy if exists proofs_read on storage.objects';
    execute $p$create policy proofs_read on storage.objects for select to authenticated
      using (bucket_id = 'proofs' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    execute 'drop policy if exists proofs_write on storage.objects';
    execute $p$create policy proofs_write on storage.objects for insert to authenticated
      with check (bucket_id = 'proofs'
        and public.has_role(((storage.foldername(name))[1])::uuid, array['tresorier','president','vice_president']))$p$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Discussion (version 1.2)
-- ---------------------------------------------------------------------
-- VillageLink 1.2 : espace Discussion (messages, idées, réclamations)
create table if not exists public.messages (
  id              bigint generated always as identity primary key,
  association_id  uuid not null references public.associations(id) on delete cascade,
  kind            text not null default 'Message' check (kind in ('Message','Idée','Réclamation')),
  body            text not null check (length(trim(body)) between 1 and 1000),
  author_id       uuid default auth.uid(),
  author_label    text not null default '',
  hidden          boolean not null default false,
  hidden_by       text not null default '',
  created_at      timestamptz not null default now()
);
create index if not exists messages_assoc_idx on public.messages(association_id, id desc);
create or replace function public.messages_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.author_id := auth.uid();
  new.author_label := actor_label(new.association_id);
  new.hidden := false;
  new.hidden_by := '';
  new.created_at := now();
  return new;
end $$;
drop trigger if exists messages_check on public.messages;
create trigger messages_check before insert on public.messages
  for each row execute function public.messages_check();
create or replace function public.hide_message(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m messages;
begin
  select * into m from messages where id = p_id;
  if m.id is null or not is_member(m.association_id) then raise exception 'Message introuvable.'; end if;
  if m.author_id is distinct from auth.uid() and not has_role(m.association_id, array['president','vice_president','secretaire']) then
    raise exception 'Seuls l''auteur, le président, le vice-président ou le secrétaire peuvent masquer un message.';
  end if;
  update messages set hidden = true, body = 'Message masqué', hidden_by = actor_label(m.association_id) where id = p_id;
  if m.author_id is distinct from auth.uid() then
    perform write_log(m.association_id, format('a masqué un message de %s dans la discussion.', m.author_label));
  end if;
end $$;
alter table public.messages enable row level security;
drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated using (is_member(association_id));
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated with check (is_member(association_id));
revoke all on public.messages from anon, authenticated;
grant select, insert on public.messages to authenticated;
revoke execute on function public.hide_message(bigint) from public, anon;
grant execute on function public.hide_message(bigint) to authenticated;

-- ---------------------------------------------------------------------
-- Réunions (version 1.4) : convocation, présence, compte rendu
-- Le président, le vice-président et le secrétaire gèrent les réunions ;
-- tous les membres validés les voient.
-- ---------------------------------------------------------------------
create table if not exists public.meetings (
  id              uuid primary key default gen_random_uuid(),
  association_id  uuid not null references public.associations(id) on delete cascade,
  title           text not null check (length(trim(title)) between 2 and 160),
  starts_at       timestamptz not null,
  place           text not null default '' check (length(place) <= 200),
  agenda          text not null default '' check (length(agenda) <= 4000),
  status          text not null default 'Prévue' check (status in ('Prévue','Tenue','Annulée')),
  minutes         text not null default '' check (length(minutes) <= 20000),
  created_by      uuid default auth.uid(),
  created_label   text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists meetings_assoc_idx on public.meetings(association_id, starts_at desc);

create table if not exists public.meeting_attendance (
  meeting_id      uuid not null references public.meetings(id) on delete cascade,
  member_id       uuid not null references public.members(id) on delete cascade,
  association_id  uuid not null references public.associations(id) on delete cascade,
  present         boolean not null,
  marked_by       text not null default '',
  marked_at       timestamptz not null default now(),
  primary key (meeting_id, member_id)
);
create index if not exists attendance_assoc_idx on public.meeting_attendance(association_id);

-- Auteur et dates toujours fixés par la base ; l'association d'une réunion ne change pas.
create or replace function public.meetings_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_label := actor_label(new.association_id);
    new.created_at := now();
  else
    new.association_id := old.association_id;
    new.created_by := old.created_by;
    new.created_label := old.created_label;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists meetings_guard on public.meetings;
create trigger meetings_guard before insert or update on public.meetings
  for each row execute function public.meetings_guard();

create or replace function public.meetings_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare d text := to_char(new.starts_at at time zone 'UTC', 'DD/MM/YYYY');
begin
  if tg_op = 'INSERT' then
    perform write_log(new.association_id, format('a convoqué la réunion « %s » du %s.', new.title, d));
    return new;
  end if;
  if new.status <> old.status then
    perform write_log(new.association_id, format('a marqué la réunion « %s » comme %s.', new.title,
      case new.status when 'Tenue' then 'tenue' when 'Annulée' then 'annulée' else 'prévue' end));
  end if;
  if new.minutes <> old.minutes and new.minutes <> '' then
    perform write_log(new.association_id, format('a %s le compte rendu de la réunion « %s ».',
      case when old.minutes = '' then 'publié' else 'modifié' end, new.title));
  end if;
  if new.starts_at <> old.starts_at or new.place <> old.place or new.title <> old.title or new.agenda <> old.agenda then
    perform write_log(new.association_id, format('a modifié la convocation de la réunion « %s » (nouvelle date : %s).', new.title, d));
  end if;
  return new;
end $$;
drop trigger if exists meetings_log on public.meetings;
create trigger meetings_log after insert or update on public.meetings
  for each row execute function public.meetings_log();

-- Présence : le membre et la réunion doivent être de la même association.
create or replace function public.attendance_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare assoc uuid;
begin
  select association_id into assoc from meetings where id = new.meeting_id;
  if assoc is null then raise exception 'Réunion introuvable.'; end if;
  if not exists (select 1 from members where id = new.member_id and association_id = assoc) then
    raise exception 'Membre inconnu dans cette association.';
  end if;
  new.association_id := assoc;
  new.marked_by := actor_label(assoc);
  new.marked_at := now();
  return new;
end $$;
drop trigger if exists attendance_check on public.meeting_attendance;
create trigger attendance_check before insert or update on public.meeting_attendance
  for each row execute function public.attendance_check();

alter table public.meetings enable row level security;
alter table public.meeting_attendance enable row level security;

drop policy if exists meetings_select on public.meetings;
create policy meetings_select on public.meetings for select to authenticated
  using (is_member(association_id));
drop policy if exists meetings_insert on public.meetings;
create policy meetings_insert on public.meetings for insert to authenticated
  with check (has_role(association_id, array['president','vice_president','secretaire']));
drop policy if exists meetings_update on public.meetings;
create policy meetings_update on public.meetings for update to authenticated
  using (has_role(association_id, array['president','vice_president','secretaire']))
  with check (has_role(association_id, array['president','vice_president','secretaire']));

drop policy if exists attendance_select on public.meeting_attendance;
create policy attendance_select on public.meeting_attendance for select to authenticated
  using (is_member(association_id));
drop policy if exists attendance_insert on public.meeting_attendance;
create policy attendance_insert on public.meeting_attendance for insert to authenticated
  with check (has_role((select m.association_id from public.meetings m where m.id = meeting_id), array['president','vice_president','secretaire']));
drop policy if exists attendance_update on public.meeting_attendance;
create policy attendance_update on public.meeting_attendance for update to authenticated
  using (has_role(association_id, array['president','vice_president','secretaire']))
  with check (has_role((select m.association_id from public.meetings m where m.id = meeting_id), array['president','vice_president','secretaire']));
drop policy if exists attendance_delete on public.meeting_attendance;
create policy attendance_delete on public.meeting_attendance for delete to authenticated
  using (has_role(association_id, array['president','vice_president','secretaire']));

revoke all on public.meetings, public.meeting_attendance from anon, authenticated;
grant select, insert, update on public.meetings to authenticated;
grant select, insert, update, delete on public.meeting_attendance to authenticated;
revoke execute on function public.meetings_guard() from public, anon, authenticated;
revoke execute on function public.meetings_log() from public, anon, authenticated;
revoke execute on function public.attendance_check() from public, anon, authenticated;

-- VillageLink 1.4.2 : sécurité
-- 1. Chemin de recherche figé sur les 4 fonctions qui ne l'avaient pas.
alter function public.fmt_money(bigint, text) set search_path = public;
alter function public.forbid_change() set search_path = public;
alter function public.force_creator() set search_path = public;
alter function public.associations_guard() set search_path = public;

-- 2. Les fonctions de trigger et les outils internes ne s'appellent pas depuis l'API.
--    (Un trigger s'exécute même sans ce droit : il est vérifié à la création du trigger.)
revoke execute on function public.associations_guard() from public, anon, authenticated;
revoke execute on function public.content_log() from public, anon, authenticated;
revoke execute on function public.forbid_change() from public, anon, authenticated;
revoke execute on function public.force_creator() from public, anon, authenticated;
revoke execute on function public.members_guard() from public, anon, authenticated;
revoke execute on function public.members_log() from public, anon, authenticated;
revoke execute on function public.messages_check() from public, anon, authenticated;
revoke execute on function public.project_update_check() from public, anon, authenticated;
revoke execute on function public.projects_guard() from public, anon, authenticated;
revoke execute on function public.tx_check() from public, anon, authenticated;
revoke execute on function public.tx_log() from public, anon, authenticated;
revoke execute on function public.actor_label(uuid) from public, anon, authenticated;
revoke execute on function public.fmt_money(bigint, text) from public, anon, authenticated;

-- 3. is_member et has_role servent dans les règles d'accès : réservées aux comptes connectés.
revoke execute on function public.is_member(uuid) from public, anon;
revoke execute on function public.has_role(uuid, text[]) from public, anon;
grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.has_role(uuid, text[]) to authenticated;

-- ---------------------------------------------------------------------
-- Votes (version 1.5)
-- Le président, le vice-président et le secrétaire lancent et closent un vote.
-- Chaque membre validé qui a un compte vote une fois (il peut changer d'avis tant que
-- le vote est ouvert). Un vote secret ne montre à personne qui a voté quoi.
-- Tout passe par des fonctions : aucune écriture directe dans les tables.
-- ---------------------------------------------------------------------
create table if not exists public.polls (
  id              uuid primary key default gen_random_uuid(),
  association_id  uuid not null references public.associations(id) on delete cascade,
  question        text not null check (length(trim(question)) between 3 and 300),
  description     text not null default '' check (length(description) <= 2000),
  anonymous       boolean not null default true,
  status          text not null default 'Ouvert' check (status in ('Ouvert','Clos')),
  closes_at       timestamptz,
  created_by      uuid,
  created_label   text not null default '',
  created_at      timestamptz not null default now(),
  closed_at       timestamptz
);
create index if not exists polls_assoc_idx on public.polls(association_id, created_at desc);

create table if not exists public.poll_options (
  id              uuid primary key default gen_random_uuid(),
  poll_id         uuid not null references public.polls(id) on delete cascade,
  association_id  uuid not null references public.associations(id) on delete cascade,
  label           text not null check (length(trim(label)) between 1 and 120),
  position        int not null default 0
);
create index if not exists poll_options_poll_idx on public.poll_options(poll_id, position);

create table if not exists public.poll_votes (
  poll_id         uuid not null references public.polls(id) on delete cascade,
  member_id       uuid not null references public.members(id) on delete cascade,
  option_id       uuid not null references public.poll_options(id) on delete cascade,
  association_id  uuid not null references public.associations(id) on delete cascade,
  voted_at        timestamptz not null default now(),
  primary key (poll_id, member_id)
);
create index if not exists poll_votes_assoc_idx on public.poll_votes(association_id);

alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;

create policy polls_select on public.polls for select to authenticated
  using (is_member(association_id));
create policy poll_options_select on public.poll_options for select to authenticated
  using (is_member(association_id));
-- Bulletins : on voit le sien ; ceux des autres seulement si le vote n'est pas secret.
create policy poll_votes_select on public.poll_votes for select to authenticated
  using (is_member(association_id) and (
    member_id in (select m.id from public.members m where m.user_id = auth.uid())
    or exists (select 1 from public.polls p where p.id = poll_id and not p.anonymous)));

revoke all on public.polls, public.poll_options, public.poll_votes from anon, authenticated;
grant select on public.polls, public.poll_options, public.poll_votes to authenticated;

-- Lancer un vote (question + 2 à 10 choix), en une seule opération.
create or replace function public.create_poll(p_assoc uuid, p_question text, p_description text,
  p_options text[], p_closes_at timestamptz, p_anonymous boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare pid uuid; opt text; i int := 0; n int;
begin
  if not has_role(p_assoc, array['president','vice_president','secretaire']) then
    raise exception 'Réservé au président, au vice-président et au secrétaire général.';
  end if;
  select count(distinct lower(trim(x))) into n from unnest(p_options) x where length(trim(x)) > 0;
  if n < 2 or n > 10 then raise exception 'Il faut entre 2 et 10 choix différents.'; end if;
  if p_closes_at is not null and p_closes_at <= now() then raise exception 'La date de clôture doit être dans le futur.'; end if;
  insert into polls(association_id, question, description, anonymous, closes_at, created_by, created_label)
  values (p_assoc, trim(p_question), coalesce(trim(p_description), ''), coalesce(p_anonymous, true), p_closes_at,
          auth.uid(), actor_label(p_assoc))
  returning id into pid;
  foreach opt in array p_options loop
    if length(trim(opt)) > 0 and not exists (select 1 from poll_options where poll_id = pid and lower(label) = lower(trim(opt))) then
      insert into poll_options(poll_id, association_id, label, position) values (pid, p_assoc, trim(opt), i);
      i := i + 1;
    end if;
  end loop;
  perform write_log(p_assoc, format('a lancé le vote « %s ».', trim(p_question)));
  return pid;
end $$;

-- Voter (ou changer son vote tant que le vote est ouvert).
create or replace function public.cast_vote(p_poll uuid, p_option uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p polls; mid uuid;
begin
  select * into p from polls where id = p_poll;
  if p.id is null or not is_member(p.association_id) then raise exception 'Vote introuvable.'; end if;
  if p.status <> 'Ouvert' or (p.closes_at is not null and p.closes_at <= now()) then
    raise exception 'Ce vote est clos.';
  end if;
  if not exists (select 1 from poll_options where id = p_option and poll_id = p_poll) then
    raise exception 'Choix inconnu.';
  end if;
  select id into mid from members
    where association_id = p.association_id and user_id = auth.uid() and active and not pending limit 1;
  if mid is null then raise exception 'Seuls les membres validés peuvent voter.'; end if;
  insert into poll_votes(poll_id, member_id, option_id, association_id)
  values (p_poll, mid, p_option, p.association_id)
  on conflict (poll_id, member_id) do update set option_id = excluded.option_id, voted_at = now();
end $$;

-- Clore un vote.
create or replace function public.close_poll(p_poll uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p polls;
begin
  select * into p from polls where id = p_poll;
  if p.id is null or not has_role(p.association_id, array['president','vice_president','secretaire']) then
    raise exception 'Réservé au président, au vice-président et au secrétaire général.';
  end if;
  if p.status = 'Clos' then return; end if;
  update polls set status = 'Clos', closed_at = now() where id = p_poll;
  perform write_log(p.association_id, format('a clos le vote « %s ».', p.question));
end $$;

-- Résultats : nombre de voix par choix (y compris pour un vote secret).
create or replace function public.poll_results(p_poll uuid)
returns table(option_id uuid, votes int)
language sql stable security definer set search_path = public as $$
  select o.id, count(v.member_id)::int
  from poll_options o
  join polls p on p.id = o.poll_id
  left join poll_votes v on v.option_id = o.id
  where o.poll_id = p_poll and is_member(p.association_id)
  group by o.id, o.position
  order by o.position;
$$;

revoke execute on function public.create_poll(uuid, text, text, text[], timestamptz, boolean) from public, anon;
revoke execute on function public.cast_vote(uuid, uuid) from public, anon;
revoke execute on function public.close_poll(uuid) from public, anon;
revoke execute on function public.poll_results(uuid) from public, anon;
grant execute on function public.create_poll(uuid, text, text, text[], timestamptz, boolean) to authenticated;
grant execute on function public.cast_vote(uuid, uuid) to authenticated;
grant execute on function public.close_poll(uuid) to authenticated;
grant execute on function public.poll_results(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Documents (version 1.6) : statuts, règlement, procès-verbaux, rapports…
-- Le bureau (président, vice-président, secrétaire, trésorier) dépose et retire ;
-- tous les membres validés lisent. Fichiers dans le bucket privé « docs »,
-- rangés par association : <id de l'association>/<nom>.
-- ---------------------------------------------------------------------
create table if not exists public.documents (
  id              uuid primary key default gen_random_uuid(),
  association_id  uuid not null references public.associations(id) on delete cascade,
  title           text not null check (length(trim(title)) between 2 and 160),
  category        text not null default 'Autre'
                  check (category in ('Statuts','Règlement intérieur','Procès-verbal','Rapport','Reçu','Autre')),
  file_path       text not null check (length(file_path) between 3 and 300),
  file_name       text not null default '' check (length(file_name) <= 200),
  mime            text not null default '' check (length(mime) <= 120),
  size            int not null default 0 check (size between 0 and 10485760),
  uploaded_by     uuid,
  uploaded_label  text not null default '',
  created_at      timestamptz not null default now()
);
create index if not exists documents_assoc_idx on public.documents(association_id, created_at desc);

-- Le chemin du fichier doit être dans le dossier de l'association ; l'auteur est la personne connectée.
create or replace function public.documents_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.file_path not like new.association_id::text || '/%' or new.file_path like '%..%' then
    raise exception 'Chemin de fichier invalide.';
  end if;
  new.uploaded_by := auth.uid();
  new.uploaded_label := actor_label(new.association_id);
  new.created_at := now();
  return new;
end $$;
create trigger documents_check before insert on public.documents
  for each row execute function public.documents_check();

create or replace function public.documents_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform write_log(new.association_id, format('a déposé le document « %s » (%s).', new.title, new.category));
    return new;
  end if;
  perform write_log(old.association_id, format('a retiré le document « %s ».', old.title));
  return old;
end $$;
create trigger documents_log after insert or delete on public.documents
  for each row execute function public.documents_log();

alter table public.documents enable row level security;
create policy documents_select on public.documents for select to authenticated
  using (is_member(association_id));
create policy documents_insert on public.documents for insert to authenticated
  with check (has_role(association_id, array['president','vice_president','secretaire','tresorier']));
create policy documents_delete on public.documents for delete to authenticated
  using (has_role(association_id, array['president','vice_president','secretaire','tresorier']));

revoke all on public.documents from anon, authenticated;
grant select, insert, delete on public.documents to authenticated;
revoke execute on function public.documents_check() from public, anon, authenticated;
revoke execute on function public.documents_log() from public, anon, authenticated;

-- Bucket privé « docs » (10 Mo maximum par fichier) et ses règles d'accès.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('docs', 'docs', false, 10485760,
            array['application/pdf','image/jpeg','image/png','image/webp','image/heic',
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                  'application/msword','application/vnd.ms-excel'])
    on conflict (id) do nothing;
    execute $p$create policy docs_read on storage.objects for select to authenticated
      using (bucket_id = 'docs' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy docs_write on storage.objects for insert to authenticated
      with check (bucket_id = 'docs'
        and public.has_role(((storage.foldername(name))[1])::uuid, array['president','vice_president','secretaire','tresorier']))$p$;
    execute $p$create policy docs_delete on storage.objects for delete to authenticated
      using (bucket_id = 'docs'
        and public.has_role(((storage.foldername(name))[1])::uuid, array['president','vice_president','secretaire','tresorier']))$p$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Double validation des dépenses (version 1.7)
-- Le trésorier propose une dépense ; le président ou le vice-président l'approuve
-- (ou la refuse). Elle n'entre dans la caisse qu'une fois approuvée.
-- Le président peut désactiver la règle (petites associations sans second signataire).
-- ---------------------------------------------------------------------
alter table public.associations add column if not exists expense_approval boolean not null default true;
alter table public.transactions add column if not exists approved_label text not null default '';
alter table public.transactions add column if not exists requested_label text not null default '';

create table if not exists public.expense_requests (
  id              bigint generated always as identity primary key,
  association_id  uuid not null references public.associations(id) on delete cascade,
  category        text not null check (category in ('Projet','Transport','Réunion','Communication','Administration','Autres')),
  amount          bigint not null check (amount > 0 and amount <= 1000000000000),
  occurred_on     date not null default current_date,
  description     text not null check (length(trim(description)) between 2 and 300),
  project_id      uuid references public.projects(id) on delete restrict,
  comment         text not null default '' check (length(comment) <= 500),
  proof_path      text not null default '' check (length(proof_path) <= 300),
  status          text not null default 'En attente' check (status in ('En attente','Approuvée','Refusée','Annulée')),
  requested_by    uuid,
  requested_label text not null default '',
  decided_by      uuid,
  decided_label   text not null default '',
  decided_at      timestamptz,
  decision_note   text not null default '' check (length(decision_note) <= 500),
  tx_id           bigint references public.transactions(id) on delete restrict,
  created_at      timestamptz not null default now()
);
create index if not exists expense_requests_assoc_idx on public.expense_requests(association_id, id desc);

create or replace function public.expense_requests_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.project_id is not null and not exists
     (select 1 from projects where id = new.project_id and association_id = new.association_id) then
    raise exception 'Projet inconnu dans cette association.';
  end if;
  if new.proof_path <> '' and (new.proof_path not like new.association_id::text || '/%' or new.proof_path like '%..%') then
    raise exception 'Justificatif invalide.';
  end if;
  new.status := 'En attente';
  new.requested_by := auth.uid();
  new.requested_label := actor_label(new.association_id);
  new.decided_by := null; new.decided_label := ''; new.decided_at := null; new.decision_note := ''; new.tx_id := null;
  new.created_at := now();
  return new;
end $$;
create trigger expense_requests_check before insert on public.expense_requests
  for each row execute function public.expense_requests_check();

create or replace function public.expense_requests_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur text;
begin
  select currency into cur from associations where id = new.association_id;
  perform write_log(new.association_id, format('a demandé l''approbation d''une dépense de %s : %s.',
    fmt_money(new.amount, cur), new.description));
  return null;
end $$;
create trigger expense_requests_log after insert on public.expense_requests
  for each row execute function public.expense_requests_log();

alter table public.expense_requests enable row level security;
create policy expense_requests_select on public.expense_requests for select to authenticated
  using (is_member(association_id));
create policy expense_requests_insert on public.expense_requests for insert to authenticated
  with check (has_role(association_id, array['tresorier']));
revoke all on public.expense_requests from anon, authenticated;
grant select, insert on public.expense_requests to authenticated;

-- Une dépense directe n'est possible que si la double validation est désactivée.
alter policy tx_insert on public.transactions with check (
  reversal_of is null and amount > 0 and (
    (kind = 'in'  and has_role(association_id, array['tresorier','president','vice_president'])) or
    (kind = 'out' and has_role(association_id, array['tresorier'])
       and not coalesce((select a.expense_approval from public.associations a where a.id = association_id), true))
  ));

-- L'auteur d'une opération est la personne connectée, sauf pour une dépense approuvée
-- (l'auteur reste le trésorier qui l'a proposée). Les signatures sont fixées par la base.
create or replace function public.tx_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.member_id is not null and not exists
     (select 1 from members where id = new.member_id and association_id = new.association_id) then
    raise exception 'Membre inconnu dans cette association.';
  end if;
  if new.project_id is not null and not exists
     (select 1 from projects where id = new.project_id and association_id = new.association_id) then
    raise exception 'Projet inconnu dans cette association.';
  end if;
  if new.proof_path <> '' and (new.proof_path not like new.association_id::text || '/%' or new.proof_path like '%..%') then
    raise exception 'Justificatif invalide.';
  end if;
  if new.reversal_of is null and new.amount <= 0 then
    raise exception 'Le montant doit être supérieur à 0.';
  end if;
  if new.reversal_of is not null and coalesce(current_setting('vl.reversing', true), '') <> 'on' then
    raise exception 'Une contre-écriture passe par la fonction prévue.';
  end if;
  if coalesce(current_setting('vl.approving', true), '') <> 'on' then
    new.created_by := auth.uid();
    new.approved_label := '';
    new.requested_label := '';
  end if;
  new.created_at := now();
  return new;
end $$;

create or replace function public.tx_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur text; who text;
begin
  if coalesce(current_setting('vl.approving', true), '') = 'on' then return null; end if;
  select currency into cur from associations where id = new.association_id;
  if new.reversal_of is not null then
    perform write_log(new.association_id, format('a annulé l''opération TX-%s (%s) par contre-écriture. Motif : %s',
      lpad(new.reversal_of::text, 5, '0'), fmt_money(new.amount, cur), new.comment));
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

-- Approuver : président ou vice-président, jamais la personne qui a proposé la dépense.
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
                           comment, proof_path, created_by, approved_label, requested_label)
  values (r.association_id, 'out', r.category, r.amount, r.occurred_on, r.description, r.project_id,
          r.comment, r.proof_path, r.requested_by, actor_label(r.association_id), r.requested_label)
  returning id into tid;
  perform set_config('vl.approving', 'off', true);
  update expense_requests set status = 'Approuvée', decided_by = auth.uid(), decided_label = actor_label(r.association_id),
    decided_at = now(), tx_id = tid where id = r.id;
  perform write_log(r.association_id, format('a approuvé la dépense de %s : %s (proposée par %s).',
    fmt_money(r.amount, cur), r.description, r.requested_label));
  return tid;
end $$;

create or replace function public.reject_expense(p_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare r expense_requests; cur text;
begin
  select * into r from expense_requests where id = p_id for update;
  if r.id is null or not has_role(r.association_id, array['president','vice_president']) then
    raise exception 'Réservé au président et au vice-président.';
  end if;
  if r.status <> 'En attente' then raise exception 'Cette dépense a déjà été traitée.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 4 then raise exception 'Indiquez le motif du refus.'; end if;
  select currency into cur from associations where id = r.association_id;
  update expense_requests set status = 'Refusée', decided_by = auth.uid(), decided_label = actor_label(r.association_id),
    decided_at = now(), decision_note = left(trim(p_reason), 500) where id = r.id;
  perform write_log(r.association_id, format('a refusé la dépense de %s : %s. Motif : %s',
    fmt_money(r.amount, cur), r.description, left(trim(p_reason), 500)));
end $$;

-- Retirer sa propre proposition tant qu'elle est en attente.
create or replace function public.cancel_expense(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare r expense_requests;
begin
  select * into r from expense_requests where id = p_id for update;
  if r.id is null or r.requested_by is distinct from auth.uid() or not is_member(r.association_id) then
    raise exception 'Seule la personne qui a proposé la dépense peut la retirer.';
  end if;
  if r.status <> 'En attente' then raise exception 'Cette dépense a déjà été traitée.'; end if;
  update expense_requests set status = 'Annulée', decided_by = auth.uid(), decided_label = actor_label(r.association_id),
    decided_at = now() where id = r.id;
  perform write_log(r.association_id, format('a retiré sa demande de dépense : %s.', r.description));
end $$;

-- Journal : activation / désactivation de la règle.
create or replace function public.associations_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.expense_approval <> old.expense_approval then
    perform write_log(new.id, case when new.expense_approval
      then 'a activé la double validation des dépenses.'
      else 'a désactivé la double validation des dépenses.' end);
  end if;
  return null;
end $$;
create trigger associations_log after update on public.associations
  for each row execute function public.associations_log();

revoke execute on function public.expense_requests_check() from public, anon, authenticated;
revoke execute on function public.expense_requests_log() from public, anon, authenticated;
revoke execute on function public.associations_log() from public, anon, authenticated;
revoke execute on function public.tx_check() from public, anon, authenticated;
revoke execute on function public.tx_log() from public, anon, authenticated;
revoke execute on function public.approve_expense(bigint) from public, anon;
revoke execute on function public.reject_expense(bigint, text) from public, anon;
revoke execute on function public.cancel_expense(bigint) from public, anon;
grant execute on function public.approve_expense(bigint) to authenticated;
grant execute on function public.reject_expense(bigint, text) to authenticated;
grant execute on function public.cancel_expense(bigint) to authenticated;

-- ---------------------------------------------------------------------
-- Plusieurs devises (version 1.8)
-- La caisse reste tenue dans la monnaie de l'association. Un paiement reçu dans une
-- autre monnaie garde son montant d'origine et le taux utilisé, visibles par tous.
-- ---------------------------------------------------------------------
alter table public.transactions add column if not exists orig_amount numeric(16,2);
alter table public.transactions add column if not exists orig_currency text not null default '';
alter table public.transactions add column if not exists fx_rate numeric(18,6);
alter table public.expense_requests add column if not exists orig_amount numeric(16,2);
alter table public.expense_requests add column if not exists orig_currency text not null default '';
alter table public.expense_requests add column if not exists fx_rate numeric(18,6);

alter table public.transactions add constraint transactions_fx check (
  (orig_currency = '' and orig_amount is null and fx_rate is null) or
  (orig_currency in ('XOF','GNF','EUR','USD','XAF','CAD','GBP') and orig_amount <> 0 and abs(orig_amount) <= 1000000000000
   and fx_rate > 0 and fx_rate <= 1000000)) not valid;
alter table public.expense_requests add constraint expense_requests_fx check (
  (orig_currency = '' and orig_amount is null and fx_rate is null) or
  (orig_currency in ('XOF','GNF','EUR','USD','XAF','CAD','GBP') and orig_amount > 0 and orig_amount <= 1000000000000
   and fx_rate > 0 and fx_rate <= 1000000)) not valid;

-- Le montant enregistré dans la caisse doit correspondre au montant d'origine × taux
-- (à une unité près pour l'arrondi). Une autre monnaie ne peut pas être la monnaie de l'association.
create or replace function public.fx_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur text;
begin
  if new.orig_currency = '' or coalesce(current_setting('vl.reversing', true), '') = 'on' then return new; end if;
  select currency into cur from associations where id = new.association_id;
  if new.orig_currency = cur then
    raise exception 'La monnaie d''origine est déjà celle de l''association.';
  end if;
  if abs(round(new.orig_amount * new.fx_rate) - new.amount) > 1 then
    raise exception 'Le montant converti ne correspond pas au taux indiqué.';
  end if;
  return new;
end $$;
create trigger transactions_fx_check before insert on public.transactions
  for each row execute function public.fx_check();
create trigger expense_requests_fx_check before insert on public.expense_requests
  for each row execute function public.fx_check();
revoke execute on function public.fx_check() from public, anon, authenticated;

-- Une contre-écriture reprend la monnaie d'origine (montant négatif) ; une dépense approuvée aussi.
create or replace function public.reverse_transaction(p_id bigint, p_reason text)
returns bigint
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
                           orig_amount, orig_currency, fx_rate)
  values (t.association_id, t.kind, t.category, -t.amount, current_date,
          'Contre-écriture de TX-' || lpad(t.id::text, 5, '0'),
          t.member_id, t.period, t.project_id, '', trim(p_reason), t.id,
          -t.orig_amount, t.orig_currency, t.fx_rate)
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
                           orig_amount, orig_currency, fx_rate)
  values (r.association_id, 'out', r.category, r.amount, r.occurred_on, r.description, r.project_id,
          r.comment, r.proof_path, r.requested_by, actor_label(r.association_id), r.requested_label,
          r.orig_amount, r.orig_currency, r.fx_rate)
  returning id into tid;
  perform set_config('vl.approving', 'off', true);
  update expense_requests set status = 'Approuvée', decided_by = auth.uid(), decided_label = actor_label(r.association_id),
    decided_at = now(), tx_id = tid where id = r.id;
  perform write_log(r.association_id, format('a approuvé la dépense de %s : %s (proposée par %s).',
    fmt_money(r.amount, cur), r.description, r.requested_label));
  return tid;
end $$;

-- ---------------------------------------------------------------------
-- Collectes d'urgence et de solidarité (version 1.9)
-- Décès, maladie, mariage… Le bureau ouvre une collecte ; le trésorier, le président
-- ou le vice-président enregistrent les contributions (recettes liées à la collecte) ;
-- la remise à la famille est une dépense liée (double validation si elle est active).
-- ---------------------------------------------------------------------
create table if not exists public.collections (
  id              uuid primary key default gen_random_uuid(),
  association_id  uuid not null references public.associations(id) on delete cascade,
  kind            text not null default 'Autre'
                  check (kind in ('Décès','Maladie','Mariage','Naissance','Accident','Autre')),
  title           text not null check (length(trim(title)) between 3 and 160),
  beneficiary     text not null default '' check (length(beneficiary) <= 160),
  description     text not null default '' check (length(description) <= 2000),
  goal            bigint check (goal is null or (goal > 0 and goal <= 1000000000000)),
  suggested       bigint check (suggested is null or (suggested > 0 and suggested <= 1000000000)),
  ends_on         date,
  status          text not null default 'Ouverte' check (status in ('Ouverte','Close')),
  created_by      uuid,
  created_label   text not null default '',
  created_at      timestamptz not null default now(),
  closed_at       timestamptz
);
create index if not exists collections_assoc_idx on public.collections(association_id, created_at desc);

alter table public.transactions add column if not exists collection_id uuid references public.collections(id) on delete restrict;
alter table public.expense_requests add column if not exists collection_id uuid references public.collections(id) on delete restrict;
create index if not exists tx_collection_idx on public.transactions(collection_id);

create or replace function public.collections_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_label := actor_label(new.association_id);
    new.created_at := now();
    new.status := 'Ouverte';
    new.closed_at := null;
  else
    new.association_id := old.association_id;
    new.created_by := old.created_by;
    new.created_label := old.created_label;
    new.created_at := old.created_at;
    new.closed_at := case when new.status = 'Close' and old.status <> 'Close' then now()
                          when new.status = 'Ouverte' then null else old.closed_at end;
  end if;
  return new;
end $$;
create trigger collections_guard before insert or update on public.collections
  for each row execute function public.collections_guard();

create or replace function public.collections_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform write_log(new.association_id, format('a lancé la collecte « %s »%s.', new.title,
      case when new.beneficiary <> '' then ' pour ' || new.beneficiary else '' end));
  elsif new.status <> old.status then
    perform write_log(new.association_id, format('a %s la collecte « %s ».',
      case when new.status = 'Close' then 'clos' else 'rouvert' end, new.title));
  end if;
  return null;
end $$;
create trigger collections_log after insert or update on public.collections
  for each row execute function public.collections_log();

-- Une opération liée à une collecte : même association ; une contribution seulement si elle est ouverte.
create or replace function public.collection_link_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare c collections;
begin
  if new.collection_id is null then return new; end if;
  select * into c from collections where id = new.collection_id;
  if c.id is null or c.association_id <> new.association_id then
    raise exception 'Collecte inconnue dans cette association.';
  end if;
  if tg_table_name = 'transactions' then
    if new.kind = 'in' and new.category = 'Cotisations' then
      raise exception 'Une cotisation ne se rattache pas à une collecte.';
    end if;
    if new.kind = 'in' and new.reversal_of is null and c.status <> 'Ouverte' then
      raise exception 'Cette collecte est close.';
    end if;
  end if;
  return new;
end $$;
create trigger transactions_collection_check before insert on public.transactions
  for each row execute function public.collection_link_check();
create trigger expense_requests_collection_check before insert on public.expense_requests
  for each row execute function public.collection_link_check();

create or replace view public.v_collection_totals with (security_invoker = true) as
  select collection_id,
         coalesce(sum(amount) filter (where kind = 'in'), 0)  as collected,
         coalesce(sum(amount) filter (where kind = 'out'), 0) as given,
         count(*) filter (where kind = 'in' and reversal_of is null) as contributions
  from transactions where collection_id is not null group by collection_id;

alter table public.collections enable row level security;
create policy collections_select on public.collections for select to authenticated
  using (is_member(association_id));
create policy collections_insert on public.collections for insert to authenticated
  with check (has_role(association_id, array['president','vice_president','secretaire','tresorier']));
create policy collections_update on public.collections for update to authenticated
  using (has_role(association_id, array['president','vice_president','secretaire','tresorier']))
  with check (has_role(association_id, array['president','vice_president','secretaire','tresorier']));
revoke all on public.collections from anon, authenticated;
grant select, insert, update on public.collections to authenticated;
revoke all on public.v_collection_totals from anon, authenticated;
grant select on public.v_collection_totals to authenticated;

-- Contre-écriture et approbation reprennent le lien vers la collecte.
create or replace function public.reverse_transaction(p_id bigint, p_reason text)
returns bigint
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
                           orig_amount, orig_currency, fx_rate, collection_id)
  values (t.association_id, t.kind, t.category, -t.amount, current_date,
          'Contre-écriture de TX-' || lpad(t.id::text, 5, '0'),
          t.member_id, t.period, t.project_id, '', trim(p_reason), t.id,
          -t.orig_amount, t.orig_currency, t.fx_rate, t.collection_id)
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
                           orig_amount, orig_currency, fx_rate, collection_id)
  values (r.association_id, 'out', r.category, r.amount, r.occurred_on, r.description, r.project_id,
          r.comment, r.proof_path, r.requested_by, actor_label(r.association_id), r.requested_label,
          r.orig_amount, r.orig_currency, r.fx_rate, r.collection_id)
  returning id into tid;
  perform set_config('vl.approving', 'off', true);
  update expense_requests set status = 'Approuvée', decided_by = auth.uid(), decided_label = actor_label(r.association_id),
    decided_at = now(), tx_id = tid where id = r.id;
  perform write_log(r.association_id, format('a approuvé la dépense de %s : %s (proposée par %s).',
    fmt_money(r.amount, cur), r.description, r.requested_label));
  return tid;
end $$;

revoke execute on function public.collections_guard() from public, anon, authenticated;
revoke execute on function public.collections_log() from public, anon, authenticated;
revoke execute on function public.collection_link_check() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Sections (version 1.10) : une association, plusieurs groupes (Dakar, Conakry, France…)
-- Le bureau crée les sections et y range les membres. Chaque section peut avoir son
-- trésorier de section : il encaisse les cotisations des membres de SA section, et
-- rien d'autre. Le bureau central voit tout.
-- ---------------------------------------------------------------------
create table if not exists public.sections (
  id              uuid primary key default gen_random_uuid(),
  association_id  uuid not null references public.associations(id) on delete cascade,
  name            text not null check (length(trim(name)) between 2 and 80),
  city            text not null default '' check (length(city) <= 80),
  country         text not null default '' check (length(country) <= 80),
  treasurer_member_id uuid references public.members(id) on delete set null,
  created_at      timestamptz not null default now()
);
create unique index if not exists sections_assoc_name_uniq on public.sections(association_id, lower(name));

alter table public.members add column if not exists section_id uuid references public.sections(id) on delete set null;
create index if not exists members_section_idx on public.members(section_id);

-- Une section et son trésorier appartiennent à l'association ; le trésorier est membre de la section.
create or replace function public.sections_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.association_id := old.association_id; new.created_at := old.created_at; end if;
  if new.treasurer_member_id is not null and not exists
     (select 1 from members where id = new.treasurer_member_id and association_id = new.association_id
        and (tg_op = 'INSERT' or section_id = new.id)) then
    raise exception 'Le trésorier de section doit être un membre de cette section.';
  end if;
  return new;
end $$;
create trigger sections_check before insert or update on public.sections
  for each row execute function public.sections_check();

create or replace function public.sections_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if tg_op = 'INSERT' then
    perform write_log(new.association_id, format('a créé la section « %s ».', new.name));
  elsif tg_op = 'DELETE' then
    perform write_log(old.association_id, format('a supprimé la section « %s ».', old.name));
    return old;
  elsif new.treasurer_member_id is distinct from old.treasurer_member_id then
    select full_name into who from members where id = new.treasurer_member_id;
    perform write_log(new.association_id, case when who is null
      then format('a retiré le trésorier de la section « %s ».', new.name)
      else format('a nommé %s trésorier de la section « %s ».', who, new.name) end);
  elsif new.name <> old.name then
    perform write_log(new.association_id, format('a renommé la section « %s » en « %s ».', old.name, new.name));
  end if;
  return new;
end $$;
create trigger sections_log after insert or update or delete on public.sections
  for each row execute function public.sections_log();

create or replace function public.members_section_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.section_id is not null and not exists
     (select 1 from sections where id = new.section_id and association_id = new.association_id) then
    raise exception 'Section inconnue dans cette association.';
  end if;
  -- Un trésorier de section qui change de section perd sa fonction.
  if tg_op = 'UPDATE' and new.section_id is distinct from old.section_id then
    update sections set treasurer_member_id = null where treasurer_member_id = new.id and id is distinct from new.section_id;
  end if;
  return new;
end $$;
create trigger members_section_check before insert or update on public.members
  for each row execute function public.members_section_check();

-- Supprimer une section : ses membres restent dans l'association, sans section.
create or replace function public.sections_release() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('vl.system', 'on', true);
  update members set section_id = null where section_id = old.id;
  perform set_config('vl.system', 'off', true);
  return old;
end $$;
create trigger sections_release before delete on public.sections
  for each row execute function public.sections_release();

-- La personne connectée est-elle le trésorier de la section de ce membre ?
create or replace function public.is_section_treasurer(p_member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from members target
    join sections s on s.id = target.section_id
    join members me on me.id = s.treasurer_member_id
    where target.id = p_member and target.active and not target.pending
      and me.user_id = auth.uid() and me.active and not me.pending
      and me.association_id = target.association_id);
$$;
revoke execute on function public.is_section_treasurer(uuid) from public, anon;
grant execute on function public.is_section_treasurer(uuid) to authenticated;

alter policy tx_insert on public.transactions with check (
  reversal_of is null and amount > 0 and (
    (kind = 'in'  and has_role(association_id, array['tresorier','president','vice_president'])) or
    (kind = 'in'  and category = 'Cotisations' and member_id is not null and collection_id is null
       and public.is_section_treasurer(member_id)) or
    (kind = 'out' and has_role(association_id, array['tresorier'])
       and not coalesce((select a.expense_approval from public.associations a where a.id = association_id), true))
  ));

alter table public.sections enable row level security;
create policy sections_select on public.sections for select to authenticated
  using (is_member(association_id));
create policy sections_insert on public.sections for insert to authenticated
  with check (has_role(association_id, array['president','vice_president','secretaire']));
create policy sections_update on public.sections for update to authenticated
  using (has_role(association_id, array['president','vice_president','secretaire']))
  with check (has_role(association_id, array['president','vice_president','secretaire']));
create policy sections_delete on public.sections for delete to authenticated
  using (has_role(association_id, array['president','vice_president','secretaire']));
revoke all on public.sections from anon, authenticated;
grant select, insert, update, delete on public.sections to authenticated;

revoke execute on function public.sections_check() from public, anon, authenticated;
revoke execute on function public.sections_log() from public, anon, authenticated;
revoke execute on function public.members_section_check() from public, anon, authenticated;
revoke execute on function public.sections_release() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Messages vocaux (version 1.11) dans la discussion et les annonces.
-- Fichiers dans le bucket privé « voice » (3 Mo, 3 minutes environ),
-- rangés par association : <id de l'association>/<nom>.
-- ---------------------------------------------------------------------
alter table public.messages add column if not exists audio_path text not null default '' check (length(audio_path) <= 300);
alter table public.messages add column if not exists audio_seconds int not null default 0 check (audio_seconds between 0 and 600);
alter table public.announcements add column if not exists audio_path text not null default '' check (length(audio_path) <= 300);
alter table public.announcements add column if not exists audio_seconds int not null default 0 check (audio_seconds between 0 and 600);

create or replace function public.voice_path_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.audio_path <> '' and (new.audio_path not like new.association_id::text || '/%' or new.audio_path like '%..%') then
    raise exception 'Message vocal invalide.';
  end if;
  if new.audio_path = '' then new.audio_seconds := 0; end if;
  return new;
end $$;
create trigger messages_voice_check before insert on public.messages
  for each row execute function public.voice_path_check();
create trigger announcements_voice_check before insert on public.announcements
  for each row execute function public.voice_path_check();
revoke execute on function public.voice_path_check() from public, anon, authenticated;

-- Masquer un message efface aussi son vocal de l'affichage.
create or replace function public.hide_message(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m messages;
begin
  select * into m from messages where id = p_id;
  if m.id is null or not is_member(m.association_id) then raise exception 'Message introuvable.'; end if;
  if m.author_id is distinct from auth.uid() and not has_role(m.association_id, array['president','vice_president','secretaire']) then
    raise exception 'Seuls l''auteur, le président, le vice-président ou le secrétaire peuvent masquer un message.';
  end if;
  update messages set hidden = true, body = 'Message masqué', audio_path = '', audio_seconds = 0,
    hidden_by = actor_label(m.association_id) where id = p_id;
  if m.author_id is distinct from auth.uid() then
    perform write_log(m.association_id, format('a masqué un message de %s dans la discussion.', m.author_label));
  end if;
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('voice', 'voice', false, 3145728,
            array['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/aac','audio/x-m4a','audio/wav'])
    on conflict (id) do nothing;
    execute $p$create policy voice_read on storage.objects for select to authenticated
      using (bucket_id = 'voice' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy voice_write on storage.objects for insert to authenticated
      with check (bucket_id = 'voice' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Page publique d'un projet (version 1.12)
-- Le bureau peut publier un projet sur une page ouverte à tous (sans compte) :
-- nom, objectif, montant collecté et dépensé, nouvelles du chantier, et le contact
-- choisi pour donner. Aucune donnée de membre n'y apparaît (ni nom, ni numéro).
-- ---------------------------------------------------------------------
alter table public.projects add column if not exists public_slug text unique
  check (public_slug is null or public_slug ~ '^[a-z0-9]{10,24}$');
alter table public.projects add column if not exists public_contact text not null default ''
  check (length(public_contact) <= 300);

create or replace function public.projects_public_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.public_slug is distinct from old.public_slug then
    perform write_log(new.association_id, format('a %s la page publique du projet « %s ».',
      case when new.public_slug is null then 'retiré' else 'publié' end, new.name));
  end if;
  return null;
end $$;
create trigger projects_public_log after update on public.projects
  for each row execute function public.projects_public_log();
revoke execute on function public.projects_public_log() from public, anon, authenticated;

-- Lecture publique, par le lien secret uniquement.
create or replace function public.public_project(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'association', jsonb_build_object('name', a.name, 'village', a.village, 'region', a.region,
                                      'country', a.origin_country, 'city', a.residence_city, 'currency', a.currency),
    'project', jsonb_build_object('name', p.name, 'type', p.type, 'description', p.description, 'goal', p.goal,
                                  'status', p.status, 'start_on', p.start_on, 'end_on', p.end_on, 'contact', p.public_contact),
    'collected', coalesce((select sum(amount) from transactions t where t.project_id = p.id and t.kind = 'in'), 0),
    'spent', coalesce((select sum(amount) from transactions t where t.project_id = p.id and t.kind = 'out'), 0),
    'gifts', (select count(*) from transactions t where t.project_id = p.id and t.kind = 'in' and t.reversal_of is null
                and not exists (select 1 from transactions r where r.reversal_of = t.id)),
    'updates', coalesce((select jsonb_agg(jsonb_build_object('body', u.body, 'at', u.created_at) order by u.created_at desc)
                         from (select * from project_updates u where u.project_id = p.id order by created_at desc limit 20) u), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('description', e.description, 'amount', e.amount, 'on', e.occurred_on) order by e.occurred_on desc)
                         from (select * from transactions t where t.project_id = p.id and t.kind = 'out' and t.reversal_of is null
                                 and not exists (select 1 from transactions r where r.reversal_of = t.id)
                               order by occurred_on desc, id desc limit 30) e), '[]'::jsonb))
  from projects p join associations a on a.id = p.association_id
  where p.public_slug is not null and p.public_slug = lower(trim(p_slug));
$$;
revoke execute on function public.public_project(text) from public;
grant execute on function public.public_project(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Rappels automatiques par notification (version 1.13)
-- Chaque téléphone qui accepte les notifications s'enregistre ici. Chaque matin
-- (9 h, heure de Dakar), la fonction « send-reminders » prévient les membres dont la
-- cotisation du mois n'est pas réglée : 3 jours avant l'échéance, le jour même, et
-- 7 jours après. Les clés de chiffrement sont dans le coffre (Vault), jamais dans le code.
-- ---------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  endpoint    text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh      text not null check (length(p256dh) between 20 and 200),
  auth        text not null check (length(auth) between 10 and 100),
  user_agent  text not null default '' check (length(user_agent) <= 300),
  created_at  timestamptz not null default now()
);
create index if not exists push_user_idx on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
create policy push_select on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
revoke all on public.push_subscriptions from anon, authenticated;
grant select on public.push_subscriptions to authenticated;

-- Enregistrer / retirer ce téléphone (un même téléphone passe au dernier compte connecté).
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_ua text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise.'; end if;
  if (select count(*) from push_subscriptions where user_id = auth.uid()) >= 10 then
    delete from push_subscriptions where id = (select id from push_subscriptions where user_id = auth.uid() order by created_at limit 1);
  end if;
  insert into push_subscriptions(user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(coalesce(p_ua, ''), 300))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh,
    auth = excluded.auth, user_agent = excluded.user_agent, created_at = now();
end $$;
create or replace function public.remove_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;
revoke execute on function public.save_push_subscription(text, text, text, text) from public, anon;
revoke execute on function public.remove_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
grant execute on function public.remove_push_subscription(text) to authenticated;

-- Les rappels du jour : un par téléphone et par cotisation à régler.
create or replace function public.due_reminders(p_date date)
returns table(endpoint text, p256dh text, auth text, title text, body text, url text, tag text)
language sql stable security definer set search_path = public as $$
  with cal as (
    select distinct on (a.id, to_char(r.ref, 'YYYY-MM')) a.*, to_char(r.ref, 'YYYY-MM') as period,
           make_date(extract(year from r.ref)::int, extract(month from r.ref)::int, a.fee_due_day) as due,
           (array['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'])[extract(month from r.ref)::int] as month_fr
    from associations a cross join (values (p_date - 7), (p_date), (p_date + 3)) r(ref)
    where a.fee_amount > 0
  ), owed as (
    select c.id as assoc_id, c.name, c.currency, c.fee_amount, c.period, c.due, c.month_fr, m.id as member_id, m.user_id, m.full_name,
           c.fee_amount - coalesce((select sum(t.amount) from transactions t
              where t.member_id = m.id and t.category = 'Cotisations' and t.period = c.period), 0) as remaining
    from cal c join members m on m.association_id = c.id
    where m.active and not m.pending and m.user_id is not null
      and to_char(c.dues_start, 'YYYY-MM') <= c.period and to_char(m.joined_on, 'YYYY-MM') <= c.period
      and p_date in (c.due - 3, c.due, c.due + 7)
  )
  select s.endpoint, s.p256dh, s.auth,
         o.name,
         case when p_date = o.due - 3 then format('Votre cotisation de %s (%s) est à régler avant le %s.', o.month_fr, fmt_money(o.remaining::bigint, o.currency), to_char(o.due, 'DD/MM'))
              when p_date = o.due then format('C''est aujourd''hui l''échéance de votre cotisation : %s.', fmt_money(o.remaining::bigint, o.currency))
              else format('Votre cotisation de %s (%s) est en retard. Pensez à la régler auprès du trésorier.', o.month_fr, fmt_money(o.remaining::bigint, o.currency)) end,
         '#/a/' || o.assoc_id || '/m/' || o.member_id,
         'cotisation-' || o.assoc_id || '-' || o.period
  from owed o join push_subscriptions s on s.user_id = o.user_id
  where o.remaining > 0;
$$;

-- Notification de test pour la personne qui la demande.
create or replace function public.push_test_targets(p_user uuid)
returns table(endpoint text, p256dh text, auth text, title text, body text, url text, tag text)
language sql stable security definer set search_path = public as $$
  select s.endpoint, s.p256dh, s.auth, 'VillageLink'::text,
         'Les notifications marchent sur ce téléphone. Vous recevrez les rappels de cotisation ici.'::text, '#/'::text, 'test'::text
  from push_subscriptions s where s.user_id = p_user;
$$;

create or replace function public.drop_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint;
$$;

-- Réglages lus par la fonction serveur (clé de service seulement).
create or replace function public.push_config() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'public', (select decrypted_secret from vault.decrypted_secrets where name = 'vl_vapid_public'),
    'private', (select decrypted_secret from vault.decrypted_secrets where name = 'vl_vapid_private'),
    'cron', (select decrypted_secret from vault.decrypted_secrets where name = 'vl_cron_secret'),
    'subject', 'mailto:kowly1998@gmail.com');
$$;

revoke execute on function public.due_reminders(date) from public, anon, authenticated;
revoke execute on function public.push_test_targets(uuid) from public, anon, authenticated;
revoke execute on function public.drop_push_subscription(text) from public, anon, authenticated;
revoke execute on function public.push_config() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.due_reminders(date) to service_role;
    grant execute on function public.push_test_targets(uuid) to service_role;
    grant execute on function public.drop_push_subscription(text) to service_role;
    grant execute on function public.push_config() to service_role;
  end if;
end $$;
-- Les secrets (clés VAPID, secret du déclencheur) sont créés à part dans Vault :
--   select vault.create_secret('<valeur>', 'vl_vapid_public'); … 'vl_vapid_private', 'vl_cron_secret'
-- Le déclencheur quotidien (pg_cron + pg_net) est créé à part, voir migration 1.13b.

-- ---------------------------------------------------------------------
-- Tableau de bord du propriétaire de VillageLink (version 1.14)
-- Chiffres globaux, réservés aux comptes de la table app_admins.
-- Aucun nom de membre, aucun numéro : seulement des totaux par association.
-- ---------------------------------------------------------------------
create table if not exists public.app_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;

create or replace function public.am_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_admins where user_id = auth.uid());
$$;

create or replace function public.owner_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then
    raise exception 'Réservé au propriétaire de VillageLink.';
  end if;
  select jsonb_build_object(
    'generated_at', now(),
    'associations', (select count(*) from associations),
    'associations_30d', (select count(*) from associations where created_at > now() - interval '30 days'),
    'members', (select count(*) from members where active and not pending),
    'members_on_app', (select count(*) from members where active and not pending and user_id is not null),
    'accounts', (select count(*) from auth.users),
    'accounts_30d', (select count(*) from auth.users where created_at > now() - interval '30 days'),
    'active_users_7d', (select count(distinct actor_id) from activity_log where created_at > now() - interval '7 days' and actor_id is not null),
    'active_users_30d', (select count(distinct actor_id) from activity_log where created_at > now() - interval '30 days' and actor_id is not null),
    'tx_30d', (select count(*) from transactions where created_at > now() - interval '30 days'),
    'push_devices', (select count(*) from push_subscriptions),
    'volume', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'total_in', total_in) order by total_in desc)
                        from (select a.currency, sum(t.amount) filter (where t.kind = 'in') as total_in
                              from transactions t join associations a on a.id = t.association_id group by a.currency) v), '[]'::jsonb),
    'weekly', coalesce((select jsonb_agg(jsonb_build_object('week', w, 'actions', n, 'users', u) order by w)
                        from (select date_trunc('week', created_at)::date as w, count(*) as n, count(distinct actor_id) as u
                              from activity_log where created_at > now() - interval '12 weeks' group by 1) x), '[]'::jsonb),
    'list', coalesce((select jsonb_agg(row_to_json(x) order by x.last_activity desc nulls last) from (
        select a.id, a.name, a.village, a.residence_city, a.currency, a.plan, a.created_at,
               (select count(*) from members m where m.association_id = a.id and m.active and not m.pending) as members,
               (select count(*) from members m where m.association_id = a.id and m.active and not m.pending and m.user_id is not null) as on_app,
               (select count(*) from members m where m.association_id = a.id and m.pending) as pending,
               (select max(l.created_at) from activity_log l where l.association_id = a.id) as last_activity,
               (select count(*) from activity_log l where l.association_id = a.id and l.created_at > now() - interval '30 days') as actions_30d,
               (select count(*) from transactions t where t.association_id = a.id) as tx,
               (select coalesce(sum(t.amount) filter (where t.kind = 'in'), 0) - coalesce(sum(t.amount) filter (where t.kind = 'out'), 0)
                  from transactions t where t.association_id = a.id) as balance
        from associations a) x), '[]'::jsonb)
  ) into r;
  return r;
end $$;

revoke execute on function public.am_owner() from public, anon;
revoke execute on function public.owner_stats() from public, anon;
grant execute on function public.am_owner() to authenticated;
grant execute on function public.owner_stats() to authenticated;
-- Le propriétaire est ajouté à part :
--   insert into app_admins(user_id) select id from auth.users where email in ('…');

-- ---------------------------------------------------------------------
-- Catégories de membres (version 1.15) : chaque catégorie a sa cotisation mensuelle.
-- Ex. « Gérant / propriétaire » 2 000, « Apprenti » 1 000. Un membre sans catégorie
-- paie la cotisation générale de l'association. Une catégorie à 0 = dispensée.
-- ---------------------------------------------------------------------
create table if not exists public.member_categories (
  id              uuid primary key default gen_random_uuid(),
  association_id  uuid not null references public.associations(id) on delete cascade,
  name            text not null check (length(trim(name)) between 2 and 60),
  fee_amount      bigint not null default 0 check (fee_amount between 0 and 1000000000),
  created_at      timestamptz not null default now()
);
create unique index if not exists member_categories_name_uniq on public.member_categories(association_id, lower(name));

alter table public.members add column if not exists category_id uuid references public.member_categories(id) on delete set null;
create index if not exists members_category_idx on public.members(category_id);

create or replace function public.member_categories_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.association_id := old.association_id; new.created_at := old.created_at; end if;
  return new;
end $$;
create trigger member_categories_guard before insert or update on public.member_categories
  for each row execute function public.member_categories_guard();

create or replace function public.member_categories_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur text;
begin
  select currency into cur from associations where id = coalesce(new.association_id, old.association_id);
  if tg_op = 'INSERT' then
    perform write_log(new.association_id, format('a créé la catégorie « %s » (cotisation %s par mois).', new.name, fmt_money(new.fee_amount, cur)));
  elsif tg_op = 'DELETE' then
    perform write_log(old.association_id, format('a supprimé la catégorie « %s ».', old.name));
    return old;
  elsif new.fee_amount <> old.fee_amount or new.name <> old.name then
    perform write_log(new.association_id, format('a modifié la catégorie « %s » : cotisation %s par mois.', new.name, fmt_money(new.fee_amount, cur)));
  end if;
  return new;
end $$;
create trigger member_categories_log after insert or update or delete on public.member_categories
  for each row execute function public.member_categories_log();

-- Supprimer une catégorie : ses membres reviennent à la cotisation générale.
create or replace function public.member_categories_release() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('vl.system', 'on', true);
  update members set category_id = null where category_id = old.id;
  perform set_config('vl.system', 'off', true);
  return old;
end $$;
create trigger member_categories_release before delete on public.member_categories
  for each row execute function public.member_categories_release();

create or replace function public.members_category_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.category_id is not null and not exists
     (select 1 from member_categories where id = new.category_id and association_id = new.association_id) then
    raise exception 'Catégorie inconnue dans cette association.';
  end if;
  return new;
end $$;
create trigger members_category_check before insert or update on public.members
  for each row execute function public.members_category_check();

alter table public.member_categories enable row level security;
create policy member_categories_select on public.member_categories for select to authenticated
  using (is_member(association_id));
create policy member_categories_insert on public.member_categories for insert to authenticated
  with check (has_role(association_id, array['president','vice_president']));
create policy member_categories_update on public.member_categories for update to authenticated
  using (has_role(association_id, array['president','vice_president']))
  with check (has_role(association_id, array['president','vice_president']));
create policy member_categories_delete on public.member_categories for delete to authenticated
  using (has_role(association_id, array['president','vice_president']));
revoke all on public.member_categories from anon, authenticated;
grant select, insert, update, delete on public.member_categories to authenticated;

revoke execute on function public.member_categories_guard() from public, anon, authenticated;
revoke execute on function public.member_categories_log() from public, anon, authenticated;
revoke execute on function public.member_categories_release() from public, anon, authenticated;
revoke execute on function public.members_category_check() from public, anon, authenticated;

-- Rappels : la cotisation de chaque membre dépend de sa catégorie.
create or replace function public.due_reminders(p_date date)
returns table(endpoint text, p256dh text, auth text, title text, body text, url text, tag text)
language sql stable security definer set search_path = public as $$
  with cal as (
    select distinct on (a.id, to_char(r.ref, 'YYYY-MM')) a.*, to_char(r.ref, 'YYYY-MM') as period,
           make_date(extract(year from r.ref)::int, extract(month from r.ref)::int, a.fee_due_day) as due,
           (array['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'])[extract(month from r.ref)::int] as month_fr
    from associations a cross join (values (p_date - 7), (p_date), (p_date + 3)) r(ref)
    where a.fee_amount > 0 or exists (select 1 from member_categories x where x.association_id = a.id and x.fee_amount > 0)
  ), owed as (
    select c.id as assoc_id, c.name, c.currency, c.fee_amount, c.period, c.due, c.month_fr, m.id as member_id, m.user_id, m.full_name,
           coalesce(mc.fee_amount, c.fee_amount) - coalesce((select sum(t.amount) from transactions t
              where t.member_id = m.id and t.category = 'Cotisations' and t.period = c.period), 0) as remaining
    from cal c join members m on m.association_id = c.id
    left join member_categories mc on mc.id = m.category_id
    where m.active and not m.pending and m.user_id is not null
      and to_char(c.dues_start, 'YYYY-MM') <= c.period and to_char(m.joined_on, 'YYYY-MM') <= c.period
      and p_date in (c.due - 3, c.due, c.due + 7)
  )
  select s.endpoint, s.p256dh, s.auth,
         o.name,
         case when p_date = o.due - 3 then format('Votre cotisation de %s (%s) est à régler avant le %s.', o.month_fr, fmt_money(o.remaining::bigint, o.currency), to_char(o.due, 'DD/MM'))
              when p_date = o.due then format('C''est aujourd''hui l''échéance de votre cotisation : %s.', fmt_money(o.remaining::bigint, o.currency))
              else format('Votre cotisation de %s (%s) est en retard. Pensez à la régler auprès du trésorier.', o.month_fr, fmt_money(o.remaining::bigint, o.currency)) end,
         '#/a/' || o.assoc_id || '/m/' || o.member_id,
         'cotisation-' || o.assoc_id || '-' || o.period
  from owed o join push_subscriptions s on s.user_id = o.user_id
  where o.remaining > 0;
$$;
-- VillageLink 1.16 — Paiement des cotisations par mobile money (sans intermédiaire)
-- Le membre envoie l'argent avec son Wave / Orange Money / Free Money au numéro de réception
-- de l'association, puis le déclare. La cotisation ne compte qu'une fois confirmée par le trésorier
-- (ou le président, le vice-président, le trésorier de section). Rien ne s'efface.

-- 1. Numéros de réception de l'association
create table if not exists public.pay_numbers (
  association_id uuid primary key references public.associations(id) on delete cascade,
  holder     text not null default '' check (length(holder) <= 80),
  wave       text not null default '' check (wave   ~ '^(\+?[0-9 ]{8,20})?$'),
  orange     text not null default '' check (orange ~ '^(\+?[0-9 ]{8,20})?$'),
  free       text not null default '' check (free   ~ '^(\+?[0-9 ]{8,20})?$'),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.pay_numbers enable row level security;
create policy pay_numbers_select on public.pay_numbers for select to authenticated
  using (is_member(association_id));
grant select on public.pay_numbers to authenticated;

-- Seuls le président et le trésorier changent les numéros ; chaque changement va au journal (visible de tous).
create or replace function public.set_pay_numbers(p_assoc uuid, p_holder text, p_wave text, p_orange text, p_free text)
returns void language plpgsql security definer set search_path = public as $$
declare h text := trim(coalesce(p_holder, '')); w text := trim(coalesce(p_wave, ''));
        o text := trim(coalesce(p_orange, '')); f text := trim(coalesce(p_free, ''));
begin
  if not has_role(p_assoc, array['president','tresorier']) then
    raise exception 'Seuls le président et le trésorier changent les numéros de paiement.';
  end if;
  if (w <> '' or o <> '' or f <> '') and length(h) < 2 then
    raise exception 'Indiquez le nom qui s''affiche chez Wave ou Orange Money pour ces numéros.';
  end if;
  insert into pay_numbers(association_id, holder, wave, orange, free, updated_by, updated_at)
  values (p_assoc, h, w, o, f, auth.uid(), now())
  on conflict (association_id) do update
    set holder = excluded.holder, wave = excluded.wave, orange = excluded.orange, free = excluded.free,
        updated_by = excluded.updated_by, updated_at = now();
  perform write_log(p_assoc, format('a changé les numéros de paiement mobile money : Wave %s, Orange Money %s, Free Money %s (au nom de %s).',
    coalesce(nullif(w, ''), 'aucun'), coalesce(nullif(o, ''), 'aucun'), coalesce(nullif(f, ''), 'aucun'), coalesce(nullif(h, ''), '—')));
end $$;
revoke execute on function public.set_pay_numbers(uuid, text, text, text, text) from public, anon;
grant execute on function public.set_pay_numbers(uuid, text, text, text, text) to authenticated;

-- 2. Déclarations de paiement
create table if not exists public.payment_claims (
  id             bigint generated always as identity primary key,
  association_id uuid not null references public.associations(id) on delete cascade,
  member_id      uuid not null references public.members(id) on delete restrict,
  period         text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount         bigint not null check (amount > 0 and amount <= 100000000),
  method         text not null check (method in ('Wave','Orange Money','Free Money')),
  sent_to        text not null default '',
  reference      text not null default '' check (length(reference) <= 60),
  status         text not null default 'pending' check (status in ('pending','confirmed','rejected','cancelled')),
  created_by     uuid references auth.users(id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now(),
  decided_by     uuid references auth.users(id) on delete set null,
  decided_label  text not null default '',
  decided_at     timestamptz,
  reason         text not null default '' check (length(reason) <= 200),
  transaction_id bigint references public.transactions(id) on delete restrict
);
create unique index if not exists claims_one_pending on public.payment_claims(member_id, period) where status = 'pending';
create index if not exists claims_assoc_idx on public.payment_claims(association_id, status, id desc);
create index if not exists claims_tx_idx on public.payment_claims(transaction_id);
alter table public.payment_claims enable row level security;
create policy claims_select on public.payment_claims for select to authenticated
  using (is_member(association_id));
grant select on public.payment_claims to authenticated;
-- Aucune écriture directe : tout passe par les fonctions ci-dessous.

create or replace function public.pfr(p text) returns text language sql immutable set search_path = public as $$
  select (array['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'])
         [substr(p, 6, 2)::int] || ' ' || substr(p, 1, 4);
$$;

-- Le membre déclare SON paiement (jamais celui d'un autre).
create or replace function public.declare_payment(p_member uuid, p_period text, p_amount bigint, p_method text, p_reference text)
returns bigint language plpgsql security definer set search_path = public as $$
declare m members; pn pay_numbers; dest text; cur text; nid bigint; ref text := trim(coalesce(p_reference, ''));
begin
  select * into m from members where id = p_member;
  if m.id is null or m.user_id is distinct from auth.uid() or not m.active or m.pending then
    raise exception 'Vous ne pouvez déclarer que votre propre paiement.';
  end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Choisissez le mois concerné.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Saisissez un montant supérieur à 0.'; end if;
  if p_method not in ('Wave','Orange Money','Free Money') then raise exception 'Mode de paiement inconnu.'; end if;
  if length(ref) > 60 then raise exception 'Référence trop longue.'; end if;
  select * into pn from pay_numbers where association_id = m.association_id;
  dest := case p_method when 'Wave' then pn.wave when 'Orange Money' then pn.orange else pn.free end;
  if coalesce(dest, '') = '' then raise exception 'L''association n''a pas de numéro % pour recevoir les cotisations.', p_method; end if;
  if exists (select 1 from payment_claims where member_id = m.id and period = p_period and status = 'pending') then
    raise exception 'Un paiement pour % est déjà en attente de confirmation.', pfr(p_period);
  end if;
  insert into payment_claims(association_id, member_id, period, amount, method, sent_to, reference, created_by)
  values (m.association_id, m.id, p_period, p_amount, p_method, dest || ' (' || pn.holder || ')', ref, auth.uid())
  returning id into nid;
  select currency into cur from associations where id = m.association_id;
  perform write_log(m.association_id, format('a déclaré avoir payé %s par %s pour %s%s. À confirmer par le trésorier.',
    fmt_money(p_amount, cur), p_method, pfr(p_period), case when ref <> '' then ' (réf. ' || ref || ')' else '' end));
  return nid;
end $$;

create or replace function public.cancel_payment_claim(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare r payment_claims;
begin
  select * into r from payment_claims where id = p_id for update;
  if r.id is null or r.created_by is distinct from auth.uid() then raise exception 'Déclaration introuvable.'; end if;
  if r.status <> 'pending' then raise exception 'Cette déclaration a déjà été traitée.'; end if;
  update payment_claims set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = p_id;
  perform write_log(r.association_id, format('a annulé sa déclaration de paiement pour %s.', pfr(r.period)));
end $$;

create or replace function public.can_collect_member(p_member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members t where t.id = p_member
                   and (has_role(t.association_id, array['tresorier','president','vice_president'])
                        or is_section_treasurer(t.id)));
$$;

-- Confirmer : après avoir vu l'argent arriver dans SON application Wave / Orange Money.
create or replace function public.confirm_payment_claim(p_id bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare r payment_claims; tid bigint;
begin
  select * into r from payment_claims where id = p_id for update;
  if r.id is null or not can_collect_member(r.member_id) then
    raise exception 'Seuls le trésorier, le président, le vice-président ou le trésorier de section confirment un paiement.';
  end if;
  if r.status <> 'pending' then raise exception 'Cette déclaration a déjà été traitée.'; end if;
  insert into transactions(association_id, kind, category, amount, occurred_on, description, member_id, period, payment_method, comment)
  values (r.association_id, 'in', 'Cotisations', r.amount, r.created_at::date, 'Cotisation de ' || pfr(r.period), r.member_id, r.period, r.method,
          'Payé par ' || r.method || ' au ' || r.sent_to || case when r.reference <> '' then ', réf. ' || r.reference else '' end || '. Déclaré par le membre.')
  returning id into tid;
  update payment_claims set status = 'confirmed', decided_by = auth.uid(), decided_label = actor_label(r.association_id),
         decided_at = now(), transaction_id = tid where id = p_id;
  return tid;
end $$;

create or replace function public.reject_payment_claim(p_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare r payment_claims; why text := trim(coalesce(p_reason, '')); who text;
begin
  select * into r from payment_claims where id = p_id for update;
  if r.id is null or not can_collect_member(r.member_id) then
    raise exception 'Seuls le trésorier, le président, le vice-président ou le trésorier de section refusent un paiement.';
  end if;
  if r.status <> 'pending' then raise exception 'Cette déclaration a déjà été traitée.'; end if;
  if length(why) < 3 then raise exception 'Indiquez pourquoi (par exemple : rien reçu sur Wave).'; end if;
  if length(why) > 200 then raise exception 'Motif trop long.'; end if;
  update payment_claims set status = 'rejected', decided_by = auth.uid(), decided_label = actor_label(r.association_id),
         decided_at = now(), reason = why where id = p_id;
  select full_name into who from members where id = r.member_id;
  perform write_log(r.association_id, format('a refusé le paiement déclaré par %s pour %s. Motif : %s', who, pfr(r.period), why));
end $$;

revoke execute on function public.declare_payment(uuid, text, bigint, text, text) from public, anon;
revoke execute on function public.cancel_payment_claim(bigint) from public, anon;
revoke execute on function public.confirm_payment_claim(bigint) from public, anon;
revoke execute on function public.reject_payment_claim(bigint, text) from public, anon;
revoke execute on function public.can_collect_member(uuid) from public, anon;
grant execute on function public.declare_payment(uuid, text, bigint, text, text) to authenticated;
grant execute on function public.cancel_payment_claim(bigint) to authenticated;
grant execute on function public.confirm_payment_claim(bigint) to authenticated;
grant execute on function public.reject_payment_claim(bigint, text) to authenticated;
grant execute on function public.can_collect_member(uuid) to authenticated;
-- VillageLink 1.16b — Lien de paiement Wave (ouvre Wave avec le montant déjà rempli)
alter table public.pay_numbers add column if not exists wave_link text not null default ''
  check (wave_link ~ '^(https://pay\.wave\.com/m/[A-Za-z0-9_-]{4,40}/c/[a-z]{2}/)?$');

create or replace function public.set_pay_numbers(p_assoc uuid, p_holder text, p_wave text, p_orange text, p_free text, p_wave_link text)
returns void language plpgsql security definer set search_path = public as $$
declare l text := trim(coalesce(p_wave_link, ''));
begin
  l := split_part(split_part(l, '?', 1), '#', 1);
  if l <> '' and right(l, 1) <> '/' then l := l || '/'; end if;
  if l <> '' and l !~ '^https://pay\.wave\.com/m/[A-Za-z0-9_-]{4,40}/c/[a-z]{2}/$' then
    raise exception 'Le lien Wave doit commencer par https://pay.wave.com/m/ (copiez-le depuis Wave : Envoi de lien).';
  end if;
  perform public.set_pay_numbers(p_assoc, p_holder, p_wave, p_orange, p_free);
  update pay_numbers set wave_link = l where association_id = p_assoc;
  if l <> '' then perform write_log(p_assoc, format('a enregistré le lien de paiement Wave %s.', l)); end if;
end $$;
revoke execute on function public.set_pay_numbers(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.set_pay_numbers(uuid, text, text, text, text, text) to authenticated;
-- VillageLink 1.17 — Dispense temporaire de cotisation
-- Règle courante : un membre sans travail (au village ou au pays) ne cotise pas pendant cette période.
-- Pendant la dispense, aucun mois n'est dû ni relancé ; avant et après, il cotise normalement.
-- Seul le bureau l'accorde ; chaque dispense va au journal. Le motif n'est lisible que par le bureau.
create table if not exists public.member_exemptions (
  id             bigint generated always as identity primary key,
  association_id uuid not null references public.associations(id) on delete cascade,
  member_id      uuid not null references public.members(id) on delete cascade,
  from_period    text not null check (from_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  to_period      text check (to_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  reason         text not null default '' check (length(reason) <= 120),
  created_by     uuid references auth.users(id) on delete set null default auth.uid(),
  created_label  text not null default '',
  created_at     timestamptz not null default now(),
  ended_label    text not null default '',
  constraint exemption_order check (to_period is null or to_period >= from_period)
);
create index if not exists exemptions_member_idx on public.member_exemptions(member_id, from_period);
create index if not exists exemptions_assoc_idx on public.member_exemptions(association_id);
alter table public.member_exemptions enable row level security;
create policy exemptions_select on public.member_exemptions for select to authenticated
  using (is_member(association_id));
revoke all on public.member_exemptions from anon, authenticated;
grant select (id, association_id, member_id, from_period, to_period, created_label, created_at, ended_label)
  on public.member_exemptions to authenticated;

create or replace function public.is_exempt(p_member uuid, p_period text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from member_exemptions e where e.member_id = p_member
                   and e.from_period <= p_period and (e.to_period is null or e.to_period >= p_period));
$$;

-- Motifs : réservés au bureau
create or replace function public.exemption_reasons(p_assoc uuid) returns table(id bigint, reason text)
language sql stable security definer set search_path = public as $$
  select e.id, e.reason from member_exemptions e
  where e.association_id = p_assoc and has_role(p_assoc, array['president','vice_president','secretaire','tresorier']);
$$;

create or replace function public.grant_exemption(p_member uuid, p_from text, p_to text, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare m members; t text := nullif(trim(coalesce(p_to, '')), ''); why text := trim(coalesce(p_reason, '')); nid bigint;
begin
  select * into m from members where id = p_member;
  if m.id is null or not has_role(m.association_id, array['president','vice_president','secretaire','tresorier']) then
    raise exception 'Seul le bureau peut dispenser un membre de cotisation.';
  end if;
  if not m.active or m.pending then raise exception 'Ce membre n''est pas actif.'; end if;
  if p_from !~ '^\d{4}-(0[1-9]|1[0-2])$' or (t is not null and t !~ '^\d{4}-(0[1-9]|1[0-2])$') then raise exception 'Mois invalide.'; end if;
  if t is not null and t < p_from then raise exception 'Le mois de fin doit venir après le mois de début.'; end if;
  if length(why) < 3 then raise exception 'Indiquez le motif (par exemple : sans travail, au village).'; end if;
  if length(why) > 120 then raise exception 'Motif trop long.'; end if;
  if exists (select 1 from member_exemptions e where e.member_id = m.id
               and e.from_period <= coalesce(t, '9999-12') and coalesce(e.to_period, '9999-12') >= p_from) then
    raise exception 'Ce membre a déjà une dispense sur cette période.';
  end if;
  insert into member_exemptions(association_id, member_id, from_period, to_period, reason, created_by, created_label)
  values (m.association_id, m.id, p_from, t, why, auth.uid(), actor_label(m.association_id)) returning id into nid;
  perform write_log(m.association_id, format('a dispensé %s de cotisation à partir de %s%s.', m.full_name, pfr(p_from),
    case when t is null then ' (jusqu''à nouvel ordre)' else ' jusqu''à ' || pfr(t) end));
  return nid;
end $$;

-- Fin de dispense : dernier mois dispensé (le membre recotise le mois suivant)
create or replace function public.end_exemption(p_id bigint, p_last text) returns void
language plpgsql security definer set search_path = public as $$
declare e member_exemptions; who text;
begin
  select * into e from member_exemptions where id = p_id for update;
  if e.id is null or not has_role(e.association_id, array['president','vice_president','secretaire','tresorier']) then
    raise exception 'Seul le bureau peut mettre fin à une dispense.';
  end if;
  if p_last !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Mois invalide.'; end if;
  if p_last < e.from_period then raise exception 'Le dernier mois dispensé ne peut pas être avant le début de la dispense.'; end if;
  if e.to_period is not null and p_last > e.to_period then raise exception 'La dispense finit déjà avant ce mois.'; end if;
  update member_exemptions set to_period = p_last, ended_label = actor_label(e.association_id) where id = p_id;
  select full_name into who from members where id = e.member_id;
  perform write_log(e.association_id, format('a mis fin à la dispense de %s (dernier mois dispensé : %s).', who, pfr(p_last)));
end $$;

revoke execute on function public.is_exempt(uuid, text) from public, anon;
revoke execute on function public.exemption_reasons(uuid) from public, anon;
revoke execute on function public.grant_exemption(uuid, text, text, text) from public, anon;
revoke execute on function public.end_exemption(bigint, text) from public, anon;
grant execute on function public.is_exempt(uuid, text) to authenticated;
grant execute on function public.exemption_reasons(uuid) to authenticated;
grant execute on function public.grant_exemption(uuid, text, text, text) to authenticated;
grant execute on function public.end_exemption(bigint, text) to authenticated;

-- Les rappels automatiques sautent les mois dispensés
create or replace function public.due_reminders(p_date date)
returns table(endpoint text, p256dh text, auth text, title text, body text, url text, tag text)
language sql stable security definer set search_path = public as $$
  with cal as (
    select distinct on (a.id, to_char(r.ref, 'YYYY-MM')) a.*, to_char(r.ref, 'YYYY-MM') as period,
           make_date(extract(year from r.ref)::int, extract(month from r.ref)::int, a.fee_due_day) as due,
           (array['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'])[extract(month from r.ref)::int] as month_fr
    from associations a cross join (values (p_date - 7), (p_date), (p_date + 3)) r(ref)
    where a.fee_amount > 0 or exists (select 1 from member_categories x where x.association_id = a.id and x.fee_amount > 0)
  ), owed as (
    select c.id as assoc_id, c.name, c.currency, c.fee_amount, c.period, c.due, c.month_fr, m.id as member_id, m.user_id, m.full_name,
           coalesce(mc.fee_amount, c.fee_amount) - coalesce((select sum(t.amount) from transactions t
              where t.member_id = m.id and t.category = 'Cotisations' and t.period = c.period), 0) as remaining
    from cal c join members m on m.association_id = c.id
    left join member_categories mc on mc.id = m.category_id
    where m.active and not m.pending and m.user_id is not null
      and to_char(c.dues_start, 'YYYY-MM') <= c.period and to_char(m.joined_on, 'YYYY-MM') <= c.period
      and p_date in (c.due - 3, c.due, c.due + 7)
      and not public.is_exempt(m.id, c.period)
  )
  select s.endpoint, s.p256dh, s.auth,
         o.name,
         case when p_date = o.due - 3 then format('Votre cotisation de %s (%s) est à régler avant le %s.', o.month_fr, fmt_money(o.remaining::bigint, o.currency), to_char(o.due, 'DD/MM'))
              when p_date = o.due then format('C''est aujourd''hui l''échéance de votre cotisation : %s.', fmt_money(o.remaining::bigint, o.currency))
              else format('Votre cotisation de %s (%s) est en retard. Pensez à la régler auprès du trésorier.', o.month_fr, fmt_money(o.remaining::bigint, o.currency)) end,
         '#/a/' || o.assoc_id || '/m/' || o.member_id,
         'cotisation-' || o.assoc_id || '-' || o.period
  from owed o join push_subscriptions s on s.user_id = o.user_id
  where o.remaining > 0;
$$;
-- VillageLink 1.18 — Supprimer son compte depuis l'application (exigence Google Play)
-- Le compte de connexion disparaît. Les écritures du registre restent (elles appartiennent à
-- l'association) : seul leur lien vers le compte est effacé. La fiche de membre reste dans
-- l'association, sans compte lié ; le bureau peut la retirer.

-- Le registre reste intouchable, sauf une chose : effacer le lien vers un compte supprimé.
create or replace function public.forbid_change() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'transactions' then
    if old.created_by is not null and new.created_by is null
       and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
      return new;
    end if;
  end if;
  raise exception 'Cette ligne est définitive. Corrigez par une contre-écriture.' using errcode = '42501';
end $$;

create or replace function public.delete_my_account(p_confirm text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); bad text;
begin
  if uid is null then raise exception 'Connectez-vous d''abord.'; end if;
  if upper(trim(coalesce(p_confirm, ''))) <> 'SUPPRIMER' then
    raise exception 'Tapez SUPPRIMER pour confirmer.';
  end if;
  -- Une association avec d'autres membres doit garder un président qui a un compte.
  select string_agg(a.name, ', ') into bad
  from members m join associations a on a.id = m.association_id
  where m.user_id = uid and m.role = 'president' and m.active and not m.pending
    and exists (select 1 from members o where o.association_id = m.association_id and o.id <> m.id and o.active and not o.pending)
    and not exists (select 1 from members p where p.association_id = m.association_id and p.id <> m.id
                      and p.role = 'president' and p.active and not p.pending and p.user_id is not null);
  if bad is not null then
    raise exception 'Vous êtes le seul président de « % ». Nommez un autre président avant de supprimer votre compte.', bad;
  end if;
  perform write_log(m.association_id, format('%s a supprimé son compte VillageLink. Sa fiche de membre et l''historique restent.', m.full_name))
  from members m where m.user_id = uid and m.active and not m.pending;
  perform set_config('vl.system', 'on', true);
  delete from members where user_id = uid and pending
    and not exists (select 1 from transactions t where t.member_id = members.id)
    and not exists (select 1 from payment_claims c where c.member_id = members.id);
  delete from push_subscriptions where user_id = uid;
  delete from auth.users where id = uid;
  perform set_config('vl.system', '', true);
end $$;
revoke execute on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;
-- VillageLink 1.19 — Essai gratuit et abonnement
-- Chaque association a 60 jours d'essai. Ensuite, l'abonnement se paie à VillageLink (Wave),
-- le propriétaire de VillageLink l'active. Sans abonnement : 7 jours de grâce, puis LECTURE SEULE :
-- tout reste visible (caisse, historique, membres), mais on ne peut plus rien enregistrer.
-- Rien n'est jamais supprimé. Plans : 'decouverte' = essai, 'association' = Village, 'federation' = Diaspora.

alter table public.associations add column if not exists trial_ends date not null default (current_date + 60);
alter table public.associations add column if not exists paid_until date;


-- Les dates d'essai et d'abonnement ne se changent que par VillageLink.
create or replace function public.associations_guard() returns trigger
language plpgsql as $$
begin
  if new.invite_code <> old.invite_code and coalesce(current_setting('vl.system', true), '') <> 'on' then
    raise exception 'Le code d''invitation se change avec la fonction prévue.';
  end if;
  if (new.plan <> old.plan or new.trial_ends is distinct from old.trial_ends or new.paid_until is distinct from old.paid_until)
     and coalesce(current_setting('vl.system', true), '') <> 'on' then
    raise exception 'L''offre se change par VillageLink.';
  end if;
  return new;
end $$;

-- État de l'association : trial | active | grace | readonly
create or replace function public.assoc_status(p_assoc uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when a.paid_until is not null and a.paid_until >= current_date then 'active'
    when a.paid_until is null and a.trial_ends >= current_date then 'trial'
    when greatest(coalesce(a.paid_until, a.trial_ends), a.trial_ends) + 7 >= current_date then 'grace'
    else 'readonly' end
  from associations a where a.id = p_assoc;
$$;
revoke execute on function public.assoc_status(uuid) from public, anon;
grant execute on function public.assoc_status(uuid) to authenticated;

-- Bloque les nouvelles écritures d'une association en lecture seule.
create or replace function public.enforce_subscription() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('vl.system', true), '') = 'on' then return new; end if;
  if assoc_status(new.association_id) = 'readonly' then
    raise exception 'L’essai gratuit de VillageLink est terminé : l’association est en lecture seule. Le président peut activer l’abonnement dans Plus → Abonnement.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.enforce_subscription() from public, anon, authenticated;

do $$ declare t text; begin
  foreach t in array array['transactions','payment_claims','expense_requests','members','projects','project_updates',
                           'announcements','meetings','polls','documents','collections','member_exemptions'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists zz_subscription on public.%I', t);
      execute format('create trigger zz_subscription before insert on public.%I for each row execute function public.enforce_subscription()', t);
    end if;
  end loop;
end $$;


-- Formule Village : sans sections, catégories de cotisation ni plusieurs monnaies, 50 membres au plus.
-- Pendant l'essai (plan 'decouverte') et en formule Diaspora ('federation') : tout est inclus.
create or replace function public.enforce_plan_features() returns trigger
language plpgsql security definer set search_path = public as $$
declare a associations;
begin
  if coalesce(current_setting('vl.system', true), '') = 'on' then return new; end if;
  select * into a from associations where id = new.association_id;
  if a.plan is distinct from 'association' then return new; end if;
  if tg_table_name in ('sections', 'member_categories') then
    raise exception 'Les sections et les catégories de cotisation sont réservées à la formule Diaspora (Plus → Abonnement).' using errcode = '42501';
  end if;
  if tg_table_name = 'members' then
    if (select count(*) from members m where m.association_id = new.association_id and m.active) >= 50 then
      raise exception 'La formule Village est limitée à 50 membres. Passez à la formule Diaspora (Plus → Abonnement).' using errcode = '42501';
    end if;
    return new;
  end if;
  if tg_table_name in ('transactions', 'expense_requests') then
    if coalesce(new.orig_currency, '') not in ('', a.currency) then
      raise exception 'Les paiements en plusieurs monnaies sont réservés à la formule Diaspora (Plus → Abonnement).' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.enforce_plan_features() from public, anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['sections','member_categories','members','transactions','expense_requests'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists zz_plan_features on public.%I', t);
      execute format('create trigger zz_plan_features before insert on public.%I for each row execute function public.enforce_plan_features()', t);
    end if;
  end loop;
end $$;

-- Demandes d'abonnement (le président déclare avoir payé VillageLink ; le propriétaire active).
create table if not exists public.subscription_requests (
  id             bigint generated always as identity primary key,
  association_id uuid not null references public.associations(id) on delete cascade,
  plan           text not null check (plan in ('association','federation')),
  months         int not null check (months in (1, 12)),
  amount         bigint not null check (amount > 0 and amount <= 10000000),
  reference      text not null default '' check (length(reference) <= 60),
  status         text not null default 'pending' check (status in ('pending','activated','rejected')),
  created_by     uuid references auth.users(id) on delete set null default auth.uid(),
  created_label  text not null default '',
  created_at     timestamptz not null default now(),
  decided_at     timestamptz,
  note           text not null default '' check (length(note) <= 200)
);
create index if not exists subreq_assoc_idx on public.subscription_requests(association_id, id desc);
alter table public.subscription_requests enable row level security;
drop policy if exists subreq_select on public.subscription_requests;
create policy subreq_select on public.subscription_requests for select to authenticated
  using (is_member(association_id) or exists (select 1 from app_admins where user_id = auth.uid()));
grant select on public.subscription_requests to authenticated;

create or replace function public.request_subscription(p_assoc uuid, p_plan text, p_months int, p_amount bigint, p_reference text)
returns bigint language plpgsql security definer set search_path = public as $$
declare nid bigint; ref text := trim(coalesce(p_reference, ''));
begin
  if not has_role(p_assoc, array['president','vice_president','tresorier']) then
    raise exception 'Seuls le président, le vice-président et le trésorier gèrent l’abonnement.';
  end if;
  if p_plan not in ('association','federation') or p_months not in (1, 12) or p_amount is null or p_amount <= 0 then
    raise exception 'Formule invalide.';
  end if;
  if length(ref) > 60 then raise exception 'Référence trop longue.'; end if;
  if exists (select 1 from subscription_requests where association_id = p_assoc and status = 'pending') then
    raise exception 'Une demande est déjà en attente de validation par VillageLink.';
  end if;
  insert into subscription_requests(association_id, plan, months, amount, reference, created_label)
  values (p_assoc, p_plan, p_months, p_amount, ref, actor_label(p_assoc)) returning id into nid;
  perform write_log(p_assoc, format('a déclaré avoir payé l’abonnement VillageLink (%s, %s) : %s%s. En attente de validation.',
    case p_plan when 'association' then 'formule Village' else 'formule Diaspora' end,
    case p_months when 12 then '1 an' else '1 mois' end, fmt_money(p_amount, 'XOF'),
    case when ref <> '' then ' (réf. ' || ref || ')' else '' end));
  return nid;
end $$;
revoke execute on function public.request_subscription(uuid, text, int, bigint, text) from public, anon;
grant execute on function public.request_subscription(uuid, text, int, bigint, text) to authenticated;

-- Réservé au propriétaire de VillageLink : activer, refuser, prolonger l'essai.
create or replace function public.owner_activate(p_request bigint, p_until date) returns void
language plpgsql security definer set search_path = public as $$
declare r subscription_requests;
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  select * into r from subscription_requests where id = p_request for update;
  if r.id is null or r.status <> 'pending' then raise exception 'Demande introuvable ou déjà traitée.'; end if;
  if p_until is null or p_until < current_date then raise exception 'Date de fin invalide.'; end if;
  perform set_config('vl.system', 'on', true);
  update associations set plan = r.plan, paid_until = p_until where id = r.association_id;
  update subscription_requests set status = 'activated', decided_at = now() where id = r.id;
  insert into activity_log(association_id, actor_id, actor_label, message)
  values (r.association_id, null, 'VillageLink', format('a activé l’abonnement (%s) jusqu’au %s. Merci !',
    case r.plan when 'association' then 'formule Village' else 'formule Diaspora' end, to_char(p_until, 'DD/MM/YYYY')));
  perform set_config('vl.system', '', true);
end $$;

create or replace function public.owner_reject(p_request bigint, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare r subscription_requests; why text := trim(coalesce(p_note, ''));
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  select * into r from subscription_requests where id = p_request for update;
  if r.id is null or r.status <> 'pending' then raise exception 'Demande introuvable ou déjà traitée.'; end if;
  if length(why) < 3 then raise exception 'Indiquez le motif.'; end if;
  update subscription_requests set status = 'rejected', decided_at = now(), note = left(why, 200) where id = r.id;
  insert into activity_log(association_id, actor_id, actor_label, message)
  values (r.association_id, null, 'VillageLink', format('n’a pas pu valider le paiement de l’abonnement. Motif : %s', why));
end $$;

create or replace function public.owner_set_dates(p_assoc uuid, p_trial_ends date, p_paid_until date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  perform set_config('vl.system', 'on', true);
  update associations set trial_ends = coalesce(p_trial_ends, trial_ends), paid_until = p_paid_until where id = p_assoc;
  perform set_config('vl.system', '', true);
end $$;

create or replace function public.owner_subscriptions() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  return jsonb_build_object(
    'requests', coalesce((select jsonb_agg(row_to_json(x) order by x.id) from (
        select r.*, a.name as assoc_name from subscription_requests r join associations a on a.id = r.association_id
        where r.status = 'pending') x), '[]'::jsonb),
    'assocs', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'plan', a.plan,
        'trial_ends', a.trial_ends, 'paid_until', a.paid_until, 'status', assoc_status(a.id),
        'members', (select count(*) from members m where m.association_id = a.id and m.active and not m.pending))
        order by coalesce(a.paid_until, a.trial_ends)) from associations a), '[]'::jsonb));
end $$;

revoke execute on function public.owner_activate(bigint, date) from public, anon;
revoke execute on function public.owner_reject(bigint, text) from public, anon;
revoke execute on function public.owner_set_dates(uuid, date, date) from public, anon;
revoke execute on function public.owner_subscriptions() from public, anon;
grant execute on function public.owner_activate(bigint, date) to authenticated;
grant execute on function public.owner_reject(bigint, text) to authenticated;
grant execute on function public.owner_set_dates(uuid, date, date) to authenticated;
grant execute on function public.owner_subscriptions() to authenticated;
-- VillageLink 1.19b — Corrections de l'audit de sécurité du 28 octobre 2026
-- 1. Les membres doivent pouvoir lire les demandes d'abonnement de leur association
--    (la règle interrogeait app_admins, table illisible pour eux : erreur pour tous).
drop policy if exists subreq_select on public.subscription_requests;
create policy subreq_select on public.subscription_requests for select to authenticated
  using (is_member(association_id) or am_owner());

-- 2. Aucun droit d'écriture direct sur ces tables (tout passe par les fonctions contrôlées),
--    et aucun droit pour les visiteurs non connectés.
revoke all on public.pay_numbers, public.payment_claims, public.subscription_requests from anon;
revoke insert, update, delete, truncate, references, trigger
  on public.pay_numbers, public.payment_claims, public.subscription_requests from authenticated;

-- 3. Chemin de recherche figé pour les deux fonctions de garde.
alter function public.forbid_change() set search_path = public;
alter function public.associations_guard() set search_path = public;

-- ---------------------------------------------------------------------
-- Tâche planifiée des rappels (version 1.13b)
-- Chaque jour à 9 h UTC (9 h à Dakar), pg_cron appelle la fonction « send-reminders ».
-- Le secret partagé est lu dans le coffre (Vault, nom « vl_cron_secret ») : jamais dans le code.
-- Sur une base neuve : créer d'abord ce secret dans Vault, puis lancer ce bloc.
-- ---------------------------------------------------------------------
create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.schedule('villagelink-rappels', '0 9 * * *', $c$
  select net.http_post(
    url := 'https://ncghmfwfnzgdddnqgnnl.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'vl_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$c$);

-- VillageLink 2.1 — Blocage d'une association par le propriétaire

alter table public.associations add column if not exists blocked_at timestamptz;
alter table public.associations add column if not exists blocked_reason text;

-- Le blocage ne se change que par VillageLink (fonctions owner_block / owner_unblock).
create or replace function public.associations_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.invite_code <> old.invite_code and coalesce(current_setting('vl.system', true), '') <> 'on' then
    raise exception 'Le code d''invitation se change avec la fonction prévue.';
  end if;
  if (new.plan <> old.plan or new.trial_ends is distinct from old.trial_ends or new.paid_until is distinct from old.paid_until
      or new.blocked_at is distinct from old.blocked_at or new.blocked_reason is distinct from old.blocked_reason)
     and coalesce(current_setting('vl.system', true), '') <> 'on' then
    raise exception 'L''offre se change par VillageLink.';
  end if;
  return new;
end $$;

-- État : blocked | trial | active | grace | readonly
create or replace function public.assoc_status(p_assoc uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when a.blocked_at is not null then 'blocked'
    when a.paid_until is not null and a.paid_until >= current_date then 'active'
    when a.paid_until is null and a.trial_ends >= current_date then 'trial'
    when greatest(coalesce(a.paid_until, a.trial_ends), a.trial_ends) + 7 >= current_date then 'grace'
    else 'readonly' end
  from associations a where a.id = p_assoc;
$$;

create or replace function public.enforce_subscription() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text; why text;
begin
  if coalesce(current_setting('vl.system', true), '') = 'on' then return new; end if;
  st := assoc_status(new.association_id);
  if st = 'blocked' then
    select blocked_reason into why from associations where id = new.association_id;
    raise exception 'Association suspendue par VillageLink : %. Écrivez à contact@villagelinkafrica.com.', coalesce(why, 'contactez VillageLink') using errcode = '42501';
  elsif st = 'readonly' then
    raise exception 'L’essai gratuit de VillageLink est terminé : l’association est en lecture seule. Le président peut activer l’abonnement dans Plus → Abonnement.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.enforce_subscription() from public, anon, authenticated;

create or replace function public.owner_block(p_assoc uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare why text := trim(coalesce(p_reason, ''));
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  if length(why) < 3 then raise exception 'Indiquez le motif.'; end if;
  if not exists (select 1 from associations where id = p_assoc) then raise exception 'Association introuvable.'; end if;
  perform set_config('vl.system', 'on', true);
  update associations set blocked_at = now(), blocked_reason = left(why, 200) where id = p_assoc;
  insert into activity_log(association_id, actor_id, actor_label, message)
  values (p_assoc, null, 'VillageLink', format('a suspendu l’association. Motif : %s', left(why, 200)));
  perform set_config('vl.system', '', true);
end $$;

create or replace function public.owner_unblock(p_assoc uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  perform set_config('vl.system', 'on', true);
  update associations set blocked_at = null, blocked_reason = null where id = p_assoc and blocked_at is not null;
  if found then
    insert into activity_log(association_id, actor_id, actor_label, message)
    values (p_assoc, null, 'VillageLink', 'a levé la suspension. L’association est de nouveau active.');
  end if;
  perform set_config('vl.system', '', true);
end $$;

create or replace function public.owner_subscriptions() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  return jsonb_build_object(
    'requests', coalesce((select jsonb_agg(row_to_json(x) order by x.id) from (
        select r.*, a.name as assoc_name from subscription_requests r join associations a on a.id = r.association_id
        where r.status = 'pending') x), '[]'::jsonb),
    'assocs', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'plan', a.plan,
        'trial_ends', a.trial_ends, 'paid_until', a.paid_until, 'status', assoc_status(a.id),
        'blocked_reason', a.blocked_reason,
        'members', (select count(*) from members m where m.association_id = a.id and m.active and not m.pending))
        order by coalesce(a.paid_until, a.trial_ends)) from associations a), '[]'::jsonb));
end $$;

revoke execute on function public.owner_block(uuid, text) from public, anon;
revoke execute on function public.owner_unblock(uuid) from public, anon;
grant execute on function public.owner_block(uuid, text) to authenticated;
grant execute on function public.owner_unblock(uuid) to authenticated;

-- VillageLink 2.2 — Photo de couverture de l'association
-- Qui peut la changer : président, vice-président, secrétaire. Tout membre la voit.

alter table public.associations add column if not exists cover_path text;

create or replace function public.set_cover(p_assoc uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(p_assoc, array['president','vice_president','secretaire']) then
    raise exception 'Réservé au président, au vice-président et au secrétaire.';
  end if;
  if assoc_status(p_assoc) in ('blocked','readonly') then
    raise exception 'L''association est en lecture seule.';
  end if;
  if p_path is not null and left(p_path, length(p_assoc::text) + 1) <> p_assoc::text || '/' then
    raise exception 'Chemin de photo invalide.';
  end if;
  update associations set cover_path = p_path where id = p_assoc;
end $$;
revoke execute on function public.set_cover(uuid, text) from public, anon;
grant execute on function public.set_cover(uuid, text) to authenticated;

-- Bucket privé « covers » (2 Mo maximum, images seulement)
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('covers', 'covers', false, 2097152, array['image/jpeg','image/png','image/webp'])
    on conflict (id) do nothing;
    execute 'drop policy if exists covers_read on storage.objects';
    execute $p$create policy covers_read on storage.objects for select to authenticated
      using (bucket_id = 'covers' and public.is_member(((storage.foldername(name))[1])::uuid))$p$;
    execute 'drop policy if exists covers_write on storage.objects';
    execute $p$create policy covers_write on storage.objects for insert to authenticated
      with check (bucket_id = 'covers'
        and public.has_role(((storage.foldername(name))[1])::uuid, array['president','vice_president','secretaire']))$p$;
    execute 'drop policy if exists covers_delete on storage.objects';
    execute $p$create policy covers_delete on storage.objects for delete to authenticated
      using (bucket_id = 'covers'
        and public.has_role(((storage.foldername(name))[1])::uuid, array['president','vice_president','secretaire']))$p$;
  end if;
end $$;

-- VillageLink 2.2 — Renforcements de sécurité
-- 1. Limite d'essais du code d'invitation (8 essais ratés par 15 minutes et par compte).
-- 2. assoc_status et is_exempt ne répondent qu'aux membres de l'association (ou au propriétaire,
--    ou aux tâches du système : alertes automatiques, déclencheurs).

create table if not exists public.join_attempts (
  id      bigint generated always as identity primary key,
  user_id uuid not null,
  at      timestamptz not null default now()
);
alter table public.join_attempts enable row level security;
revoke all on public.join_attempts from anon, authenticated;
create index if not exists join_attempts_user_idx on public.join_attempts (user_id, at);

create or replace function public.join_association(p_code text, p_full_name text, p_phone text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare a uuid; m uuid; digits text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g');
begin
  if auth.uid() is null then raise exception 'Connexion requise.'; end if;
  if length(trim(coalesce(p_full_name,''))) < 2 then raise exception 'Saisissez votre nom complet.'; end if;
  delete from join_attempts where at < now() - interval '1 day';
  if (select count(*) from join_attempts where user_id = auth.uid() and at > now() - interval '15 minutes') >= 8 then
    raise exception 'Trop d’essais. Réessayez dans 15 minutes.';
  end if;
  select id into a from associations where invite_code = upper(trim(p_code));
  if a is null then
    insert into join_attempts(user_id) values (auth.uid());
    return null;   -- code inconnu : l'essai est gardé, l'application affiche le message
  end if;
  if exists (select 1 from members where association_id = a and user_id = auth.uid()) then
    return a;
  end if;
  perform set_config('vl.system', 'on', true);
  if length(digits) >= 8 then
    select id into m from members
     where association_id = a and user_id is null and role = 'membre' and active
       and right(regexp_replace(phone, '\D', '', 'g'), 9) = right(digits, 9)
     limit 1;
  end if;
  if m is not null then
    update members set user_id = auth.uid(), pending = true where id = m;
  else
    insert into members(association_id, user_id, full_name, phone, role, pending, created_by_join)
    values (a, auth.uid(), left(trim(p_full_name), 120), left(trim(p_phone), 40), 'membre', true, true);
  end if;
  perform set_config('vl.system', 'off', true);
  perform write_log(a, format('a demandé à rejoindre l''association (%s).', left(trim(p_full_name), 120)));
  return a;
end $$;

create or replace function public.assoc_status(p_assoc uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when a.blocked_at is not null then 'blocked'
    when a.paid_until is not null and a.paid_until >= current_date then 'active'
    when a.paid_until is null and a.trial_ends >= current_date then 'trial'
    when greatest(coalesce(a.paid_until, a.trial_ends), a.trial_ends) + 7 >= current_date then 'grace'
    else 'readonly' end
  from associations a
  where a.id = p_assoc
    and (auth.uid() is null or is_member(p_assoc) or am_owner()
         or coalesce(current_setting('vl.system', true), '') = 'on');
$$;

create or replace function public.is_exempt(p_member uuid, p_period text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from member_exemptions e where e.member_id = p_member
                   and e.from_period <= p_period and (e.to_period is null or e.to_period >= p_period)
                   and (auth.uid() is null or is_member(e.association_id) or am_owner()
                        or coalesce(current_setting('vl.system', true), '') = 'on'));
$$;

-- v2.2.3 : monnaie verrouillée dès qu’il y a des montants
create or replace function public.associations_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.invite_code <> old.invite_code and coalesce(current_setting('vl.system', true), '') <> 'on' then
    raise exception 'Le code d''invitation se change avec la fonction prévue.';
  end if;
  if (new.plan <> old.plan or new.trial_ends is distinct from old.trial_ends or new.paid_until is distinct from old.paid_until
      or new.blocked_at is distinct from old.blocked_at or new.blocked_reason is distinct from old.blocked_reason)
     and coalesce(current_setting('vl.system', true), '') <> 'on' then
    raise exception 'L''offre se change par VillageLink.';
  end if;
  if new.currency <> old.currency and coalesce(current_setting('vl.system', true), '') <> 'on'
     and (exists (select 1 from transactions where association_id = old.id)
       or exists (select 1 from expense_requests where association_id = old.id)
       or exists (select 1 from payment_claims where association_id = old.id)
       or exists (select 1 from collections where association_id = old.id)
       or exists (select 1 from projects where association_id = old.id)) then
    raise exception 'La monnaie ne peut plus changer : l''association a déjà des montants enregistrés dans cette monnaie.';
  end if;
  return new;
end $$;

-- v2.2.3 : contacts_et_confirmation
-- (1) Confirmation d'un paiement déclaré : jamais par la personne qui l'a déclaré
create or replace function public.confirm_payment_claim(p_id bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare r payment_claims; tid bigint;
begin
  select * into r from payment_claims where id = p_id for update;
  if r.id is null or not can_collect_member(r.member_id) then
    raise exception 'Seuls le trésorier, le président, le vice-président ou le trésorier de section confirment un paiement.';
  end if;
  if r.status <> 'pending' then raise exception 'Cette déclaration a déjà été traitée.'; end if;
  if r.created_by = auth.uid() or exists (select 1 from members m where m.id = r.member_id and m.user_id = auth.uid()) then
    raise exception 'Vous ne pouvez pas confirmer votre propre paiement. Un autre membre du bureau doit le faire.';
  end if;
  insert into transactions(association_id, kind, category, amount, occurred_on, description, member_id, period, payment_method, comment)
  values (r.association_id, 'in', 'Cotisations', r.amount, r.created_at::date, 'Cotisation de ' || pfr(r.period), r.member_id, r.period, r.method,
          'Payé par ' || r.method || ' au ' || r.sent_to || case when r.reference <> '' then ', réf. ' || r.reference else '' end || '. Déclaré par le membre.')
  returning id into tid;
  update payment_claims set status = 'confirmed', decided_by = auth.uid(), decided_label = actor_label(r.association_id),
         decided_at = now(), transaction_id = tid where id = p_id;
  return tid;
end $$;

-- (2) Les colonnes phone et email ne se lisent plus directement.
--     Attention : une nouvelle colonne de members doit être ajoutée à ce grant.
revoke select on public.members from authenticated, anon;
grant select (id, association_id, user_id, full_name, city, country, role, joined_on, active, created_at,
              pending, created_by_join, section_id, category_id) on public.members to authenticated;

-- Contacts : le bureau voit tout le monde ; un membre voit sa fiche et le bureau.
create or replace function public.member_contacts(p_assoc uuid)
returns table (id uuid, phone text, email text)
language sql stable security definer set search_path = public as $$
  select m.id, m.phone, m.email from members m
  where m.association_id = p_assoc and is_member(p_assoc)
    and (has_role(p_assoc, array['president','vice_president','secretaire','tresorier'])
         or m.user_id = auth.uid()
         or (m.role in ('president','vice_president','secretaire','tresorier') and m.active and not m.pending));
$$;
revoke all on function public.member_contacts(uuid) from public, anon;
grant execute on function public.member_contacts(uuid) to authenticated;

-- v2.2.3 : historique_cotisations

create table if not exists public.fee_history (
  id bigserial primary key,
  association_id uuid not null references public.associations(id) on delete cascade,
  category_id uuid references public.member_categories(id) on delete cascade,
  from_period text not null check (from_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  fee_amount bigint not null check (fee_amount >= 0),
  created_at timestamptz not null default now()
);
create unique index if not exists fee_history_one_per_month
  on public.fee_history (association_id, coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid), from_period);

create table if not exists public.member_category_history (
  id bigserial primary key,
  association_id uuid not null references public.associations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  category_id uuid references public.member_categories(id) on delete set null,
  from_period text not null check (from_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  created_at timestamptz not null default now(),
  unique (member_id, from_period)
);

alter table public.fee_history enable row level security;
alter table public.member_category_history enable row level security;
drop policy if exists fee_history_select on public.fee_history;
create policy fee_history_select on public.fee_history for select to authenticated using (is_member(association_id));
drop policy if exists member_category_history_select on public.member_category_history;
create policy member_category_history_select on public.member_category_history for select to authenticated using (is_member(association_id));
revoke all on public.fee_history, public.member_category_history from anon, authenticated;
grant select on public.fee_history, public.member_category_history to authenticated;

-- Point de départ : les montants et catégories actuels valent pour tout le passé.
insert into public.fee_history (association_id, category_id, from_period, fee_amount)
  select id, null, '2000-01', fee_amount from public.associations
  on conflict do nothing;
insert into public.fee_history (association_id, category_id, from_period, fee_amount)
  select association_id, id, '2000-01', fee_amount from public.member_categories
  on conflict do nothing;
insert into public.member_category_history (association_id, member_id, category_id, from_period)
  select association_id, id, category_id, '2000-01' from public.members
  on conflict do nothing;

-- Enregistrement automatique, à partir du mois en cours.
create or replace function public.fee_history_track() returns trigger
language plpgsql security definer set search_path = public as $$
declare p text := to_char(now() at time zone 'utc', 'YYYY-MM'); a uuid; c uuid;
begin
  if tg_table_name = 'associations' then a := new.id; c := null;
  else a := new.association_id; c := new.id; end if;
  if tg_op = 'INSERT' then p := '2000-01';
  elsif new.fee_amount is not distinct from old.fee_amount then return new; end if;
  insert into fee_history (association_id, category_id, from_period, fee_amount) values (a, c, p, new.fee_amount)
  on conflict (association_id, (coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid)), from_period)
  do update set fee_amount = excluded.fee_amount, created_at = now();
  return new;
end $$;

create or replace function public.member_category_track() returns trigger
language plpgsql security definer set search_path = public as $$
declare p text := to_char(now() at time zone 'utc', 'YYYY-MM');
begin
  if tg_op = 'INSERT' then p := '2000-01';
  elsif new.category_id is not distinct from old.category_id then return new; end if;
  insert into member_category_history (association_id, member_id, category_id, from_period)
  values (new.association_id, new.id, new.category_id, p)
  on conflict (member_id, from_period) do update set category_id = excluded.category_id, created_at = now();
  return new;
end $$;

revoke execute on function public.fee_history_track(), public.member_category_track() from public, anon, authenticated;

drop trigger if exists zz_fee_history on public.associations;
create trigger zz_fee_history after insert or update of fee_amount on public.associations
  for each row execute function public.fee_history_track();
drop trigger if exists zz_fee_history on public.member_categories;
create trigger zz_fee_history after insert or update of fee_amount on public.member_categories
  for each row execute function public.fee_history_track();
drop trigger if exists zz_category_history on public.members;
create trigger zz_category_history after insert or update of category_id on public.members
  for each row execute function public.member_category_track();

-- ---------------------------------------------------------------------
-- Heure du serveur (version 2.2.4, audit B6) : les retards de cotisation sont calculés
-- avec la date du serveur, même si le téléphone est mal réglé. Lecture seule.
-- ---------------------------------------------------------------------
create or replace function public.server_now() returns timestamptz
language sql stable security invoker set search_path = public as $$
  select now();
$$;
revoke all on function public.server_now() from public, anon;
grant execute on function public.server_now() to authenticated;

-- ---------------------------------------------------------------------
-- Numéro de saisie (version 2.2.5, audit B7)
-- ---------------------------------------------------------------------
alter table public.transactions add column if not exists client_ref text
  check (client_ref is null or client_ref ~ '^[A-Za-z0-9-]{16,64}(:[0-9]{1,2})?$');
create unique index if not exists transactions_client_ref_uq
  on public.transactions(association_id, client_ref) where client_ref is not null;

alter table public.expense_requests add column if not exists client_ref text
  check (client_ref is null or client_ref ~ '^[A-Za-z0-9-]{16,64}$');
create unique index if not exists expense_requests_client_ref_uq
  on public.expense_requests(association_id, client_ref) where client_ref is not null;

-- ---------------------------------------------------------------------
-- Page publique sans texte libre des dépenses (version 2.2.8)
-- ---------------------------------------------------------------------
-- v2.2.8 : la page publique d'un projet n'affiche plus le texte libre des dépenses
-- (il pouvait contenir un nom de personne). Elle montre la catégorie (liste fixe), la date et le montant.
create or replace function public.public_project(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'association', jsonb_build_object('name', a.name, 'village', a.village, 'region', a.region,
                                      'country', a.origin_country, 'city', a.residence_city, 'currency', a.currency),
    'project', jsonb_build_object('name', p.name, 'type', p.type, 'description', p.description, 'goal', p.goal,
                                  'status', p.status, 'start_on', p.start_on, 'end_on', p.end_on, 'contact', p.public_contact),
    'collected', coalesce((select sum(amount) from transactions t where t.project_id = p.id and t.kind = 'in'), 0),
    'spent', coalesce((select sum(amount) from transactions t where t.project_id = p.id and t.kind = 'out'), 0),
    'gifts', (select count(*) from transactions t where t.project_id = p.id and t.kind = 'in' and t.reversal_of is null
                and not exists (select 1 from transactions r where r.reversal_of = t.id)),
    'updates', coalesce((select jsonb_agg(jsonb_build_object('body', u.body, 'at', u.created_at) order by u.created_at desc)
                         from (select * from project_updates u where u.project_id = p.id order by created_at desc limit 20) u), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('category', e.category, 'amount', e.amount, 'on', e.occurred_on) order by e.occurred_on desc)
                         from (select * from transactions t where t.project_id = p.id and t.kind = 'out' and t.reversal_of is null
                                 and not exists (select 1 from transactions r where r.reversal_of = t.id)
                               order by occurred_on desc, id desc limit 30) e), '[]'::jsonb))
  from projects p join associations a on a.id = p.association_id
  where p.public_slug is not null and p.public_slug = lower(trim(p_slug));
$$;
revoke execute on function public.public_project(text) from public;
grant execute on function public.public_project(text) to anon, authenticated;
-- v2.2.9 : deux corrections trouvées par le test de résistance du 14/11/2026.
--
-- (1) Un mois déjà payé ne peut plus être encaissé une deuxième fois.
--     Avant : une déclaration Wave confirmée après un encaissement à la main (ou deux trésoriers
--     en même temps) comptait le même mois deux fois et gonflait la caisse.
--     La base refuse maintenant toute nouvelle cotisation pour un mois déjà réglé
--     (montant payé >= cotisation du membre pour ce mois), quelle que soit la façon de l'envoyer.
-- (2) La limite de 50 membres de la formule Village ne se contourne plus en réintégrant
--     un membre retiré ou en acceptant une demande d'adhésion par code.

-- Cotisation d'un membre pour un mois : même calcul que feeOf() dans app.js
-- (catégorie valable ce mois-là, puis montant valable ce mois-là pour cette catégorie).
create or replace function public.fee_of(p_member uuid, p_period text) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare m members; cid uuid; cat member_categories; cur_fee bigint; hist bigint;
begin
  select * into m from members where id = p_member;
  if m.id is null then return 0; end if;
  select h.category_id into cid from member_category_history h
   where h.member_id = m.id and h.from_period <= p_period order by h.from_period desc limit 1;
  if not found then cid := m.category_id; end if;
  if cid is not null then select * into cat from member_categories where id = cid; end if;
  if cat.id is not null then cur_fee := cat.fee_amount;
  else select a.fee_amount into cur_fee from associations a where a.id = m.association_id; end if;
  select f.fee_amount into hist from fee_history f
   where f.association_id = m.association_id
     and coalesce(f.category_id, '00000000-0000-0000-0000-000000000000'::uuid)
         = coalesce(cat.id, '00000000-0000-0000-0000-000000000000'::uuid)
     and f.from_period <= p_period
   order by f.from_period desc limit 1;
  return coalesce(hist, cur_fee, 0);
end $$;
revoke execute on function public.fee_of(uuid, text) from public, anon, authenticated;

create or replace function public.tx_month_paid_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare fee bigint; paid bigint;
begin
  if new.category <> 'Cotisations' or new.kind <> 'in' or new.reversal_of is not null
     or new.member_id is null or new.period is null then
    return new;
  end if;
  -- Deux encaissements du même membre et du même mois passent l'un après l'autre.
  perform pg_advisory_xact_lock(hashtext(new.member_id::text || '|' || new.period));
  fee := fee_of(new.member_id, new.period);
  if fee <= 0 then return new; end if;
  select coalesce(sum(amount), 0) into paid from transactions
   where member_id = new.member_id and period = new.period and category = 'Cotisations';
  if paid >= fee then
    raise exception '% est déjà payé pour ce membre. Choisissez un autre mois, ou refusez la déclaration si elle fait doublon.',
      initcap(pfr(new.period)) using errcode = '23P01';
  end if;
  return new;
end $$;
revoke execute on function public.tx_month_paid_check() from public, anon, authenticated;
drop trigger if exists tx_month_paid_check on public.transactions;
create trigger tx_month_paid_check before insert on public.transactions
  for each row execute function public.tx_month_paid_check();

-- Le membre ne déclare pas un mois déjà payé.
create or replace function public.declare_payment(p_member uuid, p_period text, p_amount bigint, p_method text, p_reference text)
returns bigint language plpgsql security definer set search_path = public as $$
declare m members; pn pay_numbers; dest text; cur text; nid bigint; ref text := trim(coalesce(p_reference, '')); fee bigint;
begin
  select * into m from members where id = p_member;
  if m.id is null or m.user_id is distinct from auth.uid() or not m.active or m.pending then
    raise exception 'Vous ne pouvez déclarer que votre propre paiement.';
  end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Choisissez le mois concerné.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Saisissez un montant supérieur à 0.'; end if;
  if p_method not in ('Wave','Orange Money','Free Money') then raise exception 'Mode de paiement inconnu.'; end if;
  if length(ref) > 60 then raise exception 'Référence trop longue.'; end if;
  fee := fee_of(m.id, p_period);
  if fee > 0 and (select coalesce(sum(amount), 0) from transactions
                   where member_id = m.id and period = p_period and category = 'Cotisations') >= fee then
    raise exception '% est déjà payé. Choisissez un autre mois.', initcap(pfr(p_period));
  end if;
  select * into pn from pay_numbers where association_id = m.association_id;
  dest := case p_method when 'Wave' then pn.wave when 'Orange Money' then pn.orange else pn.free end;
  if coalesce(dest, '') = '' then raise exception 'L''association n''a pas de numéro % pour recevoir les cotisations.', p_method; end if;
  if exists (select 1 from payment_claims where member_id = m.id and period = p_period and status = 'pending') then
    raise exception 'Un paiement pour % est déjà en attente de confirmation.', pfr(p_period);
  end if;
  insert into payment_claims(association_id, member_id, period, amount, method, sent_to, reference, created_by)
  values (m.association_id, m.id, p_period, p_amount, p_method, dest || ' (' || pn.holder || ')', ref, auth.uid())
  returning id into nid;
  select currency into cur from associations where id = m.association_id;
  perform write_log(m.association_id, format('a déclaré avoir payé %s par %s pour %s%s. À confirmer par le trésorier.',
    fmt_money(p_amount, cur), p_method, pfr(p_period), case when ref <> '' then ' (réf. ' || ref || ')' else '' end));
  return nid;
end $$;

-- (2) Limite de 50 membres actifs aussi à la réintégration et à l'acceptation d'une demande.
--     Ne dépend pas de vl.system : review_join l'active.
create or replace function public.members_plan_cap() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not (new.active and not new.pending and (not old.active or old.pending)) then return new; end if;
  if (select plan from associations where id = new.association_id) is distinct from 'association' then return new; end if;
  if (select count(*) from members m where m.association_id = new.association_id
        and m.active and not m.pending and m.id <> new.id) >= 50 then
    raise exception 'La formule Village est limitée à 50 membres. Passez à la formule Diaspora (Plus → Abonnement).' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.members_plan_cap() from public, anon, authenticated;
drop trigger if exists zz_plan_cap on public.members;
create trigger zz_plan_cap before update on public.members
  for each row execute function public.members_plan_cap();
-- v2.2.10 : lecture rapide malgré des années d'historique (bug 4).
--
-- Problème : les règles de lecture appelaient is_member(association_id) pour CHAQUE ligne lue.
-- Avec 38 000 opérations, une page de v_member_paid prenait environ 1 s, et loadCtx en charge
-- des dizaines toutes les 15 secondes.
--
-- Correction : une seule question par requête. my_assoc_ids() renvoie, en une fois, la liste des
-- associations où la personne connectée est membre actif et validé (même condition exacte que
-- is_member : user_id = auth.uid(), active, not pending). Chaque règle compare ensuite
-- association_id à cette liste. Écrit « (select my_assoc_ids()) », Postgres calcule la liste une
-- seule fois au début de la requête (InitPlan) au lieu d'une fois par ligne.
--
-- Les droits ne changent pas :
--   association_id = any(liste)  <=>  il existe une fiche (association_id, auth.uid(), active, not pending)
--                                <=>  is_member(association_id)
--   Sans connexion (auth.uid() nul) la liste est vide : aucune ligne, comme avant.
--   Seules les règles de LECTURE (select) changent. Les règles d'écriture (has_role, with check)
--   et les règles du stockage (fichiers) restent identiques.
--   is_member et has_role restent en place : elles servent dans les fonctions et le stockage.
--
-- Index ajoutés pour les lectures de loadCtx et les suppressions en cascade (petites tables :
-- création en quelques millisecondes ; voir le rapport pour la version CONCURRENTLY).
-- Rejouable : create or replace, alter policy (change la règle en une seule étape, sans moment
-- où la table resterait sans règle), create index if not exists.

set lock_timeout = '5s';
set statement_timeout = '60s';

-- ---------------------------------------------------------------------
-- 1. Les associations de la personne connectée, calculées une fois
-- ---------------------------------------------------------------------
create or replace function public.my_assoc_ids() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(m.association_id), '{}'::uuid[])
  from members m
  where m.user_id = auth.uid() and m.active and not m.pending;
$$;
revoke all on function public.my_assoc_ids() from public, anon;
grant execute on function public.my_assoc_ids() to authenticated;

-- Recherche par compte (my_assoc_ids, my_memberships, cast_vote...) : members_assoc_user_uniq
-- commence par association_id et ne sert pas à chercher par user_id seul.
create index if not exists members_user_idx on public.members(user_id) where user_id is not null;

-- ---------------------------------------------------------------------
-- 2. Règles de lecture : même condition, calculée une fois
-- ---------------------------------------------------------------------
alter policy assoc_select on public.associations
  using (id = any ((select public.my_assoc_ids())::uuid[]));

alter policy members_select on public.members
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy tx_select on public.transactions
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy projects_select on public.projects
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy updates_select on public.project_updates
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy ann_select on public.announcements
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy log_select on public.activity_log
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy messages_select on public.messages
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy meetings_select on public.meetings
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy attendance_select on public.meeting_attendance
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy polls_select on public.polls
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy poll_options_select on public.poll_options
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

-- Bulletins : inchangé (on voit le sien ; ceux des autres seulement si le vote n'est pas secret).
alter policy poll_votes_select on public.poll_votes
  using (association_id = any ((select public.my_assoc_ids())::uuid[]) and (
    member_id in (select m.id from public.members m where m.user_id = (select auth.uid()))
    or exists (select 1 from public.polls p where p.id = poll_id and not p.anonymous)));

alter policy documents_select on public.documents
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy expense_requests_select on public.expense_requests
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy collections_select on public.collections
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy sections_select on public.sections
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy member_categories_select on public.member_categories
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy pay_numbers_select on public.pay_numbers
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy claims_select on public.payment_claims
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy exemptions_select on public.member_exemptions
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy subreq_select on public.subscription_requests
  using (association_id = any ((select public.my_assoc_ids())::uuid[]) or (select public.am_owner()));

alter policy fee_history_select on public.fee_history
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

alter policy member_category_history_select on public.member_category_history
  using (association_id = any ((select public.my_assoc_ids())::uuid[]));

-- messages_insert (with check is_member) reste tel quel : il ne s'applique qu'à la ligne écrite.

-- ---------------------------------------------------------------------
-- 3. Index manquants (lectures filtrées par association, suppressions en cascade)
-- ---------------------------------------------------------------------
-- v_member_paid : lit seulement les cotisations d'une association, déjà dans l'ordre de l'app.
create index if not exists tx_dues_idx on public.transactions(association_id, period, member_id)
  include (amount) where category = 'Cotisations';
create index if not exists updates_assoc_idx on public.project_updates(association_id);
create index if not exists updates_project_idx on public.project_updates(project_id, created_at desc);
create index if not exists ann_assoc_idx on public.announcements(association_id, created_at desc);
create index if not exists poll_options_assoc_idx on public.poll_options(association_id);
create index if not exists cat_history_assoc_idx on public.member_category_history(association_id);
create index if not exists claims_member_idx on public.payment_claims(member_id, id desc);

reset statement_timeout;
reset lock_timeout;
-- v2.2.11 : quatre corrections trouvées par la relecture de l'agent database-architect (14/11/2026).
--
-- (1) Une catégorie de cotisation déjà utilisée ne peut plus être supprimée : sa suppression
--     effaçait son historique de montants et recalculait les mois déjà payés au tarif général.
-- (2) La caisse ne peut plus passer sous zéro : toute sortie (dépense directe ou dépense approuvée)
--     est refusée si elle dépasse le solde. Un verrou par association fait passer deux sorties
--     simultanées l'une après l'autre. Les contre-écritures (corrections) restent permises.
-- (3) Colonnes « système » de associations : cover_path et created_by ne changent plus que par les
--     fonctions prévues ; une association suspendue ne se modifie plus.
-- (4) Une association suspendue (ou en lecture seule) ne reçoit plus de messages, présences,
--     sections, catégories, votes ni nouveaux numéros de paiement.
-- (+) Limite de 50 membres comptée sous verrou et de la même façon partout (actifs et validés) ;
--     anciennes contraintes « NOT VALID » validées (toutes les lignes existantes les respectent).

set lock_timeout = '5s';
set statement_timeout = '60s';

-- ---------------------------------------------------------------------
-- (1) Catégorie déjà utilisée : suppression refusée
-- ---------------------------------------------------------------------
create or replace function public.member_categories_in_use() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('vl.system', true), '') = 'on' then return old; end if;
  -- Suppression de toute l'association (cascade) : l'association n'existe déjà plus, on laisse faire.
  if not exists (select 1 from associations where id = old.association_id) then return old; end if;
  if exists (select 1 from member_category_history where category_id = old.id) then
    raise exception 'La catégorie « % » a déjà servi pour des cotisations : la supprimer changerait le montant des mois passés. Laissez-la sans membres à la place.', old.name
      using errcode = '23503';
  end if;
  return old;
end $$;
revoke execute on function public.member_categories_in_use() from public, anon, authenticated;
drop trigger if exists a_member_categories_in_use on public.member_categories;
-- « a_ » : passe avant member_categories_release (les déclencheurs passent par ordre alphabétique).
create trigger a_member_categories_in_use before delete on public.member_categories
  for each row execute function public.member_categories_in_use();

-- ---------------------------------------------------------------------
-- (2) Caisse : jamais sous zéro
-- ---------------------------------------------------------------------
create or replace function public.tx_balance_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare bal bigint; cur text;
begin
  if new.kind <> 'out' or new.reversal_of is not null then return new; end if;
  perform pg_advisory_xact_lock(hashtext('caisse|' || new.association_id::text));
  select coalesce(sum(amount) filter (where kind = 'in'), 0) - coalesce(sum(amount) filter (where kind = 'out'), 0)
    into bal from transactions where association_id = new.association_id;
  if new.amount > bal then
    select currency into cur from associations where id = new.association_id;
    raise exception 'Solde insuffisant : la caisse contient %. Enregistrez d''abord les recettes.', fmt_money(bal, cur)
      using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function public.tx_balance_check() from public, anon, authenticated;
drop trigger if exists tx_balance_check on public.transactions;
create trigger tx_balance_check before insert on public.transactions
  for each row execute function public.tx_balance_check();

-- ---------------------------------------------------------------------
-- (3) Colonnes système et association suspendue
-- ---------------------------------------------------------------------
create or replace function public.associations_guard() returns trigger
language plpgsql set search_path = public as $$
declare sys boolean := coalesce(current_setting('vl.system', true), '') = 'on';
begin
  -- Compte du créateur supprimé (clé étrangère « on delete set null ») : seul created_by passe à vide.
  if new.created_by is null and old.created_by is not null
     and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
    return new;
  end if;
  if new.invite_code <> old.invite_code and not sys then
    raise exception 'Le code d''invitation se change avec la fonction prévue.';
  end if;
  if (new.plan <> old.plan or new.trial_ends is distinct from old.trial_ends or new.paid_until is distinct from old.paid_until
      or new.blocked_at is distinct from old.blocked_at or new.blocked_reason is distinct from old.blocked_reason) and not sys then
    raise exception 'L''offre se change par VillageLink.';
  end if;
  if (new.cover_path is distinct from old.cover_path or new.created_by is distinct from old.created_by) and not sys then
    raise exception 'La photo de couverture et le créateur de l''association se changent avec les fonctions prévues.';
  end if;
  if old.blocked_at is not null and not sys then
    raise exception 'Association suspendue par VillageLink : elle ne peut plus être modifiée. Écrivez à contact@villagelinkafrica.com.'
      using errcode = '42501';
  end if;
  if new.currency <> old.currency and not sys
     and (exists (select 1 from transactions where association_id = old.id)
       or exists (select 1 from expense_requests where association_id = old.id)
       or exists (select 1 from payment_claims where association_id = old.id)
       or exists (select 1 from collections where association_id = old.id)
       or exists (select 1 from projects where association_id = old.id)) then
    raise exception 'La monnaie ne peut plus changer : l''association a déjà des montants enregistrés dans cette monnaie.';
  end if;
  return new;
end $$;

create or replace function public.set_cover(p_assoc uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(p_assoc, array['president','vice_president','secretaire']) then
    raise exception 'Réservé au président, au vice-président et au secrétaire.';
  end if;
  if assoc_status(p_assoc) in ('blocked','readonly') then raise exception 'L''association est en lecture seule.'; end if;
  if p_path is not null and (left(p_path, length(p_assoc::text) + 1) <> p_assoc::text || '/' or p_path like '%..%') then
    raise exception 'Chemin de photo invalide.';
  end if;
  perform set_config('vl.system', 'on', true);
  update associations set cover_path = p_path where id = p_assoc;
  perform set_config('vl.system', 'off', true);
end $$;

-- ---------------------------------------------------------------------
-- (4) Association suspendue ou en lecture seule : plus d'écriture
-- ---------------------------------------------------------------------
drop trigger if exists zz_subscription on public.messages;
create trigger zz_subscription before insert on public.messages
  for each row execute function public.enforce_subscription();
drop trigger if exists zz_subscription on public.meeting_attendance;
create trigger zz_subscription before insert on public.meeting_attendance
  for each row execute function public.enforce_subscription();
drop trigger if exists zz_subscription on public.sections;
create trigger zz_subscription before insert on public.sections
  for each row execute function public.enforce_subscription();
drop trigger if exists zz_subscription on public.member_categories;
create trigger zz_subscription before insert on public.member_categories
  for each row execute function public.enforce_subscription();

-- Message commun (mêmes textes que enforce_subscription).
create or replace function public.assert_writable(p_assoc uuid) returns void
language plpgsql stable security definer set search_path = public as $$
declare st text := assoc_status(p_assoc); why text;
begin
  if st = 'blocked' then
    select blocked_reason into why from associations where id = p_assoc;
    raise exception 'Association suspendue par VillageLink : %. Écrivez à contact@villagelinkafrica.com.', coalesce(why, 'contactez VillageLink') using errcode = '42501';
  elsif st = 'readonly' then
    raise exception 'L’essai gratuit de VillageLink est terminé : l’association est en lecture seule. Le président peut activer l’abonnement dans Plus → Abonnement.' using errcode = '42501';
  end if;
end $$;
revoke execute on function public.assert_writable(uuid) from public, anon, authenticated;

create or replace function public.cast_vote(p_poll uuid, p_option uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p polls; mid uuid;
begin
  select * into p from polls where id = p_poll;
  if p.id is null or not is_member(p.association_id) then raise exception 'Vote introuvable.'; end if;
  perform assert_writable(p.association_id);
  if p.status <> 'Ouvert' or (p.closes_at is not null and p.closes_at <= now()) then raise exception 'Ce vote est clos.'; end if;
  if not exists (select 1 from poll_options where id = p_option and poll_id = p_poll) then raise exception 'Choix inconnu.'; end if;
  select id into mid from members where association_id = p.association_id and user_id = auth.uid() and active and not pending limit 1;
  if mid is null then raise exception 'Seuls les membres validés peuvent voter.'; end if;
  insert into poll_votes(poll_id, member_id, option_id, association_id) values (p_poll, mid, p_option, p.association_id)
  on conflict (poll_id, member_id) do update set option_id = excluded.option_id, voted_at = now();
end $$;

create or replace function public.set_pay_numbers(p_assoc uuid, p_holder text, p_wave text, p_orange text, p_free text) returns void
language plpgsql security definer set search_path = public as $$
declare h text := trim(coalesce(p_holder, '')); w text := trim(coalesce(p_wave, '')); o text := trim(coalesce(p_orange, '')); f text := trim(coalesce(p_free, ''));
begin
  if not has_role(p_assoc, array['president','tresorier']) then
    raise exception 'Seuls le président et le trésorier changent les numéros de paiement.';
  end if;
  perform assert_writable(p_assoc);
  if (w <> '' or o <> '' or f <> '') and length(h) < 2 then
    raise exception 'Indiquez le nom qui s''affiche chez Wave ou Orange Money pour ces numéros.';
  end if;
  insert into pay_numbers(association_id, holder, wave, orange, free, updated_by, updated_at)
  values (p_assoc, h, w, o, f, auth.uid(), now())
  on conflict (association_id) do update set holder = excluded.holder, wave = excluded.wave, orange = excluded.orange,
    free = excluded.free, updated_by = excluded.updated_by, updated_at = now();
  perform write_log(p_assoc, format('a changé les numéros de paiement mobile money : Wave %s, Orange Money %s, Free Money %s (au nom de %s).',
    coalesce(nullif(w, ''), 'aucun'), coalesce(nullif(o, ''), 'aucun'), coalesce(nullif(f, ''), 'aucun'), coalesce(nullif(h, ''), '—')));
end $$;

-- ---------------------------------------------------------------------
-- (+) Limite de 50 membres : sous verrou, même comptage partout (actifs et validés)
-- ---------------------------------------------------------------------
create or replace function public.enforce_plan_features() returns trigger
language plpgsql security definer set search_path = public as $$
declare a associations;
begin
  if coalesce(current_setting('vl.system', true), '') = 'on' then return new; end if;
  select * into a from associations where id = new.association_id;
  if a.plan is distinct from 'association' then return new; end if;
  if tg_table_name in ('sections', 'member_categories') then
    raise exception 'Les sections et les catégories de cotisation sont réservées à la formule Diaspora (Plus → Abonnement).' using errcode = '42501';
  end if;
  if tg_table_name = 'members' then
    perform pg_advisory_xact_lock(hashtext('cap|' || new.association_id::text));
    if (select count(*) from members m where m.association_id = new.association_id and m.active and not m.pending) >= 50 then
      raise exception 'La formule Village est limitée à 50 membres. Passez à la formule Diaspora (Plus → Abonnement).' using errcode = '42501';
    end if;
    return new;
  end if;
  if tg_table_name in ('transactions', 'expense_requests') then
    if coalesce(new.orig_currency, '') not in ('', a.currency) then
      raise exception 'Les paiements en plusieurs monnaies sont réservés à la formule Diaspora (Plus → Abonnement).' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create or replace function public.members_plan_cap() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not (new.active and not new.pending and (not old.active or old.pending)) then return new; end if;
  if (select plan from associations where id = new.association_id) is distinct from 'association' then return new; end if;
  perform pg_advisory_xact_lock(hashtext('cap|' || new.association_id::text));
  if (select count(*) from members m where m.association_id = new.association_id
        and m.active and not m.pending and m.id <> new.id) >= 50 then
    raise exception 'La formule Village est limitée à 50 membres. Passez à la formule Diaspora (Plus → Abonnement).' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- (+) Anciennes contraintes validées (vérifié avant : toutes les lignes les respectent)
-- ---------------------------------------------------------------------
alter table public.associations validate constraint associations_len;
alter table public.members validate constraint members_len;
alter table public.projects validate constraint projects_len;
alter table public.transactions validate constraint transactions_len;
alter table public.transactions validate constraint transactions_kind_category;
alter table public.transactions validate constraint transactions_fx;
alter table public.expense_requests validate constraint expense_requests_fx;

reset statement_timeout;
reset lock_timeout;
-- v2.2.12 : suppression de compte conforme à Google Play et au droit d'effacement.
--
-- Avant : seul le compte de connexion était effacé ; la fiche de membre gardait le nom, le
-- téléphone et l'e-mail, et les messages restaient signés.
-- Maintenant, à la suppression du compte :
--   * chaque fiche de membre liée devient « Ancien membre » : nom remplacé, téléphone, e-mail,
--     ville et pays effacés, rôle remis à « membre », fiche retirée (plus de cotisation due) ;
--   * ses messages de discussion (texte et vocaux) sont supprimés. L'application efface d'abord
--     les fichiers vocaux eux-mêmes (règle voice_delete_own ci-dessous) ;
--   * restent, sans nom : montants, dates et modes de paiement (comptes de l'association),
--     votes déjà comptés, présences, et le journal d'activité (ajout seul, transparence).

set lock_timeout = '5s';
set statement_timeout = '60s';

create or replace function public.delete_my_account(p_confirm text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); bad text;
begin
  if uid is null then raise exception 'Connectez-vous d''abord.'; end if;
  if upper(trim(coalesce(p_confirm, ''))) <> 'SUPPRIMER' then raise exception 'Tapez SUPPRIMER pour confirmer.'; end if;
  select string_agg(a.name, ', ') into bad
  from members m join associations a on a.id = m.association_id
  where m.user_id = uid and m.role = 'president' and m.active and not m.pending
    and exists (select 1 from members o where o.association_id = m.association_id and o.id <> m.id and o.active and not o.pending)
    and not exists (select 1 from members p where p.association_id = m.association_id and p.id <> m.id
                      and p.role = 'president' and p.active and not p.pending and p.user_id is not null);
  if bad is not null then
    raise exception 'Vous êtes le seul président de « % ». Nommez un autre président avant de supprimer votre compte.', bad;
  end if;
  perform write_log(m.association_id, 'Un membre a supprimé son compte VillageLink. Sa fiche devient « Ancien membre » ; les montants restent dans les comptes.')
  from members m where m.user_id = uid and m.active and not m.pending;
  perform set_config('vl.system', 'on', true);
  delete from members where user_id = uid and pending
    and not exists (select 1 from transactions t where t.member_id = members.id)
    and not exists (select 1 from payment_claims c where c.member_id = members.id);
  update members set full_name = 'Ancien membre', phone = '', email = '', city = '', country = '',
         role = 'membre', active = false
   where user_id = uid;
  delete from messages where author_id = uid;
  delete from push_subscriptions where user_id = uid;
  delete from auth.users where id = uid;
  perform set_config('vl.system', '', true);
end $$;
revoke execute on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;

-- Chacun peut effacer les fichiers vocaux qu'il a lui-même envoyés (avant de supprimer son compte).
drop policy if exists voice_delete_own on storage.objects;
create policy voice_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'voice' and owner_id = (select auth.uid())::text);

reset statement_timeout;
reset lock_timeout;

-- v2.3.0 : abonnements par palier
-- v2.3.0 : nouvelles formules d'abonnement (base seulement).
-- Décisions d'Alpha (14-15/11/2026) : 3 formules selon la taille (petite 1-30, moyenne 31-100, grande 101-300),
-- prix calculés par le serveur, essai de 30 jours pour les nouvelles associations, offre fondatrice (-50 % la
-- 1re période de 12 mois payée, 10 associations), activation avec dates calculées par le serveur,
-- une même référence de paiement ne peut pas être déclarée deux fois, une demande traitée ne change plus.
-- Compatible avec l'app actuelle (v2.2.12) : mêmes fonctions, mêmes paramètres. Les limites de membres et de
-- fonctions de l'ancienne formule Village sont retirées en 2.3.1, pas ici.

-- 1. Essai de 30 jours pour les NOUVELLES associations (les dates existantes ne changent pas)
alter table public.associations alter column trial_ends set default (current_date + 30);

-- 2. Formules et offre fondatrice
alter table public.associations drop constraint if exists associations_plan_check;
alter table public.associations add constraint associations_plan_check
  check (plan = any (array['decouverte','association','federation','petite','moyenne','grande']));
alter table public.associations add column if not exists founder boolean not null default false;
alter table public.associations add column if not exists founder_used boolean not null default false;

-- 3. Demandes de paiement : formules, états, montant attendu, historique de période
alter table public.subscription_requests drop constraint if exists subscription_requests_plan_check;
alter table public.subscription_requests add constraint subscription_requests_plan_check
  check (plan = any (array['association','federation','petite','moyenne','grande']));
alter table public.subscription_requests drop constraint if exists subscription_requests_status_check;
-- pending = déclaré ; verifying = en vérification ; confirmed = confirmé ; activated ; rejected
alter table public.subscription_requests add constraint subscription_requests_status_check
  check (status = any (array['pending','verifying','confirmed','activated','rejected']));
alter table public.subscription_requests add column if not exists expected_amount bigint;
alter table public.subscription_requests add column if not exists discounted boolean not null default false;
alter table public.subscription_requests add column if not exists period_start date;
alter table public.subscription_requests add column if not exists period_end date;
alter table public.subscription_requests drop constraint if exists subscription_requests_expected_check;
alter table public.subscription_requests add constraint subscription_requests_expected_check
  check (expected_amount is null or expected_amount > 0);

-- Une même référence ne peut pas être déclarée deux fois pour une association (sauf si la 1re a été refusée)
create unique index if not exists subreq_ref_uniq on public.subscription_requests (association_id, lower(reference))
  where reference <> '' and status <> 'rejected';

-- Une demande activée ou refusée ne change plus et ne s'efface pas
create or replace function public.subreq_final() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('vl.system', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    if old.status in ('activated', 'rejected') then
      raise exception 'Un paiement d''abonnement traité ne s''efface pas.';
    end if;
    return old;
  end if;
  if old.status in ('activated', 'rejected') then
    -- compte du déclarant supprimé (clé étrangère « on delete set null ») : seul created_by passe à vide
    if new.created_by is null and old.created_by is not null
       and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
      return new;
    end if;
    raise exception 'Un paiement d''abonnement traité ne se modifie plus.';
  end if;
  return new;
end $$;
revoke execute on function public.subreq_final() from public, anon, authenticated;
drop trigger if exists subreq_final on public.subscription_requests;
create trigger subreq_final before update or delete on public.subscription_requests
  for each row execute function public.subreq_final();

-- 4. L'offre se change par VillageLink seulement (ajout : founder, founder_used)
create or replace function public.associations_guard() returns trigger
language plpgsql set search_path = public as $$
declare sys boolean := coalesce(current_setting('vl.system', true), '') = 'on';
begin
  -- Compte du créateur supprimé (clé étrangère « on delete set null ») : seul created_by passe à vide.
  if new.created_by is null and old.created_by is not null
     and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
    return new;
  end if;
  if new.invite_code <> old.invite_code and not sys then
    raise exception 'Le code d''invitation se change avec la fonction prévue.';
  end if;
  if (new.plan <> old.plan or new.trial_ends is distinct from old.trial_ends or new.paid_until is distinct from old.paid_until
      or new.blocked_at is distinct from old.blocked_at or new.blocked_reason is distinct from old.blocked_reason
      or new.founder is distinct from old.founder or new.founder_used is distinct from old.founder_used) and not sys then
    raise exception 'L''offre se change par VillageLink.';
  end if;
  if (new.cover_path is distinct from old.cover_path or new.created_by is distinct from old.created_by) and not sys then
    raise exception 'La photo de couverture et le créateur de l''association se changent avec les fonctions prévues.';
  end if;
  if old.blocked_at is not null and not sys then
    raise exception 'Association suspendue par VillageLink : elle ne peut plus être modifiée. Écrivez à contact@villagelinkafrica.com.'
      using errcode = '42501';
  end if;
  if new.currency <> old.currency and not sys
     and (exists (select 1 from transactions where association_id = old.id)
       or exists (select 1 from expense_requests where association_id = old.id)
       or exists (select 1 from payment_claims where association_id = old.id)
       or exists (select 1 from collections where association_id = old.id)
       or exists (select 1 from projects where association_id = old.id)) then
    raise exception 'La monnaie ne peut plus changer : l''association a déjà des montants enregistrés dans cette monnaie.';
  end if;
  return new;
end $$;

-- 5. Grille : un seul endroit pour les formules et les prix (FCFA)
create or replace function public.tier_for(n int) returns text
language sql immutable set search_path = public as $$
  select case when n is null or n < 0 then null
              when n <= 30 then 'petite' when n <= 100 then 'moyenne' when n <= 300 then 'grande'
              else 'devis' end $$;

create or replace function public.plan_price(p_plan text, p_months int, p_founder boolean default false) returns bigint
language plpgsql immutable set search_path = public as $$
declare base bigint;
begin
  base := case p_plan when 'petite' then 2000 when 'moyenne' then 5000 when 'grande' then 10000 end;
  if base is null then raise exception 'Formule invalide.'; end if;
  if p_months = 1 then return base;
  elsif p_months = 12 then return case when p_founder then base * 5 else base * 10 end;  -- 10 mois payés ; moitié prix si fondatrice
  else raise exception 'Durée invalide.'; end if;
end $$;
revoke execute on function public.tier_for(int) from public, anon;
revoke execute on function public.plan_price(text, int, boolean) from public, anon;
grant execute on function public.tier_for(int) to authenticated;
grant execute on function public.plan_price(text, int, boolean) to authenticated;

-- Devis calculé par le serveur : formule d'après le nombre de membres actifs et validés, prix, remise fondatrice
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
    return jsonb_build_object('members', n, 'plan', 'devis', 'months', p_months, 'amount', null, 'discounted', false);
  end if;
  disc := coalesce(a.founder, false) and not coalesce(a.founder_used, false) and p_months = 12;
  return jsonb_build_object('members', n, 'plan', t, 'months', p_months, 'amount', plan_price(t, p_months, disc), 'discounted', disc);
end $$;
revoke execute on function public.sub_quote(uuid, int) from public, anon;
grant execute on function public.sub_quote(uuid, int) to authenticated;

-- 6. Déclarer un paiement : le serveur choisit la formule et calcule le montant attendu
create or replace function public.request_subscription(p_assoc uuid, p_plan text, p_months int, p_amount bigint, p_reference text)
returns bigint language plpgsql security definer set search_path = public as $$
declare nid bigint; ref text := trim(coalesce(p_reference, '')); q jsonb; t text;
begin
  if not has_role(p_assoc, array['president','vice_president','tresorier']) then
    raise exception 'Seuls le président, le vice-président et le trésorier gèrent l’abonnement.';
  end if;
  if p_plan not in ('association','federation','petite','moyenne','grande') or p_months not in (1, 12)
     or p_amount is null or p_amount <= 0 then
    raise exception 'Formule invalide.';
  end if;
  if length(ref) > 60 then raise exception 'Référence trop longue.'; end if;
  if exists (select 1 from subscription_requests where association_id = p_assoc and status in ('pending','verifying','confirmed')) then
    raise exception 'Une demande est déjà en attente de validation par VillageLink.';
  end if;
  q := sub_quote(p_assoc, p_months);
  t := q->>'plan';
  if t = 'devis' then
    raise exception 'Plus de 300 membres : écrivez à contact@villagelinkafrica.com pour un devis.';
  end if;
  begin
    insert into subscription_requests(association_id, plan, months, amount, reference, created_label, expected_amount, discounted)
    values (p_assoc, t, p_months, p_amount, ref, actor_label(p_assoc), (q->>'amount')::bigint, (q->>'discounted')::boolean)
    returning id into nid;
  exception when unique_violation then
    raise exception 'Ce paiement est déjà déclaré (même référence).';
  end;
  perform write_log(p_assoc, format('a déclaré avoir payé l’abonnement VillageLink (formule %s, %s) : %s%s. En attente de validation.',
    initcap(t), case p_months when 12 then '1 an' else '1 mois' end, fmt_money(p_amount, 'XOF'),
    case when ref <> '' then ' (réf. ' || ref || ')' else '' end));
  return nid;
end $$;

-- 7. Propriétaire de VillageLink : états de la demande, activation, refus, fondatrices
create or replace function public.owner_set_request_status(p_request bigint, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare r subscription_requests;
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  if p_status not in ('verifying','confirmed') then raise exception 'État invalide.'; end if;
  select * into r from subscription_requests where id = p_request for update;
  if r.id is null or r.status not in ('pending','verifying') then raise exception 'Demande introuvable ou déjà traitée.'; end if;
  if p_status = 'verifying' and r.status <> 'pending' then raise exception 'Cette demande est déjà en vérification.'; end if;
  if p_status = 'confirmed' and r.expected_amount is not null and r.amount < r.expected_amount then
    raise exception 'Montant insuffisant : % reçu, % attendu.', fmt_money(r.amount, 'XOF'), fmt_money(r.expected_amount, 'XOF');
  end if;
  update subscription_requests set status = p_status where id = r.id;
end $$;

-- p_until est gardé pour la compatibilité avec l'app actuelle : il est ignoré. La date de fin est calculée ici.
create or replace function public.owner_activate(p_request bigint, p_until date default null) returns void
language plpgsql security definer set search_path = public as $$
declare r subscription_requests; a associations; st date; en date;
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  select * into r from subscription_requests where id = p_request for update;
  if r.id is null or r.status not in ('pending','verifying','confirmed') then raise exception 'Demande introuvable ou déjà traitée.'; end if;
  if r.expected_amount is not null and r.amount < r.expected_amount then
    raise exception 'Montant insuffisant : % reçu, % attendu.', fmt_money(r.amount, 'XOF'), fmt_money(r.expected_amount, 'XOF');
  end if;
  select * into a from associations where id = r.association_id for update;
  -- Début : le plus tardif entre la fin de l'abonnement actuel, la fin de l'essai et aujourd'hui
  -- (renouveler avant la fin ne fait rien perdre ; payer après la fin repart d'aujourd'hui).
  st := greatest(a.paid_until, a.trial_ends, current_date);
  en := (st + make_interval(months => r.months))::date;
  perform set_config('vl.system', 'on', true);
  update associations set plan = r.plan, paid_until = en, founder_used = founder_used or r.discounted where id = r.association_id;
  update subscription_requests set status = 'activated', decided_at = now(), period_start = st, period_end = en where id = r.id;
  insert into activity_log(association_id, actor_id, actor_label, message)
  values (r.association_id, null, 'VillageLink', format('a activé l’abonnement (formule %s) jusqu’au %s. Merci !',
    initcap(case r.plan when 'association' then 'moyenne' when 'federation' then 'grande' else r.plan end), to_char(en, 'DD/MM/YYYY')));
  perform set_config('vl.system', '', true);
end $$;

create or replace function public.owner_reject(p_request bigint, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare r subscription_requests; why text := trim(coalesce(p_note, ''));
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  select * into r from subscription_requests where id = p_request for update;
  if r.id is null or r.status not in ('pending','verifying','confirmed') then raise exception 'Demande introuvable ou déjà traitée.'; end if;
  if length(why) < 3 then raise exception 'Indiquez le motif.'; end if;
  update subscription_requests set status = 'rejected', decided_at = now(), note = left(why, 200) where id = r.id;
  insert into activity_log(association_id, actor_id, actor_label, message)
  values (r.association_id, null, 'VillageLink', format('n’a pas pu valider le paiement de l’abonnement. Motif : %s', why));
end $$;

create or replace function public.owner_set_founder(p_assoc uuid, p_value boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  if p_value is null then raise exception 'Valeur invalide.'; end if;
  perform pg_advisory_xact_lock(hashtext('founders'));
  if p_value and (select count(*) from associations where founder and id <> p_assoc) >= 10 then
    raise exception 'Les 10 places d’association fondatrice sont prises.';
  end if;
  perform set_config('vl.system', 'on', true);
  update associations set founder = p_value where id = p_assoc;
  perform set_config('vl.system', '', true);
end $$;

create or replace function public.owner_subscriptions() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  return jsonb_build_object(
    'requests', coalesce((select jsonb_agg(row_to_json(x) order by x.id) from (
        select r.*, a.name as assoc_name from subscription_requests r join associations a on a.id = r.association_id
        where r.status in ('pending','verifying','confirmed')) x), '[]'::jsonb),
    'assocs', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'plan', a.plan,
        'trial_ends', a.trial_ends, 'paid_until', a.paid_until, 'status', assoc_status(a.id),
        'blocked_reason', a.blocked_reason, 'founder', a.founder, 'founder_used', a.founder_used,
        'members', (select count(*) from members m where m.association_id = a.id and m.active and not m.pending),
        'tier', tier_for((select count(*)::int from members m where m.association_id = a.id and m.active and not m.pending)))
        order by coalesce(a.paid_until, a.trial_ends)) from associations a), '[]'::jsonb));
end $$;

revoke execute on function public.owner_set_request_status(bigint, text) from public, anon;
revoke execute on function public.owner_set_founder(uuid, boolean) from public, anon;
revoke execute on function public.owner_activate(bigint, date) from public, anon;
grant execute on function public.owner_set_request_status(bigint, text) to authenticated;
grant execute on function public.owner_set_founder(uuid, boolean) to authenticated;
grant execute on function public.owner_activate(bigint, date) to authenticated;

-- v2.3.1 : fin des limites
-- v2.3.1 : plus aucune limite de membres ni de fonctions.
create or replace function public.enforce_plan_features() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  return new;
end $$;
create or replace function public.members_plan_cap() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  return new;
end $$;
-- v2.3.2 : tableau de bord du propriétaire enrichi (lecture seule).
-- Revenus des abonnements, essais à relancer, passage essai -> payant, fonctions utilisées,
-- associations endormies, membres jamais connectés, inscriptions par semaine, alertes,
-- pays et devises, place utilisée, dernière sauvegarde.

-- Journal des exports de sauvegarde (écrit par la fonction backup-export, lu par le propriétaire seulement)
create table if not exists public.backup_runs (
  id         bigint generated always as identity primary key,
  ran_at     timestamptz not null default now(),
  tables     integer not null default 0,
  accounts   integer not null default 0,
  checked    boolean not null default false  -- true = simple vérification, pas un vrai export
);
alter table public.backup_runs enable row level security;
-- aucune politique : personne ne lit ni n'écrit par l'API ; seules les fonctions ci-dessous et backup-export y accèdent
revoke all on public.backup_runs from anon, authenticated;

create or replace function public.owner_insights() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; today date := current_date;
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then
    raise exception 'Réservé au propriétaire de VillageLink.';
  end if;

  with a as (
    select x.*, assoc_status(x.id) as status,
      (select count(*) from members m where m.association_id = x.id and m.active and not m.pending)::int as n,
      (select max(l.created_at) from activity_log l where l.association_id = x.id) as last_act
    from associations x
  ), paid as (
    select * from subscription_requests where status = 'activated'
  )
  select jsonb_build_object(
    'generated_at', now(),

    -- 1. Argent
    'money', jsonb_build_object(
      'month', coalesce((select sum(amount) from paid where decided_at >= date_trunc('month', now())), 0),
      'year', coalesce((select sum(amount) from paid where decided_at >= now() - interval '12 months'), 0),
      'total', coalesce((select sum(amount) from paid), 0),
      -- revenu mensuel régulier : dernier paiement de chaque association abonnée, ramené au mois
      'mrr', coalesce((select sum(p.amount / greatest(p.months, 1)) from a
               join lateral (select amount, months from paid where paid.association_id = a.id order by decided_at desc limit 1) p on true
               where a.status = 'active'), 0),
      'monthly', coalesce((select jsonb_agg(jsonb_build_object('month', to_char(mo, 'YYYY-MM'), 'amount',
                   coalesce((select sum(amount) from paid where date_trunc('month', decided_at) = mo), 0)) order by mo)
                 from generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') mo), '[]'::jsonb),
      'status', (select jsonb_object_agg(s, c) from (select status s, count(*) c from a group by status) z),
      'trials_ending', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'trial_ends', a.trial_ends,
                          'days', a.trial_ends - today, 'members', a.n,
                          'president', (select m.full_name from members m where m.association_id = a.id and m.role = 'president' and m.active and not m.pending order by m.created_at limit 1),
                          'phone', (select m.phone from members m where m.association_id = a.id and m.role = 'president' and m.active and not m.pending order by m.created_at limit 1))
                        order by a.trial_ends)
                        from a where a.paid_until is null and a.blocked_at is null and a.trial_ends between today and today + 7), '[]'::jsonb),
      'trials_done', (select count(*) from a where a.trial_ends < today),
      'converted', (select count(*) from a where a.trial_ends < today and exists (select 1 from paid where paid.association_id = a.id))
    ),

    -- 2. Usage
    'usage', jsonb_build_object(
      'features', jsonb_build_array(
        jsonb_build_object('k', 'Cotisations et opérations', 'rows', (select count(*) from transactions where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from transactions where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Paiements déclarés', 'rows', (select count(*) from payment_claims where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from payment_claims where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Dépenses à valider', 'rows', (select count(*) from expense_requests where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from expense_requests where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Discussion', 'rows', (select count(*) from messages where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from messages where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Annonces', 'rows', (select count(*) from announcements where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from announcements where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Réunions', 'rows', (select count(*) from meetings where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from meetings where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Votes', 'rows', (select count(*) from polls where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from polls where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Projets', 'rows', (select count(*) from projects where created_at > now() - interval '30 days') + (select count(*) from project_updates where created_at > now() - interval '30 days'),
                           'assocs', (select count(distinct association_id) from (select association_id from projects where created_at > now() - interval '30 days' union select p.association_id from project_updates u join projects p on p.id = u.project_id where u.created_at > now() - interval '30 days') z)),
        jsonb_build_object('k', 'Solidarité', 'rows', (select count(*) from collections where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from collections where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Documents', 'rows', (select count(*) from documents where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from documents where created_at > now() - interval '30 days'))
      ),
      'dormant', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'members', a.n, 'last', a.last_act,
                   'days', case when a.last_act is null then null else (today - a.last_act::date) end) order by a.last_act nulls first)
                 from a where a.last_act is null or a.last_act < now() - interval '14 days'), '[]'::jsonb),
      'never_total', (select count(*) from members where active and not pending and user_id is null),
      'never', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'never', z.c, 'members', a.n) order by z.c desc)
                 from a join (select association_id, count(*) c from members where active and not pending and user_id is null group by 1) z on z.association_id = a.id), '[]'::jsonb),
      'signups', coalesce((select jsonb_agg(jsonb_build_object('week', w::date,
                   'assocs', (select count(*) from associations where date_trunc('week', created_at) = w),
                   'accounts', (select count(*) from auth.users where date_trunc('week', created_at) = w)) order by w)
                 from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') w), '[]'::jsonb)
    ),

    -- 3. Alertes
    'alerts', jsonb_build_object(
      'no_treasurer', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'members', a.n) order by a.name)
                       from a where a.blocked_at is null and not exists (select 1 from members m where m.association_id = a.id and m.role = 'tresorier' and m.active and not m.pending)), '[]'::jsonb),
      'stuck_expenses', coalesce((select jsonb_agg(jsonb_build_object('assoc', x.name, 'amount', e.amount, 'currency', x.currency, 'category', e.category,
                          'days', today - e.created_at::date) order by e.created_at)
                         from expense_requests e join associations x on x.id = e.association_id
                         where e.status = 'En attente' and e.created_at < now() - interval '7 days'), '[]'::jsonb),
      'near_tier', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'members', a.n, 'tier', tier_for(a.n),
                     'limit', case tier_for(a.n) when 'petite' then 30 when 'moyenne' then 100 when 'grande' then 300 end) order by a.n desc)
                   from a where tier_for(a.n) in ('petite','moyenne','grande')
                     and a.n >= (case tier_for(a.n) when 'petite' then 30 when 'moyenne' then 100 else 300 end) * 0.9), '[]'::jsonb),
      'unpaid', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'status', a.status, 'members', a.n) order by a.name)
                 from a where a.status in ('grace', 'readonly')), '[]'::jsonb)
    ),

    -- 4. Où sont les clients
    'where', jsonb_build_object(
      'origin', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'n', c) order by c desc, k) from
                 (select coalesce(nullif(initcap(trim(origin_country)), ''), 'Non renseigné') k, count(*) c from associations group by 1) z), '[]'::jsonb),
      'residence', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'n', c) order by c desc, k) from
                 (select coalesce(nullif(initcap(trim(residence_country)), ''), 'Non renseigné') k, count(*) c from associations group by 1) z), '[]'::jsonb),
      'city', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'n', c) order by c desc, k) from
                 (select coalesce(nullif(initcap(trim(residence_city)), ''), 'Non renseigné') k, count(*) c from associations group by 1) z), '[]'::jsonb),
      'currency', coalesce((select jsonb_agg(jsonb_build_object('k', currency, 'n', c) order by c desc) from
                 (select currency, count(*) c from associations group by 1) z), '[]'::jsonb)
    ),

    -- 5. Santé du service
    'health', jsonb_build_object(
      'db_bytes', pg_database_size(current_database()),
      'db_limit', 500 * 1024 * 1024,
      'files_bytes', coalesce((select sum((metadata->>'size')::bigint) from storage.objects), 0),
      'files_limit', 1024 * 1024 * 1024,
      'files', coalesce((select jsonb_agg(jsonb_build_object('bucket', bucket_id, 'bytes', b, 'n', c) order by b desc) from
                 (select bucket_id, sum((metadata->>'size')::bigint) b, count(*) c from storage.objects group by 1) z), '[]'::jsonb),
      'last_backup', (select max(ran_at) from backup_runs where not checked),
      'backups_30d', (select count(*) from backup_runs where not checked and ran_at > now() - interval '30 days')
    )
  ) into r;
  return r;
end $$;
revoke execute on function public.owner_insights() from public, anon;
grant execute on function public.owner_insights() to authenticated;

-- ===== v2.3.8 : index et règle push =====
-- 1) La règle de lecture de push_subscriptions calcule auth.uid() une seule fois par requête.
drop policy if exists push_select on public.push_subscriptions;
create policy push_select on public.push_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 2) Index sur les clés étrangères qui n'en avaient pas.
create index if not exists announcements_created_by_idx on public.announcements (created_by);
create index if not exists associations_created_by_idx on public.associations (created_by);
create index if not exists expense_requests_collection_id_idx on public.expense_requests (collection_id);
create index if not exists expense_requests_project_id_idx on public.expense_requests (project_id);
create index if not exists expense_requests_tx_id_idx on public.expense_requests (tx_id);
create index if not exists fee_history_category_id_idx on public.fee_history (category_id);
create index if not exists meeting_attendance_member_id_idx on public.meeting_attendance (member_id);
create index if not exists member_category_history_category_id_idx on public.member_category_history (category_id);
create index if not exists member_exemptions_created_by_idx on public.member_exemptions (created_by);
create index if not exists pay_numbers_updated_by_idx on public.pay_numbers (updated_by);
create index if not exists payment_claims_created_by_idx on public.payment_claims (created_by);
create index if not exists payment_claims_decided_by_idx on public.payment_claims (decided_by);
create index if not exists poll_votes_member_id_idx on public.poll_votes (member_id);
create index if not exists poll_votes_option_id_idx on public.poll_votes (option_id);
create index if not exists project_updates_created_by_idx on public.project_updates (created_by);
create index if not exists projects_created_by_idx on public.projects (created_by);
create index if not exists projects_lead_member_id_idx on public.projects (lead_member_id);
create index if not exists sections_treasurer_member_id_idx on public.sections (treasurer_member_id);
create index if not exists subscription_requests_created_by_idx on public.subscription_requests (created_by);
create index if not exists transactions_created_by_idx on public.transactions (created_by);

-- ===== v2.3.9 : audit du 16/11/2026 (déclarations réparties, pas de date future) =====
create or replace function public.confirm_payment_claim(p_id bigint)
 returns bigint
 language plpgsql
 security definer
 set search_path = public
as $function$
declare r payment_claims; tid bigint; first_id bigint; rem bigint; p text; k int := 0;
        fee bigint; paid bigint; take bigint; cur text; note text;
begin
  select * into r from payment_claims where id = p_id for update;
  if r.id is null or not can_collect_member(r.member_id) then
    raise exception 'Seuls le trésorier, le président, le vice-président ou le trésorier de section confirment un paiement.';
  end if;
  if r.status <> 'pending' then raise exception 'Cette déclaration a déjà été traitée.'; end if;
  if r.created_by = auth.uid() or exists (select 1 from members m where m.id = r.member_id and m.user_id = auth.uid()) then
    raise exception 'Vous ne pouvez pas confirmer votre propre paiement. Un autre membre du bureau doit le faire.';
  end if;
  note := 'Payé par ' || r.method || ' au ' || r.sent_to || case when r.reference <> '' then ', réf. ' || r.reference else '' end || '. Déclaré par le membre.';
  fee := fee_of(r.member_id, r.period);
  select coalesce(sum(amount), 0) into paid from transactions
   where member_id = r.member_id and period = r.period and category = 'Cotisations';
  if fee <= 0 or r.amount <= fee - paid then
    -- Cas simple : le montant tient dans le mois déclaré (ou pas de cotisation fixée).
    -- Un mois déjà payé est refusé par le trigger tx_month_paid_check.
    insert into transactions(association_id, kind, category, amount, occurred_on, description, member_id, period, payment_method, comment)
    values (r.association_id, 'in', 'Cotisations', r.amount, r.created_at::date, 'Cotisation de ' || pfr(r.period), r.member_id, r.period, r.method, note)
    returning id into first_id;
  else
    if paid >= fee then
      raise exception '% est déjà payé pour ce membre. Choisissez un autre mois, ou refusez la déclaration si elle fait doublon.',
        initcap(pfr(r.period)) using errcode = '23P01';
    end if;
    select currency into cur from associations where id = r.association_id;
    note := left(note || ' Paiement de ' || fmt_money(r.amount, cur) || ' réparti sur plusieurs mois.', 500);
    rem := r.amount; p := r.period;
    while rem > 0 and k < 24 loop
      k := k + 1;
      if k = 1 or not is_exempt(r.member_id, p) then
        fee := fee_of(r.member_id, p);
        select coalesce(sum(amount), 0) into paid from transactions
         where member_id = r.member_id and period = p and category = 'Cotisations';
        if fee - paid > 0 then
          take := least(rem, fee - paid);
          insert into transactions(association_id, kind, category, amount, occurred_on, description, member_id, period, payment_method, comment)
          values (r.association_id, 'in', 'Cotisations', take, r.created_at::date, 'Cotisation de ' || pfr(p), r.member_id, p, r.method, note)
          returning id into tid;
          if first_id is null then first_id := tid; end if;
          rem := rem - take;
        end if;
      end if;
      p := to_char(to_date(p || '-01', 'YYYY-MM-DD') + interval '1 month', 'YYYY-MM');
    end loop;
    if rem > 0 then
      raise exception 'Ce montant couvre plus de 24 mois de cotisation. Vérifiez avec le membre, puis refusez la déclaration ou encaissez à la main.';
    end if;
  end if;
  update payment_claims set status = 'confirmed', decided_by = auth.uid(), decided_label = actor_label(r.association_id),
         decided_at = now(), transaction_id = first_id where id = p_id;
  return first_id;
end $function$;

create or replace function public.tx_check()
 returns trigger
 language plpgsql
 security definer
 set search_path = public
as $function$
begin
  if new.member_id is not null and not exists
     (select 1 from members where id = new.member_id and association_id = new.association_id) then
    raise exception 'Membre inconnu dans cette association.';
  end if;
  if new.project_id is not null and not exists
     (select 1 from projects where id = new.project_id and association_id = new.association_id) then
    raise exception 'Projet inconnu dans cette association.';
  end if;
  if new.proof_path <> '' and (new.proof_path not like new.association_id::text || '/%' or new.proof_path like '%..%') then
    raise exception 'Justificatif invalide.';
  end if;
  if new.reversal_of is null and new.amount <= 0 then
    raise exception 'Le montant doit être supérieur à 0.';
  end if;
  -- Un jour de marge pour les fuseaux horaires (le serveur est à l'heure UTC).
  if new.reversal_of is null and new.occurred_on > (now() at time zone 'utc')::date + 1 then
    raise exception 'La date ne peut pas être dans le futur.';
  end if;
  if new.reversal_of is not null and coalesce(current_setting('vl.reversing', true), '') <> 'on' then
    raise exception 'Une contre-écriture passe par la fonction prévue.';
  end if;
  if coalesce(current_setting('vl.approving', true), '') <> 'on' then
    new.created_by := auth.uid();
    new.approved_label := '';
    new.requested_label := '';
  end if;
  new.created_at := now();
  return new;
end $function$;

create or replace function public.expense_requests_check()
 returns trigger
 language plpgsql
 security definer
 set search_path = public
as $function$
begin
  if new.project_id is not null and not exists
     (select 1 from projects where id = new.project_id and association_id = new.association_id) then
    raise exception 'Projet inconnu dans cette association.';
  end if;
  if new.proof_path <> '' and (new.proof_path not like new.association_id::text || '/%' or new.proof_path like '%..%') then
    raise exception 'Justificatif invalide.';
  end if;
  if new.occurred_on > (now() at time zone 'utc')::date + 1 then
    raise exception 'La date ne peut pas être dans le futur.';
  end if;
  new.status := 'En attente';
  new.requested_by := auth.uid();
  new.requested_label := actor_label(new.association_id);
  new.decided_by := null; new.decided_label := ''; new.decided_at := null; new.decision_note := ''; new.tx_id := null;
  new.created_at := now();
  return new;
end $function$;
-- v2.4.1 (test) : grille Starter / Pro / Premium (décision d'Alpha du 14-18/11/2026).
-- Les clés internes restent 'petite', 'moyenne', 'grande' (aucune donnée à migrer) ; seuls les noms affichés,
-- les tailles et les prix changent :
--   Starter (petite)  : 1 à 30 membres,   3 000 FCFA / mois,  30 000 FCFA / an
--   Pro (moyenne)     : 31 à 200 membres, 7 500 FCFA / mois,  75 000 FCFA / an
--   Premium (grande)  : 201 membres et +, 15 000 FCFA / mois, 150 000 FCFA / an (plus de devis)
-- Offre fondatrice : Pro à 50 000 FCFA / an, chaque année tant que l'association est fondatrice (prix bloqué à vie),
-- 20 places au lieu de 10. Les autres formules n'ont pas de remise fondatrice.
-- Paiement par les liens SasPay (un lien par formule et par durée) ; activation toujours par le propriétaire.
-- Toutes les fonctions restent incluses dans chaque formule (pas de limite de fonctions).

create or replace function public.plan_label(p_plan text) returns text
language sql immutable set search_path = public as $$
  select case p_plan when 'petite' then 'Starter' when 'moyenne' then 'Pro' when 'grande' then 'Premium'
                     when 'association' then 'Pro' when 'federation' then 'Premium' else initcap(coalesce(p_plan, '')) end $$;
revoke execute on function public.plan_label(text) from public, anon;
grant execute on function public.plan_label(text) to authenticated;

create or replace function public.tier_for(n int) returns text
language sql immutable set search_path = public as $$
  select case when n is null or n < 0 then null
              when n <= 30 then 'petite' when n <= 200 then 'moyenne' else 'grande' end $$;

create or replace function public.plan_price(p_plan text, p_months int, p_founder boolean default false) returns bigint
language plpgsql immutable set search_path = public as $$
declare base bigint;
begin
  base := case p_plan when 'petite' then 3000 when 'moyenne' then 7500 when 'grande' then 15000 end;
  if base is null then raise exception 'Formule invalide.'; end if;
  if p_months = 1 then return base;
  elsif p_months = 12 then
    if p_founder and p_plan = 'moyenne' then return 50000; end if;  -- offre fondatrice : Pro à 50 000 FCFA par an
    return base * 10;                                               -- 10 mois payés, 2 mois offerts
  else raise exception 'Durée invalide.'; end if;
end $$;

-- Devis : la remise fondatrice s'applique chaque année (prix bloqué à vie), seulement pour la formule Pro à l'année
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
  disc := coalesce(a.founder, false) and p_months = 12 and t = 'moyenne';
  return jsonb_build_object('members', n, 'plan', t, 'months', p_months, 'amount', plan_price(t, p_months, disc), 'discounted', disc);
end $$;
revoke execute on function public.sub_quote(uuid, int) from public, anon;
grant execute on function public.sub_quote(uuid, int) to authenticated;

-- Mêmes fonctions qu'en 2.3.0, avec les noms Starter / Pro / Premium dans le journal
create or replace function public.request_subscription(p_assoc uuid, p_plan text, p_months int, p_amount bigint, p_reference text)
returns bigint language plpgsql security definer set search_path = public as $$
declare nid bigint; ref text := trim(coalesce(p_reference, '')); q jsonb; t text;
begin
  if not has_role(p_assoc, array['president','vice_president','tresorier']) then
    raise exception 'Seuls le président, le vice-président et le trésorier gèrent l’abonnement.';
  end if;
  if p_plan not in ('association','federation','petite','moyenne','grande') or p_months not in (1, 12)
     or p_amount is null or p_amount <= 0 then
    raise exception 'Formule invalide.';
  end if;
  if length(ref) > 60 then raise exception 'Référence trop longue.'; end if;
  if exists (select 1 from subscription_requests where association_id = p_assoc and status in ('pending','verifying','confirmed')) then
    raise exception 'Une demande est déjà en attente de validation par VillageLink.';
  end if;
  q := sub_quote(p_assoc, p_months);
  t := q->>'plan';
  if t = 'devis' then
    raise exception 'Plus de 300 membres : écrivez à contact@villagelinkafrica.com pour un devis.';
  end if;
  begin
    insert into subscription_requests(association_id, plan, months, amount, reference, created_label, expected_amount, discounted)
    values (p_assoc, t, p_months, p_amount, ref, actor_label(p_assoc), (q->>'amount')::bigint, (q->>'discounted')::boolean)
    returning id into nid;
  exception when unique_violation then
    raise exception 'Ce paiement est déjà déclaré (même référence).';
  end;
  perform write_log(p_assoc, format('a déclaré avoir payé l’abonnement VillageLink (formule %s, %s) : %s%s. En attente de validation.',
    plan_label(t), case p_months when 12 then '1 an' else '1 mois' end, fmt_money(p_amount, 'XOF'),
    case when ref <> '' then ' (réf. ' || ref || ')' else '' end));
  return nid;
end $$;

create or replace function public.owner_activate(p_request bigint, p_until date default null) returns void
language plpgsql security definer set search_path = public as $$
declare r subscription_requests; a associations; st date; en date;
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  select * into r from subscription_requests where id = p_request for update;
  if r.id is null or r.status not in ('pending','verifying','confirmed') then raise exception 'Demande introuvable ou déjà traitée.'; end if;
  if r.expected_amount is not null and r.amount < r.expected_amount then
    raise exception 'Montant insuffisant : % reçu, % attendu.', fmt_money(r.amount, 'XOF'), fmt_money(r.expected_amount, 'XOF');
  end if;
  select * into a from associations where id = r.association_id for update;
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

-- 20 places d'association fondatrice
create or replace function public.owner_set_founder(p_assoc uuid, p_value boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then raise exception 'Réservé au propriétaire de VillageLink.'; end if;
  if p_value is null then raise exception 'Valeur invalide.'; end if;
  perform pg_advisory_xact_lock(hashtext('founders'));
  if p_value and (select count(*) from associations where founder and id <> p_assoc) >= 20 then
    raise exception 'Les 20 places d’association fondatrice sont prises.';
  end if;
  perform set_config('vl.system', 'on', true);
  update associations set founder = p_value where id = p_assoc;
  perform set_config('vl.system', '', true);
end $$;

-- Tableau du propriétaire : « proche de la taille supérieure » avec les nouvelles tailles (30 et 200)
create or replace function public.owner_insights() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; today date := current_date;
begin
  if not exists (select 1 from app_admins where user_id = auth.uid()) then
    raise exception 'Réservé au propriétaire de VillageLink.';
  end if;

  with a as (
    select x.*, assoc_status(x.id) as status,
      (select count(*) from members m where m.association_id = x.id and m.active and not m.pending)::int as n,
      (select max(l.created_at) from activity_log l where l.association_id = x.id) as last_act
    from associations x
  ), paid as (
    select * from subscription_requests where status = 'activated'
  )
  select jsonb_build_object(
    'generated_at', now(),

    -- 1. Argent
    'money', jsonb_build_object(
      'month', coalesce((select sum(amount) from paid where decided_at >= date_trunc('month', now())), 0),
      'year', coalesce((select sum(amount) from paid where decided_at >= now() - interval '12 months'), 0),
      'total', coalesce((select sum(amount) from paid), 0),
      -- revenu mensuel régulier : dernier paiement de chaque association abonnée, ramené au mois
      'mrr', coalesce((select sum(p.amount / greatest(p.months, 1)) from a
               join lateral (select amount, months from paid where paid.association_id = a.id order by decided_at desc limit 1) p on true
               where a.status = 'active'), 0),
      'monthly', coalesce((select jsonb_agg(jsonb_build_object('month', to_char(mo, 'YYYY-MM'), 'amount',
                   coalesce((select sum(amount) from paid where date_trunc('month', decided_at) = mo), 0)) order by mo)
                 from generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') mo), '[]'::jsonb),
      'status', (select jsonb_object_agg(s, c) from (select status s, count(*) c from a group by status) z),
      'trials_ending', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'trial_ends', a.trial_ends,
                          'days', a.trial_ends - today, 'members', a.n,
                          'president', (select m.full_name from members m where m.association_id = a.id and m.role = 'president' and m.active and not m.pending order by m.created_at limit 1),
                          'phone', (select m.phone from members m where m.association_id = a.id and m.role = 'president' and m.active and not m.pending order by m.created_at limit 1))
                        order by a.trial_ends)
                        from a where a.paid_until is null and a.blocked_at is null and a.trial_ends between today and today + 7), '[]'::jsonb),
      'trials_done', (select count(*) from a where a.trial_ends < today),
      'converted', (select count(*) from a where a.trial_ends < today and exists (select 1 from paid where paid.association_id = a.id))
    ),

    -- 2. Usage
    'usage', jsonb_build_object(
      'features', jsonb_build_array(
        jsonb_build_object('k', 'Cotisations et opérations', 'rows', (select count(*) from transactions where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from transactions where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Paiements déclarés', 'rows', (select count(*) from payment_claims where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from payment_claims where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Dépenses à valider', 'rows', (select count(*) from expense_requests where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from expense_requests where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Discussion', 'rows', (select count(*) from messages where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from messages where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Annonces', 'rows', (select count(*) from announcements where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from announcements where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Réunions', 'rows', (select count(*) from meetings where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from meetings where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Votes', 'rows', (select count(*) from polls where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from polls where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Projets', 'rows', (select count(*) from projects where created_at > now() - interval '30 days') + (select count(*) from project_updates where created_at > now() - interval '30 days'),
                           'assocs', (select count(distinct association_id) from (select association_id from projects where created_at > now() - interval '30 days' union select p.association_id from project_updates u join projects p on p.id = u.project_id where u.created_at > now() - interval '30 days') z)),
        jsonb_build_object('k', 'Solidarité', 'rows', (select count(*) from collections where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from collections where created_at > now() - interval '30 days')),
        jsonb_build_object('k', 'Documents', 'rows', (select count(*) from documents where created_at > now() - interval '30 days'), 'assocs', (select count(distinct association_id) from documents where created_at > now() - interval '30 days'))
      ),
      'dormant', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'members', a.n, 'last', a.last_act,
                   'days', case when a.last_act is null then null else (today - a.last_act::date) end) order by a.last_act nulls first)
                 from a where a.last_act is null or a.last_act < now() - interval '14 days'), '[]'::jsonb),
      'never_total', (select count(*) from members where active and not pending and user_id is null),
      'never', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'never', z.c, 'members', a.n) order by z.c desc)
                 from a join (select association_id, count(*) c from members where active and not pending and user_id is null group by 1) z on z.association_id = a.id), '[]'::jsonb),
      'signups', coalesce((select jsonb_agg(jsonb_build_object('week', w::date,
                   'assocs', (select count(*) from associations where date_trunc('week', created_at) = w),
                   'accounts', (select count(*) from auth.users where date_trunc('week', created_at) = w)) order by w)
                 from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') w), '[]'::jsonb)
    ),

    -- 3. Alertes
    'alerts', jsonb_build_object(
      'no_treasurer', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'members', a.n) order by a.name)
                       from a where a.blocked_at is null and not exists (select 1 from members m where m.association_id = a.id and m.role = 'tresorier' and m.active and not m.pending)), '[]'::jsonb),
      'stuck_expenses', coalesce((select jsonb_agg(jsonb_build_object('assoc', x.name, 'amount', e.amount, 'currency', x.currency, 'category', e.category,
                          'days', today - e.created_at::date) order by e.created_at)
                         from expense_requests e join associations x on x.id = e.association_id
                         where e.status = 'En attente' and e.created_at < now() - interval '7 days'), '[]'::jsonb),
      'near_tier', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'members', a.n, 'tier', tier_for(a.n),
                     'limit', case tier_for(a.n) when 'petite' then 30 when 'moyenne' then 200 end) order by a.n desc)
                   from a where tier_for(a.n) in ('petite','moyenne')
                     and a.n >= (case tier_for(a.n) when 'petite' then 30 else 200 end) * 0.9), '[]'::jsonb),
      'unpaid', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'status', a.status, 'members', a.n) order by a.name)
                 from a where a.status in ('grace', 'readonly')), '[]'::jsonb)
    ),

    -- 4. Où sont les clients
    'where', jsonb_build_object(
      'origin', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'n', c) order by c desc, k) from
                 (select coalesce(nullif(initcap(trim(origin_country)), ''), 'Non renseigné') k, count(*) c from associations group by 1) z), '[]'::jsonb),
      'residence', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'n', c) order by c desc, k) from
                 (select coalesce(nullif(initcap(trim(residence_country)), ''), 'Non renseigné') k, count(*) c from associations group by 1) z), '[]'::jsonb),
      'city', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'n', c) order by c desc, k) from
                 (select coalesce(nullif(initcap(trim(residence_city)), ''), 'Non renseigné') k, count(*) c from associations group by 1) z), '[]'::jsonb),
      'currency', coalesce((select jsonb_agg(jsonb_build_object('k', currency, 'n', c) order by c desc) from
                 (select currency, count(*) c from associations group by 1) z), '[]'::jsonb)
    ),

    -- 5. Santé du service
    'health', jsonb_build_object(
      'db_bytes', pg_database_size(current_database()),
      'db_limit', 500 * 1024 * 1024,
      'files_bytes', coalesce((select sum((metadata->>'size')::bigint) from storage.objects), 0),
      'files_limit', 1024 * 1024 * 1024,
      'files', coalesce((select jsonb_agg(jsonb_build_object('bucket', bucket_id, 'bytes', b, 'n', c) order by b desc) from
                 (select bucket_id, sum((metadata->>'size')::bigint) b, count(*) c from storage.objects group by 1) z), '[]'::jsonb),
      'last_backup', (select max(ran_at) from backup_runs where not checked),
      'backups_30d', (select count(*) from backup_runs where not checked and ran_at > now() - interval '30 days')
    )
  ) into r;
  return r;
end $$;
-- VillageLink 2.4.3 — Un seul président par association, et passation de la présidence
-- Une association n'a plus qu'un président actif. On ne peut plus nommer un deuxième
-- président (ajout, changement de rôle ou réintégration). Pour céder le rôle, le président
-- appelle transfer_presidency : le nouveau devient président et l'ancien prend le rôle choisi.
-- Les associations qui ont déjà deux présidents les gardent : la règle ne bloque que
-- le fait de DEVENIR président.

create or replace function public.members_one_president_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('vl.system', true), '') = 'on'
     or coalesce(current_setting('vl.transfer', true), '') = 'on' then
    return new;
  end if;
  if new.role = 'president' and new.active and not new.pending
     and (tg_op = 'INSERT' or old.role <> 'president' or not old.active or old.pending)
     and exists (select 1 from members where association_id = new.association_id
                   and role = 'president' and active and not pending and id <> new.id) then
    raise exception 'L''association a déjà un président. Pour céder ce rôle, utilisez « Passer la présidence » sur la fiche du nouveau président.';
  end if;
  return new;
end $$;
revoke execute on function public.members_one_president_check() from public, anon, authenticated;
drop trigger if exists members_one_president_check on public.members;
create trigger members_one_president_check before insert or update on public.members
  for each row execute function public.members_one_president_check();

create or replace function public.transfer_presidency(p_member uuid, p_my_role text) returns void
language plpgsql security definer set search_path = public as $$
declare me members; t members;
begin
  select * into t from members where id = p_member;
  if t.id is null then raise exception 'Membre introuvable.'; end if;
  select * into me from members where association_id = t.association_id and user_id = auth.uid()
    and role = 'president' and active and not pending limit 1;
  if me.id is null then raise exception 'Seul le président peut passer la présidence.'; end if;
  if t.id = me.id then raise exception 'Choisissez un autre membre.'; end if;
  if not t.active or t.pending then raise exception 'Ce membre n''est pas actif dans l''association.'; end if;
  if t.user_id is null then
    raise exception '% n''a pas encore de compte VillageLink relié. Il doit d''abord rejoindre l''association avec le code d''invitation.', t.full_name;
  end if;
  if p_my_role not in ('vice_president', 'secretaire', 'tresorier', 'projets', 'membre') then
    raise exception 'Choisissez votre nouveau rôle.';
  end if;
  perform set_config('vl.transfer', 'on', true);
  update members set role = 'president' where id = t.id;
  perform set_config('vl.transfer', 'off', true);
  update members set role = p_my_role where id = me.id;
  perform write_log(t.association_id, format('a passé la présidence à %s.', t.full_name));
end $$;
revoke execute on function public.transfer_presidency(uuid, text) from public, anon;
grant execute on function public.transfer_presidency(uuid, text) to authenticated;
-- VillageLink 2.4.4 — Au plus 3 vice-présidents et 3 trésoriers actifs par association
-- (décision d'Alpha du 24/11/2026). Comme pour le président, la règle bloque seulement le fait
-- de DEVENIR vice-président ou trésorier quand la limite est atteinte (ajout, changement de rôle,
-- réintégration) ; une association déjà au-dessus garde ses membres et peut les changer de rôle.

create or replace function public.role_cap(p_role text) returns integer
language sql immutable set search_path = public as $$
  select case p_role when 'vice_president' then 3 when 'tresorier' then 3 else null end
$$;

create or replace function public.members_role_cap_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare cap integer := role_cap(new.role);
begin
  if coalesce(current_setting('vl.system', true), '') = 'on' or cap is null then
    return new;
  end if;
  if new.active and not new.pending
     and (tg_op = 'INSERT' or old.role <> new.role or not old.active or old.pending)
     and (select count(*) from members where association_id = new.association_id
            and role = new.role and active and not pending and id <> new.id) >= cap then
    raise exception 'L''association a déjà % %s. Changez d''abord le rôle de l''un d''eux.',
      cap, case new.role when 'vice_president' then 'vice-président' else 'trésorier' end;
  end if;
  return new;
end $$;
revoke execute on function public.members_role_cap_check() from public, anon, authenticated;
drop trigger if exists members_role_cap_check on public.members;
create trigger members_role_cap_check before insert or update on public.members
  for each row execute function public.members_role_cap_check();
-- VillageLink 2.4.6 — « Il reprend » sur une dispense qui commence ce mois-ci (ou plus tard)
-- Avant : le dernier mois dispensé ne pouvait pas être avant le début, donc une dispense
-- commencée ce mois restait au moins pour ce mois. Maintenant, choisir le mois juste avant
-- le début ANNULE la dispense (ligne retirée, annulation écrite au journal). Permis seulement
-- si la dispense n'a encore touché aucun mois passé, pour ne jamais changer l'historique.

create or replace function public.end_exemption(p_id bigint, p_last text) returns void
language plpgsql security definer set search_path = public as $$
declare e member_exemptions; who text; cur text := to_char(now(), 'YYYY-MM');
begin
  select * into e from member_exemptions where id = p_id for update;
  if e.id is null or not has_role(e.association_id, array['president','vice_president','secretaire','tresorier']) then
    raise exception 'Seul le bureau peut mettre fin à une dispense.';
  end if;
  if p_last !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Mois invalide.'; end if;
  select full_name into who from members where id = e.member_id;
  if p_last < e.from_period then
    if e.from_period < cur then
      raise exception 'Le dernier mois dispensé ne peut pas être avant le début de la dispense.';
    end if;
    delete from member_exemptions where id = p_id;
    perform write_log(e.association_id, format('a annulé la dispense de %s (elle devait commencer en %s).', who, pfr(e.from_period)));
    return;
  end if;
  if e.to_period is not null and p_last > e.to_period then raise exception 'La dispense finit déjà avant ce mois.'; end if;
  update member_exemptions set to_period = p_last, ended_label = actor_label(e.association_id) where id = p_id;
  perform write_log(e.association_id, format('a mis fin à la dispense de %s (dernier mois dispensé : %s).', who, pfr(p_last)));
end $$;
revoke execute on function public.end_exemption(bigint, text) from public, anon;
grant execute on function public.end_exemption(bigint, text) to authenticated;

-- ===== v2.5.1 (10/12/2026) : tableau du propriétaire protégé par code à 6 chiffres (MFA TOTP) =====
-- v2.5.1 : tableau du propriétaire protégé par un code à 6 chiffres (MFA TOTP de Supabase).
-- Les fonctions owner_* n'acceptent plus qu'une session vérifiée au niveau aal2
-- (mot de passe ou Google + code de l'appli d'authentification).
-- am_owner reste au niveau aal1 : elle sert seulement à afficher la carte et à proposer l'inscription.
-- Retour arrière : remplacer public.owner_mfa_ok() par
--   exists (select 1 from app_admins where user_id = auth.uid())
-- dans les mêmes fonctions (même boucle, motifs inversés).

create or replace function public.owner_mfa_ok() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_admins where user_id = auth.uid())
     and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;
revoke execute on function public.owner_mfa_ok() from public, anon;
grant execute on function public.owner_mfa_ok() to authenticated;

do $$
declare r record; d text;
  old_check constant text := 'exists (select 1 from app_admins where user_id = auth.uid())';
begin
  for r in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'owner_activate','owner_block','owner_insights','owner_reject','owner_set_dates',
      'owner_set_founder','owner_set_request_status','owner_stats','owner_subscriptions','owner_unblock')
  loop
    d := pg_get_functiondef(r.oid);
    if position(old_check in d) = 0 then
      raise exception 'Contrôle propriétaire introuvable dans %', r.proname;
    end if;
    execute replace(d, old_check, 'public.owner_mfa_ok()');
  end loop;
end $$;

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

-- v2.8.0 : alerte quand les numéros de paiement changent (audit sécurité du 12/12/2026).
-- Avant : seul updated_at existait, mis à jour à chaque enregistrement, même sans changement.
-- Maintenant : changed_at / changed_by / changed_what ne bougent que si un numéro, le nom du titulaire
-- ou le lien Wave déjà enregistré change vraiment. La première saisie des numéros n'est pas une alerte.
alter table public.pay_numbers
  add column if not exists changed_at timestamptz,
  add column if not exists changed_by uuid,
  add column if not exists changed_what text not null default '';

create or replace function public.set_pay_numbers(p_assoc uuid, p_holder text, p_wave text, p_orange text, p_free text)
returns void language plpgsql security definer set search_path = public as $$
declare h text := trim(coalesce(p_holder, '')); w text := trim(coalesce(p_wave, '')); o text := trim(coalesce(p_orange, '')); f text := trim(coalesce(p_free, ''));
        old pay_numbers; what text[] := '{}';
begin
  if not has_role(p_assoc, array['president','tresorier']) then
    raise exception 'Seuls le président et le trésorier changent les numéros de paiement.';
  end if;
  perform assert_writable(p_assoc);
  if (w <> '' or o <> '' or f <> '') and length(h) < 2 then
    raise exception 'Indiquez le nom qui s''affiche chez Wave ou Orange Money pour ces numéros.';
  end if;
  select * into old from pay_numbers where association_id = p_assoc for update;
  if old.association_id is not null and (coalesce(old.wave, '') <> '' or coalesce(old.orange, '') <> '' or coalesce(old.free, '') <> '') then
    if coalesce(old.wave, '') <> w then what := what || 'Wave'::text; end if;
    if coalesce(old.orange, '') <> o then what := what || 'Orange Money'::text; end if;
    if coalesce(old.free, '') <> f then what := what || 'Free Money'::text; end if;
    if coalesce(old.holder, '') <> h then what := what || 'nom du titulaire'::text; end if;
  end if;
  insert into pay_numbers(association_id, holder, wave, orange, free, updated_by, updated_at)
  values (p_assoc, h, w, o, f, auth.uid(), now())
  on conflict (association_id) do update set holder = excluded.holder, wave = excluded.wave, orange = excluded.orange,
    free = excluded.free, updated_by = excluded.updated_by, updated_at = now();
  if cardinality(what) > 0 then
    update pay_numbers set changed_at = now(), changed_by = auth.uid(), changed_what = array_to_string(what, ', ')
     where association_id = p_assoc;
  end if;
  perform write_log(p_assoc, format('a changé les numéros de paiement mobile money : Wave %s, Orange Money %s, Free Money %s (au nom de %s).',
    coalesce(nullif(w, ''), 'aucun'), coalesce(nullif(o, ''), 'aucun'), coalesce(nullif(f, ''), 'aucun'), coalesce(nullif(h, ''), '—')));
end $$;

create or replace function public.set_pay_numbers(p_assoc uuid, p_holder text, p_wave text, p_orange text, p_free text, p_wave_link text)
returns void language plpgsql security definer set search_path = public as $$
declare l text := trim(coalesce(p_wave_link, '')); ol text;
begin
  l := split_part(split_part(l, '?', 1), '#', 1);
  if l <> '' and right(l, 1) <> '/' then l := l || '/'; end if;
  if l <> '' and l !~ '^https://pay\.wave\.com/m/[A-Za-z0-9_-]{4,40}/c/[a-z]{2}/$' then
    raise exception 'Le lien Wave doit commencer par https://pay.wave.com/m/ (copiez-le depuis Wave : Envoi de lien).';
  end if;
  select wave_link into ol from pay_numbers where association_id = p_assoc;
  perform public.set_pay_numbers(p_assoc, p_holder, p_wave, p_orange, p_free);
  update pay_numbers set wave_link = l where association_id = p_assoc;
  if coalesce(ol, '') <> '' and ol <> l then
    update pay_numbers set changed_at = now(), changed_by = auth.uid(),
      changed_what = case when changed_at = now() and changed_what <> '' then changed_what || ', lien Wave' else 'lien Wave' end
     where association_id = p_assoc;
  end if;
  if l <> '' then perform write_log(p_assoc, format('a enregistré le lien de paiement Wave %s.', l)); end if;
end $$;

revoke execute on function public.set_pay_numbers(uuid, text, text, text, text) from public, anon;
revoke execute on function public.set_pay_numbers(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.set_pay_numbers(uuid, text, text, text, text) to authenticated;
grant execute on function public.set_pay_numbers(uuid, text, text, text, text, text) to authenticated;

-- v2.8.1 : corrections après relecture de la v2.8.0 (alerte numéros de paiement).
-- 1. Plus de trou « vider puis remettre » : une fois des numéros enregistrés (ou une alerte déjà posée),
--    tout changement suivant alerte, même si les anciennes valeurs étaient vides.
-- 2. Ajouter ou changer le lien Wave alerte aussi quand l'ancien lien était vide.
-- 3. Les numéros se comparent sur les chiffres seulement (« 77 123 » = « 77123 » : pas de fausse alerte).
-- 4. changed_by suit updated_by : clé vers auth.users, vidée si le compte est supprimé.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'pay_numbers_changed_by_fkey') then
    alter table public.pay_numbers add constraint pay_numbers_changed_by_fkey
      foreign key (changed_by) references auth.users(id) on delete set null;
  end if;
end $$;
create index if not exists pay_numbers_changed_by_idx on public.pay_numbers(changed_by);

create or replace function public.set_pay_numbers(p_assoc uuid, p_holder text, p_wave text, p_orange text, p_free text)
returns void language plpgsql security definer set search_path = public as $$
declare h text := trim(coalesce(p_holder, '')); w text := trim(coalesce(p_wave, '')); o text := trim(coalesce(p_orange, '')); f text := trim(coalesce(p_free, ''));
        old pay_numbers; what text[] := '{}';
begin
  if not has_role(p_assoc, array['president','tresorier']) then
    raise exception 'Seuls le président et le trésorier changent les numéros de paiement.';
  end if;
  perform assert_writable(p_assoc);
  if (w <> '' or o <> '' or f <> '') and length(h) < 2 then
    raise exception 'Indiquez le nom qui s''affiche chez Wave ou Orange Money pour ces numéros.';
  end if;
  select * into old from pay_numbers where association_id = p_assoc for update;
  -- Première saisie = aucune ligne, ou ligne jamais remplie (ni numéro, ni lien, ni alerte passée).
  if old.association_id is not null and (coalesce(old.wave, '') <> '' or coalesce(old.orange, '') <> '' or coalesce(old.free, '') <> ''
       or coalesce(old.wave_link, '') <> '' or old.changed_at is not null) then
    if regexp_replace(coalesce(old.wave, ''), '\D', '', 'g') <> regexp_replace(w, '\D', '', 'g') then what := what || 'Wave'::text; end if;
    if regexp_replace(coalesce(old.orange, ''), '\D', '', 'g') <> regexp_replace(o, '\D', '', 'g') then what := what || 'Orange Money'::text; end if;
    if regexp_replace(coalesce(old.free, ''), '\D', '', 'g') <> regexp_replace(f, '\D', '', 'g') then what := what || 'Free Money'::text; end if;
    if coalesce(old.holder, '') <> h then what := what || 'nom du titulaire'::text; end if;
  end if;
  insert into pay_numbers(association_id, holder, wave, orange, free, updated_by, updated_at)
  values (p_assoc, h, w, o, f, auth.uid(), now())
  on conflict (association_id) do update set holder = excluded.holder, wave = excluded.wave, orange = excluded.orange,
    free = excluded.free, updated_by = excluded.updated_by, updated_at = now();
  if cardinality(what) > 0 then
    update pay_numbers set changed_at = now(), changed_by = auth.uid(), changed_what = array_to_string(what, ', ')
     where association_id = p_assoc;
  end if;
  perform write_log(p_assoc, format('a changé les numéros de paiement mobile money : Wave %s, Orange Money %s, Free Money %s (au nom de %s).',
    coalesce(nullif(w, ''), 'aucun'), coalesce(nullif(o, ''), 'aucun'), coalesce(nullif(f, ''), 'aucun'), coalesce(nullif(h, ''), '—')));
end $$;

create or replace function public.set_pay_numbers(p_assoc uuid, p_holder text, p_wave text, p_orange text, p_free text, p_wave_link text)
returns void language plpgsql security definer set search_path = public as $$
declare l text := trim(coalesce(p_wave_link, '')); old pay_numbers;
begin
  l := split_part(split_part(l, '?', 1), '#', 1);
  if l <> '' and right(l, 1) <> '/' then l := l || '/'; end if;
  if l <> '' and l !~ '^https://pay\.wave\.com/m/[A-Za-z0-9_-]{4,40}/c/[a-z]{2}/$' then
    raise exception 'Le lien Wave doit commencer par https://pay.wave.com/m/ (copiez-le depuis Wave : Envoi de lien).';
  end if;
  select * into old from pay_numbers where association_id = p_assoc for update;
  perform public.set_pay_numbers(p_assoc, p_holder, p_wave, p_orange, p_free);
  update pay_numbers set wave_link = l where association_id = p_assoc;
  if coalesce(old.wave_link, '') <> l and old.association_id is not null
     and (coalesce(old.wave, '') <> '' or coalesce(old.orange, '') <> '' or coalesce(old.free, '') <> ''
          or coalesce(old.wave_link, '') <> '' or old.changed_at is not null) then
    update pay_numbers set changed_at = now(), changed_by = auth.uid(),
      changed_what = case when changed_at = now() and changed_what <> '' then changed_what || ', lien Wave' else 'lien Wave' end
     where association_id = p_assoc;
  end if;
  if l <> '' then perform write_log(p_assoc, format('a enregistré le lien de paiement Wave %s.', l)); end if;
end $$;

revoke execute on function public.set_pay_numbers(uuid, text, text, text, text) from public, anon;
revoke execute on function public.set_pay_numbers(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.set_pay_numbers(uuid, text, text, text, text) to authenticated;
grant execute on function public.set_pay_numbers(uuid, text, text, text, text, text) to authenticated;
-- v2.9.0 : un simple membre ajouté par le bureau avec son numéro entre directement dans
-- l'association quand il se connecte avec ce numéro et le code WhatsApp (numéro prouvé).
-- Règles (décision d'Alpha du 13/12/2026) :
--   * seul le numéro du compte confirmé par code (auth.users.phone_confirmed_at) compte ;
--     un numéro tapé dans un formulaire ne relie jamais rien ;
--   * seulement les fiches de rôle « membre », actives, sans compte et non en attente ;
--     une fiche du bureau se relie toujours à la main ;
--   * dans toutes les associations qui ont ajouté ce numéro, sauf si l'on y a déjà un compte ;
--   * deux fiches ou plus au même numéro dans une association (famille qui partage un
--     téléphone) : on n'en relie aucune, la personne passe par le code d'invitation ;
--   * association suspendue : rien n'est relié.
--   * la session doit venir d'un code reçu (amr « otp ») : un compte créé avec numéro et
--     mot de passe sans code ne relie rien, même si Supabase confirme le numéro tout seul ;
--   * on compte TOUTES les fiches de l'association qui portent ce numéro (bureau, déjà reliée,
--     retirée…) : il faut qu'il n'y en ait qu'une, et qu'elle remplisse les conditions.
-- Comparaison des numéros (relecture database-architect du 13/12/2026) : « members.country »
-- est le pays de RÉSIDENCE, pas celui du numéro. Donc :
--   * numéro écrit avec +, 00 ou 11 chiffres et plus : pris tel quel ;
--   * numéro national commençant par 0 (« 07 71… ») : jamais relié automatiquement ;
--   * numéro national sans 0 (« 77 123 45 67 ») : relié seulement si le pays de la fiche, le pays
--     d'origine et le pays de résidence de l'association donnent tous le même indicatif.
-- Changement de numéro d'une fiche : écrit au journal (members_log).
-- Retour arrière : drop function public.claim_by_phone(); drop function public.phone_claim_key(text,text,text,text);
-- drop function public.dial_code(text); drop index public.members_phone8_idx ; remettre members_log de la v2.2.x.

create or replace function public.dial_code(p_country text) returns text
language sql immutable set search_path = public as $$
  select case regexp_replace(lower(translate(trim(coalesce(p_country, '')), 'ÉÈÊËÀÂÄÎÏÔÖÛÜÇéèêëàâäîïôöûüç’', 'EEEEAAAIIOOUUCeeeeaaaiioouuc''')), '[\s_]+', ' ', 'g')
    when 'senegal' then '221' when 'guinee' then '224' when 'guinee conakry' then '224'
    when 'mali' then '223' when 'cote d''ivoire' then '225' when 'cote divoire' then '225'
    when 'mauritanie' then '222' when 'gambie' then '220' when 'guinee-bissau' then '245'
    when 'guinee bissau' then '245' when 'burkina faso' then '226' when 'niger' then '227'
    when 'togo' then '228' when 'benin' then '229' when 'sierra leone' then '232'
    when 'liberia' then '231' when 'cameroun' then '237' when 'gabon' then '241'
    when 'maroc' then '212' when 'france' then '33' when 'belgique' then '32'
    when 'espagne' then '34' when 'italie' then '39' when 'allemagne' then '49'
    when 'suisse' then '41' when 'portugal' then '351' when 'pays-bas' then '31'
    when 'royaume-uni' then '44' when 'etats-unis' then '1' when 'usa' then '1'
    when 'canada' then '1' else null end;
$$;

-- Numéro au format international (chiffres seuls) quand on peut en être sûr, sinon null.
create or replace function public.phone_claim_key(p_phone text, c1 text, c2 text, c3 text) returns text
language sql immutable set search_path = public as $$
  select case
    when length(d) < 8 then null
    when trim(coalesce(p_phone, '')) ~ '^(\+|00)' then regexp_replace(d, '^00', '')
    when length(d) >= 11 and d !~ '^0' then d
    when d ~ '^0' then null
    else (select case when count(distinct k) = 1 then min(k) end
            from unnest(array[dial_code(c1), dial_code(c2), dial_code(c3)]) k) || d
  end
  from (select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') as d) x;
$$;

create index if not exists members_phone8_idx on public.members (right(regexp_replace(phone, '\D', '', 'g'), 8));

create or replace function public.claim_by_phone() returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); ph text; n int := 0; k int; r record;
begin
  if me is null then return 0; end if;
  if not exists (select 1 from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) e
                  where e ->> 'method' in ('otp', 'sms')) then return 0; end if;
  select regexp_replace(coalesce(u.phone, ''), '\D', '', 'g') into ph
    from auth.users u where u.id = me and u.phone_confirmed_at is not null;
  if coalesce(length(ph), 0) < 8 then return 0; end if;
  for r in
    select c.association_id, min(c.id::text)::uuid as id
      from (select m.*, phone_claim_key(m.phone, m.country, a.origin_country, a.residence_country) as pk
              from members m join associations a on a.id = m.association_id
             where right(regexp_replace(m.phone, '\D', '', 'g'), 8) = right(ph, 8)
               and a.blocked_at is null) c
     group by c.association_id
    having count(*) = 1
       and bool_and(c.pk = ph and c.user_id is null and c.role = 'membre' and c.active and not c.pending)
       and not exists (select 1 from members x where x.association_id = c.association_id and x.user_id = me)
  loop
    begin
      perform set_config('vl.system', 'on', true);
      update members set user_id = me where id = r.id and user_id is null;
      get diagnostics k = row_count;
      perform set_config('vl.system', 'off', true);
      if k = 1 then
        perform write_log(r.association_id, 'est entré dans l''association avec son numéro de téléphone (fiche ajoutée par le bureau).');
        n := n + 1;
      end if;
    exception when unique_violation then
      perform set_config('vl.system', 'off', true);   -- demande d'adhésion envoyée au même moment
    end;
  end loop;
  return n;
end $$;

-- Journal : un changement de numéro de téléphone d'une fiche laisse une trace.
create or replace function public.members_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('vl.system', true), '') = 'on' then return null; end if;
  if tg_op = 'INSERT' then
    perform write_log(new.association_id, format('a ajouté %s comme membre.', new.full_name));
  elsif new.role <> old.role then
    perform write_log(new.association_id, format('a changé le rôle de %s.', new.full_name));
  elsif new.active <> old.active then
    perform write_log(new.association_id, case when new.active
      then format('a réintégré %s dans l''association.', new.full_name)
      else format('a retiré %s de l''association.', new.full_name) end);
  elsif new.phone is distinct from old.phone then
    perform write_log(new.association_id, format('a changé le numéro de téléphone de %s.', new.full_name));
  end if;
  return null;
end $$;

revoke execute on function public.dial_code(text) from public, anon, authenticated;
revoke execute on function public.phone_claim_key(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.members_log() from public, anon, authenticated;
revoke execute on function public.claim_by_phone() from public, anon;
grant execute on function public.claim_by_phone() to authenticated;

-- ===== v2.9.1 (16/12/2026) : offre fondatrice -50 % la 1re année, 3 formules, 10 places, jusqu'au 30/04/2027 =====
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

-- ===== v2.9.2 (16/12/2026) =====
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


-- ===== v2.10.0 (23/12/2026) =====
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


-- ===== v2.10.1 (23/12/2026) =====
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


-- ===== v2.11.0 (23/12/2026) =====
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
