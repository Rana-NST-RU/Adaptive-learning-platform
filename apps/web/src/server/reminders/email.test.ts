import { describe, expect, it } from 'vitest';
import { reminderEmail } from './email';

const due = (n: number, course = 'DSA') => Array.from({ length: n }, (_, i) => ({ concept: `Concept ${i + 1}`, course }));

describe('reminderEmail', () => {
  it('names the count and the course in the subject', () => {
    expect(reminderEmail({ name: 'Asha Rao', due: due(1), appUrl: 'https://alp.test', unsubscribeToken: 't' }).subject).toBe('1 review is due in DSA');
    expect(reminderEmail({ name: 'Asha', due: due(3), appUrl: 'https://alp.test', unsubscribeToken: 't' }).subject).toBe('3 reviews are due in DSA');
    expect(reminderEmail({ name: 'Asha', due: [...due(1, 'DSA'), ...due(1, 'Biology')], appUrl: 'https://alp.test', unsubscribeToken: 't' }).subject).toBe(
      '2 reviews are due',
    );
  });

  it('lists five concepts at most, greets by first name and links to the app', () => {
    const e = reminderEmail({ name: 'Asha Rao', due: due(7), appUrl: 'https://alp.test/', unsubscribeToken: 't' });
    expect(e.text).toMatch(/^Hi Asha,/);
    expect(e.text).toContain('Concept 5');
    expect(e.text).not.toContain('Concept 6');
    expect(e.text).toContain('and 2 more');
    expect(e.text).toContain('https://alp.test/learn');
  });

  it('carries a one-click unsubscribe link and headers', () => {
    const e = reminderEmail({ name: 'A', due: due(1), appUrl: 'https://alp.test', unsubscribeToken: 'a+b/c' });
    const url = 'https://alp.test/api/reminders/unsubscribe?token=a%2Bb%2Fc';
    expect(e.text).toContain(url);
    expect(e.headers).toEqual({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  });

  it('escapes concept and learner names in the HTML', () => {
    const e = reminderEmail({ name: '<b>Eve</b>', due: [{ concept: 'Heaps & <script>', course: 'DSA' }], appUrl: 'https://alp.test', unsubscribeToken: 't' });
    expect(e.html).toContain('Heaps &amp; &lt;script&gt;');
    expect(e.html).toContain('&lt;b&gt;Eve&lt;/b&gt;');
    expect(e.html).not.toContain('<script>');
  });
});
