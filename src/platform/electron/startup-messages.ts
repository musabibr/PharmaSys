/** Message boxes about the shop's data, in the language of the app. */
import * as path from 'path';
import type { CorrectionRecord } from '../../core/repositories/sql/migrations/past-records-correction';
import type { Recovery } from '../../core/repositories/sql/database-file';
import { backupTime } from '../../core/repositories/sql/backup.repository';
import { dayText, timeText } from '../../core/common/dates';

export interface Message {
  type: 'info' | 'warning' | 'error';
  title: string;
  message: string;
  detail: string;
  buttons: string[];
}

type Say = (english: string, arabic: string) => string;
const speak = (language: string | null | undefined): Say => (english, arabic) => (language === 'ar' ? arabic : english);
const ok = (say: Say) => say('OK', 'موافق');

/** What the correction of past records did; null if there was nothing to do. */
export function correctionMessage(record: CorrectionRecord, language?: string | null): Message | null {
  const say = speak(language);
  const money = (amount: number) => `${amount.toLocaleString('en-US')} SDG`;
  const lines = [
    record.sales > 0 && say(
      `Sales with a line discount: ${record.sales} corrected, ${money(record.sales_difference)} more in total.`,
      `مبيعات بخصم على الصنف: تم تصحيح ${record.sales} بزيادة إجمالية ${money(record.sales_difference)}.`),
    record.returns > 0 && say(
      `Returns of these sales: ${record.returns} corrected, ${money(record.returns_difference)} more in total.`,
      `مرتجعات هذه المبيعات: تم تصحيح ${record.returns} بزيادة إجمالية ${money(record.returns_difference)}.`),
    record.expenses > 0 && say(
      `Recurring expenses: ${record.expenses} moved to the day they were due.`,
      `المصروفات المتكررة: نُقل ${record.expenses} إلى يوم استحقاقها.`),
    record.prices > 0 && say(
      `Prices with decimals: ${record.prices} rounded down to whole SDG.`,
      `أسعار بكسور: تم تقريب ${record.prices} إلى جنيه صحيح.`),
    record.to_check > 0 && say(
      `Please check: ${record.to_check} records are on the list but were not changed.`,
      `للمراجعة: ${record.to_check} سجلات مدرجة في القائمة ولم يتم تغييرها.`),
  ].filter(Boolean);
  if (lines.length === 0) return null;

  // A backup is made whenever something is changed.
  if (record.backup) {
    lines.push('', say('Closed shifts keep the difference they were closed with.', 'تبقى الورديات المغلقة بالفرق الذي أُغلقت به.'));
    lines.push(`${say('Backup from before', 'نسخة احتياطية قبل التصحيح')}: ${record.backup}`);
  }
  if (record.report) lines.push(`${say('List', 'القائمة')}: ${record.report}`);
  return {
    type: 'info',
    title: say('Correction of past records', 'تصحيح السجلات السابقة'),
    message: record.backup
      ? say('Records that earlier versions saved wrongly have been corrected.', 'تم تصحيح سجلات حفظتها إصدارات سابقة بشكل خاطئ.')
      : say('Some past records need a look.', 'بعض السجلات السابقة تحتاج إلى مراجعة.'),
    detail: lines.join('\n'),
    buttons: record.report ? [ok(say), say('Open the list', 'فتح القائمة')] : [ok(say)],
  };
}

export function correctionFailedMessage(error: string, language?: string | null): Message {
  const say = speak(language);
  return {
    type: 'warning',
    title: say('Correction of past records', 'تصحيح السجلات السابقة'),
    message: say('Past records could not be corrected. Nothing was changed.', 'تعذّر تصحيح السجلات السابقة. لم يتم تغيير أي شيء.'),
    detail: say(
      'The app will try again the next time it starts. Until then, recurring expenses are not booked.',
      'سيحاول التطبيق مرة أخرى عند التشغيل التالي. حتى ذلك الحين لن تُسجَّل المصروفات المتكررة.') + `\n\n${error}`,
    buttons: [ok(say)],
  };
}

/** The database was damaged when the app started. */
export function recoveryMessage({ damaged, backup }: Recovery, language?: string | null): Message {
  const say = speak(language);
  const time = backup ? backupTime(backup) : null;
  const when = time ? time.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : backup;
  const file = `${say('The damaged file was kept', 'تم الاحتفاظ بالملف التالف')}: ${path.basename(damaged)}`;
  return {
    type: 'warning',
    title: say('Database damaged', 'قاعدة البيانات تالفة'),
    message: backup
      ? say(`The database was damaged. The backup of ${when} is in use now.`, `كانت قاعدة البيانات تالفة. النسخة الاحتياطية بتاريخ ${when} مستخدمة الآن.`)
      : say('The database was damaged and there is no usable backup.', 'كانت قاعدة البيانات تالفة ولا توجد نسخة احتياطية صالحة.'),
    detail: (backup
      ? say('Everything entered after that time is missing. Please check the last sales, purchases and expenses before you go on.',
        'كل ما أُدخل بعد هذا الوقت مفقود. يرجى مراجعة آخر المبيعات والمشتريات والمصروفات قبل المتابعة.')
      : say('The app has started empty. If you have a backup elsewhere, restore it in Settings before you enter anything.',
        'بدأ التطبيق فارغًا. إذا كانت لديك نسخة احتياطية في مكان آخر فاستعدها من الإعدادات قبل إدخال أي شيء.'))
      + `\n\n${file}`,
    buttons: [say('I understand', 'فهمت')],
  };
}

