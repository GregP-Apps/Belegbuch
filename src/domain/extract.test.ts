import { describe, expect, test } from 'vitest';
import { extractFields } from './extract';
import baumarkt from './fixtures/baumarkt-bon.txt?raw';
import handwerker from './fixtures/handwerker-rechnung.txt?raw';
import hotel from './fixtures/hotel-rechnung-10-20.txt?raw';
import baeckerei from './fixtures/baeckerei-summe.txt?raw';
import unleserlich from './fixtures/unleserlich.txt?raw';

const TODAY = '2026-11-28';
const RATES = [20, 13, 10, 0];
const run = (t: string) => extractFields(t, TODAY, RATES);

describe('fixtures', () => {
  test('Baumarkt-Kassenbon mit 20 %', () => {
    expect(run(baumarkt)).toEqual({
      supplier: 'Baumarkt Kramer GmbH',
      invoiceDate: '2026-04-03',
      invoiceNo: '004711',
      lines: [{ taxRate: 20, netCents: 2907, taxCents: 581, grossCents: 3488 }],
      grossTotalCents: 3488,
    });
  });
  test('Handwerkerrechnung mit Netto/USt/Brutto', () => {
    expect(run(handwerker)).toEqual({
      supplier: 'Installateur Huber & Söhne OG',
      invoiceDate: '2026-03-15',
      invoiceNo: '2026-0142',
      lines: [{ taxRate: 20, netCents: 100000, taxCents: 20000, grossCents: 120000 }],
      grossTotalCents: 120000,
    });
  });
  test('Rechnung mit 10 % und 20 %', () => {
    expect(run(hotel)).toEqual({
      supplier: 'Gasthof Zum Hirschen KG',
      invoiceDate: '2026-10-28',
      invoiceNo: 'R-2026/0815',
      lines: [
        { taxRate: 10, netCents: 9091, taxCents: 909, grossCents: 10000 },
        { taxRate: 20, netCents: 5000, taxCents: 1000, grossCents: 6000 },
      ],
      grossTotalCents: 16000,
    });
  });
  test('Bon nur mit Summe: lines bleibt leer', () => {
    expect(run(baeckerei)).toEqual({
      supplier: 'Bäckerei Mayer',
      invoiceDate: '2026-04-03',
      invoiceNo: null,
      lines: [],
      grossTotalCents: 1240,
    });
  });
  test('unleserlich ergibt lauter null und leere lines', () => {
    expect(run(unleserlich)).toEqual({
      supplier: null, invoiceDate: null, invoiceNo: null, lines: [], grossTotalCents: null,
    });
  });
});

describe('Datum', () => {
  test.each([['03.04.26', '2026-04-03'], ['3.4.2026', '2026-04-03'], ['2026-04-03', '2026-04-03']])(
    'Datum %s', (s, iso) => expect(extractFields(`Datum ${s}`, TODAY, [20, 13, 10, 0]).invoiceDate).toBe(iso));
  test('Datum in der Zukunft wird verworfen', () =>
    expect(extractFields('Datum 01.01.2030', TODAY, [20]).invoiceDate).toBeNull());
  test('Datum vor 2000 wird verworfen', () =>
    expect(run('Datum 31.12.1999').invoiceDate).toBeNull());
  test('heute ist erlaubt', () => expect(run('Datum 28.11.2026').invoiceDate).toBe('2026-11-28'));
  test('ungültiger Kalendertag wird verworfen', () =>
    expect(run('Datum 31.02.2026').invoiceDate).toBeNull());
  test('Datum neben "Rechnungsdatum" gewinnt vor dem ersten Datum', () =>
    expect(run('Lieferung 01.02.2026\nRechnungsdatum 05.02.2026').invoiceDate).toBe('2026-02-05'));
  test('"Leistungsdatum" zählt nicht als "Datum"', () =>
    expect(run('Leistungsdatum 01.02.2026\nDatum 05.02.2026').invoiceDate).toBe('2026-02-05'));
  test('ohne Stichwort gewinnt das erste Datum', () =>
    expect(run('01.02.2026 und 05.02.2026').invoiceDate).toBe('2026-02-01'));
  test('Uhrzeit, Telefon, UID und IBAN sind keine Daten', () =>
    expect(run('Tel 01 234 56.78 UID ATU12345678 14:32 AT61 1904 3002 3457 3201').invoiceDate).toBeNull());
});

