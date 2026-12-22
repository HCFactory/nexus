-- Signed-in and anonymous clients no longer write public.users directly.
-- Server code writes it with the service role.
revoke update on public.users from public, anon, authenticated;
drop policy if exists "Users can update their own profile" on public.users;

-- Rollback (restores the state read from the live database before applying):
-- grant update on public.users to anon, authenticated;
-- create policy "Users can update their own profile" on public.users
--   for update to authenticated using (auth.uid() = id);
