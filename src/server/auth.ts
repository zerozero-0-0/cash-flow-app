import type { MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";
import { createRemoteJWKSet, errors, type JWTPayload, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { AuthConfig } from "./config.ts";

type Guards = { site: MiddlewareHandler; ingest: MiddlewareHandler };

/**
 * Cloudflare Accessが付ける署名を検証する。Tunnelの設定ミスでAccessを
 * 通らないリクエストが届いても、ここで止める。
 */
export function createGuards(auth: AuthConfig, keys?: JWTVerifyGetKey): Guards {
  if (auth.mode === "none") {
    const pass = createMiddleware(async (_c, next) => next());
    return { site: pass, ingest: pass };
  }
  const getKey = keys ?? createRemoteJWKSet(new URL("/cdn-cgi/access/certs", auth.issuer));

  const guard = (audience: string, isAllowed: (claims: JWTPayload) => boolean) =>
    createMiddleware(async (c, next) => {
      const token = c.req.header("Cf-Access-Jwt-Assertion");
      if (!token) return c.json({ error: "認証が必要です" }, 401);
      let claims: JWTPayload;
      try {
        const verified = await jwtVerify(token, getKey, {
          issuer: auth.issuer,
          audience,
          algorithms: ["RS256"],
          requiredClaims: ["exp"],
        });
        claims = verified.payload;
      } catch (error) {
        // 鍵の取得に失敗したときは利用者の誤りではないため、500として記録に残す
        if (!(error instanceof errors.JOSEError) || error instanceof errors.JWKSTimeout)
          throw error;
        return c.json({ error: "認証に失敗しました" }, 401);
      }
      if (!isAllowed(claims)) return c.json({ error: "許可されていません" }, 403);
      return next();
    });

  return {
    site: guard(
      auth.siteAudience,
      ({ email }) => typeof email === "string" && email.toLowerCase() === auth.allowedEmail,
    ),
    // Service Tokenで通ったリクエストには、メールの代わりにClient IDが入る
    ingest: guard(auth.ingestAudience, (claims) => claims.common_name === auth.ingestClientId),
  };
}
