// Who runs this copy of the app (Phase J privacy): the privacy notice and the
// terms name them and say how to reach them. Set per host, so the same image
// serves any operator. Pure, so the settings check and tests share it.

export interface Operator {
  /** The person or organisation responsible for the data, or null when not set. */
  name: string | null;
  /** An email address or https:// page for privacy questions, requests and complaints. */
  contact: string | null;
  /** A mailto: or https: link for the contact, or null. */
  href: string | null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The contact as a link, or null if it is neither an email address nor an https:// URL. */
export function contactHref(contact: string): string | null {
  if (EMAIL.test(contact)) return `mailto:${contact}`;
  try {
    return new URL(contact).protocol === 'https:' ? contact : null;
  } catch {
    return null;
  }
}

export function operator(env: Record<string, string | undefined> = process.env): Operator {
  const name = env.ALP_OPERATOR_NAME?.trim() || null;
  const contact = env.ALP_PRIVACY_CONTACT?.trim() || null;
  const href = contact ? contactHref(contact) : null;
  return { name, contact: href ? contact : null, href };
}
