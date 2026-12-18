export const BRAND_TEXT = "SeekBrain";
export const BRAND_VERSION = `v${process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0"}`;
export const NEW_SESSION_VERSION = process.env.NEXT_PUBLIC_PI_VERSION
  ? `${BRAND_VERSION} · pi v${process.env.NEXT_PUBLIC_PI_VERSION}`
  : BRAND_VERSION;
