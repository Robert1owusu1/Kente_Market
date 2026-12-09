// FILE LOCATION: src/Pages/adminDashboardPages/Marketing/MarketingPage.tsx
// DESCRIPTION: Marketing hub (Phase 4, Step 14).
//   - Email campaigns to newsletter subscribers: write, preview, send a test,
//     then send to everyone (progress shown while it goes out).
//   - WhatsApp: build a ready-to-share message + link for any page (no paid
//     WhatsApp API needed — it opens WhatsApp with the text filled in).
import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { FaBullhorn, FaPlus, FaSpinner, FaSave, FaPaperPlane, FaTrash, FaWhatsapp, FaEnvelope, FaTimes, FaCopy } from 'react-icons/fa';
import {
  useGetCampaignsQuery, useCreateCampaignMutation, useUpdateCampaignMutation, useDeleteCampaignMutation,
  useSendTestCampaignMutation, useSendCampaignMutation, campaignPreviewSrc,
  type Campaign, type CampaignInput,
} from '../../../slices/marketingApiSlice';
import { useAppSelector } from '../../../store';
import { SITE_URL } from '../../../config/site';

const errMsg = (e: unknown, fallback: string) => (e as { data?: { message?: string } })?.data?.message || fallback;
const input = 'block mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm';
const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300';

type Form = { subject: string; headline: string; body: string; image: string; ctaLabel: string; ctaUrl: string };
const EMPTY: Form = { subject: '', headline: '', body: '', image: '', ctaLabel: '', ctaUrl: '' };
const toForm = (c: Campaign): Form => ({
  subject: c.subject, headline: c.headline || '', body: c.body, image: c.image || '', ctaLabel: c.ctaLabel || '', ctaUrl: c.ctaUrl || '',
});

const STATUS_STYLE: Record<Campaign['status'], string> = {
  draft: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
  sending: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  sent: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
};

/** The rendered email, fetched with the admin's session and shown in a
 *  script-free sandbox (srcDoc works even when the API is on another origin). */
const EmailPreview = ({ id, version, title }: { id: number; version: string; title: string }) => {
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    fetch(campaignPreviewSrc(id, version.length), { credentials: 'include' })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => { if (!cancelled) setHtml(t); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [id, version]);
  if (failed) return <p className="text-sm text-red-600 dark:text-red-400">Could not load the preview.</p>;
  if (html === null) return <FaSpinner className="animate-spin text-primary" aria-label="Loading preview" />;
  return <iframe title={`Preview of ${title}`} srcDoc={html} sandbox="" className="w-full h-[28rem] rounded-lg border border-gray-200 dark:border-gray-700 bg-white" />;
};

