// FILE LOCATION: src/Pages/adminDashboardPages/Museum/MuseumAdminPage.tsx
// DESCRIPTION: Admin editor for Kente Museum exhibits (Phase 4, Step 12):
//   write a pattern's meaning and history, add a photo, publish or keep as a
//   draft. Published exhibits appear on /museum and get their own page.
import { useState } from 'react';
import { toast } from 'react-toastify';
import { FaLandmark, FaPlus, FaSpinner, FaSave, FaTrash, FaEye, FaEyeSlash, FaTimes, FaExternalLinkAlt } from 'react-icons/fa';
import {
  useGetAdminMuseumExhibitsQuery, useCreateMuseumExhibitMutation,
  useUpdateMuseumExhibitMutation, useDeleteMuseumExhibitMutation,
  type AdminMuseumExhibit, type MuseumExhibitInput,
} from '../../../slices/museumApiSlice';
import { useUploadImageMutation } from '../../../slices/uploadApiSlice';
import { resolveImageUrl } from '../../../utils/imageUrl';

type FormState = {
  title: string; patternName: string; meaning: string; history: string; era: string; origin: string;
  image: string; imageCredit: string; sourceNote: string; sortOrder: string; isPublished: boolean;
};

const EMPTY: FormState = {
  title: '', patternName: '', meaning: '', history: '', era: '', origin: 'Bonwire, Ashanti Region',
  image: '', imageCredit: '', sourceNote: '', sortOrder: '0', isPublished: false,
};

const toForm = (e: AdminMuseumExhibit): FormState => ({
  title: e.title || '', patternName: e.patternName || '', meaning: e.meaning || '', history: e.history || '',
  era: e.era || '', origin: e.origin || '', image: e.image || '', imageCredit: e.imageCredit || '',
  sourceNote: e.sourceNote || '', sortOrder: String(e.sortOrder ?? 0), isPublished: !!e.isPublished,
});

const errMsg = (e: unknown, fallback: string) => (e as { data?: { message?: string } })?.data?.message || fallback;

const input = 'block mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm';
const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300';

