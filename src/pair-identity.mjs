import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';

// Minimal self-signed X.509 certificate for the two TLS endpoints. Both
// computers pin the peer's exact certificate after human verification.
// No public CA, host names, personal identifiers or external commands.
function der(tag, ...parts) {
  const data = Buffer.concat(parts);
  const n = data.length;
  const length = n < 128 ? [n] : n < 256 ? [129,n] : [130,n >> 8,n & 255];
  return Buffer.concat([Buffer.from([tag,...length]),data]);
}
const sequence = (...parts) => der(0x30,...parts);
const hex = value => Buffer.from(value,'hex');

export function createIdentity() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve:'prime256v1' });
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) || 1;
  const name = sequence(der(0x31, sequence(hex('0603550403'), der(0x0c, Buffer.from('Hecue')))));
  const algorithm = sequence(hex('06082a8648ce3d040302')); // ecdsa-with-SHA256
  const validity = sequence(der(0x17, Buffer.from('200101000000Z')), der(0x17, Buffer.from('491231235959Z')));
  const body = sequence(hex('a003020102'), der(0x02,serial), algorithm, name, validity, name,
    publicKey.export({ type:'spki', format:'der' }));
  const cert = sequence(body, algorithm, der(0x03, hex('00'), sign('sha256',body,privateKey)));
  return {
    key: privateKey.export({ type:'pkcs8', format:'pem' }),
    cert: ['-----BEGIN CERTIFICATE-----', ...cert.toString('base64').match(/.{1,64}/g), '-----END CERTIFICATE-----',''].join('\n'),
  };
}
