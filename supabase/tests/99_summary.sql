do $$
begin
  raise notice 'RESULT: % passed, % failed', (select count(*) filter (where ok) from t.results), (select count(*) filter (where not ok) from t.results);
  if exists (select 1 from t.results where not ok) then
    raise exception 'FAILED CHECKS: %', (select string_agg(label, '; ') from t.results where not ok);
  end if;
end $$;
