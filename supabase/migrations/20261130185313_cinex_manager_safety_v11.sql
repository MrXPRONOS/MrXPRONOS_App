insert into public.cinex_publish_settings(key,value) values
 ('manager_paused','false'),
 ('deletion_paused','true'),
 ('legacy_mutation_paused','true'),
 ('manager_lease','{"token":"","until":0}'),
 ('telegram_cooldown_until','0')
 on conflict(key) do nothing;
 -- All new automatic deletion remains on hold until a live proof path is certified.
 -- Legacy mutation is also held while the new manager is being stabilized.;