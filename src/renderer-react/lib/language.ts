/**
 * The language of the shop is saved in Settings. A computer can have its own,
 * chosen on its login page, until the one of the shop is saved again there.
 */
import i18n from '@/i18n';

const SHOWN = 'pharmasys-lang';          // read by index.html before the first paint
const HERE = 'pharmasys-lang-here';

function show(language: string): void {
  void i18n.changeLanguage(language);
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.lang = language;
  localStorage.setItem(SHOWN, language);
}

export function showLanguageOfShop(language: string): void {
  show(localStorage.getItem(HERE) ?? language);
}

export function chooseLanguageHere(language: string): void {
  localStorage.setItem(HERE, language);
  show(language);
}

/** After it was chosen in Settings. */
export function followShop(language: string): void {
  localStorage.removeItem(HERE);
  show(language);
}
