import { randomInt } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import qrcode from './vendor/qrcode.mjs';

// A locator, never a credential. 25 bits of private IPv4 space, 14 bits
// for a dynamic port and 21 bits to reject stale or mistyped invitations.
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function addressNumber(address, loopback) {
  if (!isIPv4(address)) return -1;
  const [a,b,c,d] = address.split('.').map(Number);
  const low = c * 256 + d;
  if (a === 10) return b * 65536 + low;
  if (a === 172 && b >= 16 && b < 32) return 0x1000000 + (b - 16) * 65536 + low;
  if (a === 192 && b === 168) return 0x1100000 + low;
  if (loopback && address === '127.0.0.1') return 0x1110000;
  return -1;
}

export function privateAddress(address) {
  return addressNumber(address, false) >= 0;
}

export function localAddress() {
  const list = Object.entries(networkInterfaces()).flatMap(([name, entries]) =>
    entries.filter(ip => !ip.internal && privateAddress(ip.address)).map(ip => ({
      address:ip.address, virtual: /^(utun|tun|tap|docker|bridge|virbr|veth|vmnet|vbox|zt|tailscale|wg|vEthernet)/i.test(name),
    })));
  return list.find(ip => !ip.virtual)?.address || list[0]?.address;
}

export function makeCode(address, port, loopback = false) {
  const number = addressNumber(address, loopback);
  if (number < 0 || !Number.isInteger(port) || port < 49152 || port > 65535) throw new Error('Invalid LAN endpoint');
  let bits = BigInt(number * 16384 + port - 49152) * 2097152n + BigInt(randomInt(2097152));
  let code = '';
  for (let i = 0; i < 12; i++, bits >>= 5n) code = alphabet[Number(bits & 31n)] + code;
  return code.match(/.{4}/g).join('-');
}

function canonical(input) {
  if (typeof input !== 'string' || input.length > 64) return null;
  const code = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (code.length !== 12 || [...code].some(char => !alphabet.includes(char))) return null;
  return code;
}

// W is outside the entire LAN address range. Never put a network address
// or a relay URL into an Internet invitation. Trust still requires the SAS.
export function internetCode() {
  let code = 'W';
  for (let i = 0; i < 11; i++) code += alphabet[randomInt(32)];
  return code.match(/.{4}/g).join('-');
}

export function readInternetCode(input) {
  const code = canonical(input);
  return code?.startsWith('W') ? code.match(/.{4}/g).join('-') : null;
}

export function readCode(input, loopback = false) {
  const code = canonical(input);
  if (!code) return null;
  const bits = [...code].reduce((n,c) => n * 32n + BigInt(alphabet.indexOf(c)), 0n);
  const ip = Number(bits >> 35n);
  const port = Number((bits >> 21n) & 16383n) + 49152;
  const tail = '.' + ((ip >> 8) & 255) + '.' + (ip & 255);
  let address;
  if (ip < 0x1000000) address = '10.' + (ip >> 16) + tail;
  else if (ip < 0x1100000) address = '172.' + (16 + (ip >> 16) - 256) + tail;
  else if (ip < 0x1110000) address = '192.168' + tail;
  else if (loopback && ip === 0x1110000) address = '127.0.0.1';
  else return null;
  return { address, port, code:code.match(/.{4}/g).join('-') };
}

export function qrImage(code) {
  const qr = qrcode(0, 'M');
  qr.addData(code, 'Alphanumeric');
  qr.make();
  const svg = qr.createSvgTag({ cellSize: 8, margin: 32 });
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}
