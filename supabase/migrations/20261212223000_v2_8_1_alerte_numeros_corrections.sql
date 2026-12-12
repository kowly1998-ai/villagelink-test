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
