import { verifySessionToken } from "@/lib/auth-crypto";
import { isRequireAccountEnabled } from "@/lib/auth/require-account";
import { isGuestReadablePortalPath } from "@/lib/seo/public-routes";
import { isWorldMonitorProxiedApiPath } from "@/lib/worldmonitor/api-path-allowlist";
import { NextResponse, type NextRequest } from "next/server";

function isWorldMonitorApiRoute(pathname: string): boolean {
  if (!pathname.startsWith("/api/")) return false;
  return isWorldMonitorProxiedApiPath(pathname.slice(5));
}

const PUBLIC = new Set([
  "/",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/help",
  "/methodology",
  "/privacy",
  "/terms",
  "/connect/claude",
  "/alpha-league",
  "/alpha-league/board",
  "/learn",
  "/excel",
]);

function parseSession(raw: string | undefined) {
  if (!raw) return null;
  return verifySessionToken<{ guest?: boolean; email?: string; role?: string }>(raw);
}

/** Where to send the visitor after login: the path plus a hub `?section=` so a deep link survives the detour. */
function nextWithSection(request: NextRequest, path: string): string {
  const section = request.nextUrl.searchParams.get("section");
  return section && /^[a-z0-9-]{1,40}$/.test(section) ? `${path}?section=${section}` : path;
}

export async function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  const isAdminHost = host.startsWith("admin.") || host.startsWith("admin:");
  const realPathname = request.nextUrl.pathname;

  // Serve the admin backend from the `admin.` subdomain while keeping it in the
  // same deployment — admin.<domain>/foo is treated as /admin/foo internally.
  const isAsset = realPathname.startsWith("/_next") || realPathname.startsWith("/api") || realPathname.includes(".");
  const effectivePathname =
    isAdminHost && !isAsset && !realPathname.startsWith("/admin")
      ? `/admin${realPathname === "/" ? "" : realPathname}`
      : realPathname;
  const needsRewrite = effectivePathname !== realPathname;

  if (isAsset) {
    if (needsRewrite) {
      const url = request.nextUrl.clone();
      url.pathname = effectivePathname;
      return NextResponse.rewrite(url);
    }
    return NextResponse.next();
  }

  if (effectivePathname.startsWith("/admin")) {
    if (effectivePathname === "/admin/login") {
      if (needsRewrite) {
        const url = request.nextUrl.clone();
        url.pathname = effectivePathname;
        return NextResponse.rewrite(url);
      }
      return NextResponse.next();
    }
    const session = parseSession(request.cookies.get("mi_session")?.value);
    if (!session || session.guest || session.role !== "admin") {
      const url = request.nextUrl.clone();
      url.pathname = "/admin/login";
      return NextResponse.redirect(url);
    }
    if (needsRewrite) {
      const url = request.nextUrl.clone();
      url.pathname = effectivePathname;
      return NextResponse.rewrite(url);
    }
    return NextResponse.next();
  }

  const sessionRaw = request.cookies.get("mi_session")?.value;
  const session = parseSession(sessionRaw);
  const isWorldMonitorAsset =
    realPathname.startsWith("/worldmonitor") ||
    realPathname.startsWith("/assets/") ||
    realPathname.startsWith("/favico/") ||
    realPathname === "/manifest.webmanifest" ||
    isWorldMonitorApiRoute(realPathname);
  const requireAccount = !session || session.guest ? await isRequireAccountEnabled() : false;
  const isPortalPublic = !requireAccount && isGuestReadablePortalPath(realPathname);
  const isPublic =
    PUBLIC.has(realPathname) ||
    realPathname.startsWith("/learn/") ||
    realPathname.startsWith("/alpha-league/verify/") ||
    isWorldMonitorAsset ||
    isPortalPublic;
  const staleSession = Boolean(sessionRaw && !session);

  if (requireAccount && session?.guest) {
    const res = isPublic
      ? NextResponse.next()
      : (() => {
          const url = request.nextUrl.clone();
          url.pathname = "/signup";
          url.searchParams.set("next", nextWithSection(request, realPathname));
    url.searchParams.delete("section");
          return NextResponse.redirect(url);
        })();
    res.cookies.set("mi_session", "", { httpOnly: true, path: "/", maxAge: 0 });
    return res;
  }

  if (!isPublic && !session) {
    const url = request.nextUrl.clone();
    url.pathname = requireAccount ? "/signup" : "/login";
    url.searchParams.set("next", nextWithSection(request, realPathname));
    url.searchParams.delete("section");
    if (staleSession) {
      url.searchParams.set("expired", "1");
    }
    const res = NextResponse.redirect(url);
    if (staleSession) {
      res.cookies.set("mi_session", "", { httpOnly: true, path: "/", maxAge: 0 });
    }
    return res;
  }

  if (session && !session.guest && (realPathname === "/login" || realPathname === "/signup")) {
    const url = request.nextUrl.clone();
    url.pathname = "/Home";
    return NextResponse.redirect(url);
  }

  if (staleSession && isPublic) {
    const res = NextResponse.next();
    res.cookies.set("mi_session", "", { httpOnly: true, path: "/", maxAge: 0 });
    return res;
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
