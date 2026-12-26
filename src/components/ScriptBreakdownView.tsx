import React, { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  Edit3,
  Eye,
  FileText,
  FileUp,
  Layers,
  Plus,
  Printer,
  Save,
  Sparkles,
  Tag,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  AiScriptImportScene,
  BREAKDOWN_CATEGORY_META,
  BreakdownCategory,
  BreakdownElement,
  DEPARTMENT_LABELS,
  RoleLevel,
  ScheduleScene,
  ScriptBreakdown,
} from '../types/clacket';
import {
  groupBreakdownElementsByDepartment,
  sanitizeBreakdownElements,
} from '../domain/productionEngines';
import { formatJalaliShort, toPersianDigits } from '../utils/jalali';

interface ScriptBreakdownViewProps {
  roleLevel: RoleLevel;
  userName: string;
  scenes: ScheduleScene[];
  breakdowns: ScriptBreakdown[];
  onSaveBreakdown: (payload: {
    breakdownId?: string;
    sceneId: string;
    sceneNumber: string;
    sceneTitle: string;
    scriptText: string;
    elements: BreakdownElement[];
    version: string;
    updatedByName: string;
  }) => Promise<void>;
  onRunAiBreakdown: (
    sceneTitle: string,
    scriptText: string
  ) => Promise<{ elements: BreakdownElement[]; notes?: string }>;
  onAiImportFullScript?: (
    fullScriptText: string,
    episodeNumber?: number
  ) => Promise<AiScriptImportScene[]>;
  onConfirmBatchImport?: (importedScenes: AiScriptImportScene[]) => Promise<void>;
  onDispatchElementAlert: (sceneNumber: string, summaryText: string) => Promise<void>;
  onPrintBreakdown?: () => void;
}

const ALL_CATEGORIES = Object.keys(BREAKDOWN_CATEGORY_META) as BreakdownCategory[];

