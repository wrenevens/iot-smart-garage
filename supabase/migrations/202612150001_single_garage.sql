begin;

alter table public.env_logs drop column if exists device_id;
alter table public.daily_reports drop column if exists device_id;

drop table if exists public.devices;
drop table if exists public.accounts;
drop table if exists public.system_settings;

do $$
begin
  if to_regtype('public.delivery_status') is null then
    create type public.delivery_status as enum ('pending', 'sent', 'failed');
  end if;
end
$$;

alter table public.alert_logs
  alter column status drop default,
  alter column status type public.delivery_status using status::text::public.delivery_status,
  alter column status set default 'pending';

alter table public.email_logs
  alter column status drop default,
  alter column status type public.delivery_status using status::text::public.delivery_status,
  alter column status set default 'pending';

commit;
