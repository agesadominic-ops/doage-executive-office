import { NextResponse, type NextRequest } from "next/server";

// Email links land here. Nothing is used up yet: mail scanners open links before people do,
// so the one-time token is only spent when the person presses Continue on /login/confirm.
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const target = new URL("/login/confirm", url.origin);
  for (const key of ["token_hash", "type", "next"]) {
    const value = url.searchParams.get(key);
    if (value) target.searchParams.set(key, value);
  }
  return NextResponse.redirect(target);
}
