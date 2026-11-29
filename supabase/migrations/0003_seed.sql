-- Belegbuch 0003: starting data (payers, properties, tax rates, categories).
-- Run third. Safe to run twice: rows have fixed ids and are skipped when they exist, so edits
-- made in the app are never overwritten. No user accounts are created here.

-- Payers (order of creation = order in the app)
insert into public.payers (id, name) values
  ('a1000000-0000-4000-8000-000000000001', 'Viktor'),
  ('a1000000-0000-4000-8000-000000000002', 'Anna'),
  ('a1000000-0000-4000-8000-000000000003', 'Bernd')
on conflict (id) do nothing;

insert into public.properties (id, name, address) values
  ('b1000000-0000-4000-8000-000000000001', 'Stadtwohnung', ''),
  ('b1000000-0000-4000-8000-000000000002', 'Landhaus', '')
on conflict (id) do nothing;

insert into public.tax_rates (rate) values (20), (13), (10), (0)
on conflict (rate) do nothing;

insert into public.categories (id, name_de, name_ru, booking_class, sort) values
  ('c1000000-0000-4000-8000-000000000001', 'Anschaffung', 'Приобретение', '', 1),
  ('c1000000-0000-4000-8000-000000000002', 'Herstellung / Umbau', 'Строительство / перестройка', '', 2),
  ('c1000000-0000-4000-8000-000000000003', 'Instandsetzung', 'Капитальный ремонт', '', 3),
  ('c1000000-0000-4000-8000-000000000004', 'Instandhaltung', 'Текущий ремонт', '', 4),
  ('c1000000-0000-4000-8000-000000000005', 'Möbel', 'Мебель', '', 5),
  ('c1000000-0000-4000-8000-000000000006', 'Einrichtung und Geräte', 'Оборудование и техника', '', 6),
  ('c1000000-0000-4000-8000-000000000007', 'Planung und Behörden', 'Проектирование и ведомства', '', 7),
  ('c1000000-0000-4000-8000-000000000008', 'Laufende Kosten', 'Текущие расходы', '', 8),
  ('c1000000-0000-4000-8000-000000000009', 'Finanzierung', 'Финансирование', '', 9),
  ('c1000000-0000-4000-8000-000000000010', 'Sonstiges', 'Прочее', '', 10)
on conflict (id) do nothing;
