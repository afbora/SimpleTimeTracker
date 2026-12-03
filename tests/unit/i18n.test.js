import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTranslator, formatMessage, LANGUAGES, resolveLanguage } from '../../js/lib/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const locale = (lang) => JSON.parse(read(`_locales/${lang}/messages.json`));
const placeholders = (message) => [...message.matchAll(/\$([a-z0-9_@]+)\$/gi)].map((m) => m[1]).sort();

const en = locale('en');

describe('locales', () => {
  it('has a folder for each language and nothing else', () => {
    expect(fs.readdirSync(path.join(ROOT, '_locales')).sort()).toEqual(Object.keys(LANGUAGES).sort());
  });

  it.each(Object.keys(LANGUAGES))('%s has the same keys and placeholders as English', (lang) => {
    const messages = locale(lang);
    expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort());

    for (const [key, entry] of Object.entries(messages)) {
      expect(entry.message.trim(), `${lang}.${key}`).not.toBe('');
      expect(placeholders(entry.message), `${lang}.${key}`).toEqual(placeholders(en[key].message));
      for (const name of placeholders(entry.message)) {
        expect(entry.placeholders?.[name]?.content, `${lang}.${key} $${name}$`).toMatch(/^\$\d$/);
      }
    }
  });

  it('defines every key the pages, scripts and manifest use', () => {
    const html = read('popup.html') + read('options.html');
    const scripts = ['js/popup.js', 'js/options.js'].map(read).join('\n');
    const used = new Set([
      ...[...html.matchAll(/data-i18n(?:-title|-placeholder|-label)?="([^"]+)"/g)].map((m) => m[1]),
      ...[...scripts.matchAll(/\bt\('([A-Za-z]+)'/g)].map((m) => m[1]),
      ...[...read('manifest.json').matchAll(/__MSG_([A-Za-z]+)__/g)].map((m) => m[1]),
    ]);

    expect([...used].filter((key) => !en[key])).toEqual([]);
  });
});

describe('resolveLanguage', () => {
  it.each([
    ['auto', 'tr', 'tr'],
    ['auto', 'de-DE', 'de'],
    ['auto', 'pt-BR', 'en'],
    ['auto', '', 'en'],
    [undefined, 'ru', 'ru'],
    ['fr', 'tr', 'fr'],
    ['xx', 'it', 'it'],
  ])('setting %j with browser %j gives %j', (setting, ui, expected) => {
    expect(resolveLanguage(setting, ui)).toBe(expected);
  });
});

describe('translator', () => {
  it('fills placeholders', () => {
    expect(formatMessage({ message: 'Delete “$name$”?', placeholders: { name: { content: '$1' } } }, ['A'])).toBe('Delete “A”?');
  });

  it('falls back to English, then to the key', () => {
    const t = createTranslator({ save: { message: 'Kaydet' } }, en);
    expect(t('save')).toBe('Kaydet');
    expect(t('cancel')).toBe('Cancel');
    expect(t('todayTime', '1:00:00')).toBe('Today 1:00:00');
    expect(t('nope')).toBe('nope');
  });
});
