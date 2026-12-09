// FILE LOCATION: src/Pages/adminDashboardPages/TryOnGallery/TryOnGalleryAdminPage.tsx
// DESCRIPTION: Moderation queue for customer-shared try-on looks. Nothing is
//   public until approved here; rejecting deletes the stored image.
import { useState } from 'react';
import { toast } from 'react-toastify';
import { FaImages, FaSpinner, FaCheck, FaTimes } from 'react-icons/fa';
import {
  useGetAdminGalleryQuery, useModerateGalleryPostMutation, galleryImageSrc,
  type GalleryStatus, type AdminGalleryPost,
} from '../../../slices/tryOnGalleryApiSlice';

const TABS: { id: GalleryStatus; label: string }[] = [
  { id: 'pending', label: 'Waiting for review' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
];

const PostCard = ({ post, tab }: { post: AdminGalleryPost; tab: GalleryStatus }) => {
  const [moderate, { isLoading }] = useModerateGalleryPostMutation();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const act = async (action: 'approve' | 'reject') => {
    try {
      await moderate({ id: post.id, action, reason: action === 'reject' ? reason.trim() || undefined : undefined }).unwrap();
      toast.success(action === 'approve' ? 'Approved — now in the gallery' : 'Rejected and image deleted');
    } catch (e) { toast.error((e as { data?: { message?: string } })?.data?.message || 'Failed'); }
  };
  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm overflow-hidden flex flex-col">
      {tab !== 'rejected'
        ? <img src={galleryImageSrc(post.imageUrl)} alt={`Shared by ${post.displayName}`} className="w-full aspect-[3/4] object-cover" />
        : <div className="w-full aspect-[3/4] bg-gray-100 dark:bg-gray-700 flex items-center justify-center text-sm text-gray-400">Image deleted</div>}
      <div className="p-3 text-sm flex-1 flex flex-col gap-1">
        <p className="font-semibold text-gray-900 dark:text-white">{post.displayName}</p>
        <p className="text-gray-500 dark:text-gray-400">{post.productTitle || `Product #${post.productId}`}</p>
        {post.caption && <p className="text-gray-700 dark:text-gray-300">“{post.caption}”</p>}
        {post.rejectReason && <p className="text-xs text-red-600 dark:text-red-400">Reason: {post.rejectReason}</p>}
        {tab !== 'rejected' && (
          <div className="mt-auto pt-2 space-y-2">
            {rejecting && (
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={255} placeholder="Reason (shown to the customer)"
                className="w-full px-2 py-1.5 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm" />
            )}
            <div className="flex gap-2">
              {tab === 'pending' && !rejecting && (
                <button onClick={() => act('approve')} disabled={isLoading} className="flex-1 inline-flex items-center justify-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg font-semibold disabled:opacity-60">
                  <FaCheck aria-hidden="true" /> Approve
                </button>
              )}
              {rejecting ? (
                <>
                  <button onClick={() => act('reject')} disabled={isLoading} className="flex-1 bg-red-600 text-white px-3 py-1.5 rounded-lg font-semibold disabled:opacity-60">Confirm reject</button>
                  <button onClick={() => setRejecting(false)} className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200">Back</button>
                </>
              ) : (
                <button onClick={() => setRejecting(true)} className="flex-1 inline-flex items-center justify-center gap-1 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 px-3 py-1.5 rounded-lg">
                  <FaTimes aria-hidden="true" /> {tab === 'approved' ? 'Take down' : 'Reject'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const TryOnGalleryAdminPage = () => {
  const [tab, setTab] = useState<GalleryStatus>('pending');
  const { data: posts = [], isLoading, isError } = useGetAdminGalleryQuery(tab);
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-gray-800 dark:text-white flex items-center gap-2"><FaImages className="text-primary" /> Try-On Gallery</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">Customer-shared AI try-on looks. Approve to show them publicly; rejecting or taking down deletes the image.</p>
      </div>
      <div className="flex gap-2 flex-wrap" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-lg text-sm font-medium ${tab === t.id ? 'bg-primary text-white' : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {isLoading && <div className="flex justify-center py-12"><FaSpinner className="animate-spin h-8 w-8 text-primary" aria-label="Loading" /></div>}
      {isError && <p className="text-red-600 dark:text-red-400">Failed to load.</p>}
      {!isLoading && !isError && posts.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">Nothing here.</p>}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
        {posts.map((p) => <PostCard key={p.id} post={p} tab={tab} />)}
      </div>
    </div>
  );
};

export default TryOnGalleryAdminPage;