describe('Rechnungsnummer', () => {
  test.each([
    ['Rechnung Nr. 123', '123'], ['Rechnungsnummer: A-77/2026', 'A-77/2026'],
    ['Rechnungs-Nr 9', '9'], ['Beleg-Nr 004711', '004711'], ['Belegnr: 5', '5'], ['Re.-Nr. 8815', '8815'],
  ])('%s', (t, no) => expect(run(t).invoiceNo).toBe(no));
  test('ohne Stichwort null', () => expect(run('Nr 5').invoiceNo).toBeNull());
  test.each([
    ['Rechnungsnummer\nDatum 15.03.2026'],
    ['Rechnungsnummer   Kundennummer\n2026-0142 K-77'],
    ['Rechnung Nr.\n15.03.2026'],
    ['Rechnung Nr 15.03.2026'],
  ])('Label allein oder ohne Nummer ergibt null: %j', (t) => expect(run(t).invoiceNo).toBeNull());
  test('späterer gültiger Treffer wird gefunden', () =>
    expect(run('Rechnungsnummer Kundennummer\nRechnung Nr. 42').invoiceNo).toBe('42'));
});

describe('Beträge', () => {
  test('Gesamtbetrag ist der größte Betrag der Stichwortzeilen', () =>
    expect(run('Zwischensumme 10,00\nTotal 12,00\nBar 50,00').grossTotalCents).toBe(1200));
  test('Mengen, Jahre und Telefonnummern sind keine Beträge', () =>
    expect(run('Summe 2 x 3\nTel 0316 55 66 77\nGesamt 2026').grossTotalCents).toBeNull());
  test('Tausenderpunkt wird gelesen', () =>
    expect(run('Brutto 1.234,56 EUR').grossTotalCents).toBe(123456));
  test('Steuerzeile mit nur Steuerbetrag und Gesamtsumme', () => {
    const r = run('Summe 120,00\n20% USt 20,00');
    expect(r.lines).toEqual([{ taxRate: 20, netCents: 10000, taxCents: 2000, grossCents: 12000 }]);
  });
  test('unbekannter Steuersatz ergibt keine Zeile', () =>
    expect(extractFields('13 % USt 1,30 11,30', TODAY, [20]).lines).toEqual([]));
  test('Steuerzeile mit Netto, Steuer und Brutto, die nicht zusammenpassen, bleibt ohne Beträge', () =>
    expect(run('20 % 100,00 50,00 120,00').lines).toEqual(
      [{ taxRate: 20, netCents: null, taxCents: null, grossCents: null }]));
});

describe('Steuerzeilen filtern', () => {
  test('Positionszeilen mit Satzspalte ergeben keine Phantomzeilen neben der Steuerzeile', () => {
    const t = '1 Boiler 720,00 20%\n2 Rohr 80,00 20%\nSteuersatz Netto USt Brutto\n20,00 % 666,67 133,33 800,00\nSumme 800,00';
    expect(run(t).lines).toEqual([{ taxRate: 20, netCents: 66667, taxCents: 13333, grossCents: 80000 }]);
  });
  test('ohne klassifizierte Zeile bleibt je Satz genau eine Zeile ohne Beträge', () =>
    expect(run('1 Boiler 720,00 20%\n2 Rohr 80,00 20%').lines).toEqual(
      [{ taxRate: 20, netCents: null, taxCents: null, grossCents: null }]));
  test('Rabatt- und Aktionszeilen sind keine Steuerzeilen', () =>
    expect(run('10 % Rabatt -3,00\nAktion 20% 5,99').lines).toEqual([]));
  test('doppelt wiederholte Steuerübersicht wird nur einmal geliefert', () => {
    const row = '20,00 % 100,00 20,00 120,00';
    expect(run(`${row}\nSumme 120,00\n${row}`).lines).toHaveLength(1);
  });
});

describe('Lieferant', () => {
  test('erste Zeile mit mindestens drei Buchstaben, keine Datums-/Betragszeile', () =>
    expect(run('\n 03.04.2026\n12,50\nab\n  Café Central  \nSumme 12,50').supplier).toBe('Café Central'));
});

describe('Robustheit', () => {
  test('wirft nie', () => {
    const garbage = Array.from({ length: 5000 }, (_, i) => String.fromCharCode((i * 7919) % 65536)).join('');
    const inputs = [
      '', '\n\n', ' ', garbage, 'a'.repeat(1_000_000), '1.'.repeat(200_000), '9,99 '.repeat(100_000),
      'Rechnung Nr'.repeat(50_000), '\u0000\u0001￿\uD800',
    ];
    for (const t of inputs) expect(() => run(t)).not.toThrow();
  });
  test('leerer Text ergibt lauter null', () =>
    expect(run('')).toEqual({ supplier: null, invoiceDate: null, invoiceNo: null, lines: [], grossTotalCents: null }));
});