const MuseumAdminPage = () => {
  const { data: exhibits = [], isLoading, isError } = useGetAdminMuseumExhibitsQuery();
  const [createExhibit, { isLoading: creating }] = useCreateMuseumExhibitMutation();
  const [updateExhibit, { isLoading: updating }] = useUpdateMuseumExhibitMutation();
  const [deleteExhibit] = useDeleteMuseumExhibitMutation();
  const [uploadImage, { isLoading: uploading }] = useUploadImageMutation();

  const [editingId, setEditingId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const openNew = () => { setEditingId(null); setForm(EMPTY); setShowForm(true); };
  const openEdit = (e: AdminMuseumExhibit) => { setEditingId(e.id); setForm(toForm(e)); setShowForm(true); };
  const close = () => { setShowForm(false); setEditingId(null); };
  const set = (k: keyof FormState) => (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: ev.target.type === 'checkbox' ? (ev.target as HTMLInputElement).checked : ev.target.value }));

  const onUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await uploadImage(fd).unwrap();
      setForm((f) => ({ ...f, image: String(res.image || '') }));
    } catch (e) { toast.error(errMsg(e, 'Image upload failed')); }
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!form.title.trim()) { toast.error('A title is required'); return; }
    const body: MuseumExhibitInput = { ...form, sortOrder: Number(form.sortOrder) || 0 };
    try {
      if (editingId) { await updateExhibit({ id: editingId, ...body }).unwrap(); toast.success('Exhibit saved'); }
      else { await createExhibit(body).unwrap(); toast.success('Exhibit created'); }
      close();
    } catch (e) { toast.error(errMsg(e, 'Could not save the exhibit')); }
  };

  const togglePublish = async (e: AdminMuseumExhibit) => {
    try {
      await updateExhibit({ id: e.id, isPublished: !e.isPublished }).unwrap();
      toast.success(e.isPublished ? 'Moved back to drafts' : 'Published');
    } catch (err) { toast.error(errMsg(err, 'Could not update')); }
  };

  const remove = async (id: number) => {
    try { await deleteExhibit(id).unwrap(); toast.success('Exhibit deleted'); setConfirmDeleteId(null); }
    catch (err) { toast.error(errMsg(err, 'Could not delete')); }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-gray-800 dark:text-white flex items-center gap-2"><FaLandmark className="text-amber-600" /> Kente Museum</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 max-w-2xl">
            Write up Kente patterns: their names, meanings and history. Published exhibits appear on the Museum page with their own
            page in search results, and list products whose pattern name matches. Starter drafts were added for you: check each one
            with Bonwire weavers and add a photo before publishing.
          </p>
        </div>
        <button onClick={openNew} className="inline-flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-primary/90">
          <FaPlus /> New exhibit
        </button>
      </div>

      {isLoading && <div className="flex justify-center py-12"><FaSpinner className="animate-spin h-8 w-8 text-primary" aria-label="Loading" /></div>}
      {isError && <p className="text-red-600 dark:text-red-400">Failed to load exhibits.</p>}

      {!isLoading && !isError && (
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm divide-y divide-gray-100 dark:divide-gray-700">
          {exhibits.length === 0 && <p className="p-6 text-sm text-gray-500 dark:text-gray-400">No exhibits yet.</p>}
          {exhibits.map((e) => (
            <div key={e.id} className="p-4 flex flex-wrap items-center gap-4">
              <div className="w-16 h-16 rounded-lg overflow-hidden bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center shrink-0">
                {e.image ? <img src={resolveImageUrl(e.image)} alt="" className="w-full h-full object-cover" /> : <FaLandmark className="text-amber-600" aria-hidden="true" />}
              </div>
              <div className="flex-1 min-w-[12rem]">
                <div className="flex items-center gap-2">
                  <p className="font-semibold text-gray-900 dark:text-white">{e.title}</p>
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${e.isPublished ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'}`}>
                    {e.isPublished ? 'Published' : 'Draft'}
                  </span>
                </div>
                {e.meaning && <p className="text-sm text-gray-500 dark:text-gray-400 italic">“{e.meaning}”</p>}
                {!e.image && <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">No photo yet</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {!!e.isPublished && (
                  <a href={`/museum/${e.slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200">
                    <FaExternalLinkAlt aria-hidden="true" /> View
                  </a>
                )}
                <button onClick={() => togglePublish(e)} disabled={updating} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 disabled:opacity-60">
                  {e.isPublished ? <><FaEyeSlash aria-hidden="true" /> Unpublish</> : <><FaEye aria-hidden="true" /> Publish</>}
                </button>
                <button onClick={() => openEdit(e)} className="px-3 py-1.5 rounded-lg text-sm bg-primary/10 text-primary font-semibold">Edit</button>
                {confirmDeleteId === e.id ? (
                  <span className="inline-flex items-center gap-1">
                    <button onClick={() => remove(e.id)} className="px-3 py-1.5 rounded-lg text-sm bg-red-600 text-white">Delete</button>
                    <button onClick={() => setConfirmDeleteId(null)} className="px-3 py-1.5 rounded-lg text-sm bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200">Keep</button>
                  </span>
                ) : (
                  <button onClick={() => setConfirmDeleteId(e.id)} aria-label={`Delete ${e.title}`} className="px-3 py-1.5 rounded-lg text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"><FaTrash /></button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {showForm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center overflow-y-auto p-4" role="dialog" aria-modal="true" aria-labelledby="exhibit-form-title">
          <form onSubmit={submit} className="bg-white dark:bg-gray-800 rounded-xl shadow-xl w-full max-w-2xl my-8 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 id="exhibit-form-title" className="text-lg font-bold text-gray-900 dark:text-white">{editingId ? 'Edit exhibit' : 'New exhibit'}</h3>
              <button type="button" onClick={close} aria-label="Close" className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"><FaTimes /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className={label}>Title *<input className={input} value={form.title} onChange={set('title')} required maxLength={160} /></label>
              <label className={label}>Pattern name
                <input className={input} value={form.patternName} onChange={set('patternName')} maxLength={160} />
                <span className="text-xs text-gray-400">Products with this exact pattern name are linked.</span>
              </label>
              <label className={`${label} sm:col-span-2`}>Meaning (translation or proverb)<input className={input} value={form.meaning} onChange={set('meaning')} maxLength={255} /></label>
              <label className={`${label} sm:col-span-2`}>History and story
                <textarea className={`${input} min-h-[10rem]`} value={form.history} onChange={set('history')} />
                <span className="text-xs text-gray-400">Leave a blank line between paragraphs.</span>
              </label>
              <label className={label}>Origin<input className={input} value={form.origin} onChange={set('origin')} maxLength={160} /></label>
              <label className={label}>Era<input className={input} value={form.era} onChange={set('era')} maxLength={120} placeholder="e.g. 18th century" /></label>
              <div className="sm:col-span-2">
                <span className={label}>Photo</span>
                <div className="flex items-center gap-3 mt-1">
                  {form.image && <img src={resolveImageUrl(form.image)} alt="" className="w-20 h-20 rounded-lg object-cover" />}
                  <input type="file" accept="image/*" onChange={onUpload} className="text-sm text-gray-700 dark:text-gray-300" />
                  {uploading && <FaSpinner className="animate-spin text-primary" aria-label="Uploading" />}
                </div>
              </div>
              <label className={label}>Photo credit<input className={input} value={form.imageCredit} onChange={set('imageCredit')} maxLength={255} /></label>
              <label className={label}>Display order<input type="number" className={input} value={form.sortOrder} onChange={set('sortOrder')} /></label>
              <label className={`${label} sm:col-span-2`}>Source (who told this story, references)<input className={input} value={form.sourceNote} onChange={set('sourceNote')} maxLength={500} /></label>
              <label className="flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-200 sm:col-span-2">
                <input type="checkbox" checked={form.isPublished} onChange={set('isPublished')} className="w-4 h-4" /> Published (visible on the website)
              </label>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={close} className="px-5 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-700 dark:text-gray-300">Cancel</button>
              <button type="submit" disabled={creating || updating || uploading} className="inline-flex items-center gap-2 bg-primary text-white px-5 py-2 rounded-lg font-semibold disabled:opacity-60">
                {(creating || updating) ? <FaSpinner className="animate-spin" /> : <FaSave />} Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default MuseumAdminPage;
