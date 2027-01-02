import { operator } from '@/server/privacy/operator';

// Who runs the app and how to reach them (Phase J privacy), on /privacy and /terms.
// Read per request: the host sets ALP_OPERATOR_NAME and ALP_PRIVACY_CONTACT.
export function PolicyContact() {
  const op = operator();
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Who we are and how to reach us</h2>
      <p>{op.name ? `This app is run by ${op.name}.` : 'The people running this copy of the app haven’t added their name yet.'}</p>
      <p>
        For questions, requests about your data or complaints:{' '}
        {op.contact && op.href ? (
          <a className="underline" href={op.href}>
            {op.contact}
          </a>
        ) : (
          'ask your teacher or the person who invited you, until a contact is added here.'
        )}
      </p>
      <p>We answer within 30 days. If you’re not happy with our answer, you can complain to the data protection authority where you live.</p>
    </section>
  );
}
