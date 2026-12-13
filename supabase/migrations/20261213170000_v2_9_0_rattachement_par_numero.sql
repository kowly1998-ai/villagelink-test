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
