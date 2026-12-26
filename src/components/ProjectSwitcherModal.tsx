import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  Clapperboard,
  Film,
  FolderKanban,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  ClacketProject,
  PRODUCTION_TYPE_LABELS,
  ProductionType,
  ProjectLifecycleStatus,
  RoleLevel,
} from '../types/clacket';
import { formatJalaliShort, toPersianDigits } from '../utils/jalali';

interface ProjectSwitcherProps {
  projects: ClacketProject[];
  activeProjectId: string;
  roleLevel: RoleLevel;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (
    payload: Omit<ClacketProject, 'projectId' | 'ownerId' | 'createdAt' | 'updatedAt'>,
    withStarterTemplate: boolean
  ) => Promise<void>;
  onUpdateProject?: (
    projectId: string,
    patch: Partial<Pick<ClacketProject, 'title' | 'productionType' | 'status' | 'directorName' | 'startDateIso' | 'summary'>>
  ) => Promise<void>;
  onDeleteProject?: (projectId: string) => Promise<void>;
}

const STATUS_LABELS: Record<ProjectLifecycleStatus, string> = {
  pre_production: 'پیش‌تولید',
  shooting: 'در حال فیلم‌برداری',
  post_production: 'پس‌تولید',
  wrapped: 'پایان پروژه',
};

