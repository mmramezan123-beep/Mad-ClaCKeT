import type {
  GoogleTaskItem,
  GoogleTaskListItem,
  GoogleTaskWritePayload,
} from '../domain/googleTasksSync';

const TASKS_API_BASE = 'https://tasks.googleapis.com/tasks/v1';

export type FetchLike = typeof fetch;

export class GoogleTasksApiError extends Error {
  readonly status: number;
  readonly isAuthExpired: boolean;
  readonly isScopeMissing: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'GoogleTasksApiError';
    this.status = status;
    this.isAuthExpired = status === 401;
    this.isScopeMissing = status === 403;
  }
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: { message?: string } };
    if (data?.error?.message) return data.error.message;
  } catch {
    // Fallback to status message
  }
  if (res.status === 401) return 'نشست Google Tasks منقضی شده است. لطفاً دوباره متصل شوید.';
  if (res.status === 403) return 'مجوز دسترسی به Google Tasks کافی نیست. لطفاً مجدد وارد شوید.';
  return `خطای سرویس Google Tasks (کد ${res.status})`;
}

async function requestTasksApi<T>(
  accessToken: string,
  path: string,
  init: RequestInit,
  fetchImpl: FetchLike
): Promise<T> {
  if (!accessToken) {
    throw new GoogleTasksApiError('برای ارتباط با Google Tasks باید دوباره متصل شوید.', 401);
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetchImpl(`${TASKS_API_BASE}${path}`, {
    ...init,
    headers: {
      ...headers,
      ...(init.headers as Record<string, string> | undefined),
    },
  });

  if (!res.ok) {
    const message = await parseErrorMessage(res);
    throw new GoogleTasksApiError(message, res.status);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export async function listGoogleTaskLists(
  accessToken: string,
  fetchImpl: FetchLike = fetch
): Promise<GoogleTaskListItem[]> {
  const data = await requestTasksApi<{ items?: GoogleTaskListItem[] }>(
    accessToken,
    '/users/@me/lists?maxResults=100',
    { method: 'GET' },
    fetchImpl
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function createGoogleTaskList(
  accessToken: string,
  title: string,
  fetchImpl: FetchLike = fetch
): Promise<GoogleTaskListItem> {
  const cleanTitle = title.trim();
  if (!cleanTitle) {
    throw new GoogleTasksApiError('عنوان لیست جدید نمی‌تواند خالی باشد.', 400);
  }
  return requestTasksApi<GoogleTaskListItem>(
    accessToken,
    '/users/@me/lists',
    {
      method: 'POST',
      body: JSON.stringify({ title: cleanTitle }),
    },
    fetchImpl
  );
}

export async function listGoogleTasks(
  accessToken: string,
  taskListId: string,
  fetchImpl: FetchLike = fetch
): Promise<GoogleTaskItem[]> {
  const encodedListId = encodeURIComponent(taskListId);
  const data = await requestTasksApi<{ items?: GoogleTaskItem[] }>(
    accessToken,
    `/lists/${encodedListId}/tasks?maxResults=100&showCompleted=true&showHidden=true`,
    { method: 'GET' },
    fetchImpl
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function createGoogleTask(
  accessToken: string,
  taskListId: string,
  payload: GoogleTaskWritePayload,
  fetchImpl: FetchLike = fetch
): Promise<GoogleTaskItem> {
  const encodedListId = encodeURIComponent(taskListId);
  return requestTasksApi<GoogleTaskItem>(
    accessToken,
    `/lists/${encodedListId}/tasks`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    fetchImpl
  );
}

export async function updateGoogleTask(
  accessToken: string,
  taskListId: string,
  googleTaskId: string,
  payload: Partial<GoogleTaskWritePayload>,
  fetchImpl: FetchLike = fetch
): Promise<GoogleTaskItem> {
  const encodedListId = encodeURIComponent(taskListId);
  const encodedTaskId = encodeURIComponent(googleTaskId);
  const body: Record<string, unknown> = { ...payload };
  if (payload.status === 'needsAction') {
    body.completed = null;
  }
  return requestTasksApi<GoogleTaskItem>(
    accessToken,
    `/lists/${encodedListId}/tasks/${encodedTaskId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    },
    fetchImpl
  );
}

export async function deleteGoogleTask(
  accessToken: string,
  taskListId: string,
  googleTaskId: string,
  fetchImpl: FetchLike = fetch
): Promise<void> {
  const encodedListId = encodeURIComponent(taskListId);
  const encodedTaskId = encodeURIComponent(googleTaskId);
  await requestTasksApi<void>(
    accessToken,
    `/lists/${encodedListId}/tasks/${encodedTaskId}`,
    { method: 'DELETE' },
    fetchImpl
  );
}
