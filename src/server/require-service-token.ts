import { createMiddleware } from "hono/factory";
import { createRemoteJWKSet, errors, type JWTVerifyGetKey, jwtVerify } from "jose";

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

    let keyError: unknown;
    try {
      const { payload } = await jwtVerify(
        signedToken,
        async (header, token) => {
          try {
            return await getPublicKey(header, token);
          } catch (error) {
            // 鍵は取得できたが、トークンが指す鍵を1つに決められない場合は、トークンの誤り
            const isTokenProblem =
              error instanceof errors.JWKSNoMatchingKey ||
              error instanceof errors.JWKSMultipleMatchingKeys;
            if (!isTokenProblem) keyError = error;
            throw error;
          }
        },
        { issuer, audience, algorithms: ["RS256"], requiredClaims: ["exp"] },
      );
      // Service Tokenで通ったときは、common_nameにClient IDが入る
      if (payload.common_name !== clientId) {
        return context.json({ error: "許可されていません" }, 403);
      }
    } catch (error) {
      // 公開鍵を取得できないのは送信元の誤りではない。500にして、送り直してもらう
      if (keyError) throw keyError;
      if (!(error instanceof errors.JOSEError)) throw error;
      return context.json({ error: "認証に失敗しました" }, 401);
    }
    return next();
  });
}
