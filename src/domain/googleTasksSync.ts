import {
  DEPARTMENT_LABELS,
  PHASE_LABELS,
  type DepartmentId,
  type ProductionPhase,
  type ProductionTask,
  type RoleLevel,
  type TaskPriority,
  type TaskStatus,
  type TaskVisibility,
} from '../types/clacket';
import { toPersianDigits } from '../utils/jalali';
import { canRoleViewTaskVisibility } from './productionEngines';

export type GoogleTaskStatus = 'needsAction' | 'completed';

export interface GoogleTaskListItem {
  id: string;
  title: string;
  updated?: string;
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  notes?: string;
  status: GoogleTaskStatus;
  due?: string;
  updated?: string;
  deleted?: boolean;
  hidden?: boolean;
}

export interface GoogleTaskWritePayload {
  title: string;
  notes?: string;
  status: GoogleTaskStatus;
  due?: string;
}

export interface GoogleTaskLinkRecord {
  clacketTaskId: string;
  googleTaskListId: string;
  googleTaskId: string;
  lastClacketHash: string;
  lastGoogleHash: string;
  lastSyncedAtIso: string;
}

export type GoogleTaskLinkMap = Record<string, GoogleTaskLinkRecord>;

export type SyncDiffKind =
  | 'in_sync'
  | 'clacket_only'
  | 'google_only'
  | 'push_update'
  | 'pull_update'
  | 'conflict';

export interface SyncDiffEntry {
  key: string;
  kind: SyncDiffKind;
  clacketTask?: ProductionTask;
  googleTask?: GoogleTaskItem;
  link?: GoogleTaskLinkRecord;
  changedFields: string[];
  canPush: boolean;
  canPullCreate: boolean;
  canPullUpdate: boolean;
}