export function backupFailedMessage(error: string, language?: string | null): Message {
  const say = speak(language);
  return {
    type: 'warning',
    title: say('Automatic backup failed', 'فشل النسخ الاحتياطي التلقائي'),
    message: say('The automatic backup could not be made.', 'تعذّر إنشاء النسخة الاحتياطية التلقائية.'),
    detail: `${error}\n\n${say(
      'Your work is not affected, but there is no new backup of it. Check that the disk is not full. If this appears again, ask for help before relying on this computer.',
      'لم يتأثر عملك، لكن لا توجد نسخة احتياطية جديدة منه. تأكد من أن القرص غير ممتلئ. إذا ظهرت هذه الرسالة مرة أخرى فاطلب المساعدة قبل الاعتماد على هذا الجهاز.')}`,
    buttons: [ok(say)],
  };
}

/** The first start after this computer has taken the place of the broken one. */
export function tookOverMessage({ from, main }: { from: string; main: string }, language?: string | null): Message {
  const say = speak(language);
  const when = `${dayText(from)} ${timeText(from)}`;
  return {
    type: 'info',
    title: say('Main computer', 'الجهاز الرئيسي'),
    message: say('This computer is the main one now.', 'هذا الجهاز هو الرئيسي الآن.'),
    detail: say(
      `The data is from ${when}. What was entered after that on ${main} is missing: check the last sales, purchases and expenses, and enter them again.\n\nThe other computers find this one by themselves; everybody logs in again. When ${main} is repaired, it connects to this computer.`,
      `البيانات محفوظة حتى ${when}. ما أُدخل بعد ذلك على ${main} مفقود: راجع آخر المبيعات والمشتريات والمصروفات وأدخلها مرة أخرى.\n\nتجد الأجهزة الأخرى هذا الجهاز وحدها، وعلى الجميع تسجيل الدخول من جديد. وعند إصلاح ${main} يتصل بهذا الجهاز.`),
    buttons: [say('I understand', 'فهمت')],
  };
}

/** While this main computer was away, another has gone on from a copy of its data. */
export function replacedMessage(successor: string, language?: string | null): Message {
  const say = speak(language);
  return {
    type: 'warning',
    title: say('Main computer', 'الجهاز الرئيسي'),
    message: say(`${successor} is the main computer now.`, `أصبح ${successor} هو الجهاز الرئيسي الآن.`),
    detail: say(
      `While this computer was away, the shop went on there with a copy of the data. With two main computers the shop would have two separate sets of stock and sales, so this one connects to ${successor} from now on. Its own data stays on it, but is not used any more.`,
      `أثناء غياب هذا الجهاز استمر العمل هناك بنسخة من البيانات. مع جهازين رئيسيين سيكون للصيدلية مخزون ومبيعات منفصلان، لذلك يتصل هذا الجهاز بـ ${successor} من الآن فصاعدًا. تبقى بياناته محفوظة عليه لكنها لا تُستخدم بعد الآن.`),
    buttons: [say(`Connect to ${successor}`, `الاتصال بـ ${successor}`), say('Close PharmaSys', 'إغلاق PharmaSys')],
  };
}

/** This is the main device, but its server could not start. */
export function notConnectedMessage(error: unknown, port: number, language?: string | null): Message {
  const say = speak(language);
  const reason = (error as NodeJS.ErrnoException | null)?.code === 'EADDRINUSE'
    ? say(`Another program on this computer is using port ${port}.`, `يستخدم برنامج آخر على هذا الجهاز المنفذ ${port}.`)
    : error instanceof Error ? error.message : String(error);
  return {
    type: 'warning',
    title: say('Network', 'الشبكة'),
    message: say('The other devices can\'t connect to this one.', 'لا يمكن للأجهزة الأخرى الاتصال بهذا الجهاز.'),
    detail: `${reason}\n\n${say(
      'You can work normally on this device. Restart the computer so that the others can connect again. If that does not help, close the other program first.',
      'يمكنك العمل على هذا الجهاز بشكل طبيعي. أعد تشغيل الكمبيوتر حتى تتمكن الأجهزة الأخرى من الاتصال مرة أخرى. إذا لم يساعد ذلك فأغلق البرنامج الآخر أولًا.')}`,
    buttons: [ok(say)],
  };
}

