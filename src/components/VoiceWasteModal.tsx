import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Mic,
  Send,
  Square,
  Trash2,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import {
  DEPARTMENT_LABELS,
  DepartmentId,
  RoleLevel,
  VoiceWasteStatus,
  VoiceWasteTask,
  VoiceWasteUrgency,
} from '../types/clacket';
import { getAuthHeaders } from '../firebase';
import { enqueueOfflineVoiceTask } from '../utils/offlineQueue';
import { toPersianDigits } from '../utils/jalali';

interface VoiceWasteModalProps {
  open: boolean;
  onClose: () => void;
  effectiveRole: RoleLevel;
  userUid: string;
  userName: string;
  projectId: string;
  tasks: VoiceWasteTask[];
  onCreateVoiceWaste: (
    payload: Omit<VoiceWasteTask, 'wasteId' | 'ownerId' | 'projectId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onUpdateStatus: (wasteId: string, status: VoiceWasteStatus) => Promise<void>;
  onDeleteTask: (wasteId: string) => Promise<void>;
  onOfflineQueued?: () => void;
  onNotify: (msg: string) => void;
}

const URGENCY_LABELS: Record<VoiceWasteUrgency, { label: string; cls: string }> = {
  immediate: {
    label: 'فوری · سرصحنه',
    cls: 'text-red-600 dark:text-red-300 border-red-500/40 bg-red-500/10',
  },
  today: {
    label: 'امروز',
    cls: 'text-amber-700 dark:text-amber-300 border-amber-500/40 bg-amber-500/10',
  },
  next_day: {
    label: 'روز آفیش بعدی',
    cls: 'text-sky-600 dark:text-sky-300 border-sky-500/40 bg-sky-500/10',
  },
};

export const VoiceWasteModal: React.FC<VoiceWasteModalProps> = ({
  open,
  onClose,
  effectiveRole,
  userUid,
  userName,
  projectId,
  tasks,
  onCreateVoiceWaste,
  onUpdateStatus,
  onDeleteTask,
  onOfflineQueued,
  onNotify,
}) => {
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [selectedDept, setSelectedDept] = useState<DepartmentId | 'all'>('all');
  const [manualDept, setManualDept] = useState<DepartmentId>('production');
  const [manualUrgency, setManualUrgency] = useState<VoiceWasteUrgency>('today');
  const [manualScene, setManualScene] = useState('12A');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  const filteredTasks = useMemo(() => {
    if (selectedDept === 'all') return tasks;
    return tasks.filter((t) => t.department === selectedDept);
  }, [tasks, selectedDept]);

  const openCount = useMemo(
    () => tasks.filter((t) => t.status === 'open').length,
    [tasks]
  );

  if (!open) return null;

  const persistStructuredTask = async (payload: {
    title: string;
    transcript: string;
    department: DepartmentId;
    urgency: VoiceWasteUrgency;
    sceneNumber: string;
    source: 'voice' | 'text' | 'quick_text';
  }) => {
    if (!navigator.onLine) {
      await enqueueOfflineVoiceTask({
        id: `off_${Date.now()}`,
        projectId,
        title: payload.title,
        transcript: payload.transcript,
        department: payload.department,
        urgency: payload.urgency,
        sceneNumber: payload.sceneNumber,
        source: payload.source,
        createdByName: userName,
        createdByUid: userUid,
        createdAtIso: new Date().toISOString(),
      });
      onOfflineQueued?.();
      onNotify('آفلاین هستید؛ دستور ویست در صف محلی ذخیره شد و پس از اتصال ارسال می‌شود.');
      return;
    }

    await onCreateVoiceWaste({
      title: payload.title,
      department: payload.department,
      sceneNumber: payload.sceneNumber,
      urgency: payload.urgency,
      source: payload.source,
      transcript: payload.transcript,
      status: 'open',
      createdByUid: userUid,
      createdByName: userName,
    });
    onNotify(`دستور سریع به دپارتمان «${DEPARTMENT_LABELS[payload.department]}» ارسال شد.`);
  };

  const handleAnalyzePayload = async (body: {
    textNote?: string;
    audioBase64?: string;
    mimeType?: string;
    source: 'voice' | 'text' | 'quick_text';
  }) => {
    setProcessing(true);
    setErrorMsg(null);
    try {
      if (!navigator.onLine) {
        const fallbackTitle = (body.textNote || 'یادداشت صوتی آفلاین سر صحنه').slice(0, 100);
        await persistStructuredTask({
          title: fallbackTitle,
          transcript: body.textNote || 'ضبط صوتی آفلاین در دسترس',
          department: manualDept,
          urgency: manualUrgency,
          sceneNumber: manualScene,
          source: body.source,
        });
        setTextInput('');
        return;
      }

      const headers = await getAuthHeaders();
      const res = await fetch('/api/ai/voice-to-task', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          textNote: body.textNote,
          audioBase64: body.audioBase64,
          mimeType: body.mimeType,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || 'خطا در تبدیل صوت/متن به وظیفه');
      }

      const data = json.data as {
        transcript: string;
        title: string;
        department: DepartmentId;
        urgency: VoiceWasteUrgency;
        sceneNumber: string;
      };

      await persistStructuredTask({
        title: data.title || body.textNote?.slice(0, 90) || 'وظیفه ویست صحنه',
        transcript: data.transcript || body.textNote || 'ضبط صوتی صحنه',
        department: data.department || manualDept,
        urgency: data.urgency || manualUrgency,
        sceneNumber: data.sceneNumber || manualScene,
        source: body.source,
      });
      setTextInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در ارسال ویست');
    } finally {
      setProcessing(false);
    }
  };

