import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

export type ReceivedCall = {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  /** The body, parsed as JSON when it is JSON. */
  body: unknown;
};

/** An HTTP status to answer with, alone or with a body, or `"hang"` to never answer. */
export type ScriptedAnswer = number | "hang" | { status: number; body: string };

export type FakeReceiver = {
  /** Where to send notifications. */
  url: string;
  /** A URL nothing listens on. */
  closedUrl: string;
  /** Every call received so far, oldest first. */
  calls: ReceivedCall[];
  /** Scripts the next answers: one per call, and the last one repeats. Without it, every call gets 200. */
  answerWith: (...answers: ScriptedAnswer[]) => void;
  /** Forgets the calls received and the scripted answers. */
  reset: () => void;
  close: () => Promise<void>;
};

/** A real HTTP server on this machine that records what it is sent. For tests only. */
export async function startFakeReceiver(): Promise<FakeReceiver> {
  const calls: ReceivedCall[] = [];
  let script: ScriptedAnswer[] = [200];

  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        // Not JSON: keep the text.
      }
      calls.push({
        method: request.method ?? "",
        path: request.url ?? "",
        headers: request.headers,
        body,
      });
      const scripted = script.length > 1 ? script.shift() : script[0];
      if (scripted === "hang") return;
      if (typeof scripted === "object") {
        response.writeHead(scripted.status).end(scripted.body);
        return;
      }
      const answer = scripted;
      if (answer !== undefined && answer >= 300 && answer < 400) {
        response.writeHead(answer, { location: "/elsewhere" }).end();
      } else {
        response.writeHead(answer ?? 200).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;

  // A port nothing listens on: grab one, then free it.
  const spare = createServer();
  await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
  const closedPort = (spare.address() as AddressInfo).port;
  await new Promise((resolve) => spare.close(resolve));

  return {
    url: `http://127.0.0.1:${port}/hook`,
    closedUrl: `http://127.0.0.1:${closedPort}/hook`,
    calls,
    answerWith: (...answers) => {
      script = answers.length > 0 ? answers : [200];
    },
    reset: () => {
      calls.length = 0;
      script = [200];
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
