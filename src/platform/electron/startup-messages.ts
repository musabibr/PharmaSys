import type { CorrectionOutcome } from '../../core/repositories/sql/migration.repository';
import { summarize } from '../../core/repositories/sql/migrations/past-records-correction';

export interface StartupMessage {
  type: 'info' | 'warning';
  title: string;
  message: string;
  detail: string;
  buttons: string[];
}

/** What to tell the shop, once, about the correction of past records; null if there is nothing to tell. */
export function correctionMessage(outcome: CorrectionOutcome, language: string | null): StartupMessage | null {
  if (!outcome) return null;
  const ar = language === 'ar';
  const say = (english: string, arabic: string) => (ar ? arabic : english);
  const title = say('Correction of past records', 'تصحيح السجلات السابقة');

  if ('error' in outcome) {
    return {
      type: 'warning', title, buttons: [say('OK', 'موافق')],
      message: say('Past records could not be corrected. Nothing was changed.', 'تعذّر تصحيح السجلات السابقة. لم يتم تغيير أي شيء.'),
      detail: say(
        `The app will try again the next time it starts. Until then, recurring expenses are not booked.\n\n${outcome.error}`,
        `سيحاول التطبيق مرة أخرى عند التشغيل التالي. حتى ذلك الحين لن تُسجَّل المصروفات المتكررة.\n\n${outcome.error}`,
      ),
    };
  }

  const n = summarize(outcome);
  const money = (amount: number) => `${amount.toLocaleString('en-US')} SDG`;
  const lines = [
    n.sales > 0 && say(
      `Sales with a line discount: ${n.sales} corrected, ${money(n.sales_difference)} more in total.`,
      `مبيعات بخصم على الصنف: تم تصحيح ${n.sales} بزيادة إجمالية ${money(n.sales_difference)}.`),
    n.returns > 0 && say(
      `Returns of these sales: ${n.returns} corrected, ${money(n.returns_difference)} more in total.`,
      `مرتجعات هذه المبيعات: تم تصحيح ${n.returns} بزيادة إجمالية ${money(n.returns_difference)}.`),
    n.expenses > 0 && say(
      `Recurring expenses: ${n.expenses} moved to the day they were due.`,
      `المصروفات المتكررة: نُقل ${n.expenses} إلى يوم استحقاقها.`),
    n.prices > 0 && say(
      `Prices with decimals: ${n.prices} rounded down to whole SDG.`,
      `أسعار بكسور: تم تقريب ${n.prices} إلى جنيه صحيح.`),
    n.to_check > 0 && say(
      `Please check: ${n.to_check} records are on the list but were not changed.`,
      `للمراجعة: ${n.to_check} سجلات مدرجة في القائمة ولم يتم تغييرها.`),
  ].filter(Boolean);
  if (lines.length === 0) return null;

  const changed = outcome.changes.length > 0;
  if (changed) {
    lines.push('', say('Closed shifts keep the difference they were closed with.', 'تبقى الورديات المغلقة بالفرق الذي أُغلقت به.'));
  }
  if (outcome.backup) lines.push(`${say('Backup from before', 'نسخة احتياطية قبل التصحيح')}: ${outcome.backup}`);
  if (outcome.report) lines.push(`${say('List', 'القائمة')}: ${outcome.report}`);
  return {
    type: 'info', title,
    message: changed
      ? say('Records that earlier versions saved wrongly have been corrected.', 'تم تصحيح سجلات حفظتها إصدارات سابقة بشكل خاطئ.')
      : say('Some past records need a look.', 'بعض السجلات السابقة تحتاج إلى مراجعة.'),
    detail: lines.join('\n'),
    buttons: outcome.report ? [say('OK', 'موافق'), say('Open the list', 'فتح القائمة')] : [say('OK', 'موافق')],
  };
}
