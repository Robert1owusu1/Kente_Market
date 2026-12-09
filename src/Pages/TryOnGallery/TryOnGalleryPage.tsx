// FILE LOCATION: src/Pages/TryOnGallery/TryOnGalleryPage.tsx
// DESCRIPTION: Public try-on gallery (/tryon-gallery): approved, customer-shared
//   AI try-on looks. Signed-in customers also see their own shares here, with
//   their review status and a Remove button.
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import { FaSpinner, FaMagic, FaTrash } from 'react-icons/fa';
import {
  useGetPublicGalleryQuery, useGetMyGalleryPostsQuery, useWithdrawGalleryPostMutation, galleryImageSrc,
} from '../../slices/tryOnGalleryApiSlice';
import Seo from '../../components/Seo/Seo';
import { OG_COVER } from '../../config/site';
import { useAppSelector } from '../../store';

const STATUS_LABEL: Record<string, string> = { pending: 'Waiting for review', approved: 'In the gallery', rejected: 'Not approved' };

const MyShares = () => {
  const { data: mine = [] } = useGetMyGalleryPostsQuery();
  const [withdraw, { isLoading }] = useWithdrawGalleryPostMutation();
  if (mine.length === 0) return null;
  const remove = async (id: number) => {
    try { await withdraw(id).unwrap(); toast.success('Removed from the gallery'); }
    catch { toast.error('Could not remove it. Please try again.'); }
  };
  return (
    <section aria-labelledby="my-shares" className="mb-10 bg-white dark:bg-gray-800 rounded-xl shadow-sm p-5">
      <h2 id="my-shares" className="font-semibold text-gray-900 dark:text-white mb-3">Your shared looks</h2>
      <ul className="divide-y divide-gray-100 dark:divide-gray-700">
        {mine.map((p) => (
          <li key={p.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{p.productTitle || 'Kente piece'}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {STATUS_LABEL[p.status] || p.status}
                {p.status === 'rejected' && p.rejectReason ? ` — ${p.rejectReason}` : ''}
              </p>
            </div>
            {p.status !== 'rejected' && (
              <button onClick={() => remove(p.id)} disabled={isLoading} className="inline-flex items-center gap-1 text-sm text-red-600 hover:underline disabled:opacity-50">
                <FaTrash aria-hidden="true" /> Remove
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

const TryOnGalleryPage = () => {
  const { data: posts = [], isLoading, isError } = useGetPublicGalleryQuery({ limit: 60 });
  const signedIn = Boolean(useAppSelector((state) => state.auth).userInfo);

  return (
    <>
      <Seo
        title="Kente Try-On Gallery — Real Customers, Virtual Kente | Bonwire Kente"
        description="See how customers look in authentic Bonwire Kente using our AI try-on, then try your favourite piece on yourself."
        image={OG_COVER}
      />
      <div className="min-h-[60vh] bg-gray-50 dark:bg-gray-900 py-12">
        <div className="container mx-auto px-4">
          <div className="text-center max-w-3xl mx-auto mb-10">
            <h1 className="text-3xl md:text-4xl font-bold text-gray-900 dark:text-white mb-3">Try-On Gallery</h1>
            <p className="text-gray-600 dark:text-gray-400">
              Looks shared by our customers using the AI try-on. These are AI-generated previews, not photos of the real cloth.
            </p>
            <Link to="/products" className="inline-flex items-center gap-2 mt-5 px-5 py-2.5 bg-primary text-white rounded-lg font-semibold hover:bg-primary/90">
              <FaMagic aria-hidden="true" /> Find a piece to try on
            </Link>
          </div>

          {signedIn && <MyShares />}

          {isLoading && <div className="flex justify-center py-16"><FaSpinner className="animate-spin h-10 w-10 text-primary" aria-label="Loading" /></div>}
          {isError && <p className="text-center text-red-600 dark:text-red-400">Failed to load the gallery.</p>}
          {!isLoading && !isError && posts.length === 0 && (
            <p className="max-w-lg mx-auto bg-white dark:bg-gray-800 rounded-xl shadow-md p-10 text-center text-gray-600 dark:text-gray-400">
              No looks shared yet. Try a piece on and be the first!
            </p>
          )}

          {posts.length > 0 && (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {posts.map((p) => (
                <figure key={p.id} className="bg-white dark:bg-gray-800 rounded-xl shadow-sm overflow-hidden">
                  <img src={galleryImageSrc(p.imageUrl)} alt={`${p.displayName} wearing ${p.productTitle || 'Kente'} (AI try-on)`} loading="lazy" className="w-full aspect-[3/4] object-cover" />
                  <figcaption className="p-3 text-sm">
                    <p className="font-semibold text-gray-900 dark:text-white">{p.displayName}</p>
                    {p.caption && <p className="text-gray-600 dark:text-gray-400 mt-1">{p.caption}</p>}
                    <Link to={`/product/${p.productId}`} className="inline-block mt-2 text-amber-700 dark:text-amber-400 font-medium hover:underline">
                      {p.productTitle || 'View piece'}
                    </Link>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
};

export default TryOnGalleryPage;
