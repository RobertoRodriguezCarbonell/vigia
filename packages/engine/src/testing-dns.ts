import { createSocket, type Socket } from "node:dgram";
import type { AddressInfo } from "node:net";

/** What a name has, by record type: `{ "example.test": { A: ["192.0.2.1"] } }`. */
export type Zone = Record<string, Partial<Record<RecordType, string[]>>>;

type RecordType = keyof typeof TYPE_NUMBERS;

const TYPE_NUMBERS = { A: 1, NS: 2, CNAME: 5, MX: 15, TXT: 16, AAAA: 28 } as const;
const NAME_ERROR = 3;

export type TestDnsServer = {
  /** What to hand a resolver as its server: `127.0.0.1:port`. */
  address: string;
  close: () => Promise<void>;
};

/**
 * A DNS server just big enough to test against: it answers from the zone it
 * is given, says a name does not exist when it is not there, and says nothing
 * at all about the names in `silent`.
 */
export async function startTestDnsServer(
  zone: Zone,
  silent: string[] = [],
): Promise<TestDnsServer> {
  const socket: Socket = createSocket("udp4");
  socket.on("message", (query, from) => {
    const question = readQuestion(query);
    if (silent.includes(question.name)) return;
    const typeName = (Object.keys(TYPE_NUMBERS) as RecordType[]).find(
      (name) => TYPE_NUMBERS[name] === question.type,
    );
    const records = zone[question.name];
    const values = (typeName && records?.[typeName]) ?? [];
    const answers = values.map((value) => answer(question.type, encodeValue(typeName, value)));

    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2);
    // A response, recursion available, and whether the name exists at all.
    header.writeUInt16BE(0x8180 | (records ? 0 : NAME_ERROR), 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(answers.length, 6);
    socket.send(Buffer.concat([header, question.raw, ...answers]), from.port, from.address);
  });
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  return {
    address: `127.0.0.1:${(socket.address() as AddressInfo).port}`,
    close: () => new Promise((resolve) => socket.close(() => resolve())),
  };
}

function readQuestion(query: Buffer): { name: string; type: number; raw: Buffer } {
  const labels: string[] = [];
  let offset = 12;
  for (let length = query[offset] ?? 0; length > 0; length = query[offset] ?? 0) {
    labels.push(query.toString("ascii", offset + 1, offset + 1 + length));
    offset += 1 + length;
  }
  // The closing zero, then the type and the class.
  const end = offset + 5;
  return {
    name: labels.join(".").toLowerCase(),
    type: query.readUInt16BE(offset + 1),
    raw: query.subarray(12, end),
  };
}

/** One record about the name that was asked: a pointer back to it, then what it has. */
function answer(type: number, data: Buffer): Buffer {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(0xc00c, 0);
  head.writeUInt16BE(type, 2);
  head.writeUInt16BE(1, 4);
  head.writeUInt32BE(60, 6);
  head.writeUInt16BE(data.length, 10);
  return Buffer.concat([head, data]);
}

const encodeName = (name: string) =>
  Buffer.concat([
    ...name
      .split(".")
      .map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])),
    Buffer.from([0]),
  ]);

function encodeValue(type: RecordType | undefined, value: string): Buffer {
  switch (type) {
    case "A":
      return Buffer.from(value.split(".").map(Number));
    case "AAAA":
      // Written in full in the zone: eight groups of four.
      return Buffer.from(value.replaceAll(":", ""), "hex");
    case "MX": {
      const [priority, exchange] = value.split(" ") as [string, string];
      const head = Buffer.alloc(2);
      head.writeUInt16BE(Number(priority));
      return Buffer.concat([head, encodeName(exchange)]);
    }
    case "TXT": {
      // A text longer than 255 bytes travels in pieces.
      const text = Buffer.from(value);
      const pieces: Buffer[] = [];
      for (let from = 0; from < text.length || pieces.length === 0; from += 255) {
        const piece = text.subarray(from, from + 255);
        pieces.push(Buffer.from([piece.length]), piece);
      }
      return Buffer.concat(pieces);
    }
    default:
      return encodeName(value);
  }
}
