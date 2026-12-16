-- Business sign-up saves the business and its owner together (Audit 04,
-- finding 04-04). Two separate saves could leave a business nobody belongs
-- to if the second failed, and its ABN then couldn't be registered again.
-- Only the server calls this, with the details it has just looked up on
-- the ABN register; the business's columns come from `p_business`, and
-- any it leaves out keep their defaults.
create function public.create_business(p_owner uuid, p_business jsonb)
returns public.businesses
language plpgsql
set search_path = ''
as $$
declare
  columns text;
  created public.businesses;
begin
  select string_agg(quote_ident(key), ', ') into columns
  from jsonb_object_keys(p_business) as key;
  execute format(
    'insert into public.businesses (%1$s) '
      || 'select %1$s from jsonb_populate_record(null::public.businesses, $1) returning *',
    columns
  ) into created using p_business;
  insert into public.business_users (business_id, profile_id, role, accepted_at)
  values (created.id, p_owner, 'owner', now());
  return created;
end;
$$;

revoke execute on function public.create_business(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.create_business(uuid, jsonb) to service_role;
