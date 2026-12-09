// FILE LOCATION: src/ai-tryon/ShareToGallery.tsx
// DESCRIPTION: Opt-in sharing of a try-on result to the public gallery. The
//   customer must tick an explicit consent box; the post is reviewed by our
//   team before it appears, and can be removed from the gallery page at any
//   time. Only a first name and last initial are shown.
import { useState } from "react";
import { Link } from "react-router-dom";
import { FaShareAlt, FaCheckCircle, FaSpinner } from "react-icons/fa";
import { useShareToGalleryMutation } from "../slices/tryOnGalleryApiSlice";

const ShareToGallery = ({ jobId }: { jobId: string }) => {
  const [share, { isLoading }] = useShareToGalleryMutation();
  const [open, setOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [caption, setCaption] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consent) return;
    setError(null);
    try {
      await share({ jobId, caption: caption.trim() || undefined, consent: true }).unwrap();
      setDone(true);
    } catch (err) {
      setError((err as { data?: { message?: string } })?.data?.message || "Could not share this look. Please try again.");
    }
  };

  if (done) {
    return (
      <div className="m-4 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 text-sm text-emerald-800 dark:text-emerald-200 flex gap-2" role="status">
        <FaCheckCircle className="mt-0.5 flex-shrink-0" aria-hidden="true" />
        <p>
          Thanks! Our team will review your look before it appears in the{" "}
          <Link to="/tryon-gallery" className="underline font-semibold">try-on gallery</Link>. You can remove it there at any time.
        </p>
      </div>
    );
  }

  if (!open) {
    return (
      <div className="flex justify-center px-4 mt-3">
        <button type="button" onClick={() => setOpen(true)} className="aitryon-btn-secondary">
          <FaShareAlt className="mr-2" aria-hidden="true" /> Share to the gallery
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="m-4 p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 space-y-3">
      <h3 className="font-semibold text-gray-900 dark:text-white">Share your look</h3>
      <label className="block text-sm text-gray-700 dark:text-gray-300">
        Caption (optional)
        <input
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          maxLength={280}
          placeholder="e.g. Trying this for my sister's wedding"
          className="block mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
        />
      </label>
      <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 w-4 h-4" />
        <span>
          I agree that this AI-generated image of me may be shown publicly on Bonwire Kente with my first name and last
          initial. I can remove it at any time.
        </span>
      </label>
      {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={!consent || isLoading} className="inline-flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50">
          {isLoading ? <FaSpinner className="animate-spin" aria-hidden="true" /> : <FaShareAlt aria-hidden="true" />} Share
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-4 py-2 rounded-lg text-sm border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300">
          Cancel
        </button>
      </div>
    </form>
  );
};

export default ShareToGallery;
