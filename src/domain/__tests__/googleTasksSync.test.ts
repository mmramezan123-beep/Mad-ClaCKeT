import { describe, expect, it } from 'vitest';
import {
  buildGoogleTaskSyncDiff,
  buildLinksStorageKey,
  canRolePullCreateClacketTask,
  canRolePullUpdateClacketTask,
  clacketStatusToGoogleStatus,
  computeGoogleTaskSyncFingerprint,
  formatClacketTaskToGooglePayload,
  googleStatusToClacketStatus,
  isoDateToRfc3339Due,
  loadGoogleTaskLinks,
  parseGoogleTaskToClacketDraft,
  rfc3339DueToIsoDate,
  saveGoogleTaskLinks,
  type GoogleTaskItem,
  type GoogleTaskLinkMap,
} from '../googleTasksSync';
import type { ProductionTask } from '../../types/clacket';

function makeClacketTask(overrides: Partial<ProductionTask> = {}): ProductionTask {
  return {
    taskId: 't_1',
    ownerId: 'u_owner',
    projectId: 'clacket_main',
    visibility: 'all_crew',
    title: 'تست نورپردازی سکانس ۴',
    description: 'هماهنگی فیلتر ۲۱۳ و سه پایه بلند',
    phase: 'pre_production',
    department: 'cinematography',
    sceneNumber: '4',
    shootDay: 2,
    assigneeMemberId: 'm_1',
    assigneeName: 'رضا کریمی',
    priority: 'high',
    status: 'in_progress',
    dueDateIso: '2026-12-28',
    stages: [{ id: 's1', title: 'بررسی تجهیزات', done: false }],
    progressPercent: 0,
    createdByUid: 'u_owner',
    ...overrides,
  };
}

function makeGoogleTask(overrides: Partial<GoogleTaskItem> = {}): GoogleTaskItem {
  return {
    id: 'gt_1',
    title: 'تست نورپردازی سکانس ۴',
    notes: 'هماهنگی فیلتر ۲۱۳ و سه پایه بلند',
    status: 'needsAction',
    due: '2026-12-28T00:00:00.000Z',
    updated: '2026-12-25T10:00:00.000Z',
    ...overrides,
  };
}

describe('googleTasksSync status & date conversions', () => {
  it('maps Clacket statuses to Google Tasks status and back safely', () => {
    expect(clacketStatusToGoogleStatus('approved')).toBe('completed');
    expect(clacketStatusToGoogleStatus('queued')).toBe('needsAction');
    expect(clacketStatusToGoogleStatus('in_progress')).toBe('needsAction');
    expect(clacketStatusToGoogleStatus('pending_review')).toBe('needsAction');
    expect(clacketStatusToGoogleStatus('revision')).toBe('needsAction');

    expect(googleStatusToClacketStatus('completed', 'L1', 'in_progress')).toBe('approved');
    // L3/L4 cannot set status to approved per Firestore rules; maps to pending_review
    expect(googleStatusToClacketStatus('completed', 'L3', 'in_progress')).toBe('pending_review');
    expect(googleStatusToClacketStatus('completed', 'L4', 'in_progress')).toBe('pending_review');
    // Reopening a completed Google Task restores in_progress for L1/L2 or keeps non-approved status
    expect(googleStatusToClacketStatus('needsAction', 'L1', 'approved')).toBe('in_progress');
    expect(googleStatusToClacketStatus('needsAction', 'L2', 'queued')).toBe('queued');
  });

  it('normalizes ISO dates to RFC 3339 and back without timezone shifts', () => {
    expect(isoDateToRfc3339Due('2026-12-28')).toBe('2026-12-28T00:00:00.000Z');
    expect(isoDateToRfc3339Due('')).toBeUndefined();
    expect(isoDateToRfc3339Due('invalid')).toBeUndefined();

    expect(rfc3339DueToIsoDate('2026-12-28T00:00:00.000Z')).toBe('2026-12-28');
    expect(rfc3339DueToIsoDate('2026-12-28T23:59:59Z')).toBe('2026-12-28');
    expect(rfc3339DueToIsoDate(undefined)).toBe('');
    expect(rfc3339DueToIsoDate('not-a-date')).toBe('');
  });
});

