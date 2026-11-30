create table if not exists public.image_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  image_name text not null check (char_length(image_name) between 1 and 180),
  perceptual_hash text not null check (perceptual_hash ~ '^[0-9a-f]{16}$'),
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp')),
  file_size_bytes bigint not null check (file_size_bytes > 0 and file_size_bytes <= 5242880),
  consent_confirmed boolean not null default false check (consent_confirmed = true),
  created_at timestamptz not null default now()
);

alter table public.image_checks enable row level security;
revoke all on table public.image_checks from anon;
grant select, insert, delete on table public.image_checks to authenticated;

drop policy if exists "Users can view their own image checks" on public.image_checks;
create policy "Users can view their own image checks"
  on public.image_checks for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own image checks" on public.image_checks;
create policy "Users can create their own image checks"
  on public.image_checks for insert to authenticated
  with check ((select auth.uid()) = user_id and consent_confirmed = true);

drop policy if exists "Users can delete their own image checks" on public.image_checks;
create policy "Users can delete their own image checks"
  on public.image_checks for delete to authenticated
  using ((select auth.uid()) = user_id);

comment on table public.image_checks is
  'Stores user-owned perceptual fingerprints only. Original image files are processed in-browser and are not uploaded or retained.';
