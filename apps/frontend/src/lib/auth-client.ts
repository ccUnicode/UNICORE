export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export const AUTH_TOKEN_STORAGE_KEY = "unicore.auth.v1.accessToken";
export const READ_ONLY_STORAGE_KEY = "unicore.auth.v1.readOnly";
export const REQUEST_TIMEOUT_MS = 15000;

const REQUEST_DEADLINE_SIGNALS = new WeakSet<AbortSignal>();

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

export function isApiConnectionError(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    error.status === 0 &&
    (error.code === "TIMEOUT" || error.code === "NETWORK")
  );
}

export async function getJson<T>(
  path: string,
  accessToken: string,
  init?: RequestInit,
): Promise<T> {
  return authorizedJson<T>(path, accessToken, init);
}

export function createRequestDeadline(timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  REQUEST_DEADLINE_SIGNALS.add(controller.signal);
  const timer = setTimeout(() => {
    controller.abort(
      new ApiError(
        "El servidor no respondió a tiempo. Revisa tu conexión e inténtalo de nuevo.",
        0,
        "TIMEOUT",
      ),
    );
  }, timeoutMs);

  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

export async function authorizedJson<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
  apiUrl = API_URL,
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
    apiUrl,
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
  apiUrl = API_URL,
): Promise<T> {
  init.signal?.throwIfAborted();
  const deadline =
    init.signal && REQUEST_DEADLINE_SIGNALS.has(init.signal)
      ? { signal: init.signal, clear: undefined }
      : createRequestDeadline(timeoutMs);
  const signal =
    init.signal && init.signal !== deadline.signal
      ? AbortSignal.any([init.signal, deadline.signal])
      : deadline.signal;

  let unauthorizedResponse: ApiError | undefined;
  let rejectOnAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    rejectOnAbort = () => {
      const expired =
        deadline.signal.aborted && signal.reason === deadline.signal.reason;
      reject(expired ? unauthorizedResponse ?? signal.reason : signal.reason);
    };
    signal.addEventListener("abort", rejectOnAbort, { once: true });
  });

  async function readResponse(): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${apiUrl}${path}`, { ...init, signal });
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

    if (allowNoContent && body === "") {
      return undefined as T;
    }

    return JSON.parse(body) as T;
  }

  try {
    return await Promise.race([aborted, readResponse()]);
  } finally {
    deadline.clear?.();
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
