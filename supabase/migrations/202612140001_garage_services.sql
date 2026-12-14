-- Chạy sau migration env_logs trên dự án mới. Không xóa dữ liệu đã có.
begin;
create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  serial_number varchar(128) unique not null, name text not null,
  created_at timestamptz not null default now()
);
insert into public.devices(serial_number,name)
select 'GARAGE19-C6','ESP32-C6 Super Mini' where not exists (select 1 from public.devices);
alter table public.env_logs add column if not exists device_id uuid references public.devices(id);
create table if not exists public.alert_logs (
  id bigint generated always as identity primary key,
  env_log_id bigint not null references public.env_logs(id), message text not null,
  threshold_c numeric not null, status text not null, created_at timestamptz default now(),
  sent_at timestamptz, error_message text
);
create table if not exists public.daily_reports (
  id bigint generated always as identity primary key,
  device_id uuid references public.devices(id) not null,
  period_start timestamptz not null, period_end timestamptz not null,
  created_at timestamptz default now()
);
create table if not exists public.email_logs (
  id bigint generated always as identity primary key,
  report_id bigint references public.daily_reports(id) not null,
  recipient_email text not null, subject text not null, status text not null,
  created_at timestamptz default now(), sent_at timestamptz, error_message text
);
alter table public.devices enable row level security;
alter table public.env_logs enable row level security;
alter table public.alert_logs enable row level security;
alter table public.daily_reports enable row level security;
alter table public.email_logs enable row level security;
grant select on public.devices to service_role;
grant select, insert on public.env_logs, public.alert_logs, public.daily_reports, public.email_logs to service_role;
do $$ declare t text; seq text; begin
foreach t in array array['env_logs','alert_logs','daily_reports','email_logs'] loop
  seq := pg_get_serial_sequence('public.' || t,'id');
  if seq is not null then execute format('grant usage on sequence %s to service_role',seq); end if;
end loop; end $$;
commit;