  const handleToggleRecord = async () => {
    setErrorMsg(null);
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('مرورگر از ضبط میکروفون پشتیبانی نمی‌کند؛ از کادر متنی سریع زیر استفاده کنید.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const reader = new FileReader();
        reader.onloadend = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          const base64 = result.includes(',') ? result.split(',')[1] : result;
          void handleAnalyzePayload({
            audioBase64: base64,
            mimeType,
            source: 'voice',
          });
        };
        reader.readAsDataURL(blob);
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setErrorMsg('دسترسی به میکروفون مجاز نبود. می‌توانید متن دستور را مستقیماً بنویسید.');
    }
  };

  const handleSubmitText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    await handleAnalyzePayload({
      textNote: textInput.trim(),
      source: 'text',
    });
  };

  const handleDirectQuickSave = async () => {
    if (!textInput.trim()) return;
    setProcessing(true);
    try {
      await persistStructuredTask({
        title: textInput.trim().slice(0, 120),
        transcript: textInput.trim(),
        department: manualDept,
        urgency: manualUrgency,
        sceneNumber: manualScene,
        source: 'quick_text',
      });
      setTextInput('');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
      dir="rtl"
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col studio-surface border border-line rounded-2xl shadow-[var(--cl-shadow-overlay)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-line bg-surface-inset flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-accent-soft border border-accent-border text-accent-text flex items-center justify-center">
              <Volume2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-ink font-display">
                ثبت صوتی سریع صحنه (Voice Waste Dispatch)
              </h2>
              <p className="text-xs text-ink-muted">
                ضبط دستور صوتی یا متنی با مسیریابی هوشمند AI به دپارتمان‌ها · {toPersianDigits(openCount)} مورد باز
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="p-2 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-hover cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Input / Voice Capture Console */}
        <div className="p-5 border-b border-line space-y-4 shrink-0">
          {!navigator.onLine && (
            <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>حالت آفلاین فعال است: دستورات در صف محلی دستگاه ذخیره و هنگام اتصال ارسال می‌شوند.</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <button
              type="button"
              onClick={handleToggleRecord}
              disabled={processing}
              className={`h-12 px-5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer shrink-0 ${
                recording
                  ? 'bg-red-500 text-white hover:bg-red-600'
                  : 'bg-accent hover:bg-accent-hover text-accent-ink'
              } disabled:opacity-60`}
            >
              {recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{recording ? 'توقف و تحلیل صوت' : 'ضبط دستور صوتی'}</span>
            </button>

            <form onSubmit={handleSubmitText} className="flex-1 flex items-center gap-2">
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="مثال: سر صحنه ۱۲A شال آجری سارا خیس شده، واحد لباس یک نسخه خشک آماده کنه..."
                className="flex-1 h-12 px-3.5 rounded-xl studio-input text-xs"
              />
              <button
                type="submit"
                disabled={processing || !textInput.trim()}
                title="تحلیل با AI و ارجاع خودکار"
                className="h-12 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{processing ? 'در حال پردازش...' : 'ارسال با AI'}</span>
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
            <select
              value={manualDept}
              onChange={(e) => setManualDept(e.target.value as DepartmentId)}
              aria-label="دپارتمان دستی"
              className="h-9 px-2.5 rounded-lg studio-input"
            >
              {(Object.keys(DEPARTMENT_LABELS) as DepartmentId[]).map((d) => (
                <option key={d} value={d}>
                  {DEPARTMENT_LABELS[d]}
                </option>
              ))}
            </select>
            <select
              value={manualUrgency}
              onChange={(e) => setManualUrgency(e.target.value as VoiceWasteUrgency)}
              aria-label="فوریت"
              className="h-9 px-2.5 rounded-lg studio-input"
            >
              <option value="immediate">فوری · سرصحنه</option>
              <option value="today">امروز</option>
              <option value="next_day">روز آفیش بعدی</option>
            </select>
            <input
              type="text"
              value={manualScene}
              onChange={(e) => setManualScene(e.target.value)}
              placeholder="شماره سکانس (مثلاً 12A)"
              className="h-9 px-2.5 rounded-lg studio-input"
            />
            <button
              type="button"
              disabled={processing || !textInput.trim()}
              onClick={handleDirectQuickSave}
              className="h-9 px-3 rounded-lg bg-surface-elevated hover:bg-surface-hover border border-line text-ink-secondary text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              ثبت مستقیم بدون AI
            </button>
          </div>

          {errorMsg && (
            <div className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-red-500 dark:text-red-300 text-xs">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Filter Chips */}
        <div className="px-5 py-2.5 border-b border-line bg-surface-inset flex items-center gap-1.5 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setSelectedDept('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
              selectedDept === 'all'
                ? 'bg-accent text-accent-ink font-semibold'
                : 'text-ink-secondary hover:bg-surface-hover'
            }`}
          >
            همه ({toPersianDigits(tasks.length)})
          </button>
          {(Object.keys(DEPARTMENT_LABELS) as DepartmentId[]).map((dept) => {
            const count = tasks.filter((t) => t.department === dept).length;
            return (
              <button
                key={dept}
                type="button"
                onClick={() => setSelectedDept(dept)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                  selectedDept === dept
                    ? 'bg-accent text-accent-ink font-semibold'
                    : 'text-ink-secondary hover:bg-surface-hover'
                }`}
              >
                {DEPARTMENT_LABELS[dept]} ({toPersianDigits(count)})
              </button>
            );
          })}
        </div>

        {/* Live Dispatch Queue */}
        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {filteredTasks.length === 0 ? (
            <div className="py-12 text-center text-xs text-ink-muted">
              هنوز دستور صوتی یا سریعی برای این فیلتر ثبت نشده است.
            </div>
          ) : (
            filteredTasks.map((item) => {
              const urg = URGENCY_LABELS[item.urgency];
              const canDelete = effectiveRole === 'L1' || effectiveRole === 'L2';
              return (
                <div
                  key={item.wasteId}
                  className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    item.status === 'done'
                      ? 'bg-surface-inset border-line opacity-70'
                      : 'bg-surface-elevated border-line-strong'
                  }`}
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-accent-soft border border-accent-border text-accent-text">
                        {DEPARTMENT_LABELS[item.department]}
                      </span>
                      <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${urg.cls}`}>
                        {urg.label}
                      </span>
                      {item.sceneNumber && (
                        <span className="text-[11px] text-ink-muted tabular-nums-mono">
                          سکانس {toPersianDigits(item.sceneNumber)}
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-sm font-bold text-ink ${
                        item.status === 'done' ? 'line-through' : ''
                      }`}
                    >
                      {item.title}
                    </div>
                    <p className="text-xs text-ink-secondary leading-relaxed">{item.transcript}</p>
                    <div className="text-[11px] text-ink-muted">
                      ثبت توسط {item.createdByName}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateStatus(item.wasteId, item.status === 'done' ? 'open' : 'done')
                      }
                      className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer border ${
                        item.status === 'done'
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-300'
                          : 'bg-surface hover:bg-surface-hover border-line text-ink-secondary'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{item.status === 'done' ? 'انجام شد' : 'بستن'}</span>
                    </button>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => onDeleteTask(item.wasteId)}
                        aria-label="حذف دستور"
                        className="h-9 w-9 rounded-lg bg-surface hover:bg-red-500/10 border border-line text-ink-muted hover:text-red-500 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
