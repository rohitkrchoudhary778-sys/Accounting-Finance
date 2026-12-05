import { auth } from './firebase';

async function getAuthHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const user = auth?.currentUser;
  if (!user) return extra;
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    ...extra,
  };
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    isFormData?: boolean;
    skipAuth?: boolean;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = options.skipAuth
    ? {}
    : await getAuthHeaders();

  let fetchBody: BodyInit | undefined;
  if (options.body !== undefined) {
    if (options.isFormData && options.body instanceof FormData) {
      fetchBody = options.body;
    } else {
      headers['Content-Type'] = 'application/json';
      fetchBody = JSON.stringify(options.body);
    }
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: fetchBody,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errData = (await res.json()) as { error?: string };
      if (errData.error) message = errData.error;
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export async function apiDownloadFile(path: string, fallbackFileName: string, skipAuth = false): Promise<void> {
  const headers = skipAuth ? {} : await getAuthHeaders();
  const res = await fetch(path, { headers });
  if (!res.ok) {
    let message = `Download failed (${res.status})`;
    try {
      const errData = (await res.json()) as { error?: string };
      if (errData.error) message = errData.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const fileName = match?.[1] || fallbackFileName;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