const CampaignRow = ({ c, subscriberCount, onEdit }: { c: Campaign; subscriberCount: number; onEdit: (c: Campaign) => void }) => {
  const adminEmail = (useAppSelector((s) => s.auth).userInfo as { email?: string } | null)?.email || '';
  const [sendTest, { isLoading: testing }] = useSendTestCampaignMutation();
  const [send, { isLoading: sending }] = useSendCampaignMutation();
  const [remove] = useDeleteCampaignMutation();
  const [confirmSend, setConfirmSend] = useState(false);
  const [testTo, setTestTo] = useState(adminEmail);
  const [preview, setPreview] = useState(false);

  const doTest = async () => {
    try { await sendTest({ id: c.id, to: testTo }).unwrap(); toast.success(`Test email on its way to ${testTo}`); }
    catch (e) { toast.error(errMsg(e, 'Test email failed')); }
  };
  const doSend = async () => {
    try { const r = await send(c.id).unwrap(); toast.success(r.message); setConfirmSend(false); }
    catch (e) { toast.error(errMsg(e, 'Could not start sending')); }
  };
  const doDelete = async () => {
    try { await remove(c.id).unwrap(); toast.success('Draft deleted'); }
    catch (e) { toast.error(errMsg(e, 'Could not delete')); }
  };
  const pct = c.recipientCount ? Math.round(((c.sentCount + c.failedCount) / c.recipientCount) * 100) : 0;

  return (
    <div className="p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-semibold text-gray-900 dark:text-white">{c.subject}</p>
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS_STYLE[c.status]}`}>{c.status === 'sending' ? `Sending ${pct}%` : c.status === 'sent' ? 'Sent' : 'Draft'}</span>
          </div>
          {c.status !== 'draft' && (
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {c.sentCount} delivered of {c.recipientCount}{c.failedCount ? ` · ${c.failedCount} failed` : ''}{c.sentAt ? ` · ${new Date(c.sentAt).toLocaleString()}` : ''}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setPreview((v) => !v)} className="px-3 py-1.5 rounded-lg text-sm bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200">{preview ? 'Hide preview' : 'Preview'}</button>
          {c.status === 'draft' && (
            <>
              <button onClick={() => onEdit(c)} className="px-3 py-1.5 rounded-lg text-sm bg-primary/10 text-primary font-semibold">Edit</button>
              <button onClick={doDelete} aria-label={`Delete ${c.subject}`} className="px-3 py-1.5 rounded-lg text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"><FaTrash /></button>
            </>
          )}
        </div>
      </div>

      {preview && <EmailPreview id={c.id} version={`${c.subject}|${c.body}|${c.ctaUrl}|${c.image}`} title={c.subject} />}

      {c.status === 'draft' && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-gray-500 dark:text-gray-400">Send a test to
            <input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} className="block mt-1 w-56 px-2 py-1.5 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm" />
          </label>
          <button onClick={doTest} disabled={testing || !testTo} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 disabled:opacity-60">
            {testing ? <FaSpinner className="animate-spin" /> : <FaEnvelope />} Send test
          </button>
          {confirmSend ? (
            <span className="inline-flex items-center gap-2 text-sm">
              <span className="text-gray-700 dark:text-gray-300">Email {subscriberCount} subscribers now?</span>
              <button onClick={doSend} disabled={sending} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-60">{sending ? '…' : 'Yes, send'}</button>
              <button onClick={() => setConfirmSend(false)} className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200">Cancel</button>
            </span>
          ) : (
            <button onClick={() => setConfirmSend(true)} disabled={!subscriberCount} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50">
              <FaPaperPlane /> Send to subscribers
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const WhatsAppShare = () => {
  const [path, setPath] = useState('/products');
  const [message, setMessage] = useState('New Kente pieces just arrived from Bonwire! Take a look:');
  const link = path.startsWith('http') ? path : `${SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const text = `${message.trim()} ${link}`.trim();
  const waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast.success('Message copied'); }
    catch { toast.error('Could not copy — select the text and copy it instead'); }
  };
  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-5 space-y-3">
      <h3 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2"><FaWhatsapp className="text-green-600" /> WhatsApp message</h3>
      <p className="text-sm text-gray-500 dark:text-gray-400">Write a message, pick a page, then open WhatsApp to send it to a contact, group or your Status.</p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label className={label}>Message<textarea className={`${input} min-h-[5rem]`} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={600} /></label>
        <label className={label}>Page to link (path or full link)
          <input className={input} value={path} onChange={(e) => setPath(e.target.value)} placeholder="/product/12 or /museum" />
          <span className="text-xs text-gray-400 break-all">Links to: {link}</span>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <a href={waUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg text-sm font-semibold"><FaWhatsapp /> Open in WhatsApp</a>
        <button onClick={copy} className="inline-flex items-center gap-2 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 px-4 py-2 rounded-lg text-sm"><FaCopy /> Copy message</button>
      </div>
    </div>
  );
};

