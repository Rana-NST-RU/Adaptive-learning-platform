// Who runs the app, as the privacy notice and terms show it (Phase J privacy).
import { describe, expect, it } from 'vitest';
import { contactHref, operator } from './operator';

describe('operator', () => {
  it('turns an email address or an https page into a link', () => {
    expect(contactHref('privacy@example.org')).toBe('mailto:privacy@example.org');
    expect(contactHref('https://example.org/privacy')).toBe('https://example.org/privacy');
    expect(contactHref('http://example.org/privacy')).toBeNull();
    expect(contactHref('javascript:alert(1)')).toBeNull();
    expect(contactHref('ring us')).toBeNull();
  });

  it('reads the host settings, and hides a contact it can’t link to', () => {
    expect(operator({ ALP_OPERATOR_NAME: ' Example Learning ', ALP_PRIVACY_CONTACT: 'privacy@example.org' })).toEqual({
      name: 'Example Learning',
      contact: 'privacy@example.org',
      href: 'mailto:privacy@example.org',
    });
    expect(operator({ ALP_PRIVACY_CONTACT: 'javascript:alert(1)' })).toEqual({ name: null, contact: null, href: null });
    expect(operator({})).toEqual({ name: null, contact: null, href: null });
  });
});