/** The Windows firewall keeps the other devices out. The first button opens it. */
export function firewallMessage(language?: string | null): Message {
  const say = speak(language);
  return {
    type: 'warning',
    title: say('Network', 'الشبكة'),
    message: say('Windows is blocking the other devices.', 'نظام Windows يمنع الأجهزة الأخرى من الاتصال.'),
    detail: say(
      'This is the main computer, but the Windows firewall does not let the others connect to it. Press "Allow", and then "Yes" when Windows asks.',
      'هذا هو الجهاز الرئيسي، لكن جدار حماية Windows لا يسمح للأجهزة الأخرى بالاتصال به. اضغط "سماح" ثم "نعم" عندما يسألك Windows.'),
    buttons: [say('Allow', 'سماح'), say('Not now', 'ليس الآن')],
  };
}

export function firewallFailedMessage(language?: string | null): Message {
  const say = speak(language);
  return {
    type: 'warning',
    title: say('Network', 'الشبكة'),
    message: say('The other devices are still blocked.', 'ما زالت الأجهزة الأخرى ممنوعة من الاتصال.'),
    detail: say(
      'You can work normally on this device. To try again, open Device Setup. Windows may ask for the password of its administrator.',
      'يمكنك العمل على هذا الجهاز بشكل طبيعي. للمحاولة مرة أخرى افتح إعداد الجهاز. قد يطلب Windows كلمة مرور المسؤول.'),
    buttons: [ok(say)],
  };
}

/** Two main devices in one network, each with its own stock and sales. */
export function secondServerMessage(other: { name: string; ip: string }, language?: string | null): Message {
  const say = speak(language);
  return {
    type: 'warning',
    title: say('Two main computers', 'جهازان رئيسيان'),
    message: say(`Another computer here is also set up as the main one: ${other.name} (${other.ip}).`,
      `يوجد هنا جهاز آخر معد أيضًا كجهاز رئيسي: ${other.name} (${other.ip}).`),
    detail: say(
      'Each main computer has its own stock and its own sales, and they do not know of each other. A shop needs exactly one. On all the others, open Device Setup and choose "Client".',
      'لكل جهاز رئيسي مخزونه ومبيعاته الخاصة ولا يعرف أحدهما عن الآخر. يحتاج المحل إلى جهاز رئيسي واحد فقط. في بقية الأجهزة افتح إعداد الجهاز واختر "العميل".'),
    buttons: [say('I understand', 'فهمت')],
  };
}

/** The main device is about to be closed while others work with it. The first button keeps it open. */
export function closingMessage(devices: { name: string; user: string }[], language?: string | null): Message {
  const say = speak(language);
  return {
    type: 'warning',
    title: 'PharmaSys',
    message: say('Other devices are working with this one.', 'تعمل أجهزة أخرى مع هذا الجهاز.'),
    detail: `${devices.map(({ name, user }) => `• ${name}: ${user}`).join('\n')}\n\n${say(
      'If you close PharmaSys here, they can\'t sell until it is open again.',
      'إذا أغلقت PharmaSys هنا فلن تتمكن من البيع حتى يُفتح من جديد.')}`,
    buttons: [say('Keep it open', 'إبقاؤه مفتوحًا'), say('Close anyway', 'إغلاق على أي حال')],
  };
}

export function startFailedMessage(error: unknown, language?: string | null): Message {
  const say = speak(language);
  return {
    type: 'error',
    title: 'PharmaSys',
    message: say('PharmaSys could not start.', 'تعذّر تشغيل PharmaSys.'),
    detail: `${error instanceof Error ? error.message : String(error)}\n\n${say(
      'Your data is still there. Restart the computer and try again, and check that the disk is not full. If this message appears again, ask for help and do not reinstall the app.',
      'بياناتك ما زالت موجودة. أعد تشغيل الكمبيوتر وحاول مرة أخرى، وتأكد من أن القرص غير ممتلئ. إذا ظهرت هذه الرسالة مرة أخرى فاطلب المساعدة ولا تعد تثبيت التطبيق.')}`,
    buttons: [say('Close', 'إغلاق')],
  };
}

export function practiceFailedMessage(language?: string | null): Message {
  const say = speak(language);
  return {
    type: 'error',
    title: say('Practice', 'تدريب'),
    message: say('Practice could not be opened.', 'تعذّر فتح التدريب.'),
    detail: say(
      'The program of the shop is not affected, and its data is safe. Close it, open it again, and try once more. Check that the disk is not full.',
      'برنامج الصيدلية لم يتأثر وبياناته بأمان. أغلقه وافتحه من جديد ثم حاول مرة أخرى. وتأكد من أن القرص غير ممتلئ.'),
    buttons: [say('Close', 'إغلاق')],
  };
}
