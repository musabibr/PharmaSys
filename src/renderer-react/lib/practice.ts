/** Is this the window with the invented pharmacy, where nothing is real? */
export const inPractice = (): boolean => typeof window !== 'undefined' && !!window.api?.practice?.isOn();

// globals.css keeps the place of the band free.
if (inPractice()) document.documentElement.dataset.practice = '';

/** On everything that leaves practice mode, so that nobody takes it for real. */
export const practiceText = (text: string, t: (key: string) => string): string =>
  (inPractice() ? `${t('PRACTICE. Nothing here is real.')}\n\n${text}` : text);

/** A file that is saved while practising says so in its name. */
export const practiceName = (file: string): string => (inPractice() ? `PRACTICE - ${file}` : file);