export function ProjectSwitcher({
  projects,
  activeProjectId,
  roleLevel,
  onSelectProject,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
}: ProjectSwitcherProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editingProject, setEditingProject] = useState<ClacketProject | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [productionType, setProductionType] = useState<ProductionType>('feature');
  const [status, setStatus] = useState<ProjectLifecycleStatus>('pre_production');
  const [directorName, setDirectorName] = useState('');
  const [startDateIso, setStartDateIso] = useState(new Date().toISOString().slice(0, 10));
  const [summary, setSummary] = useState('');
  const [withStarterTemplate, setWithStarterTemplate] = useState(true);

  const [editTitle, setEditTitle] = useState('');
  const [editType, setEditType] = useState<ProductionType>('feature');
  const [editStatus, setEditStatus] = useState<ProjectLifecycleStatus>('shooting');
  const [editDirector, setEditDirector] = useState('');
  const [editStartDate, setEditStartDate] = useState('');
  const [editSummary, setEditSummary] = useState('');

  const activeProject =
    projects.find((p) => p.projectId === activeProjectId) ?? projects[0] ?? null;

  const canCreate = roleLevel === 'L1';

  const openEditModal = (proj: ClacketProject) => {
    setEditingProject(proj);
    setEditTitle(proj.title);
    setEditType(proj.productionType);
    setEditStatus(proj.status);
    setEditDirector(proj.directorName ?? '');
    setEditStartDate(proj.startDateIso ?? new Date().toISOString().slice(0, 10));
    setEditSummary(proj.summary ?? '');
    setDropdownOpen(false);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProject || !onUpdateProject || !editTitle.trim()) return;
    setSavingEdit(true);
    try {
      await onUpdateProject(editingProject.projectId, {
        title: editTitle.trim(),
        productionType: editType,
        status: editStatus,
        directorName: editDirector.trim(),
        startDateIso: editStartDate,
        summary: editSummary.trim(),
      });
      setEditingProject(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !directorName.trim()) return;
    setCreating(true);
    try {
      await onCreateProject(
        {
          title: title.trim(),
          productionType,
          status,
          directorName: directorName.trim(),
          startDateIso: startDateIso || new Date().toISOString().slice(0, 10),
          summary: summary.trim() || `پروژه ${PRODUCTION_TYPE_LABELS[productionType]} به کارگردانی ${directorName.trim()}`,
        },
        withStarterTemplate
      );
      setTitle('');
      setDirectorName('');
      setSummary('');
      setCreateOpen(false);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setDropdownOpen((v) => !v);
          setConfirmDeleteId(null);
        }}
        className="flex items-center gap-2 rounded-xl border border-studio-border bg-studio-elevated/85 px-2.5 py-1.5 text-xs transition hover:border-[var(--accent)]/60"
        title="تغییر یا مدیریت پروژه‌های سینمایی"
      >
        <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
          <Film className="h-3.5 w-3.5" />
        </div>
        <div className="hidden text-right sm:block">
          <div className="max-w-[150px] truncate font-bold text-studio-text">
            {activeProject?.title ?? 'سایه‌های نوفل‌لوشاتو'}
          </div>
          <div className="flex items-center gap-1.5 text-[10px] text-studio-muted">
            <span>
              {activeProject
                ? PRODUCTION_TYPE_LABELS[activeProject.productionType]
                : 'فیلم سینمایی بلند'}
            </span>
            <span>·</span>
            <span>{activeProject ? STATUS_LABELS[activeProject.status] : 'در حال فیلم‌برداری'}</span>
          </div>
        </div>
        <ChevronDown className="h-3.5 w-3.5 text-studio-muted" />
      </button>

      {dropdownOpen && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => {
              setDropdownOpen(false);
              setConfirmDeleteId(null);
            }}
          />
          <div className="absolute right-0 top-11 z-50 w-84 overflow-hidden rounded-2xl border border-studio-border bg-studio-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-studio-border px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-studio-text">
                <FolderKanban className="h-4 w-4 text-[var(--accent)]" />
                <span>پروژه‌های فعال استودیو ({toPersianDigits(projects.length || 1)})</span>
              </div>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => {
                    setDropdownOpen(false);
                    setCreateOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2 py-1 text-[11px] font-bold text-[var(--cl-accent-ink)] transition hover:opacity-90"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>پروژه جدید</span>
                </button>
              )}
            </div>

            <div className="max-h-72 space-y-1 overflow-y-auto p-2">
              {projects.map((proj) => {
                const isSelected = proj.projectId === activeProjectId;
                const canDeleteThis =
                  canCreate &&
                  Boolean(onDeleteProject) &&
                  proj.projectId !== 'clacket_main' &&
                  projects.length > 1;
                return (
                  <div
                    key={proj.projectId}
                    className={`flex w-full items-start justify-between gap-2 rounded-xl border p-2.5 text-right transition ${
                      isSelected
                        ? 'border-[var(--accent)]/60 bg-[var(--accent-soft)]'
                        : 'border-transparent hover:border-studio-border hover:bg-studio-elevated/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectProject(proj.projectId);
                        setDropdownOpen(false);
                      }}
                      className="min-w-0 flex-1 text-right cursor-pointer"
                    >
                      <div className="truncate text-xs font-bold text-studio-text">
                        {proj.title}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-studio-muted">
                        <span>{PRODUCTION_TYPE_LABELS[proj.productionType]}</span>
                        <span>·</span>
                        <span>{STATUS_LABELS[proj.status]}</span>
                        <span>·</span>
                        <span>شروع {formatJalaliShort(proj.startDateIso)}</span>
                      </div>
                      {proj.directorName && (
                        <div className="mt-0.5 text-[10px] text-studio-muted">
                          کارگردان: {proj.directorName}
                        </div>
                      )}
                    </button>
                    <div className="flex shrink-0 items-center gap-1 pt-0.5">
                      {isSelected && <Check className="h-4 w-4 text-[var(--accent)]" />}
                      {canCreate && onUpdateProject && (
                        <button
                          type="button"
                          onClick={() => openEditModal(proj)}
                          title="ویرایش مشخصات پروژه"
                          className="rounded-lg p-1 text-studio-muted hover:bg-studio-elevated hover:text-studio-text cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {canDeleteThis && (
                        confirmDeleteId === proj.projectId ? (
                          <button
                            type="button"
                            onClick={async () => {
                              await onDeleteProject?.(proj.projectId);
                              setConfirmDeleteId(null);
                              setDropdownOpen(false);
                            }}
                            className="rounded-lg bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-400 hover:bg-rose-500/30 cursor-pointer"
                          >
                            حذف؟
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(proj.projectId)}
                            title="حذف پروژه"
                            className="rounded-lg p-1 text-studio-muted hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Create Project Modal (L1 Only) */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-studio-border bg-studio-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-studio-border px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Clapperboard className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-studio-text">ایجاد پروژه جدید سینمایی</h3>
                  <p className="text-[11px] text-studio-muted">
                    فضای کاری ایزوله با کال‌شیت، Stripboard، DOOD و بودجه مستقل
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-elevated hover:text-studio-text"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5 p-5 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-studio-muted">نام پروژه *</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="مثلاً: شب‌های تهران"
                  className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 text-studio-text focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-studio-muted">نوع تولید</label>
                  <select
                    value={productionType}
                    onChange={(e) => setProductionType(e.target.value as ProductionType)}
                    className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 text-studio-text focus:border-[var(--accent)] focus:outline-none"
                  >
                    {(Object.keys(PRODUCTION_TYPE_LABELS) as ProductionType[]).map((k) => (
                      <option key={k} value={k}>
                        {PRODUCTION_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-studio-muted">فاز فعلی</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ProjectLifecycleStatus)}
                    className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 text-studio-text focus:border-[var(--accent)] focus:outline-none"
                  >
                    {(Object.keys(STATUS_LABELS) as ProjectLifecycleStatus[]).map((k) => (
                      <option key={k} value={k}>
                        {STATUS_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-studio-muted">کارگردان *</label>
                  <input
                    required
                    value={directorName}
                    onChange={(e) => setDirectorName(e.target.value)}
                    placeholder="نام کارگردان"
                    className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 text-studio-text focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-studio-muted">تاریخ شروع (میلادی)</label>
                  <input
                    type="date"
                    value={startDateIso}
                    onChange={(e) => setStartDateIso(e.target.value)}
                    className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 font-mono text-studio-text focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-studio-muted">خلاصه کوتاه (Logline)</label>
                <textarea
                  rows={2}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="خلاصه یک‌خطی پروژه برای نمایش در سرآیند کال‌شیت و گزارش‌ها..."
                  className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 text-studio-text focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-studio-border bg-studio-bg/60 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={withStarterTemplate}
                  onChange={(e) => setWithStarterTemplate(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                <span className="text-studio-text">
                  ساخت قالب شروع آماده (سکانس اول، کال‌شیت روز ۱ و ردیف پایه بودجه)
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-xl border border-studio-border px-4 py-2 font-semibold text-studio-muted hover:text-studio-text"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-xl bg-[var(--accent)] px-5 py-2 font-bold text-[var(--cl-accent-ink)] transition hover:opacity-90 disabled:opacity-50"
                >
                  {creating ? 'در حال ساخت پروژه...' : 'ایجاد و ورود به پروژه'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Project Modal (L1 Only) */}
      {editingProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-studio-border bg-studio-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-studio-border px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Pencil className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-studio-text">ویرایش مشخصات پروژه</h3>
                  <p className="text-[11px] text-studio-muted">{editingProject.title}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingProject(null)}
                className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-elevated hover:text-studio-text"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="space-y-3.5 p-5 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-studio-muted">نام پروژه *</label>
                <input
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 text-studio-text focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-studio-muted">نوع تولید</label>
                  <select
                    value={editType}
                    onChange={(e) => setEditType(e.target.value as ProductionType)}
                    className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 text-studio-text focus:border-[var(--accent)] focus:outline-none"
                  >
                    {(Object.keys(PRODUCTION_TYPE_LABELS) as ProductionType[]).map((k) => (
                      <option key={k} value={k}>
                        {PRODUCTION_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-studio-muted">فاز فعلی</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as ProjectLifecycleStatus)}
                    className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 text-studio-text focus:border-[var(--accent)] focus:outline-none"
                  >
                    {(Object.keys(STATUS_LABELS) as ProjectLifecycleStatus[]).map((k) => (
                      <option key={k} value={k}>
                        {STATUS_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-studio-muted">کارگردان</label>
                  <input
                    value={editDirector}
                    onChange={(e) => setEditDirector(e.target.value)}
                    className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 text-studio-text focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-studio-muted">تاریخ شروع</label>
                  <input
                    type="date"
                    value={editStartDate}
                    onChange={(e) => setEditStartDate(e.target.value)}
                    className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 font-mono text-studio-text focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-studio-muted">خلاصه (Logline)</label>
                <textarea
                  rows={2}
                  value={editSummary}
                  onChange={(e) => setEditSummary(e.target.value)}
                  className="w-full rounded-xl border border-studio-border bg-studio-bg px-3 py-2 text-studio-text focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingProject(null)}
                  className="rounded-xl border border-studio-border px-4 py-2 font-semibold text-studio-muted hover:text-studio-text"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="rounded-xl bg-[var(--accent)] px-5 py-2 font-bold text-[var(--cl-accent-ink)] transition hover:opacity-90 disabled:opacity-50"
                >
                  {savingEdit ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
