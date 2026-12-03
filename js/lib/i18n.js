// Translations from _locales/<lang>/messages.json (the chrome.i18n format).
// chrome.i18n.getMessage() always follows the browser language, so messages are loaded
// here to let people pick another language in the options.

export const LANGUAGES = Object.freeze({
  en: 'English',
  tr: 'Türkçe',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  it: 'Italiano',
  ru: 'Русский',
});

export const DEFAULT_LANGUAGE = 'en';

/** The language to use: the chosen one, else the browser's if supported, else English. */
export function resolveLanguage(setting, uiLanguage = '') {
  if (setting && setting !== 'auto' && Object.hasOwn(LANGUAGES, setting)) {
    return setting;
  }

  const base = String(uiLanguage).toLowerCase().split(/[-_]/)[0];
  return Object.hasOwn(LANGUAGES, base) ? base : DEFAULT_LANGUAGE;
}

/** Fills $name$ placeholders whose content is $1..$9 with the given values. */
export function formatMessage(entry, substitutions = []) {
  const placeholders = Object.fromEntries(Object.entries(entry.placeholders ?? {}).map(([name, value]) => [name.toLowerCase(), value.content]));

  return entry.message.replace(/\$([a-z0-9_@]+)\$/gi, (match, name) => {
    const content = placeholders[name.toLowerCase()];
    return content === undefined ? match : content.replace(/\$([1-9])/g, (m, index) => substitutions[index - 1] ?? '');
  });
}

export function createTranslator(messages, fallback = {}) {
  return (key, ...substitutions) => {
    const entry = messages[key] ?? fallback[key];
    return entry ? formatMessage(entry, substitutions.map(String)) : key;
  };
}

const ATTRIBUTES = [
  ['i18nTitle', 'title'],
  ['i18nPlaceholder', 'placeholder'],
  ['i18nLabel', 'aria-label'],
];

/** Translates data-i18n (text), data-i18n-title, data-i18n-placeholder and data-i18n-label, templates included. */
export function translateDocument(root, t) {
  for (const element of root.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n);
  }

  for (const [data, attribute] of ATTRIBUTES) {
    const selector = `[data-${data.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}]`;
    for (const element of root.querySelectorAll(selector)) {
      element.setAttribute(attribute, t(element.dataset[data]));
    }
  }

  for (const template of root.querySelectorAll('template')) {
    translateDocument(template.content, t);
  }
}

async function loadMessages(lang) {
  const response = await fetch(chrome.runtime.getURL(`_locales/${lang}/messages.json`));
  return response.json();
}

/** Loads the language for this page, translates it and returns t(key, ...values). */
export async function setupI18n(languageSetting) {
  const { lang, t } = await loadTranslator(languageSetting);

  document.documentElement.lang = lang;
  translateDocument(document, t);

  return t;
}

/** Loads the language without touching a document, e.g. for the service worker. */
export async function loadTranslator(languageSetting) {
  const lang = resolveLanguage(languageSetting, chrome.i18n.getUILanguage());
  const [messages, fallback] = await Promise.all([
    loadMessages(lang),
    lang === DEFAULT_LANGUAGE ? null : loadMessages(DEFAULT_LANGUAGE),
  ]);

  return { lang, t: createTranslator(messages, fallback ?? {}) };
}
