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
