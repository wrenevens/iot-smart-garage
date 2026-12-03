-- Mỗi dòng là một lần đo DHT11 từ topic parking/basement/env.
begin;

create table public.env_logs (
    id bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    temp numeric not null,
    hum numeric not null check (hum between 0 and 100)
);

-- Phục vụ biểu đồ lịch sử và truy vấn các số đo gần nhất.
create index env_logs_created_at_id_idx
    on public.env_logs (created_at desc, id desc);

-- Node-RED đọc/ghi qua backend. Dashboard lấy dữ liệu từ Node-RED.
alter table public.env_logs enable row level security;
revoke all on table public.env_logs from public, anon, authenticated, service_role;
grant select, insert on table public.env_logs to service_role;
grant usage on sequence public.env_logs_id_seq to service_role;

commit;
