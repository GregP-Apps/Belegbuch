import { describe, expect, test } from 'vitest';
import de from './de.json';
import ru from './ru.json';

type Tree = { [key: string]: string | Tree };

function flatKeys(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [prefix + key] : flatKeys(value, `${prefix}${key}.`),
  );
}

function get(tree: Tree, path: string): string | undefined {
  let node: string | Tree | undefined = tree;
  for (const part of path.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

// Keys whose value is legitimately identical in both languages (units; language names, which are
// written in their own language).
const ALLOW_SAME = ['units.percent', 'login.langDe', 'login.langRu'];

describe('i18n resources', () => {
  test('de und ru haben dieselben Schlüssel', () => {
    expect(flatKeys(ru).sort()).toEqual(flatKeys(de).sort());
  });

  test('kein ru-Wert ist leer oder gleich dem de-Wert', () => {
    for (const k of flatKeys(de)) {
      expect(get(ru, k), k).toBeTruthy();
      if (!ALLOW_SAME.includes(k)) expect(get(ru, k), k).not.toBe(get(de, k));
    }
  });
});
