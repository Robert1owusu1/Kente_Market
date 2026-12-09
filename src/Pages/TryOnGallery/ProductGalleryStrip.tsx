// FILE LOCATION: src/Pages/TryOnGallery/ProductGalleryStrip.tsx
// DESCRIPTION: "Styled by customers" strip on a product page: approved try-on
//   gallery looks for this product. Renders nothing when there are none.
import { Link } from 'react-router-dom';
import { useGetPublicGalleryQuery, galleryImageSrc } from '../../slices/tryOnGalleryApiSlice';

const ProductGalleryStrip = ({ productId }: { productId: number }) => {
  const { data: posts = [] } = useGetPublicGalleryQuery({ productId, limit: 8 }, { skip: !productId });
  if (posts.length === 0) return null;
  return (
    <section aria-labelledby="styled-by-customers" className="mt-10">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h2 id="styled-by-customers" className="text-xl font-bold text-gray-900 dark:text-white">Styled by customers</h2>
        <Link to="/tryon-gallery" className="text-sm text-amber-700 dark:text-amber-400 hover:underline">See the gallery</Link>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {posts.map((p) => (
          <figure key={p.id} className="w-36 shrink-0">
            <img src={galleryImageSrc(p.imageUrl)} alt={`${p.displayName} in this piece (AI try-on)`} loading="lazy" className="w-36 h-48 object-cover rounded-lg" />
            <figcaption className="text-xs text-gray-600 dark:text-gray-400 mt-1 truncate">{p.displayName}</figcaption>
          </figure>
        ))}
      </div>
      <p className="text-xs text-gray-400 mt-1">AI-generated try-on previews shared by customers.</p>
    </section>
  );
};

export default ProductGalleryStrip;
