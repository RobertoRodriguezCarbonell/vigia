import { getStatusPageLogo } from "@vigia/engine";
import { getAccess } from "@/lib/auth";
import { getDb } from "@/lib/db";

// Read from the database on each request: it changes when the owner uploads another.
export const dynamic = "force-dynamic";

/**
 * The logo of the status page. Public while the page is on, like the page
 * itself; while it is off, only the signed-in admin gets it, to see what was
 * uploaded before publishing.
 */
export async function GET(): Promise<Response> {
  const db = getDb();
  if (!db) return new Response(null, { status: 404 });

  try {
    const signedIn = (await getAccess()).state === "signedIn";
    const logo = await getStatusPageLogo(db, { publicOnly: !signedIn });
    if (!logo) return new Response(null, { status: 404 });
    return new Response(Buffer.from(logo.bytes), {
      headers: {
        "content-type": logo.type,
        // The type was read from the file itself; the browser is not to guess another.
        "x-content-type-options": "nosniff",
        // Pages ask for it with its version in the address, so each address always gives the same image.
        "cache-control": signedIn ? "private, no-store" : "public, max-age=3600",
      },
    });
  } catch (error) {
    console.error("Could not read the status page logo:", error);
    return new Response(null, { status: 404 });
  }
}
