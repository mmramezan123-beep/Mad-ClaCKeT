import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  ListPlus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DepartmentId,
  ProductionPhase,
  ProductionTask,
  RoleLevel,
  TaskPriority,
  TaskStage,
  TaskStatus,
  TaskVisibility,
} from '../types/clacket';
import {
  buildGoogleTaskSyncDiff,
  canRolePullCreateClacketTask,
  clacketStatusToGoogleStatus,
  computeGoogleTaskSyncFingerprint,
  formatClacketTaskToGooglePayload,
  googleStatusToClacketStatus,
  loadGoogleTaskLinks,
  parseGoogleTaskToClacketDraft,
  rfc3339DueToIsoDate,
  saveGoogleTaskLinks,
  type GoogleTaskItem,
  type GoogleTaskLinkMap,
  type GoogleTaskListItem,
  type SyncDiffEntry,
  type SyncDiffKind,
} from '../domain/googleTasksSync';
import {
  clearGoogleAccessToken,
  getGoogleAccessToken,
  reconnectGoogleTasks,
} from '../firebase';
import {
  createGoogleTask,
  createGoogleTaskList,
  deleteGoogleTask,
  GoogleTasksApiError,
  listGoogleTaskLists,
  listGoogleTasks,
  updateGoogleTask,
} from '../services/googleTasksService';
import { formatJalaliDate, toPersianDigits } from '../utils/jalali';

interface GoogleTasksSyncPanelProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  projectId: string;
  effectiveRole: RoleLevel;
  effectiveDept: DepartmentId;
  actorName: string;
  currentMemberId?: string;
  clacketTasks: ProductionTask[];
  onCreateClacketTask: (payload: {
    title: string;
    description: string;
    phase: ProductionPhase;
    department: DepartmentId;
    visibility: TaskVisibility;
    assigneeMemberId: string;
    assigneeName: string;
    priority: TaskPriority;
    dueDateIso: string;
    stages: TaskStage[];
  }) => Promise<void>;
  onUpdateClacketTaskMeta?: (
    taskId: string,
    patch: Partial<{ dueDateIso: string; phase: ProductionPhase; department: DepartmentId }>
  ) => Promise<void>;
  onChangeClacketTaskStatus: (task: ProductionTask, nextStatus: TaskStatus) => Promise<void>;
  onNotify?: (message: string) => void;
}

type DiffFilter = 'all' | 'needs_action' | 'clacket_only' | 'google_only' | 'conflict' | 'in_sync';

interface PendingConfirmation {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'accent' | 'danger';
  affectedItems: string[];
  allowConflictChoice?: boolean;
  conflictWinner?: 'clacket' | 'google';
  onExecute: (winner?: 'clacket' | 'google') => Promise<void>;
}

const KIND_META: Record<SyncDiffKind, { label: string; cls: string }> = {
  in_sync: { label: 'همگام', cls: 'text-emerald-600 dark:text-emerald-400' },
  clacket_only: { label: 'فقط در کلاکت', cls: 'text-sky-600 dark:text-sky-400' },
  google_only: { label: 'فقط در Google Tasks', cls: 'text-amber-700 dark:text-amber-400' },
  push_update: { label: 'تغییر در کلاکت', cls: 'text-sky-600 dark:text-sky-400' },
  pull_update: { label: 'تغییر در Google Tasks', cls: 'text-amber-700 dark:text-amber-400' },
  conflict: { label: 'تعارض دوطرفه', cls: 'text-rose-600 dark:text-rose-400' },
};

const GoogleLogoIcon: React.FC = () => (
  <svg
    version="1.1"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 48 48"
    className="w-4 h-4 shrink-0"
    aria-hidden="true"
  >
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
    <path fill="none" d="M0 0h48v48H0z" />
  </svg>
);

