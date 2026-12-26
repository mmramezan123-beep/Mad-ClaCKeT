import { describe, expect, it, vi } from 'vitest';
import {
  createGoogleTask,
  createGoogleTaskList,
  deleteGoogleTask,
  GoogleTasksApiError,
  listGoogleTaskLists,
  listGoogleTasks,
  updateGoogleTask,
} from '../googleTasksService';

function mockJsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as Response;
}

describe('googleTasksService', () => {
  it('lists task lists with Bearer token header', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      mockJsonResponse({ items: [{ id: 'list_1', title: 'کلاکت تولید' }] })
    );

    const lists = await listGoogleTaskLists('tok_abc', fetchSpy);
    expect(lists).toEqual([{ id: 'list_1', title: 'کلاکت تولید' }]);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=100',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'Bearer tok_abc' }),
      })
    );
  });

  it('creates a task list via POST', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      mockJsonResponse({ id: 'list_new', title: 'پیش‌تولید فیلم' }, 200)
    );
    const created = await createGoogleTaskList('tok_abc', '  پیش‌تولید فیلم  ', fetchSpy);
    expect(created.id).toBe('list_new');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://tasks.googleapis.com/tasks/v1/users/@me/lists',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ title: 'پیش‌تولید فیلم' }),
      })
    );
  });

  it('lists tasks with showCompleted and showHidden disabled', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      mockJsonResponse({ items: [{ id: 't1', title: 'نصب نور', status: 'needsAction' }] })
    );
    const tasks = await listGoogleTasks('tok_abc', 'list_1', fetchSpy);
    expect(tasks).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://tasks.googleapis.com/tasks/v1/lists/list_1/tasks?maxResults=100&showCompleted=true&showHidden=true',
      expect.anything()
    );
  });

  it('creates, updates, and deletes a task correctly', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse({ id: 'gt_1', title: 'A', status: 'needsAction' }))
      .mockResolvedValueOnce(mockJsonResponse({ id: 'gt_1', title: 'B', status: 'completed' }))
      .mockResolvedValueOnce({ ok: true, status: 204, text: async () => '' } as Response);

    const created = await createGoogleTask(
      'tok',
      'list_1',
      { title: 'A', status: 'needsAction' },
      fetchSpy
    );
    expect(created.id).toBe('gt_1');

    const updated = await updateGoogleTask(
      'tok',
      'list_1',
      'gt_1',
      { title: 'B', status: 'completed' },
      fetchSpy
    );
    expect(updated.status).toBe('completed');

    await deleteGoogleTask('tok', 'list_1', 'gt_1', fetchSpy);
    expect(fetchSpy).toHaveBeenLastCalledWith(
      'https://tasks.googleapis.com/tasks/v1/lists/list_1/tasks/gt_1',
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('throws structured GoogleTasksApiError for 401 and 403 responses', async () => {
    const fetch401 = vi.fn().mockResolvedValue(
      mockJsonResponse({ error: { message: 'Invalid Credentials' } }, 401)
    );
    await expect(listGoogleTaskLists('expired', fetch401)).rejects.toMatchObject({
      name: 'GoogleTasksApiError',
      status: 401,
      isAuthExpired: true,
    });

    const fetch403 = vi.fn().mockResolvedValue(
      mockJsonResponse({ error: { message: 'Insufficient Permission' } }, 403)
    );
    await expect(listGoogleTaskLists('missing_scope', fetch403)).rejects.toBeInstanceOf(
      GoogleTasksApiError
    );
  });
});
