"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";

/** Ends the session of whoever is asking. Harmless when nobody is signed in. */
export async function signOut(): Promise<void> {
  const auth = await getAuth();
  if (auth) {
    try {
      await auth.api.signOut({ headers: await headers() });
    } catch (error) {
      console.error("Could not sign out:", error);
    }
  }
  redirect("/login");
}