export interface ClacketTaskDraftFromGoogle {
  title: string;
  description: string;
  phase: ProductionPhase;
  department: DepartmentId;
  visibility: TaskVisibility;
  assigneeMemberId: string;
  assigneeName: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDateIso: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function clacketStatusToGoogleStatus(status: TaskStatus): GoogleTaskStatus {
  return status === 'approved' ? 'completed' : 'needsAction';
}

export function googleStatusToClacketStatus(
  googleStatus: GoogleTaskStatus,
  roleLevel: RoleLevel,
  currentClacketStatus: TaskStatus
): TaskStatus {
  if (googleStatus === 'completed') {
    return roleLevel === 'L1' || roleLevel === 'L2' ? 'approved' : 'pending_review';
  }
  if (currentClacketStatus === 'approved') {
    return 'in_progress';
  }
  return currentClacketStatus;
}

export function isoDateToRfc3339Due(isoDate?: string): string | undefined {
  if (!isoDate) return undefined;
  const trimmed = isoDate.trim();
  if (!ISO_DATE_RE.test(trimmed)) return undefined;
  return `${trimmed}T00:00:00.000Z`;
}

export function rfc3339DueToIsoDate(rfc3339?: string): string {
  if (!rfc3339) return '';
  const match = rfc3339.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

export function computeGoogleTaskSyncFingerprint(
  title: string,
  dueDateIso: string,
  googleStatus: GoogleTaskStatus
): string {
  const normalizedTitle = title.trim().replace(/\s+/g, ' ');
  const normalizedDue = ISO_DATE_RE.test(dueDateIso.trim()) ? dueDateIso.trim() : '';
  return `${normalizedTitle}|${normalizedDue}|${googleStatus}`;
}

export function formatClacketTaskToGooglePayload(task: ProductionTask): GoogleTaskWritePayload {
  const metaParts: string[] = [
    `فاز: ${PHASE_LABELS[task.phase]}`,
    `دپارتمان: ${DEPARTMENT_LABELS[task.department]}`,
  ];
  if (task.sceneNumber?.trim()) {
    metaParts.push(`سکانس ${toPersianDigits(task.sceneNumber.trim())}`);
  }
  if (task.shootDay && task.shootDay > 0) {
    metaParts.push(`روز ${toPersianDigits(task.shootDay)}`);
  }
  if (task.assigneeName?.trim()) {
    metaParts.push(`مسئول: ${task.assigneeName.trim()}`);
  }

  const notes = [metaParts.join(' · '), task.description?.trim() || '']
    .filter(Boolean)
    .join('\n');

  const due = isoDateToRfc3339Due(task.dueDateIso);
  const payload: GoogleTaskWritePayload = {
    title: task.title.trim(),
    notes,
    status: clacketStatusToGoogleStatus(task.status),
  };
  if (due) {
    payload.due = due;
  }
  return payload;
}

export function parseGoogleTaskToClacketDraft(
  googleTask: GoogleTaskItem,
  defaults: {
    phase: ProductionPhase;
    department: DepartmentId;
    assigneeMemberId: string;
    assigneeName: string;
    fallbackDateIso: string;
    visibility?: TaskVisibility;
    priority?: TaskPriority;
  }
): ClacketTaskDraftFromGoogle {
  const parsedDue = rfc3339DueToIsoDate(googleTask.due);
  return {
    title: (googleTask.title || 'تسک بدون عنوان').trim().slice(0, 180),
    description: (googleTask.notes || 'واردشده از Google Tasks').trim().slice(0, 800),
    phase: defaults.phase,
    department: defaults.department,
    visibility: defaults.visibility ?? 'l1_l3',
    assigneeMemberId: defaults.assigneeMemberId,
    assigneeName: defaults.assigneeName,
    priority: defaults.priority ?? 'medium',
    status: googleTask.status === 'completed' ? 'pending_review' : 'queued',
    dueDateIso: parsedDue || defaults.fallbackDateIso,
  };
}

export function canRolePullCreateClacketTask(roleLevel: RoleLevel): boolean {
  return roleLevel === 'L1' || roleLevel === 'L2';
}

export function canRolePullUpdateClacketTask(
  roleLevel: RoleLevel,
  task: ProductionTask
): boolean {
  if (!canRoleViewTaskVisibility(roleLevel, task.visibility)) return false;
  if (roleLevel === 'L1') return true;
  if (task.status === 'approved') return false;
  if (roleLevel === 'L2') return task.visibility !== 'l1_only';
  if (roleLevel === 'L3') return task.visibility === 'l1_l3' || task.visibility === 'all_crew';
  return task.visibility === 'all_crew';
}

export function buildGoogleTaskSyncDiff(input: {
  roleLevel: RoleLevel;
  taskListId: string;
  clacketTasks: ProductionTask[];
  googleTasks: GoogleTaskItem[];
  links: GoogleTaskLinkMap;
}): SyncDiffEntry[] {
  const { roleLevel, taskListId, clacketTasks, googleTasks, links } = input;
  const visibleClacketTasks = clacketTasks.filter((t) =>
    canRoleViewTaskVisibility(roleLevel, t.visibility)
  );
  const activeGoogleTasks = googleTasks.filter((gt) => !gt.deleted && !gt.hidden);
  const googleById = new Map(activeGoogleTasks.map((gt) => [gt.id, gt]));
  const matchedGoogleIds = new Set<string>();
  const entries: SyncDiffEntry[] = [];

  for (const task of visibleClacketTasks) {
    const link = links[task.taskId];
    const linkedRemote =
      link && link.googleTaskListId === taskListId
        ? googleById.get(link.googleTaskId)
        : undefined;

    if (!linkedRemote || !link) {
      entries.push({
        key: `clacket_${task.taskId}`,
        kind: 'clacket_only',
        clacketTask: task,
        changedFields: [],
        canPush: true,
        canPullCreate: false,
        canPullUpdate: false,
      });
      continue;
    }

    matchedGoogleIds.add(linkedRemote.id);

    const clacketStatus = clacketStatusToGoogleStatus(task.status);
    const clacketDue = ISO_DATE_RE.test(task.dueDateIso.trim()) ? task.dueDateIso.trim() : '';
    const googleDue = rfc3339DueToIsoDate(linkedRemote.due);

    const clacketHash = computeGoogleTaskSyncFingerprint(task.title, clacketDue, clacketStatus);
    const googleHash = computeGoogleTaskSyncFingerprint(
      linkedRemote.title,
      googleDue,
      linkedRemote.status
    );

    const changedFields: string[] = [];
    if (task.title.trim().replace(/\s+/g, ' ') !== linkedRemote.title.trim().replace(/\s+/g, ' ')) {
      changedFields.push('عنوان');
    }
    if (clacketDue !== googleDue) {
      changedFields.push('تاریخ سررسید');
    }
    if (clacketStatus !== linkedRemote.status) {
      changedFields.push('وضعیت انجام');
    }

    if (clacketHash === googleHash) {
      entries.push({
        key: `pair_${task.taskId}_${linkedRemote.id}`,
        kind: 'in_sync',
        clacketTask: task,
        googleTask: linkedRemote,
        link,
        changedFields: [],
        canPush: true,
        canPullCreate: false,
        canPullUpdate: canRolePullUpdateClacketTask(roleLevel, task),
      });
      continue;
    }

    const clacketChanged = clacketHash !== link.lastClacketHash;
    const googleChanged = googleHash !== link.lastGoogleHash;

    let kind: SyncDiffKind;
    if (clacketChanged && googleChanged) {
      kind = 'conflict';
    } else if (clacketChanged) {
      kind = 'push_update';
    } else if (googleChanged) {
      kind = 'pull_update';
    } else {
      kind = 'conflict';
    }

    entries.push({
      key: `pair_${task.taskId}_${linkedRemote.id}`,
      kind,
      clacketTask: task,
      googleTask: linkedRemote,
      link,
      changedFields,
      canPush: true,
      canPullCreate: false,
      canPullUpdate: canRolePullUpdateClacketTask(roleLevel, task),
    });
  }

  for (const gt of activeGoogleTasks) {
    if (matchedGoogleIds.has(gt.id)) continue;
    entries.push({
      key: `google_${gt.id}`,
      kind: 'google_only',
      googleTask: gt,
      changedFields: [],
      canPush: false,
      canPullCreate: canRolePullCreateClacketTask(roleLevel),
      canPullUpdate: false,
    });
  }

  const order: Record<SyncDiffKind, number> = {
    conflict: 0,
    push_update: 1,
    pull_update: 2,
    clacket_only: 3,
    google_only: 4,
    in_sync: 5,
  };
  return entries.sort((a, b) => order[a.kind] - order[b.kind]);
}

export function buildLinksStorageKey(uid: string, projectId: string): string {
  return `clacket_gtasks_links_${uid}_${projectId}`;
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadGoogleTaskLinks(
  uid: string,
  projectId: string,
  storage: StorageLike | null = getDefaultStorage()
): GoogleTaskLinkMap {
  if (!storage || !uid || !projectId) return {};
  try {
    const raw = storage.getItem(buildLinksStorageKey(uid, projectId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as GoogleTaskLinkMap;
  } catch {
    return {};
  }
}

export function saveGoogleTaskLinks(
  uid: string,
  projectId: string,
  links: GoogleTaskLinkMap,
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage || !uid || !projectId) return;
  try {
    storage.setItem(buildLinksStorageKey(uid, projectId), JSON.stringify(links));
  } catch {
    // Ignore storage quota errors gracefully
  }
}
