-- 018 · 听书仅同步文本，朗读使用各设备的系统语音，不保存音频。
-- 沿用昵称标识；不是安全认证，请勿存储敏感文本。
create table if not exists public.listenbook_items (
  user_id text not null,
  id text not null,
  text text not null default '',
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

comment on table public.listenbook_items is '按昵称同步听书文本；deleted 保留删除标记，防止离线旧设备复活文本；不存音频';
drop trigger if exists listenbook_items_set_updated_at on public.listenbook_items;
create trigger listenbook_items_set_updated_at
  before update on public.listenbook_items
  for each row execute procedure public.set_profiles_updated_at();
alter table public.listenbook_items disable row level security;
grant select, insert, update, delete on table public.listenbook_items to anon, authenticated;
