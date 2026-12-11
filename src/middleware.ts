import { NextResponse, type NextRequest } from "next/server";

// HTTP Basic auth for the admin dashboard, enforced before the page renders so the
// browser gets a proper 401 + login prompt (throwing from a page gives a 500). Credentials come from ADMIN_USER / ADMIN_PASSWORD.
// A successful login also sets a cookie so the operator's own browsing is excluded from analytics.
export function middleware(req: NextRequest) {
  const user = process.env.ADMIN_USER ?? "admin";
  const pass = process.env.ADMIN_PASSWORD ?? "";
  if (!pass) {
    return new NextResponse("Admin is disabled: set the ADMIN_PASSWORD environment variable.", { status: 503 });
  }
  const header = req.headers.get("authorization") ?? "";
  const [scheme, encoded] = header.split(" ");
  if (scheme === "Basic" && encoded) {
    const decoded = atob(encoded);
    const i = decoded.indexOf(":");
    if (decoded.slice(0, i) === user && decoded.slice(i + 1) === pass) {
      const res = NextResponse.next();
      res.cookies.set("signal_admin", "1", { httpOnly: true, sameSite: "lax", secure: true, maxAge: 60 * 60 * 24 * 30, path: "/" });
      return res;
    }
  }
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Signal admin", charset="UTF-8"' },
  });
}

export const config = { matcher: ["/admin/:path*", "/admin"] };
