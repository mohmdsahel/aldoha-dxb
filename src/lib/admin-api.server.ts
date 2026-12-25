export const isSameOriginRequest = (request: Request): boolean => {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const hosts = [
    request.headers.get("host"),
    ...(request.headers.get("x-forwarded-host")?.split(",") ?? []),
  ]
    .map((value) => value?.trim().toLowerCase() ?? "")
    .filter(Boolean);
  if (hosts.length > 0) return hosts.includes(originHost);
  try {
    return new URL(request.url).host.toLowerCase() === originHost;
  } catch {
    return false;
  }
};

export const authErrorStatus = (message: string): number => {
  if (message === "Please sign in to continue.") return 401;
  if (message === "You do not have permission to do that.") return 403;
  return 500;
};

export const errorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  return "Request failed.";
};
