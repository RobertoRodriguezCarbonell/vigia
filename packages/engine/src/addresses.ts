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
// The metadata addresses that are not link-local: Alibaba, Oracle, Azure's
// host services, Google over IPv6, and the range AWS keeps for its own over IPv6.
forbidden.addAddress("100.100.100.200", "ipv4");
forbidden.addAddress("192.0.0.192", "ipv4");
forbidden.addAddress("168.63.129.16", "ipv4");
forbidden.addAddress("fd20:ce::254", "ipv6");
forbidden.addSubnet("fd00:ec2::", 32, "ipv6");
// Translation set up locally: it leads to some IPv4 address, and where in the
// address that one is written is for each network to say. It could be any.
forbidden.addSubnet("64:ff9b:1::", 48, "ipv6");

const privateIpv4 = new BlockList();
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
  privateIpv4.addSubnet(network, prefix, "ipv4");
}

// The internet, in IPv6, is one block. Whatever is outside it is somebody's
// own network, or nothing at all: none of it is "public".
const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
// Inside that block, what does not lead to an address of its own on the internet.
const notGlobalIpv6 = new BlockList();
notGlobalIpv6.addSubnet("2001::", 23, "ipv6"); // protocol assignments, Teredo among them
notGlobalIpv6.addSubnet("2001:db8::", 32, "ipv6"); // kept for examples
notGlobalIpv6.addSubnet("3fff::", 20, "ipv6"); // kept for examples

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

const ipv4From = (high: number, low: number) =>
  `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;

/**
 * The IPv4 address an IPv6 one stands for, or null when it stands for none.
 * There are several ways to write one inside the other, and a connection to
 * any of them can end at the IPv4 address: mapped (`::ffff:10.0.0.1`),
 * compatible (`::10.0.0.1`), translated (`64:ff9b::a00:1`) and 6to4
 * (`2002:a00:1::`).
 */
function embeddedIpv4(groups: number[]): string | null {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const leadingZeros = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0;
  // Mapped, in its two spellings, and compatible. `::` and `::1` are addresses of their own.
  if (leadingZeros && g4 === 0 && g5 === 0xffff) return ipv4From(g6, g7);
  if (leadingZeros && g4 === 0xffff && g5 === 0) return ipv4From(g6, g7);
  if (leadingZeros && g4 === 0 && g5 === 0 && (g6 !== 0 || g7 > 1)) return ipv4From(g6, g7);
  // Translated: only the well-known prefix says where its IPv4 address is.
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return ipv4From(g6, g7);
  }
  if (g0 === 0x2002) return ipv4From(g1, g2);
  return null;
}

/** What kind of place an IP address is. One that is not an IP address at all is forbidden. */
export function classifyAddress(address: string): AddressKind {
  const family = isIP(address);
  if (family === 0) return "forbidden";
  const plain = address.split("%")[0] as string;
  if (family === 4) {
    if (forbidden.check(plain, "ipv4")) return "forbidden";
    return privateIpv4.check(plain, "ipv4") ? "private" : "public";
  }

  // An IPv4 address in IPv6 clothes is judged as the IPv4 address it is.
  const groups = expandIpv6(plain);
  const inner = groups && embeddedIpv4(groups);
  if (inner) return classifyAddress(inner);
  if (forbidden.check(plain, "ipv6")) return "forbidden";
  // Public only when it is known to be: an address nobody recognises is not let through as one.
  const global = globalIpv6.check(plain, "ipv6") && !notGlobalIpv6.check(plain, "ipv6");
  return global ? "public" : "private";
}
