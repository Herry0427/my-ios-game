-- Snake economy is exclusively owned by the removed game; identity stays intact.
begin;
alter table public.profiles
  drop column if exists "highScore",
  drop column if exists "unlockedSkins",
  drop column if exists "currentSkin",
  drop column if exists coins,
  drop column if exists "calabashCount",
  drop column if exists crates,
  drop column if exists "unlockedMaps",
  drop column if exists "currentMap";
comment on table public.profiles is '共享昵称登录档案';
notify pgrst, 'reload schema';
commit;