const MarketingPage = () => {
  // Refresh every 3s while a campaign is going out, so the progress moves.
  const [poll, setPoll] = useState(0);
  const { data, isLoading, isError } = useGetCampaignsQuery(undefined, { pollingInterval: poll });
  const anySending = Boolean(data?.campaigns.some((c) => c.status === 'sending'));
  useEffect(() => { setPoll(anySending ? 3000 : 0); }, [anySending]);
  const [createCampaign, { isLoading: creating }] = useCreateCampaignMutation();
  const [updateCampaign, { isLoading: updating }] = useUpdateCampaignMutation();
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);

  const openNew = () => { setEditing(null); setForm(EMPTY); setShowForm(true); };
  const openEdit = (c: Campaign) => { setEditing(c); setForm(toForm(c)); setShowForm(true); };
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body: CampaignInput = {
      subject: form.subject, body: form.body,
      headline: form.headline || null, image: form.image || null, ctaLabel: form.ctaLabel || null, ctaUrl: form.ctaUrl || null,
    };
    try {
      if (editing) await updateCampaign({ id: editing.id, ...body }).unwrap();
      else await createCampaign(body).unwrap();
      toast.success('Campaign saved as a draft');
      setShowForm(false);
    } catch (err) { toast.error(errMsg(err, 'Could not save')); }
  };

  const subscriberCount = data?.subscriberCount ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-gray-800 dark:text-white flex items-center gap-2"><FaBullhorn className="text-primary" /> Marketing</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Email your {subscriberCount} newsletter subscriber{subscriberCount === 1 ? '' : 's'}. Every email includes an unsubscribe link.
          </p>
        </div>
        <button onClick={openNew} className="inline-flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-primary/90"><FaPlus /> New email campaign</button>
      </div>

      {isLoading && <div className="flex justify-center py-10"><FaSpinner className="animate-spin h-8 w-8 text-primary" aria-label="Loading" /></div>}
      {isError && <p className="text-red-600 dark:text-red-400">Failed to load campaigns.</p>}
      {data && (
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm divide-y divide-gray-100 dark:divide-gray-700">
          {data.campaigns.length === 0 && <p className="p-6 text-sm text-gray-500 dark:text-gray-400">No campaigns yet.</p>}
          {data.campaigns.map((c) => <CampaignRow key={c.id} c={c} subscriberCount={subscriberCount} onEdit={openEdit} />)}
        </div>
      )}

      <WhatsAppShare />

      {showForm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center overflow-y-auto p-4" role="dialog" aria-modal="true" aria-labelledby="campaign-form-title">
          <form onSubmit={submit} className="bg-white dark:bg-gray-800 rounded-xl shadow-xl w-full max-w-2xl my-8 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 id="campaign-form-title" className="text-lg font-bold text-gray-900 dark:text-white">{editing ? 'Edit campaign' : 'New email campaign'}</h3>
              <button type="button" onClick={() => setShowForm(false)} aria-label="Close" className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"><FaTimes /></button>
            </div>
            <label className={label}>Subject line *<input className={input} value={form.subject} onChange={set('subject')} required maxLength={150} /></label>
            <label className={label}>Headline<input className={input} value={form.headline} onChange={set('headline')} maxLength={150} /></label>
            <label className={label}>Message *
              <textarea className={`${input} min-h-[10rem]`} value={form.body} onChange={set('body')} required />
              <span className="text-xs text-gray-400">Plain text. Leave a blank line between paragraphs.</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className={label}>Button text<input className={input} value={form.ctaLabel} onChange={set('ctaLabel')} maxLength={60} placeholder="Shop the collection" /></label>
              <label className={label}>Button link<input className={input} value={form.ctaUrl} onChange={set('ctaUrl')} maxLength={500} placeholder="/products or https://…" /></label>
            </div>
            <label className={label}>Image link (optional)<input className={input} value={form.image} onChange={set('image')} maxLength={500} placeholder="/uploads/… or https://…" /></label>
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setShowForm(false)} className="px-5 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-700 dark:text-gray-300">Cancel</button>
              <button type="submit" disabled={creating || updating} className="inline-flex items-center gap-2 bg-primary text-white px-5 py-2 rounded-lg font-semibold disabled:opacity-60">
                {(creating || updating) ? <FaSpinner className="animate-spin" /> : <FaSave />} Save draft
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default MarketingPage;
