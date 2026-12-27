import { BlockList, isIP } from "node:net";

/**
 * What kind of place an IP address is, as far as a check is concerned.
 * `public` is the internet. `private` is this machine or a network of its
 * owner's: allowed, but only when the monitor points there on purpose.
 * `forbidden` is where a check has no business: the link-local range, where
 * cloud providers keep the credentials of the machine, and their other
 * metadata addresses.
 */
export type AddressKind = "public" | "private" | "forbidden";

const forbidden = new BlockList();
// Link-local: on a cloud machine, 169.254.169.254 hands out its credentials.
forbidden.addSubnet("169.254.0.0", 16, "ipv4");
forbidden.addSubnet("fe80::", 10, "ipv6");
// The metadata addresses that are not link-local: Alibaba, Oracle, and AWS over IPv6.
forbidden.addAddress("100.100.100.200", "ipv4");
forbidden.addAddress("192.0.0.192", "ipv4");
forbidden.addAddress("fd00:ec2::254", "ipv6");

const privateAddresses = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // shared by a provider's customers
  ["127.0.0.0", 8], // loopback
  ["172.16.0.0", 12],
  ["192.0.0.0", 24], // protocol assignments
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, and broadcast
] as const) {
  privateAddresses.addSubnet(network, prefix, "ipv4");
}
privateAddresses.addAddress("::", "ipv6");
privateAddresses.addAddress("::1", "ipv6");
privateAddresses.addSubnet("fc00::", 7, "ipv6"); // unique local
privateAddresses.addSubnet("fec0::", 10, "ipv6"); // site-local, long retired
privateAddresses.addSubnet("ff00::", 8, "ipv6"); // multicast

/** The IPv4 address an IPv6 one stands for (`::ffff:10.0.0.1`, `64:ff9b::a00:1`), or null. */
function embeddedIpv4(address: string): string | null {
  const groups = expandIpv6(address);
  if (!groups) return null;
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  const translated =
    groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0);
  if (!mapped && !translated) return null;
  const [high, low] = [groups[6] as number, groups[7] as number];
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

/** An IPv6 address as its eight numbers, or null when it is not one. */
function expandIpv6(address: string): number[] | null {
  if (isIP(address) !== 6) return null;
  // A zone ("%eth0") says which interface, not which address.
  let text = address.split("%")[0] as string;
  // The last 32 bits may be written as an IPv4 address.
  const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number) as [number, number, number, number];
    text = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = text.split("::");
  const parse = (part: string) =>
    part === "" ? [] : part.split(":").map((group) => Number.parseInt(group, 16));
  const start = parse(head);
  const end = tail === undefined ? [] : parse(tail);
  const zeros = tail === undefined ? 0 : 8 - start.length - end.length;
  const groups = [...start, ...Array<number>(Math.max(zeros, 0)).fill(0), ...end];
  return groups.length === 8 ? groups : null;
}

/** What kind of place an IP address is. One that is not an IP address at all is forbidden. */
export function classifyAddress(address: string): AddressKind {
  const family = isIP(address);
  if (family === 0) return "forbidden";
  if (family === 6) {
    // An IPv4 address in IPv6 clothes is judged as the IPv4 address it is.
    const inner = embeddedIpv4(address);
    if (inner) return classifyAddress(inner);
  }
  const plain = address.split("%")[0] as string;
  const type = family === 4 ? "ipv4" : "ipv6";
  if (forbidden.check(plain, type)) return "forbidden";
  return privateAddresses.check(plain, type) ? "private" : "public";
}
