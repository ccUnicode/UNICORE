export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export const AUTH_TOKEN_STORAGE_KEY = "unicore.auth.v1.accessToken";
export const READ_ONLY_STORAGE_KEY = "unicore.auth.v1.readOnly";
export const REQUEST_TIMEOUT_MS = 15000;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function getJson<T>(
  path: string,
  accessToken: string,
): Promise<T> {
  return authorizedJson<T>(path, accessToken);
}

export async function authorizedJson<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  if (
    typeof window !== "undefined" &&
    window.sessionStorage.getItem(READ_ONLY_STORAGE_KEY) === "true" &&
    method !== "GET"
  ) {
    throw new ApiError(
      "Tu cuenta está inhabilitada y solo permite consultar información histórica.",
      403,
      "DISABLED_READ_ONLY",
    );
  }
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${accessToken}`);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return requestJson<T>(
    path,
    { ...init, headers, cache: "no-store" },
    timeoutMs,
    true,
  );
}

export async function postJson<T>(
  path: string,
  body: unknown,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  return requestJson<T>(
    path,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
}

async function requestJson<T>(
  path: string,
  init: RequestInit,
  timeoutMs: number,
  allowNoContent = false,
): Promise<T> {
  const controller = new AbortController();
  const signal = init.signal
    ? AbortSignal.any([init.signal, controller.signal])
    : controller.signal;
  signal.throwIfAborted();

  let unauthorizedResponse: ApiError | undefined;
  const timer = setTimeout(() => {
    controller.abort(
      unauthorizedResponse ??
        new ApiError(
          "El servidor no respondió a tiempo. Revisa tu conexión e inténtalo de nuevo.",
          0,
          "TIMEOUT",
        ),
    );
  }, timeoutMs);

  let rejectOnAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    rejectOnAbort = () => reject(signal.reason);
    signal.addEventListener("abort", rejectOnAbort, { once: true });
  });

  async function readResponse(): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${API_URL}${path}`, { ...init, signal });
    } catch {
      signal.throwIfAborted();
      throw networkError();
    }

    if (!response.ok) {
      if (response.status === 401) {
        unauthorizedResponse = new ApiError("Error 401", 401);
      }
      const { message, code } = await parseErrorResponse(response);
      throw new ApiError(message, response.status, code);
    }

    if (allowNoContent && response.status === 204) {
      return undefined as T;
    }

    let body: string;
    try {
      body = await response.text();
    } catch {
      signal.throwIfAborted();
      throw networkError();
    }

    return JSON.parse(body) as T;
  }

  try {
    return await Promise.race([aborted, readResponse()]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", rejectOnAbort);
  }
}

function networkError(): ApiError {
  return new ApiError(
    "No se pudo conectar con el servidor. Inténtalo de nuevo.",
    0,
    "NETWORK",
  );
}

interface ErrorResponseBody {
  message?: string | string[];
  code?: string;
}

async function parseErrorResponse(
  response: Response,
): Promise<{ message: string; code?: string }> {
  try {
    const payload = (await response.json()) as ErrorResponseBody;
    const message = Array.isArray(payload.message)
      ? payload.message.join(", ")
      : (payload.message ?? `Error ${response.status}`);
    return { message, code: payload.code };
  } catch {
    return { message: `Error ${response.status}` };
  }
}