export const GoogleTasksSyncPanel: React.FC<GoogleTasksSyncPanelProps> = ({
  open,
  onClose,
  userId,
  projectId,
  effectiveRole,
  effectiveDept,
  actorName,
  currentMemberId,
  clacketTasks,
  onCreateClacketTask,
  onUpdateClacketTaskMeta,
  onChangeClacketTaskStatus,
  onNotify,
}) => {
  const [accessToken, setAccessToken] = useState<string | null>(() => getGoogleAccessToken());
  const [isConnecting, setIsConnecting] = useState(false);
  const [loadingLists, setLoadingLists] = useState(false);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);

  const [taskLists, setTaskLists] = useState<GoogleTaskListItem[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>('');
  const [googleTasks, setGoogleTasks] = useState<GoogleTaskItem[]>([]);
  const [newListTitle, setNewListTitle] = useState('');
  const [diffFilter, setDiffFilter] = useState<DiffFilter>('all');

  const [links, setLinks] = useState<GoogleTaskLinkMap>(() =>
    loadGoogleTaskLinks(userId, projectId)
  );
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [executing, setExecuting] = useState(false);
  const [conflictChoice, setConflictChoice] = useState<'clacket' | 'google'>('clacket');

  useEffect(() => {
    setLinks(loadGoogleTaskLinks(userId, projectId));
  }, [userId, projectId]);

  const persistLinks = useCallback(
    (next: GoogleTaskLinkMap) => {
      setLinks(next);
      saveGoogleTaskLinks(userId, projectId, next);
    },
    [userId, projectId]
  );

  const handleApiError = useCallback((err: unknown) => {
    if (err instanceof GoogleTasksApiError) {
      if (err.isAuthExpired) {
        clearGoogleAccessToken();
        setAccessToken(null);
        setNeedsReauth(true);
        setErrorMsg('نشست Google Tasks منقضی شده است. لطفاً دوباره متصل شوید.');
        return;
      }
      if (err.isScopeMissing) {
        setNeedsReauth(true);
        setErrorMsg('مجوز دسترسی به Google Tasks داده نشده است. لطفاً مجدد وارد شوید.');
        return;
      }
      setErrorMsg(err.message);
      return;
    }
    setErrorMsg(err instanceof Error ? err.message : 'خطا در ارتباط با Google Tasks.');
  }, []);

  const fetchLists = useCallback(
    async (token: string) => {
      setLoadingLists(true);
      setErrorMsg(null);
      try {
        const lists = await listGoogleTaskLists(token);
        setTaskLists(lists);
        setNeedsReauth(false);
        setSelectedListId((prev) => {
          if (prev && lists.some((l) => l.id === prev)) return prev;
          return lists[0]?.id ?? '';
        });
      } catch (err) {
        handleApiError(err);
      } finally {
        setLoadingLists(false);
      }
    },
    [handleApiError]
  );

  const fetchTasksForList = useCallback(
    async (token: string, listId: string) => {
      if (!listId) {
        setGoogleTasks([]);
        return;
      }
      setLoadingTasks(true);
      setErrorMsg(null);
      try {
        const items = await listGoogleTasks(token, listId);
        setGoogleTasks(items);
        setNeedsReauth(false);
      } catch (err) {
        handleApiError(err);
      } finally {
        setLoadingTasks(false);
      }
    },
    [handleApiError]
  );

  useEffect(() => {
    if (!open) return;
    const liveToken = getGoogleAccessToken();
    setAccessToken(liveToken);
    if (liveToken) {
      setNeedsReauth(false);
      void fetchLists(liveToken);
    } else {
      setNeedsReauth(true);
    }
  }, [open, fetchLists]);

  useEffect(() => {
    if (!open || !accessToken || !selectedListId) return;
    void fetchTasksForList(accessToken, selectedListId);
  }, [open, accessToken, selectedListId, fetchTasksForList]);

  const handleConnect = async () => {
    setIsConnecting(true);
    setErrorMsg(null);
    try {
      const token = await reconnectGoogleTasks();
      setAccessToken(token);
      setNeedsReauth(false);
      await fetchLists(token);
      onNotify?.('اتصال به Google Tasks با موفقیت برقرار شد.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setIsConnecting(false);
    }
  };

  const diffEntries = useMemo(() => {
    if (!selectedListId) return [];
    return buildGoogleTaskSyncDiff({
      roleLevel: effectiveRole,
      taskListId: selectedListId,
      clacketTasks,
      googleTasks,
      links,
    });
  }, [effectiveRole, selectedListId, clacketTasks, googleTasks, links]);

  const filteredEntries = useMemo(() => {
    return diffEntries.filter((entry) => {
      if (diffFilter === 'all') return true;
      if (diffFilter === 'needs_action') return entry.kind !== 'in_sync';
      return entry.kind === diffFilter;
    });
  }, [diffEntries, diffFilter]);

  const counts = useMemo(() => {
    return {
      total: diffEntries.length,
      in_sync: diffEntries.filter((e) => e.kind === 'in_sync').length,
      clacket_only: diffEntries.filter((e) => e.kind === 'clacket_only').length,
      google_only: diffEntries.filter((e) => e.kind === 'google_only').length,
      push_update: diffEntries.filter((e) => e.kind === 'push_update').length,
      pull_update: diffEntries.filter((e) => e.kind === 'pull_update').length,
      conflict: diffEntries.filter((e) => e.kind === 'conflict').length,
    };
  }, [diffEntries]);

  const selectedList = taskLists.find((l) => l.id === selectedListId);
  const canImportToClacket = canRolePullCreateClacketTask(effectiveRole);

  const openConfirmation = (cfg: PendingConfirmation) => {
    setConflictChoice(cfg.conflictWinner ?? 'clacket');
    setPendingConfirm(cfg);
  };

  const runConfirmedAction = async () => {
    if (!pendingConfirm) return;
    setExecuting(true);
    setErrorMsg(null);
    try {
      await pendingConfirm.onExecute(
        pendingConfirm.allowConflictChoice ? conflictChoice : undefined
      );
      setPendingConfirm(null);
    } catch (err) {
      handleApiError(err);
      setPendingConfirm(null);
    } finally {
      setExecuting(false);
    }
  };

  const requestCreateTaskList = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newListTitle.trim();
    if (!clean || !accessToken) return;
    openConfirmation({
      title: 'ایجاد لیست جدید در Google Tasks',
      description: 'یک لیست جدید با نام زیر در حساب Google Tasks شما ساخته خواهد شد.',
      confirmLabel: 'ایجاد لیست',
      tone: 'accent',
      affectedItems: [clean],
      onExecute: async () => {
        const created = await createGoogleTaskList(accessToken, clean);
        setTaskLists((prev) => [...prev, created]);
        setSelectedListId(created.id);
        setNewListTitle('');
        onNotify?.(`لیست «${created.title}» در Google Tasks ایجاد شد.`);
      },
    });
  };

  const requestPushNewTask = (task: ProductionTask) => {
    if (!accessToken || !selectedListId) return;
    openConfirmation({
      title: 'ارسال تسک به Google Tasks',
      description: `این تسک در لیست «${selectedList?.title ?? 'انتخاب‌شده'}» ایجاد می‌شود.`,
      confirmLabel: 'ارسال به Google Tasks',
      tone: 'accent',
      affectedItems: [task.title],
      onExecute: async () => {
        const payload = formatClacketTaskToGooglePayload(task);
        const created = await createGoogleTask(accessToken, selectedListId, payload);
        const hash = computeGoogleTaskSyncFingerprint(
          task.title,
          task.dueDateIso,
          clacketStatusToGoogleStatus(task.status)
        );
        persistLinks({
          ...links,
          [task.taskId]: {
            clacketTaskId: task.taskId,
            googleTaskListId: selectedListId,
            googleTaskId: created.id,
            lastClacketHash: hash,
            lastGoogleHash: hash,
            lastSyncedAtIso: new Date().toISOString(),
          },
        });
        await fetchTasksForList(accessToken, selectedListId);
        onNotify?.(`«${task.title}» به Google Tasks ارسال شد.`);
      },
    });
  };

  const requestPushUpdate = (entry: SyncDiffEntry) => {
    if (!accessToken || !selectedListId || !entry.clacketTask || !entry.googleTask) return;
    const task = entry.clacketTask;
    const remote = entry.googleTask;
    openConfirmation({
      title: 'به‌روزرسانی تسک در Google Tasks',
      description: `تغییرات کلاکت (${entry.changedFields.join('، ') || 'محتوا'}) روی نسخه Google Tasks اعمال می‌شود.`,
      confirmLabel: 'به‌روزرسانی در Google Tasks',
      tone: 'accent',
      affectedItems: [task.title],
      onExecute: async () => {
        const payload = formatClacketTaskToGooglePayload(task);
        const updated = await updateGoogleTask(accessToken, selectedListId, remote.id, payload);
        const hash = computeGoogleTaskSyncFingerprint(
          task.title,
          task.dueDateIso,
          clacketStatusToGoogleStatus(task.status)
        );
        persistLinks({
          ...links,
          [task.taskId]: {
            clacketTaskId: task.taskId,
            googleTaskListId: selectedListId,
            googleTaskId: updated.id,
            lastClacketHash: hash,
            lastGoogleHash: hash,
            lastSyncedAtIso: new Date().toISOString(),
          },
        });
        await fetchTasksForList(accessToken, selectedListId);
        onNotify?.(`نسخه Google Tasks برای «${task.title}» به‌روزرسانی شد.`);
      },
    });
  };

  const requestPullCreate = (remote: GoogleTaskItem) => {
    if (!canImportToClacket) return;
    openConfirmation({
      title: 'وارد کردن تسک از Google Tasks به کلاکت',
      description: 'این تسک با سطح دسترسی «L1–L3» در پروژه فعال کلاکت ثبت می‌شود.',
      confirmLabel: 'وارد کردن به کلاکت',
      tone: 'accent',
      affectedItems: [remote.title || 'تسک بدون عنوان'],
      onExecute: async () => {
        const todayIso = new Date().toISOString().slice(0, 10);
        const draft = parseGoogleTaskToClacketDraft(remote, {
          phase: 'production',
          department: effectiveDept,
          assigneeMemberId: currentMemberId ?? 'crew_sync',
          assigneeName: actorName,
          fallbackDateIso: todayIso,
          visibility: 'l1_l3',
        });
        await onCreateClacketTask({
          title: draft.title,
          description: draft.description,
          phase: draft.phase,
          department: draft.department,
          visibility: draft.visibility,
          assigneeMemberId: draft.assigneeMemberId,
          assigneeName: draft.assigneeName,
          priority: draft.priority,
          dueDateIso: draft.dueDateIso,
          stages: [{ id: `st_${Date.now()}_0`, title: 'پیگیری و اجرا', done: false }],
        });
        onNotify?.(`«${draft.title}» از Google Tasks به کلاکت اضافه شد.`);
      },
    });
  };

  const applyPullUpdate = async (task: ProductionTask, remote: GoogleTaskItem) => {
    const nextStatus = googleStatusToClacketStatus(remote.status, effectiveRole, task.status);
    if (nextStatus !== task.status) {
      await onChangeClacketTaskStatus(task, nextStatus);
    }
    const remoteDue = rfc3339DueToIsoDate(remote.due);
    if (remoteDue && remoteDue !== task.dueDateIso && onUpdateClacketTaskMeta && (effectiveRole === 'L1' || effectiveRole === 'L2')) {
      await onUpdateClacketTaskMeta(task.taskId, { dueDateIso: remoteDue });
    }
    const finalDue = remoteDue && (effectiveRole === 'L1' || effectiveRole === 'L2') ? remoteDue : task.dueDateIso;
    const hash = computeGoogleTaskSyncFingerprint(
      task.title,
      finalDue,
      clacketStatusToGoogleStatus(nextStatus)
    );
    const remoteHash = computeGoogleTaskSyncFingerprint(remote.title, remoteDue, remote.status);
    persistLinks({
      ...links,
      [task.taskId]: {
        clacketTaskId: task.taskId,
        googleTaskListId: selectedListId,
        googleTaskId: remote.id,
        lastClacketHash: hash,
        lastGoogleHash: remoteHash,
        lastSyncedAtIso: new Date().toISOString(),
      },
    });
  };

  const requestPullUpdate = (entry: SyncDiffEntry) => {
    if (!entry.clacketTask || !entry.googleTask || !entry.canPullUpdate) return;
    const task = entry.clacketTask;
    const remote = entry.googleTask;
    openConfirmation({
      title: 'اعمال تغییرات Google Tasks روی کلاکت',
      description: `تغییرات (${entry.changedFields.join('، ') || 'وضعیت'}) با رعایت سطح دسترسی ${effectiveRole} در کلاکت ذخیره می‌شود.`,
      confirmLabel: 'اعمال در کلاکت',
      tone: 'accent',
      affectedItems: [task.title],
      onExecute: async () => {
        await applyPullUpdate(task, remote);
        onNotify?.(`تغییرات Google Tasks برای «${task.title}» در کلاکت ثبت شد.`);
      },
    });
  };

  const requestResolveConflict = (entry: SyncDiffEntry) => {
    if (!accessToken || !selectedListId || !entry.clacketTask || !entry.googleTask) return;
    const task = entry.clacketTask;
    const remote = entry.googleTask;
    openConfirmation({
      title: 'حل تعارض همگام‌سازی',
      description: 'هر دو نسخه کلاکت و Google Tasks تغییر کرده‌اند. مشخص کنید کدام نسخه ملاک نهایی باشد.',
      confirmLabel: 'اعمال نسخه انتخابی',
      tone: 'accent',
      allowConflictChoice: true,
      conflictWinner: 'clacket',
      affectedItems: [
        `کلاکت: ${task.title} (${clacketStatusToGoogleStatus(task.status) === 'completed' ? 'تکمیل‌شده' : 'فعال'})`,
        `Google Tasks: ${remote.title} (${remote.status === 'completed' ? 'تکمیل‌شده' : 'فعال'})`,
      ],
      onExecute: async (winner) => {
        if (winner === 'google') {
          if (!entry.canPullUpdate) {
            throw new Error('سطح دسترسی فعلی اجازه اعمال تغییرات Google Tasks روی این تسک را ندارد.');
          }
          await applyPullUpdate(task, remote);
          onNotify?.(`نسخه Google Tasks برای «${task.title}» اعمال شد.`);
        } else {
          const payload = formatClacketTaskToGooglePayload(task);
          const updated = await updateGoogleTask(accessToken, selectedListId, remote.id, payload);
          const hash = computeGoogleTaskSyncFingerprint(
            task.title,
            task.dueDateIso,
            clacketStatusToGoogleStatus(task.status)
          );
          persistLinks({
            ...links,
            [task.taskId]: {
              clacketTaskId: task.taskId,
              googleTaskListId: selectedListId,
              googleTaskId: updated.id,
              lastClacketHash: hash,
              lastGoogleHash: hash,
              lastSyncedAtIso: new Date().toISOString(),
            },
          });
          await fetchTasksForList(accessToken, selectedListId);
          onNotify?.(`نسخه کلاکت برای «${task.title}» جایگزین شد.`);
        }
      },
    });
  };

  const requestToggleGoogleStatus = (remote: GoogleTaskItem) => {
    if (!accessToken || !selectedListId) return;
    const nextStatus = remote.status === 'completed' ? 'needsAction' : 'completed';
    openConfirmation({
      title: nextStatus === 'completed' ? 'علامت‌گذاری به‌عنوان انجام‌شده' : 'بازگرداندن تسک به حالت فعال',
      description: `وضعیت این آیتم در Google Tasks به «${nextStatus === 'completed' ? 'انجام‌شده' : 'فعال'}» تغییر می‌یابد.`,
      confirmLabel: 'تأیید تغییر وضعیت',
      tone: 'accent',
      affectedItems: [remote.title || 'تسک بدون عنوان'],
      onExecute: async () => {
        await updateGoogleTask(accessToken, selectedListId, remote.id, { status: nextStatus });
        await fetchTasksForList(accessToken, selectedListId);
        onNotify?.('وضعیت تسک در Google Tasks به‌روزرسانی شد.');
      },
    });
  };

  const requestDeleteGoogleTask = (remote: GoogleTaskItem, linkedClacketTaskId?: string) => {
    if (!accessToken || !selectedListId) return;
    openConfirmation({
      title: 'حذف تسک از Google Tasks',
      description: 'این آیتم به‌صورت دائمی از لیست انتخاب‌شده Google Tasks حذف می‌شود (تسک کلاکت دست‌نخورده باقی می‌ماند).',
      confirmLabel: 'حذف از Google Tasks',
      tone: 'danger',
      affectedItems: [remote.title || 'تسک بدون عنوان'],
      onExecute: async () => {
        await deleteGoogleTask(accessToken, selectedListId, remote.id);
        if (linkedClacketTaskId && links[linkedClacketTaskId]) {
          const next = { ...links };
          delete next[linkedClacketTaskId];
          persistLinks(next);
        }
        await fetchTasksForList(accessToken, selectedListId);
        onNotify?.(`«${remote.title}» از Google Tasks حذف شد.`);
      },
    });
  };

  const requestBulkPushClacket = () => {
    if (!accessToken || !selectedListId) return;
    const candidates = diffEntries.filter(
      (e) => (e.kind === 'clacket_only' || e.kind === 'push_update') && e.clacketTask
    );
    if (candidates.length === 0) return;

    openConfirmation({
      title: `همگام‌سازی گروهی ${toPersianDigits(candidates.length)} تسک به Google Tasks`,
      description: `تمامی موارد زیر در لیست «${selectedList?.title ?? 'انتخاب‌شده'}» ایجاد یا به‌روزرسانی خواهند شد.`,
      confirmLabel: 'تأیید ارسال گروهی',
      tone: 'accent',
      affectedItems: candidates.map((c) => c.clacketTask!.title),
      onExecute: async () => {
        const nextLinks = { ...links };
        let syncedCount = 0;
        for (const entry of candidates) {
          const task = entry.clacketTask!;
          const payload = formatClacketTaskToGooglePayload(task);
          const remote = entry.googleTask
            ? await updateGoogleTask(accessToken, selectedListId, entry.googleTask.id, payload)
            : await createGoogleTask(accessToken, selectedListId, payload);
          const hash = computeGoogleTaskSyncFingerprint(
            task.title,
            task.dueDateIso,
            clacketStatusToGoogleStatus(task.status)
          );
          nextLinks[task.taskId] = {
            clacketTaskId: task.taskId,
            googleTaskListId: selectedListId,
            googleTaskId: remote.id,
            lastClacketHash: hash,
            lastGoogleHash: hash,
            lastSyncedAtIso: new Date().toISOString(),
          };
          syncedCount += 1;
        }
        persistLinks(nextLinks);
        await fetchTasksForList(accessToken, selectedListId);
        onNotify?.(`${toPersianDigits(syncedCount)} تسک با Google Tasks همگام‌سازی شد.`);
      },
    });
  };

  const bulkPushCount = counts.clacket_only + counts.push_update;

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.section
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            aria-label="پنل همگام‌سازی Google Tasks"
            className="studio-surface rounded-2xl border border-line overflow-hidden"
          >
            {/* Panel Header */}
            <div className="px-5 py-4 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface-elevated">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-accent-soft border border-accent-border flex items-center justify-center shrink-0">
                  <ArrowLeftRight className="w-4 h-4 text-accent-text" />
                </div>
                <div>
                  <h2 className="font-display text-sm font-bold text-ink">
                    همگام‌سازی دوطرفه با Google Tasks
                  </h2>
                  <p className="text-[11px] text-ink-muted mt-0.5">
                    اتصال شخصی هر کاربر · تمام تغییرات و حذف‌ها قبل از اجرا تأییدیه می‌گیرند
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {accessToken && !needsReauth && (
                  <button
                    type="button"
                    disabled={loadingLists || loadingTasks}
                    onClick={() => {
                      void fetchLists(accessToken);
                      if (selectedListId) void fetchTasksForList(accessToken, selectedListId);
                    }}
                    className="h-8 px-3 rounded-lg bg-surface-inset border border-line hover:border-line-strong text-xs text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${loadingLists || loadingTasks ? 'animate-spin' : ''}`}
                    />
                    بروزرسانی
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="بستن پنل Google Tasks"
                  className="h-8 w-8 rounded-lg bg-surface-inset border border-line hover:border-line-strong text-ink-secondary hover:text-ink inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 space-y-4">
              {/* Error Banner */}
              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2.5 text-xs text-rose-600 dark:text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="leading-relaxed flex-1">{errorMsg}</span>
                  {accessToken && !needsReauth && (
                    <button
                      type="button"
                      onClick={() => selectedListId && void fetchTasksForList(accessToken, selectedListId)}
                      className="underline font-semibold cursor-pointer whitespace-nowrap"
                    >
                      تلاش مجدد
                    </button>
                  )}
                </div>
              )}

              {/* Signed-out / Expired Token Gate */}
              {(!accessToken || needsReauth) ? (
                <div className="rounded-xl bg-surface-inset border border-line p-6 text-center space-y-4">
                  <div className="space-y-1.5 max-w-md mx-auto">
                    <h3 className="text-sm font-bold text-ink">
                      دسترسی زنده به Google Tasks فعال نیست
                    </h3>
                    <p className="text-xs text-ink-secondary leading-relaxed">
                      برای مشاهده، ساخت لیست و همگام‌سازی دوطرفه وظایف با مجوز شما، لطفاً مجدد با حساب Google متصل شوید. توکن دسترسی فقط در حافظه موقت نگهداری می‌شود.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleConnect()}
                    disabled={isConnecting}
                    className="h-10 px-5 rounded-xl bg-white text-slate-900 border border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold inline-flex items-center justify-center gap-2.5 cursor-pointer shadow-sm transition-colors"
                  >
                    <GoogleLogoIcon />
                    <span>
                      {isConnecting ? 'در حال اتصال...' : 'Sign in with Google · اتصال Google Tasks'}
                    </span>
                  </button>
                </div>
              ) : (
                <>
                  {/* TaskList Selector & Create Form */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                    <div className="lg:col-span-5 space-y-1.5">
                      <label htmlFor="gtasks-list-select" className="block text-[11px] font-medium text-ink-secondary">
                        لیست مقصد Google Tasks
                      </label>
                      {loadingLists ? (
                        <div className="h-9 rounded-xl bg-surface-inset border border-line animate-pulse" />
                      ) : (
                        <select
                          id="gtasks-list-select"
                          value={selectedListId}
                          onChange={(e) => setSelectedListId(e.target.value)}
                          className="w-full h-9 px-3 rounded-xl bg-surface-inset border border-line focus:border-accent-border text-xs text-ink outline-none"
                        >
                          {taskLists.length === 0 ? (
                            <option value="">هیچ لیستی یافت نشد</option>
                          ) : (
                            taskLists.map((list) => (
                              <option key={list.id} value={list.id}>
                                {list.title}
                              </option>
                            ))
                          )}
                        </select>
                      )}
                    </div>

                    <form onSubmit={requestCreateTaskList} className="lg:col-span-5 flex items-end gap-2">
                      <div className="flex-1 space-y-1.5">
                        <label htmlFor="gtasks-new-list" className="block text-[11px] font-medium text-ink-secondary">
                          ساخت لیست جدید
                        </label>
                        <input
                          id="gtasks-new-list"
                          type="text"
                          value={newListTitle}
                          onChange={(e) => setNewListTitle(e.target.value)}
                          placeholder="مثلاً: کلکت — پیش‌تولید"
                          className="w-full h-9 px-3 rounded-xl bg-surface-inset border border-line focus:border-accent-border text-xs text-ink outline-none"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={!newListTitle.trim()}
                        className="h-9 px-3 rounded-xl bg-surface-elevated border border-line hover:border-accent-border disabled:opacity-40 text-xs font-medium text-ink inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <ListPlus className="w-3.5 h-3.5 text-accent-text" />
                        ایجاد
                      </button>
                    </form>

                    <div className="lg:col-span-2 flex justify-end">
                      <button
                        type="button"
                        disabled={bulkPushCount === 0 || !selectedListId}
                        onClick={requestBulkPushClacket}
                        className="w-full lg:w-auto h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-40 text-accent-ink text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                        ارسال ({toPersianDigits(bulkPushCount)})
                      </button>
                    </div>
                  </div>

                  {/* Diff Filter Strip */}
                  <div className="flex flex-wrap items-center gap-2 border-b border-line pb-3">
                    {(
                      [
                        { id: 'all', label: `همه (${toPersianDigits(counts.total)})` },
                        { id: 'needs_action', label: `نیازمند اقدام (${toPersianDigits(counts.total - counts.in_sync)})` },
                        { id: 'conflict', label: `تعارض (${toPersianDigits(counts.conflict)})` },
                        { id: 'clacket_only', label: `فقط کلاکت (${toPersianDigits(counts.clacket_only)})` },
                        { id: 'google_only', label: `فقط Google (${toPersianDigits(counts.google_only)})` },
                        { id: 'in_sync', label: `همگام (${toPersianDigits(counts.in_sync)})` },
                      ] as const
                    ).map((tab) => {
                      const active = diffFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setDiffFilter(tab.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] border transition-colors cursor-pointer ${
                            active
                              ? 'bg-accent-soft border-accent-border text-accent-text font-semibold'
                              : 'bg-surface-inset border-line text-ink-secondary hover:text-ink'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                    {!canImportToClacket && (
                      <span className="text-[11px] text-ink-muted mr-auto">
                        سطح {effectiveRole}: وارد کردن تسک جدید به کلاکت مخصوص L1/L2 است.
                      </span>
                    )}
                  </div>

                  {/* Live Comparison List */}
                  {loadingTasks ? (
                    <div className="space-y-2">
                      {[1, 2, 3].map((i) => (
                        <div key={i} className="h-14 rounded-xl bg-surface-inset border border-line animate-pulse" />
                      ))}
                    </div>
                  ) : !selectedListId ? (
                    <div className="p-6 text-center rounded-xl bg-surface-inset border border-line text-xs text-ink-muted">
                      ابتدا یک لیست از Google Tasks انتخاب کنید یا لیست جدیدی بسازید.
                    </div>
                  ) : filteredEntries.length === 0 ? (
                    <div className="p-6 text-center rounded-xl bg-surface-inset border border-line text-xs text-ink-muted">
                      هیچ تسکی در این نما یا لیست وجود ندارد.
                    </div>
                  ) : (
                    <div className="divide-y divide-line border border-line rounded-xl overflow-hidden max-h-[360px] overflow-y-auto">
                      {filteredEntries.map((entry) => {
                        const title = entry.clacketTask?.title ?? entry.googleTask?.title ?? 'بدون عنوان';
                        const meta = KIND_META[entry.kind];
                        const dueIso =
                          entry.clacketTask?.dueDateIso ||
                          rfc3339DueToIsoDate(entry.googleTask?.due);
                        return (
                          <div
                            key={entry.key}
                            className="p-3.5 bg-canvas/40 hover:bg-surface-hover flex flex-col md:flex-row md:items-center justify-between gap-3 transition-colors"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                {entry.kind === 'in_sync' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                                ) : entry.kind === 'conflict' ? (
                                  <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                                ) : (
                                  <Circle className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                                )}
                                <span className="text-xs font-semibold text-ink truncate">
                                  {title}
                                </span>
                                <span className={`text-[11px] font-medium ${meta.cls}`}>
                                  {meta.label}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-muted">
                                {dueIso && <span>سررسید: {formatJalaliDate(dueIso)}</span>}
                                {entry.changedFields.length > 0 && (
                                  <span className="text-amber-700 dark:text-amber-400">
                                    تفاوت در: {entry.changedFields.join('، ')}
                                  </span>
                                )}
                                {entry.googleTask && (
                                  <span>
                                    وضعیت گوگل: {entry.googleTask.status === 'completed' ? 'انجام‌شده' : 'فعال'}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {entry.kind === 'clacket_only' && entry.clacketTask && (
                                <button
                                  type="button"
                                  onClick={() => requestPushNewTask(entry.clacketTask!)}
                                  className="h-7 px-2.5 rounded-lg bg-accent-soft border border-accent-border text-accent-text text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <ArrowUpRight className="w-3 h-3" />
                                  ارسال به گوگل
                                </button>
                              )}

                              {entry.kind === 'push_update' && (
                                <button
                                  type="button"
                                  onClick={() => requestPushUpdate(entry)}
                                  className="h-7 px-2.5 rounded-lg bg-accent-soft border border-accent-border text-accent-text text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <ArrowUpRight className="w-3 h-3" />
                                  بروزرسانی گوگل
                                </button>
                              )}

                              {entry.kind === 'pull_update' && entry.canPullUpdate && (
                                <button
                                  type="button"
                                  onClick={() => requestPullUpdate(entry)}
                                  className="h-7 px-2.5 rounded-lg bg-surface-elevated border border-line hover:border-accent-border text-ink text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <ArrowDownLeft className="w-3 h-3 text-accent-text" />
                                  اعمال در کلاکت
                                </button>
                              )}

                              {entry.kind === 'conflict' && (
                                <button
                                  type="button"
                                  onClick={() => requestResolveConflict(entry)}
                                  className="h-7 px-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <AlertTriangle className="w-3 h-3" />
                                  حل تعارض
                                </button>
                              )}

                              {entry.kind === 'google_only' && entry.googleTask && canImportToClacket && (
                                <button
                                  type="button"
                                  onClick={() => requestPullCreate(entry.googleTask!)}
                                  className="h-7 px-2.5 rounded-lg bg-surface-elevated border border-line hover:border-accent-border text-ink text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <ArrowDownLeft className="w-3 h-3 text-accent-text" />
                                  وارد کردن به کلاکت
                                </button>
                              )}

                              {entry.googleTask && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => requestToggleGoogleStatus(entry.googleTask!)}
                                    className="h-7 px-2.5 rounded-lg bg-surface-inset border border-line hover:border-line-strong text-ink-secondary hover:text-ink text-[11px] cursor-pointer"
                                  >
                                    {entry.googleTask.status === 'completed' ? 'بازگردانی' : 'تکمیل'}
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`حذف ${title} از Google Tasks`}
                                    onClick={() =>
                                      requestDeleteGoogleTask(entry.googleTask!, entry.clacketTask?.taskId)
                                    }
                                    className="h-7 w-7 rounded-lg bg-surface-inset border border-line hover:border-rose-500/40 text-ink-muted hover:text-rose-500 inline-flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Mandatory Confirmation Modal for All Mutations/Deletions */}
      <AnimatePresence>
        {pendingConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="gtasks-confirm-title"
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32 }}
              className="w-full max-w-md rounded-2xl bg-surface border border-line shadow-2xl overflow-hidden"
            >
              <div className="p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <h3 id="gtasks-confirm-title" className="font-display text-sm font-bold text-ink">
                      {pendingConfirm.title}
                    </h3>
                    <p className="text-xs text-ink-secondary leading-relaxed">
                      {pendingConfirm.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={executing}
                    onClick={() => setPendingConfirm(null)}
                    aria-label="انصراف"
                    className="h-7 w-7 rounded-lg bg-surface-inset border border-line text-ink-muted hover:text-ink inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {pendingConfirm.affectedItems.length > 0 && (
                  <div className="rounded-xl bg-surface-inset border border-line p-3 max-h-40 overflow-y-auto space-y-1">
                    <div className="text-[11px] font-medium text-ink-muted">
                      موارد تحت تأثیر ({toPersianDigits(pendingConfirm.affectedItems.length)} مورد):
                    </div>
                    <ul className="list-disc pr-4 text-xs text-ink space-y-0.5">
                      {pendingConfirm.affectedItems.map((item, idx) => (
                        <li key={idx} className="break-words">
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {pendingConfirm.allowConflictChoice && (
                  <div className="space-y-2 pt-1">
                    <div className="text-[11px] font-medium text-ink-secondary">
                      نسخه ملاک نهایی را انتخاب کنید:
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setConflictChoice('clacket')}
                        className={`h-9 rounded-xl border text-xs font-medium cursor-pointer transition-colors ${
                          conflictChoice === 'clacket'
                            ? 'bg-accent-soft border-accent-border text-accent-text'
                            : 'bg-surface-inset border-line text-ink-secondary'
                        }`}
                      >
                        نگه داشتن نسخه کلاکت
                      </button>
                      <button
                        type="button"
                        onClick={() => setConflictChoice('google')}
                        className={`h-9 rounded-xl border text-xs font-medium cursor-pointer transition-colors ${
                          conflictChoice === 'google'
                            ? 'bg-accent-soft border-accent-border text-accent-text'
                            : 'bg-surface-inset border-line text-ink-secondary'
                        }`}
                      >
                        اعمال نسخه Google Tasks
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 bg-surface-elevated border-t border-line flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={executing}
                  onClick={() => setPendingConfirm(null)}
                  className="h-9 px-4 rounded-xl bg-surface-inset border border-line hover:border-line-strong text-xs font-medium text-ink cursor-pointer disabled:opacity-50"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  disabled={executing}
                  onClick={() => void runConfirmedAction()}
                  className={`h-9 px-4 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-60 transition-colors ${
                    pendingConfirm.tone === 'danger'
                      ? 'bg-rose-600 hover:bg-rose-500 text-white'
                      : 'bg-accent hover:bg-accent-hover text-accent-ink'
                  }`}
                >
                  {executing ? 'در حال اجرا...' : pendingConfirm.confirmLabel}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