export function ScriptBreakdownView({
  roleLevel,
  userName,
  scenes,
  breakdowns,
  onSaveBreakdown,
  onRunAiBreakdown,
  onAiImportFullScript,
  onConfirmBatchImport,
  onDispatchElementAlert,
  onPrintBreakdown,
}: ScriptBreakdownViewProps) {
  const canEdit = roleLevel === 'L1' || roleLevel === 'L2';
  const [selectedSceneId, setSelectedSceneId] = useState<string>(scenes[0]?.sceneId ?? '');
  const [editScriptMode, setEditScriptMode] = useState(false);

  const [sceneTitle, setSceneTitle] = useState('');
  const [scriptText, setScriptText] = useState('');
  const [version, setVersion] = useState('نسخه ۱.۰');
  const [elements, setElements] = useState<BreakdownElement[]>([]);
  const [aiTagged, setAiTagged] = useState(false);

  const [newElemName, setNewElemName] = useState('');
  const [newElemCategory, setNewElemCategory] = useState<BreakdownCategory>('cast');
  const [newElemQty, setNewElemQty] = useState(1);
  const [newElemNote, setNewElemNote] = useState('');
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<BreakdownCategory | 'all'>('all');

  const [saving, setSaving] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Full Script AI Importer Modal State
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [fullScriptDraft, setFullScriptDraft] = useState('');
  const [importEpisode, setImportEpisode] = useState<number>(1);
  const [importRunning, setImportRunning] = useState(false);
  const [importCommitting, setImportCommitting] = useState(false);
  const [importedPreview, setImportedPreview] = useState<AiScriptImportScene[]>([]);
  const [importError, setImportError] = useState<string | null>(null);

  const breakdownByScene = useMemo(() => {
    const map = new Map<string, ScriptBreakdown>();
    breakdowns.forEach((b) => map.set(b.sceneId, b));
    return map;
  }, [breakdowns]);

  useEffect(() => {
    if (!selectedSceneId && scenes.length > 0) {
      setSelectedSceneId(scenes[0].sceneId);
    }
  }, [scenes, selectedSceneId]);

  const activeScene = useMemo(
    () => scenes.find((s) => s.sceneId === selectedSceneId) ?? scenes[0] ?? null,
    [scenes, selectedSceneId]
  );

  const activeBreakdown = activeScene ? breakdownByScene.get(activeScene.sceneId) ?? null : null;

  useEffect(() => {
    if (!activeScene) return;
    if (activeBreakdown) {
      setSceneTitle(activeBreakdown.sceneTitle);
      setScriptText(activeBreakdown.scriptText);
      setVersion(activeBreakdown.version || 'نسخه ۱.۰');
      setElements(activeBreakdown.elements ?? []);
      setAiTagged(false);
    } else {
      const intExtFa =
        activeScene.intExt === 'INT' ? 'داخلی' : activeScene.intExt === 'EXT' ? 'خارجی' : 'داخلی/خارجی';
      const dayNightFa =
        activeScene.dayNight === 'DAY'
          ? 'روز'
          : activeScene.dayNight === 'NIGHT'
          ? 'شب'
          : activeScene.dayNight === 'DAWN'
          ? 'سپیده‌دم'
          : 'غروب';
      setSceneTitle(`${intExtFa}. ${activeScene.location} — ${dayNightFa} (${activeScene.title})`);
      setScriptText('');
      setVersion('نسخه ۱.۰');
      setElements([]);
      setAiTagged(false);
    }
    setStatusMessage(null);
    setErrorMessage(null);
  }, [activeScene?.sceneId, activeBreakdown?.breakdownId, activeBreakdown?.updatedAt]);

  const deptRollup = useMemo(() => {
    const draftBreakdown: ScriptBreakdown = {
      breakdownId: activeBreakdown?.breakdownId ?? 'draft',
      ownerId: activeBreakdown?.ownerId ?? '',
      projectId: activeBreakdown?.projectId ?? '',
      visibility: 'l1_l3',
      sceneId: activeScene?.sceneId ?? '',
      sceneNumber: activeScene?.sceneNumber ?? '',
      sceneTitle,
      scriptText,
      elements,
      version,
      updatedByName: userName,
    };
    return groupBreakdownElementsByDepartment([draftBreakdown]);
  }, [activeBreakdown, activeScene, sceneTitle, scriptText, elements, version, userName]);

  const filteredElements = useMemo(() => {
    if (activeCategoryFilter === 'all') return elements;
    return elements.filter((e) => e.category === activeCategoryFilter);
  }, [elements, activeCategoryFilter]);

  const handleAddElement = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !newElemName.trim()) return;
    const candidate: BreakdownElement = {
      id: `el_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: newElemName.trim(),
      category: newElemCategory,
      quantity: Math.max(1, Math.min(500, newElemQty)),
      department: BREAKDOWN_CATEGORY_META[newElemCategory].department,
      notes: newElemNote.trim() || undefined,
    };
    const merged = sanitizeBreakdownElements([...elements, candidate]);
    setElements(merged);
    setNewElemName('');
    setNewElemQty(1);
    setNewElemNote('');
  };

  const handleRemoveElement = (id: string) => {
    if (!canEdit) return;
    setElements((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSave = async () => {
    if (!canEdit || !activeScene) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      await onSaveBreakdown({
        breakdownId: activeBreakdown?.breakdownId,
        sceneId: activeScene.sceneId,
        sceneNumber: activeScene.sceneNumber,
        sceneTitle: sceneTitle.trim() || activeScene.title,
        scriptText,
        elements: sanitizeBreakdownElements(elements),
        version: version.trim() || 'نسخه ۱.۰',
        updatedByName: userName,
      });
      setStatusMessage('تجزیه سکانس ذخیره شد و جدول DOOD به‌صورت خودکار به‌روزرسانی گردید.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'خطا در ذخیره تجزیه فیلم‌نامه');
    } finally {
      setSaving(false);
    }
  };

  const handleAiExtract = async () => {
    if (!canEdit || !activeScene) return;
    if (scriptText.trim().length < 15) {
      setErrorMessage('ابتدا متن فیلم‌نامه سکانس را وارد کنید (حداقل ۱۵ کاراکتر).');
      return;
    }
    setAiLoading(true);
    setErrorMessage(null);
    try {
      const result = await onRunAiBreakdown(sceneTitle || activeScene.title, scriptText);
      const merged = sanitizeBreakdownElements([...elements, ...result.elements]);
      setElements(merged);
      setAiTagged(true);
      setStatusMessage(
        `${toPersianDigits(result.elements.length)} عنصر تولیدی توسط هوش مصنوعی استخراج شد. پس از بررسی دکمه ذخیره را بزنید.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'خطا در تحلیل هوشمند سکانس');
    } finally {
      setAiLoading(false);
    }
  };

  const handleScriptFileUpload = async (file: File) => {
    const text = await file.text();
    setFullScriptDraft(text);
    setImportError(null);
  };

  const handleRunFullImport = async () => {
    if (!onAiImportFullScript || fullScriptDraft.trim().length < 40) {
      setImportError('لطفاً حداقل ۴۰ کاراکتر از متن فیلم‌نامه را وارد یا آپلود کنید.');
      return;
    }
    setImportRunning(true);
    setImportError(null);
    try {
      const result = await onAiImportFullScript(
        fullScriptDraft.trim(),
        importEpisode > 0 ? importEpisode : undefined
      );
      setImportedPreview(result);
      if (result.length === 0) {
        setImportError('سکانسی در متن شناسایی نشد. لطفاً فرمت سرتیتر سکانس‌ها (داخلی/خارجی) را بررسی کنید.');
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'خطا در تحلیل کل فیلم‌نامه با هوش مصنوعی');
    } finally {
      setImportRunning(false);
    }
  };

  const handleCommitBatchImport = async () => {
    if (!onConfirmBatchImport || importedPreview.length === 0) return;
    setImportCommitting(true);
    try {
      await onConfirmBatchImport(importedPreview);
      setImportModalOpen(false);
      setImportedPreview([]);
      setFullScriptDraft('');
      setStatusMessage(
        `${toPersianDigits(importedPreview.length)} سکانس به همراه تجزیه عناصر به‌صورت خودکار وارد Stripboard و جدول DOOD شد.`
      );
    } finally {
      setImportCommitting(false);
    }
  };

  const handleDispatchChecklist = async () => {
    if (!canEdit || !activeScene || elements.length === 0) return;
    const summary = ALL_CATEGORIES.map((cat) => {
      const items = elements.filter((e) => e.category === cat);
      if (items.length === 0) return null;
      return `${BREAKDOWN_CATEGORY_META[cat].label}: ${items.map((i) => i.name).join('، ')}`;
    })
      .filter(Boolean)
      .join(' | ');

    await onDispatchElementAlert(activeScene.sceneNumber, summary.slice(0, 450));
    setStatusMessage('چک‌لیست عناصر صحنه به‌عنوان اعلان زنده برای دپارتمان‌ها ارسال شد.');
  };

  const highlightedParagraphs = useMemo(() => {
    if (!scriptText.trim()) return [];
    const terms = elements
      .map((el) => ({
        short: el.name.split('(')[0].trim(),
        category: el.category,
      }))
      .filter((t) => t.short.length >= 2)
      .sort((a, b) => b.short.length - a.short.length);

    return scriptText.split('\n').map((line, lineIdx) => {
      if (!line.trim() || terms.length === 0) {
        return { lineIdx, parts: [{ text: line, category: null as BreakdownCategory | null }] };
      }

      const escaped = terms.map((t) => t.short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
      const splits = line.split(regex);
      const parts = splits.map((chunk) => {
        const matched = terms.find((t) => t.short.toLowerCase() === chunk.toLowerCase());
        return { text: chunk, category: matched ? matched.category : null };
      });
      return { lineIdx, parts };
    });
  }, [scriptText, elements]);

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line studio-surface p-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-lg bg-accent-soft px-2.5 py-1 text-[11px] font-bold text-accent-text">
              <FileText className="h-3.5 w-3.5" />
              تجزیه فیلم‌نامه · Script Breakdown
            </span>
            {aiTagged && (
              <span className="rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                غنی‌شده با هوش مصنوعی
              </span>
            )}
          </div>
          <h2 className="mt-2 text-lg font-black text-ink">
            برچسب‌گذاری ۹ دسته عناصر سینمایی و ورود خودکار کل فیلم‌نامه به Stripboard
          </h2>
          <p className="mt-1 text-xs text-ink-secondary">
            هر بازیگر، خودرو، آکسسوار یا افکتی که اینجا تگ شود بلافاصله در جدول روز-بازیگر (DOOD) محاسبه می‌شود.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onPrintBreakdown && breakdowns.length > 0 && (
            <button
              type="button"
              onClick={onPrintBreakdown}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface-elevated px-3.5 py-2 text-xs font-semibold text-ink hover:border-accent-border transition cursor-pointer"
            >
              <Printer className="h-4 w-4 text-accent-text" />
              <span>چاپ تجزیه</span>
            </button>
          )}
          {canEdit && onAiImportFullScript && onConfirmBatchImport && (
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-accent-border bg-accent-soft px-3.5 py-2 text-xs font-bold text-accent-text hover:bg-accent hover:text-accent-ink transition cursor-pointer"
            >
              <Wand2 className="h-4 w-4" />
              <span>ورود کل فیلم‌نامه با AI</span>
            </button>
          )}
          {canEdit && (
            <>
              <button
                type="button"
                onClick={handleAiExtract}
                disabled={aiLoading || !activeScene}
                className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-500/15 px-3.5 py-2 text-xs font-bold text-violet-300 transition hover:bg-violet-500/25 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className={`h-4 w-4 ${aiLoading ? 'animate-spin' : ''}`} />
                <span>{aiLoading ? 'در حال استخراج...' : 'تحلیل AI این سکانس'}</span>
              </button>
              <button
                type="button"
                onClick={handleDispatchChecklist}
                disabled={!activeScene || elements.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface-elevated px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-accent-border disabled:opacity-50 cursor-pointer"
              >
                <BellRing className="h-4 w-4 text-accent-text" />
                <span>اعلان چک‌لیست</span>
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !activeScene}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-black text-accent-ink transition hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-4 w-4" />
                <span>{saving ? 'در حال ذخیره...' : 'ذخیره سکانس'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {statusMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-400">
          {errorMessage}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Scene Selector Rail */}
        <div className="space-y-2 rounded-2xl border border-line studio-surface p-3.5 xl:col-span-3">
          <div className="flex items-center justify-between border-b border-line px-1 pb-2">
            <span className="text-xs font-bold text-ink">فهرست سکانس‌ها</span>
            <span className="tabular-nums-mono text-[11px] text-ink-muted">
              {toPersianDigits(scenes.length)} سکانس
            </span>
          </div>
          <div className="max-h-[600px] space-y-1.5 overflow-y-auto pl-0.5">
            {scenes.map((sc) => {
              const bd = breakdownByScene.get(sc.sceneId);
              const count = bd?.elements?.length ?? 0;
              const isSelected = activeScene?.sceneId === sc.sceneId;
              return (
                <button
                  key={sc.sceneId}
                  type="button"
                  onClick={() => setSelectedSceneId(sc.sceneId)}
                  className={`w-full rounded-xl border p-3 text-right transition cursor-pointer ${
                    isSelected
                      ? 'border-accent-border bg-accent-soft'
                      : 'border-line bg-surface-elevated/40 hover:border-line-strong'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="tabular-nums-mono text-[11px] font-bold text-accent-text">
                      سکانس {toPersianDigits(sc.sceneNumber)}
                    </span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                        count > 0
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-surface-elevated text-ink-muted'
                      }`}
                    >
                      {toPersianDigits(count)} عنصر
                    </span>
                  </div>
                  <div className="mt-1.5 line-clamp-1 text-xs font-bold text-ink">
                    {sc.title}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-ink-muted">
                    <span>روز {toPersianDigits(sc.shootDay)}</span>
                    <span>{formatJalaliShort(sc.shootDateIso)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Script Reader / Editor Pane */}
        <div className="space-y-4 rounded-2xl border border-line studio-surface p-5 xl:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
            <div>
              <div className="text-xs font-bold text-ink">متن فیلم‌نامه و هایلایت زنده عناصر</div>
              <div className="text-[11px] text-ink-muted">
                واژه‌های منطبق با تگ‌های ۹ گانه با رنگ استاندارد سینمایی برجسته می‌شوند
              </div>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => setEditScriptMode((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface-elevated px-3 py-1.5 text-[11px] font-bold text-ink hover:border-accent-border cursor-pointer"
              >
                {editScriptMode ? (
                  <>
                    <Eye className="h-3.5 w-3.5 text-accent-text" />
                    <span>نمایش هایلایت</span>
                  </>
                ) : (
                  <>
                    <Edit3 className="h-3.5 w-3.5 text-accent-text" />
                    <span>ویرایش متن</span>
                  </>
                )}
              </button>
            )}
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-ink-muted">
                  سرتیتر سکانس (Slugline)
                </label>
                <input
                  readOnly={!canEdit}
                  value={sceneTitle}
                  onChange={(e) => setSceneTitle(e.target.value)}
                  className="w-full rounded-xl studio-input px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-ink-muted">
                  نسخه فیلم‌نامه
                </label>
                <input
                  readOnly={!canEdit}
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  className="w-full rounded-xl studio-input px-3 py-2 text-xs"
                />
              </div>
            </div>

            {editScriptMode && canEdit ? (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-ink-muted">
                  متن فیلم‌نامه سکانس
                </label>
                <textarea
                  rows={14}
                  value={scriptText}
                  onChange={(e) => setScriptText(e.target.value)}
                  placeholder="متن فیلم‌نامه فارسی این سکانس را وارد کنید..."
                  className="w-full rounded-xl studio-input p-3.5 text-sm leading-7"
                />
              </div>
            ) : (
              <div className="min-h-[320px] rounded-xl border border-line studio-inset p-4 text-sm leading-8 text-ink">
                {highlightedParagraphs.length === 0 ? (
                  <div className="flex h-56 flex-col items-center justify-center text-center text-xs text-ink-muted">
                    <FileText className="mb-2 h-7 w-7 opacity-40" />
                    <p>متنی برای این سکانس ثبت نشده است.</p>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => setEditScriptMode(true)}
                        className="mt-2 rounded-lg bg-accent-soft px-3 py-1.5 font-bold text-accent-text cursor-pointer"
                      >
                        افزودن متن فیلم‌نامه
                      </button>
                    )}
                  </div>
                ) : (
                  highlightedParagraphs.map((line) => (
                    <p key={line.lineIdx} className="mb-3 last:mb-0">
                      {line.parts.map((part, idx) =>
                        part.category ? (
                          <span
                            key={idx}
                            style={{
                              backgroundColor: `${BREAKDOWN_CATEGORY_META[part.category].dotColor}26`,
                              borderColor: `${BREAKDOWN_CATEGORY_META[part.category].dotColor}66`,
                              color: BREAKDOWN_CATEGORY_META[part.category].dotColor,
                            }}
                            className="mx-0.5 inline-block rounded-md border px-1.5 py-0.5 font-bold"
                            title={BREAKDOWN_CATEGORY_META[part.category].label}
                          >
                            {part.text}
                          </span>
                        ) : (
                          <React.Fragment key={idx}>{part.text}</React.Fragment>
                        )
                      )}
                    </p>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Element Tagging & Department Rollup Pane */}
        <div className="space-y-4 rounded-2xl border border-line studio-surface p-5 xl:col-span-4">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <div className="flex items-center gap-2">
              <Tag className="h-4 w-4 text-accent-text" />
              <span className="text-xs font-bold text-ink">
                برگه عناصر سکانس ({toPersianDigits(elements.length)})
              </span>
            </div>
            {activeBreakdown?.updatedByName && (
              <span className="text-[10px] text-ink-muted">
                آخرین ویرایش: {activeBreakdown.updatedByName}
              </span>
            )}
          </div>

          {canEdit && (
            <form
              onSubmit={handleAddElement}
              className="space-y-2.5 rounded-xl border border-line bg-surface-elevated/40 p-3 text-xs"
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  value={newElemName}
                  onChange={(e) => setNewElemName(e.target.value)}
                  placeholder="نام عنصر (مثلاً: آرش، تانکر باران...)"
                  className="rounded-lg studio-input px-2.5 py-1.5 sm:col-span-2"
                />
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={newElemQty}
                  onChange={(e) => setNewElemQty(Number(e.target.value) || 1)}
                  className="rounded-lg studio-input px-2.5 py-1.5 tabular-nums-mono"
                  title="تعداد"
                />
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  value={newElemCategory}
                  onChange={(e) => setNewElemCategory(e.target.value as BreakdownCategory)}
                  className="rounded-lg studio-input px-2.5 py-1.5"
                >
                  {ALL_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {BREAKDOWN_CATEGORY_META[cat].label}
                    </option>
                  ))}
                </select>
                <input
                  value={newElemNote}
                  onChange={(e) => setNewElemNote(e.target.value)}
                  placeholder="یادداشت تداوم / اجرایی"
                  className="rounded-lg studio-input px-2.5 py-1.5"
                />
              </div>
              <button
                type="submit"
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent-soft py-1.5 font-bold text-accent-text transition hover:bg-accent hover:text-accent-ink cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>افزودن برچسب عنصر</span>
              </button>
            </form>
          )}

          {/* Category Filter Chips */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setActiveCategoryFilter('all')}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
                activeCategoryFilter === 'all'
                  ? 'bg-accent text-accent-ink'
                  : 'border border-line bg-surface-elevated text-ink-muted hover:text-ink'
              }`}
            >
              همه ({toPersianDigits(elements.length)})
            </button>
            {ALL_CATEGORIES.map((cat) => {
              const count = elements.filter((e) => e.category === cat).length;
              if (count === 0) return null;
              const meta = BREAKDOWN_CATEGORY_META[cat];
              const active = activeCategoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveCategoryFilter(cat)}
                  style={
                    active
                      ? { backgroundColor: meta.dotColor, color: '#090b10' }
                      : { borderColor: `${meta.dotColor}55`, color: meta.dotColor }
                  }
                  className="rounded-lg border px-2 py-1 text-[10px] font-bold transition cursor-pointer"
                >
                  {meta.label} ({toPersianDigits(count)})
                </button>
              );
            })}
          </div>

          {/* Element List */}
          <div className="max-h-[290px] space-y-2 overflow-y-auto pl-0.5">
            {filteredElements.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line p-5 text-center text-xs text-ink-muted">
                عنصری در این دسته ثبت نشده است.
              </div>
            ) : (
              filteredElements.map((el) => {
                const meta = BREAKDOWN_CATEGORY_META[el.category];
                return (
                  <div
                    key={el.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-line bg-surface-elevated/40 p-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: meta.dotColor }}
                        />
                        <span className="text-xs font-bold text-ink">{el.name}</span>
                        {el.quantity > 1 && (
                          <span className="rounded bg-surface px-1.5 py-0.5 tabular-nums-mono text-[10px] text-ink-muted">
                            ×{toPersianDigits(el.quantity)}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-ink-muted">
                        <span style={{ color: meta.dotColor }}>{meta.label}</span>
                        {el.notes && <span>· {el.notes}</span>}
                      </div>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => handleRemoveElement(el.id)}
                        className="rounded-lg p-1 text-ink-muted hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                        title="حذف عنصر"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Department Rollup */}
          <div className="border-t border-line pt-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-ink-muted">
              <Layers className="h-3.5 w-3.5 text-accent-text" />
              <span>تفکیک مسئولیت دپارتمان‌ها</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              {(Object.keys(deptRollup) as Array<keyof typeof deptRollup>)
                .filter((d) => deptRollup[d].length > 0)
                .map((dept) => (
                  <div
                    key={dept}
                    className="flex items-center justify-between rounded-lg border border-line bg-surface-elevated/40 px-2.5 py-1.5"
                  >
                    <span className="truncate text-ink-secondary">{DEPARTMENT_LABELS[dept]}</span>
                    <span className="tabular-nums-mono font-bold text-ink">
                      {toPersianDigits(deptRollup[dept].length)}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      </div>

      {/* Full Script AI Importer Modal */}
      {importModalOpen && canEdit && onAiImportFullScript && onConfirmBatchImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-line studio-surface shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div className="flex items-center gap-2">
                <Wand2 className="w-4 h-4 text-accent-text" />
                <h3 className="text-sm font-black text-ink">
                  ورود خودکار کل فیلم‌نامه با هوش مصنوعی → Stripboard + Breakdown + DOOD
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1 text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-elevated/40 p-3">
                <label className="inline-flex items-center gap-2 rounded-xl bg-accent-soft border border-accent-border px-3 py-1.5 font-bold text-accent-text cursor-pointer hover:bg-accent hover:text-accent-ink transition">
                  <FileUp className="w-4 h-4" />
                  <span>انتخاب فایل فیلم‌نامه (.txt / .fountain)</span>
                  <input
                    type="file"
                    accept=".txt,.fountain,.md"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleScriptFileUpload(f);
                    }}
                  />
                </label>

                <div className="flex items-center gap-2">
                  <span className="text-ink-secondary">شماره قسمت (سریال):</span>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={importEpisode}
                    onChange={(e) => setImportEpisode(Number(e.target.value) || 0)}
                    className="w-20 h-8 px-2 rounded-lg studio-input tabular-nums-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-ink-secondary mb-1">
                  یا متن چند سکانس / کل فیلم‌نامه فارسی را اینجا بچسبانید:
                </label>
                <textarea
                  rows={7}
                  value={fullScriptDraft}
                  onChange={(e) => setFullScriptDraft(e.target.value)}
                  placeholder={'سکانس ۱ - داخلی. کافه نادری - شب\nآرش با پالتوی خیس وارد می‌شود و پاکت زرد را روی میز می‌گذارد...\n\nسکانس ۲ - خارجی. خیابان لاله‌زار - شب\nخودروی پیکان مشکی در باران توقف می‌کند...'}
                  className="w-full rounded-xl studio-input p-3 leading-6"
                />
              </div>

              {importError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-rose-400 font-semibold">
                  {importError}
                </div>
              )}

              <div className="flex items-center justify-between">
                <span className="text-ink-muted">
                  هوش مصنوعی سرتیتر سکانس‌ها، داخلی/خارجی، روز/شب، حجم صفحه و عناصر ۹گانه را استخراج می‌کند.
                </span>
                <button
                  type="button"
                  disabled={importRunning}
                  onClick={handleRunFullImport}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2 font-bold text-accent-ink cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className={`w-4 h-4 ${importRunning ? 'animate-spin' : ''}`} />
                  {importRunning ? 'در حال تجزیه کل فیلم‌نامه...' : 'تحلیل هوشمند سکانس‌ها'}
                </button>
              </div>

              {importedPreview.length > 0 && (
                <div className="space-y-2.5 border-t border-line pt-4">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-emerald-400">
                      {toPersianDigits(importedPreview.length)} سکانس با موفقیت استخراج شد (آماده انتقال):
                    </span>
                  </div>
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {importedPreview.map((sc, i) => (
                      <div
                        key={i}
                        className="rounded-xl border border-line bg-surface-elevated/40 p-3 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-bold text-ink">
                            سکانس {sc.sceneNumber} — {sc.title} ({sc.intExt}/{sc.dayNight})
                          </div>
                          <div className="text-[11px] text-ink-muted mt-0.5">
                            لوکیشن: {sc.location} {sc.episodeNumber ? `· قسمت ${toPersianDigits(sc.episodeNumber)}` : ''} · حجم: {toPersianDigits(sc.eighths)}/۸ صفحه · {toPersianDigits(sc.elements.length)} عنصر
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {sc.elements.slice(0, 4).map((el, j) => (
                            <span
                              key={j}
                              className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-ink-secondary border border-line"
                            >
                              {el.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5 text-xs">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-line text-ink-secondary cursor-pointer"
              >
                بستن
              </button>
              {importedPreview.length > 0 && (
                <button
                  type="button"
                  disabled={importCommitting}
                  onClick={handleCommitBatchImport}
                  className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black cursor-pointer disabled:opacity-60"
                >
                  {importCommitting
                    ? 'در حال انتقال به دیتابیس...'
                    : `تایید و افزودن ${toPersianDigits(importedPreview.length)} سکانس به Stripboard و DOOD`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