describe('googleTasksSync payload formatting & drafts', () => {
  it('formats a Clacket task into a Google Tasks API payload with context metadata', () => {
    const task = makeClacketTask({ status: 'approved' });
    const payload = formatClacketTaskToGooglePayload(task);
    expect(payload.title).toBe(task.title);
    expect(payload.status).toBe('completed');
    expect(payload.due).toBe('2026-12-28T00:00:00.000Z');
    expect(payload.notes).toContain('سکانس ۴');
    expect(payload.notes).toContain(task.description);
  });

  it('parses a Google Task into a safe Clacket task draft', () => {
    const gt = makeGoogleTask({
      id: 'gt_99',
      title: '  ارسال راش به تدوین  ',
      notes: 'درایو پشتیبان همراه تدوینگر',
      due: '2026-12-30T00:00:00.000Z',
      status: 'needsAction',
    });
    const draft = parseGoogleTaskToClacketDraft(gt, {
      phase: 'post_production',
      department: 'editing',
      assigneeMemberId: 'm_edit',
      assigneeName: 'سارا موسوی',
      fallbackDateIso: '2026-12-25',
    });
    expect(draft.title).toBe('ارسال راش به تدوین');
    expect(draft.dueDateIso).toBe('2026-12-30');
    expect(draft.phase).toBe('post_production');
    expect(draft.department).toBe('editing');
    expect(draft.status).toBe('queued');
    expect(draft.visibility).toBe('l1_l3');
  });
});

describe('googleTasksSync RBAC permissions', () => {
  it('permits pull-create only for L1 and L2', () => {
    expect(canRolePullCreateClacketTask('L1')).toBe(true);
    expect(canRolePullCreateClacketTask('L2')).toBe(true);
    expect(canRolePullCreateClacketTask('L3')).toBe(false);
    expect(canRolePullCreateClacketTask('L4')).toBe(false);
  });

  it('guards pull-update strictly by L1-L4 role and visibility', () => {
    const l1Task = makeClacketTask({ visibility: 'l1_only' });
    const l3Task = makeClacketTask({ visibility: 'l1_l3' });
    const allCrewTask = makeClacketTask({ visibility: 'all_crew' });
    const approvedTask = makeClacketTask({ visibility: 'all_crew', status: 'approved' });

    expect(canRolePullUpdateClacketTask('L1', l1Task)).toBe(true);
    expect(canRolePullUpdateClacketTask('L1', approvedTask)).toBe(true);
    expect(canRolePullUpdateClacketTask('L2', l1Task)).toBe(false);
    expect(canRolePullUpdateClacketTask('L2', l3Task)).toBe(true);
    expect(canRolePullUpdateClacketTask('L2', approvedTask)).toBe(false);
    expect(canRolePullUpdateClacketTask('L3', l3Task)).toBe(true);
    expect(canRolePullUpdateClacketTask('L3', approvedTask)).toBe(false);
    expect(canRolePullUpdateClacketTask('L4', l3Task)).toBe(false);
    expect(canRolePullUpdateClacketTask('L4', allCrewTask)).toBe(true);
  });
});

