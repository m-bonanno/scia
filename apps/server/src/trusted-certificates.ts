import { X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import { describeFailure, type Logger } from './logger.ts';

// Whom a certificate speaks for, and with which key; undefined where its key is of a kind that
// cannot be read, as of some a real computer holds: nothing is its look-alike.
function identityOf(pem: string): string | undefined {
  try {
    const { subject, publicKey } = new X509Certificate(pem);
    return `${subject}\n${publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}`;
  } catch {
    return undefined;
  }
}

// The certificates this computer trusts, added to those Node carries for every connection the
// engine makes from now on, as a browser counts them: an antivirus or a company's network that
// signs https again installs its own there (docs/adr/0043). Answers the computer's whole list,
// empty where it was not added.
export function trustTheComputer({
  logger,
  read = () => tls.getCACertificates('system'),
}: {
  readonly logger: Logger;
  readonly read?: () => readonly string[];
}): readonly string[] {
  try {
    const computers = read();
    if (computers.length === 0) {
      logger.warn('computer_certificates_empty');
      return [];
    }
    const today = tls.getCACertificates('default');
    // One with the name and the key of a certificate of today's list is left out: of two with a
    // name, Electron's TLS takes the first it finds and never tries the other, and a host accepted
    // today could be refused. Today's already vouches for all the other would.
    const known = new Set(today.map(identityOf));
    known.delete(undefined);
    const added = computers.filter((each) => !known.has(identityOf(each)));
    tls.setDefaultCACertificates([...today, ...added]);
    return computers;
  } catch (error) {
    logger.warn('computer_certificates_unread', { error: describeFailure(error) });
    return [];
  }
}
