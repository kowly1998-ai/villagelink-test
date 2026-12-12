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
