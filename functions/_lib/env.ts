export interface Env {
  DB: D1Database;
  MEDIA?: R2Bucket;
  ASSETS: Fetcher;

  /** https://<team>.cloudflareaccess.com */
  CF_ACCESS_TEAM_DOMAIN?: string;
  /** Application Audience (AUD) tag of the Access application. */
  CF_ACCESS_AUD?: string;
  /** Comma-separated emails allowed into the admin. Secret; never committed. */
  ADMIN_EMAILS?: string;
  /** Random secret used to hash IP addresses for rate limiting. */
  IP_HASH_SALT?: string;
  /** Public origin of the site, e.g. https://jeetthakur.co.in */
  SITE_ORIGIN?: string;

  /**
   * Local development only. When ENVIRONMENT is "development" AND the request
   * is to localhost, DEV_ACCESS_JWKS (a JWKS JSON string) replaces the Access
   * certificate endpoint so tests can exercise the real verification code.
   * Never set either of these in a Cloudflare environment.
   */
  ENVIRONMENT?: string;
  DEV_ACCESS_JWKS?: string;
}

export interface AdminIdentity {
  email: string;
  userId: string;
  role: 'owner' | 'editor';
}

export interface RequestData extends Record<string, unknown> {
  admin?: AdminIdentity;
  requestId?: string;
}
