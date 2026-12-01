drop function if exists public.reserve_web_image_search(integer);

create or replace function public.reserve_web_image_search(
  p_user_id uuid,
  p_daily_limit integer default 3
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
  v_today date := (now() at time zone 'utc')::date;
  v_month date := date_trunc('month', now() at time zone 'utc')::date;
begin
  if current_setting('request.jwt.claim.role', true) is distinct from 'service_role' then
    return false;
  end if;

  if p_user_id is null or p_daily_limit < 1 or p_daily_limit > 10 then
    return false;
  end if;

  begin
    insert into public.web_image_search_monthly_usage (month_start, request_count)
    values (v_month, 1)
    on conflict (month_start) do update
      set request_count = public.web_image_search_monthly_usage.request_count + 1
      where public.web_image_search_monthly_usage.request_count < 800;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'Monthly web-search allowance reached';
    end if;

    insert into public.web_image_search_user_usage (user_id, usage_day, request_count)
    values (p_user_id, v_today, 1)
    on conflict (user_id, usage_day) do update
      set request_count = public.web_image_search_user_usage.request_count + 1
      where public.web_image_search_user_usage.request_count < p_daily_limit;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'Daily web-search allowance reached';
    end if;
  exception
    when raise_exception then
      return false;
  end;

  return true;
end;
$$;

revoke all on function public.reserve_web_image_search(uuid, integer) from public, anon, authenticated;
grant execute on function public.reserve_web_image_search(uuid, integer) to service_role;
