-- A browser or phone stops getting the last person's notifications once
-- someone else uses it (Codex focused re-check, 19/12/2026). Signing out
-- takes the device off the account, but a session can end without signing
-- out (it lapses, or the browser forgets it), and then whoever signs in
-- next could get the last person's messages. Opening the app now checks:
-- a device saved for someone other than the person signed in is taken off
-- their account, and the device turns its notifications off itself.
--
-- Only the device itself can do this: it presents its own push address or
-- app token, which nobody else has. Nobody can take any other device off
-- someone's account. Says whether it was someone else's.

create function public.release_device(p_endpoint text default null, p_token text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_released boolean := false;
begin
  if v_me is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_endpoint is not null then
    delete from public.push_subscriptions
    where endpoint = p_endpoint and profile_id <> v_me;
    v_released := found;
  end if;
  if p_token is not null then
    delete from public.app_devices
    where token = p_token and profile_id <> v_me;
    v_released := v_released or found;
  end if;
  return v_released;
end;
$$;

grant execute on function public.release_device(text, text) to authenticated;