describe('googleTasksSync two-way diff & conflict engine', () => {
  it('filters Clacket tasks by role and classifies in_sync, clacket_only, google_only, push_update, pull_update, and conflict', () => {
    const tInSync = makeClacketTask({ taskId: 't_sync', title: 'هماهنگی غذا', dueDateIso: '2026-12-26', status: 'in_progress' });
    const tPush = makeClacketTask({ taskId: 't_push', title: 'عنوان جدید کلاکت', dueDateIso: '2026-12-27', status: 'in_progress' });
    const tPull = makeClacketTask({ taskId: 't_pull', title: 'نصب ریل', dueDateIso: '2026-12-28', status: 'in_progress' });
    const tConflict = makeClacketTask({ taskId: 't_conflict', title: 'تغییر کلاکت', dueDateIso: '2026-12-29', status: 'in_progress' });
    const tClacketOnly = makeClacketTask({ taskId: 't_only_c', title: 'تسک فقط کلاکت' });
    const tSecretL1 = makeClacketTask({ taskId: 't_l1', visibility: 'l1_only', title: 'قرارداد محرمانه' });

    const gInSync = makeGoogleTask({ id: 'g_sync', title: 'هماهنگی غذا', due: '2026-12-26T00:00:00.000Z', status: 'needsAction' });
    const gPushOld = makeGoogleTask({ id: 'g_push', title: 'عنوان قدیم', due: '2026-12-27T00:00:00.000Z', status: 'needsAction' });
    const gPullNew = makeGoogleTask({ id: 'g_pull', title: 'نصب ریل', due: '2026-12-28T00:00:00.000Z', status: 'completed' });
    const gConflictNew = makeGoogleTask({ id: 'g_conflict', title: 'تغییر گوگل', due: '2026-12-29T00:00:00.000Z', status: 'completed' });
    const gOnly = makeGoogleTask({ id: 'g_only', title: 'یادداشت شخصی' });

    const links: GoogleTaskLinkMap = {
      t_sync: {
        clacketTaskId: 't_sync',
        googleTaskListId: 'list_1',
        googleTaskId: 'g_sync',
        lastClacketHash: computeGoogleTaskSyncFingerprint(tInSync.title, tInSync.dueDateIso, 'needsAction'),
        lastGoogleHash: computeGoogleTaskSyncFingerprint(gInSync.title, '2026-12-26', 'needsAction'),
        lastSyncedAtIso: '2026-12-25T10:00:00.000Z',
      },
      t_push: {
        clacketTaskId: 't_push',
        googleTaskListId: 'list_1',
        googleTaskId: 'g_push',
        lastClacketHash: computeGoogleTaskSyncFingerprint('عنوان قدیم', '2026-12-27', 'needsAction'),
        lastGoogleHash: computeGoogleTaskSyncFingerprint('عنوان قدیم', '2026-12-27', 'needsAction'),
        lastSyncedAtIso: '2026-12-25T10:00:00.000Z',
      },
      t_pull: {
        clacketTaskId: 't_pull',
        googleTaskListId: 'list_1',
        googleTaskId: 'g_pull',
        lastClacketHash: computeGoogleTaskSyncFingerprint('نصب ریل', '2026-12-28', 'needsAction'),
        lastGoogleHash: computeGoogleTaskSyncFingerprint('نصب ریل', '2026-12-28', 'needsAction'),
        lastSyncedAtIso: '2026-12-25T10:00:00.000Z',
      },
      t_conflict: {
        clacketTaskId: 't_conflict',
        googleTaskListId: 'list_1',
        googleTaskId: 'g_conflict',
        lastClacketHash: computeGoogleTaskSyncFingerprint('نسخه پایه', '2026-12-29', 'needsAction'),
        lastGoogleHash: computeGoogleTaskSyncFingerprint('نسخه پایه', '2026-12-29', 'needsAction'),
        lastSyncedAtIso: '2026-12-25T10:00:00.000Z',
      },
    };

    const diff = buildGoogleTaskSyncDiff({
      roleLevel: 'L2',
      taskListId: 'list_1',
      clacketTasks: [tInSync, tPush, tPull, tConflict, tClacketOnly, tSecretL1],
      googleTasks: [gInSync, gPushOld, gPullNew, gConflictNew, gOnly],
      links,
    });

    const byId = new Map(diff.map((d) => [d.clacketTask?.taskId ?? d.googleTask?.id, d]));

    expect(byId.has('t_l1')).toBe(false); // L2 cannot see l1_only tasks
    expect(byId.get('t_sync')?.kind).toBe('in_sync');
    expect(byId.get('t_push')?.kind).toBe('push_update');
    expect(byId.get('t_pull')?.kind).toBe('pull_update');
    expect(byId.get('t_conflict')?.kind).toBe('conflict');
    expect(byId.get('t_only_c')?.kind).toBe('clacket_only');
    expect(byId.get('g_only')?.kind).toBe('google_only');
  });

  it('scopes link map storage keys per user and project and handles corrupt JSON safely', () => {
    const key = buildLinksStorageKey('uid_42', 'proj_alpha');
    expect(key).toBe('clacket_gtasks_links_uid_42_proj_alpha');

    const map = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };

    const sample: GoogleTaskLinkMap = {
      t_1: {
        clacketTaskId: 't_1',
        googleTaskListId: 'list_1',
        googleTaskId: 'gt_1',
        lastClacketHash: 'h1',
        lastGoogleHash: 'h1',
        lastSyncedAtIso: '2026-12-25T10:00:00.000Z',
      },
    };
    saveGoogleTaskLinks('uid_42', 'proj_alpha', sample, fakeStorage);
    expect(loadGoogleTaskLinks('uid_42', 'proj_alpha', fakeStorage)).toEqual(sample);

    map.set(key, '{bad json');
    expect(loadGoogleTaskLinks('uid_42', 'proj_alpha', fakeStorage)).toEqual({});
  });
});
