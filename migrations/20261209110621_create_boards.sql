-- create boards
-- Optional account-backed saved boards. RLS is enabled on every table in this
-- migration; grants go to `authenticated` only (nothing to anon).

create table public.boards (
  id bigint generated always as identity primary key,
  owner_id text not null default auth.uid() references auth."user"(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now()
);

create table public.board_anchors (
  id bigint generated always as identity primary key,
  board_id bigint not null references public.boards(id) on delete cascade,
  owner_id text not null default auth.uid(),
  position smallint not null check (position between 0 and 4),
  anchor_type text not null check (anchor_type in ('Caregiver','Hospital','Office','Park')),
  label text check (char_length(label) <= 40),
  lon double precision not null check (lon between -180 and 180),
  lat double precision not null check (lat between -90 and 90),
  allowed_minutes smallint not null check (allowed_minutes between 1 and 30)
);

create table public.board_homes (
  id bigint generated always as identity primary key,
  board_id bigint not null references public.boards(id) on delete cascade,
  owner_id text not null default auth.uid(),
  position smallint not null check (position between 0 and 2),
  label text check (char_length(label) <= 40),
  lon double precision not null check (lon between -180 and 180),
  lat double precision not null check (lat between -90 and 90)
);

create index boards_owner_id_idx on public.boards (owner_id);
create index board_anchors_owner_id_idx on public.board_anchors (owner_id);
create index board_anchors_board_id_idx on public.board_anchors (board_id);
create index board_homes_owner_id_idx on public.board_homes (owner_id);
create index board_homes_board_id_idx on public.board_homes (board_id);

alter table public.boards enable row level security;
alter table public.board_anchors enable row level security;
alter table public.board_homes enable row level security;

revoke all on public.boards, public.board_anchors, public.board_homes from anon, public;
grant select, insert, update, delete on public.boards to authenticated;
grant select, insert, update, delete on public.board_anchors to authenticated;
grant select, insert, update, delete on public.board_homes to authenticated;

-- boards
create policy boards_select on public.boards for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy boards_insert on public.boards for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy boards_update on public.boards for update to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy boards_delete on public.boards for delete to authenticated
  using ((select auth.uid()) = owner_id);

-- board_anchors
create policy board_anchors_select on public.board_anchors for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy board_anchors_insert on public.board_anchors for insert to authenticated
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1 from public.boards b
      where b.id = board_id and b.owner_id = (select auth.uid())
    )
  );
create policy board_anchors_update on public.board_anchors for update to authenticated
  using ((select auth.uid()) = owner_id)
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1 from public.boards b
      where b.id = board_id and b.owner_id = (select auth.uid())
    )
  );
create policy board_anchors_delete on public.board_anchors for delete to authenticated
  using ((select auth.uid()) = owner_id);

-- board_homes
create policy board_homes_select on public.board_homes for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy board_homes_insert on public.board_homes for insert to authenticated
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1 from public.boards b
      where b.id = board_id and b.owner_id = (select auth.uid())
    )
  );
create policy board_homes_update on public.board_homes for update to authenticated
  using ((select auth.uid()) = owner_id)
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1 from public.boards b
      where b.id = board_id and b.owner_id = (select auth.uid())
    )
  );
create policy board_homes_delete on public.board_homes for delete to authenticated
  using ((select auth.uid()) = owner_id);
