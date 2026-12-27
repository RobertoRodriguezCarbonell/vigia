/**
 * The address this installation is being reached at, such as
 * `https://status.example.com`, worked out from the request: what a proxy in
 * front says it was asked for, or else what the server itself was asked for.
 */
export function originOf(headers: { get(name: string): string | null }): string {
  const first = (name: string) => headers.get(name)?.split(",")[0]?.trim() || null;
  const host = first("x-forwarded-host") ?? first("host") ?? "localhost";
  const protocol = first("x-forwarded-proto") === "https" ? "https" : "http";
  return `${protocol}://${host}`;
}
