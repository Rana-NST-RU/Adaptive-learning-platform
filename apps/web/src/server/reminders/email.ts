// Review reminder email (Step 45): plain text and HTML, with a one-click
// unsubscribe link (RFC 8058 List-Unsubscribe headers). Pure: no DB.

export interface ReminderEmailInput {
  name: string;
  /** Due concepts, most urgent first, with their course. */
  due: Array<{ concept: string; course: string }>;
  appUrl: string;
  unsubscribeToken: string;
}

export interface Email {
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
}

const SHOWN = 5;

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function reminderEmail(i: ReminderEmailInput): Email {
  const base = i.appUrl.replace(/\/+$/, '');
  const learnUrl = `${base}/learn`;
  const unsubscribeUrl = `${base}/api/reminders/unsubscribe?token=${encodeURIComponent(i.unsubscribeToken)}`;
  const n = i.due.length;
  const courses = [...new Set(i.due.map((d) => d.course))];
  const subject = `${n} review${n === 1 ? ' is' : 's are'} due${courses.length === 1 ? ` in ${courses[0]}` : ''}`;
  const first = i.name.trim().split(/\s+/)[0] || 'there';
  const shown = i.due.slice(0, SHOWN);
  const more = n - shown.length;
  const line = (d: ReminderEmailInput['due'][number]) => (courses.length > 1 ? `${d.concept} (${d.course})` : d.concept);

  const text = [
    `Hi ${first},`,
    '',
    `${n === 1 ? 'One concept is' : `${n} concepts are`} at the point where a quick review keeps them in memory:`,
    ...shown.map((d) => `  • ${line(d)}`),
    ...(more > 0 ? [`  • and ${more} more`] : []),
    '',
    `A few questions now locks them in for longer: ${learnUrl}`,
    '',
    `You get at most one of these a day, and only when something is due. Stop them: ${unsubscribeUrl}`,
  ].join('\n');

  const html = `<p>Hi ${escapeHtml(first)},</p>
<p>${n === 1 ? 'One concept is' : `${n} concepts are`} at the point where a quick review keeps them in memory:</p>
<ul>${shown.map((d) => `<li>${escapeHtml(line(d))}</li>`).join('')}${more > 0 ? `<li>and ${more} more</li>` : ''}</ul>
<p><a href="${escapeHtml(learnUrl)}">Review now</a>: a few questions locks them in for longer.</p>
<p style="color:#666;font-size:12px">You get at most one of these a day, and only when something is due. <a href="${escapeHtml(unsubscribeUrl)}">Stop review reminders</a>.</p>`;

  return {
    subject,
    text,
    html,
    headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}
