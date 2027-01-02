import { createMiddleware } from "hono/factory";
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import { describeError } from "./describe-error.ts";

type AccessSettings = {
  /** Cloudflare AccessのチームのURL。https://<チーム名>.cloudflareaccess.com */
  issuer: string;
  /** Accessに登録したアプリのID。別のアプリ向けの署名を使い回されないよう確かめる */
  audience: string;
  /** 通してよいService TokenのClient ID */
  clientId: string;
};

/**
 * Cloudflare Accessの署名を確かめ、指定したService Tokenだけを通す。
 * Tunnelの設定を間違えて、Accessを通らないリクエストが届いても、ここで止める
 */
export function requireServiceToken(
  { issuer, audience, clientId }: AccessSettings,
  getPublicKey: JWTVerifyGetKey = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer)),
) {
  return createMiddleware(async (context, next) => {
    const signedToken = context.req.header("Cf-Access-Jwt-Assertion");
    if (!signedToken) return context.json({ error: "認証が必要です" }, 401);

    try {
      const { payload } = await jwtVerify(signedToken, getPublicKey, {
        issuer,
        audience,
        algorithms: ["RS256"],
        requiredClaims: ["exp"],
      });
      // Service Tokenで通ったときは、common_nameにClient IDが入る
      if (payload.common_name !== clientId) {
        return context.json({ error: "許可されていません" }, 403);
      }
    } catch (error) {
      console.error(describeError(error));
      return context.json({ error: "認証に失敗しました" }, 401);
    }
    return next();
  });
}
