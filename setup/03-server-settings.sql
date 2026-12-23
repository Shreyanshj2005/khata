-- Apply with the new server version. Keep browser reads subject to the original member policy.
begin;
revoke insert,update,delete on public.whatsapp_settings from authenticated,anon;
grant select on public.whatsapp_settings to authenticated;
grant all on public.whatsapp_settings to service_role;
commit;
