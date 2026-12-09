// FILE LOCATION: src/Pages/Museum/MuseumExhibitPage.tsx
// DESCRIPTION: One Kente Museum exhibit (/museum/:slug): the pattern's name,
//   meaning and history, with products woven in that pattern. Each exhibit is
//   its own indexable page with Article structured data.
import { Link, useParams } from 'react-router-dom';
import { FaSpinner, FaLandmark, FaArrowLeft } from 'react-icons/fa';
import { useGetMuseumExhibitQuery } from '../../slices/museumApiSlice';
import { resolveImageUrl } from '../../utils/imageUrl';
import { formatCurrency } from '../../utils/formatCurrency';
import Seo from '../../components/Seo/Seo';
import { OG_COVER, siteUrl } from '../../config/site';

const MuseumExhibitPage = () => {
  const { slug = '' } = useParams();
  const { data: exhibit, isLoading, isError } = useGetMuseumExhibitQuery(slug, { skip: !slug });

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center bg-gray-50 dark:bg-gray-900">
        <FaSpinner className="animate-spin h-10 w-10 text-primary" aria-label="Loading" />
      </div>
    );
  }

  if (isError || !exhibit) {
    return (
      <div className="min-h-[60vh] bg-gray-50 dark:bg-gray-900 py-16 px-4 text-center">
        <p className="text-gray-700 dark:text-gray-300 mb-4">This exhibit could not be found.</p>
        <Link to="/museum" className="text-amber-700 dark:text-amber-400 font-semibold hover:underline">Back to the museum</Link>
      </div>
    );
  }

  const url = siteUrl(`/museum/${exhibit.slug}`);
  const image = exhibit.image ? resolveImageUrl(exhibit.image) : OG_COVER;
  const description = [exhibit.meaning && `“${exhibit.meaning}”`, exhibit.history].filter(Boolean).join(' — ').slice(0, 300)
    || `The ${exhibit.title} Kente pattern and its meaning.`;

  return (
    <>
      <Seo
        title={`${exhibit.title} — Kente Pattern Meaning & History | Bonwire Kente Museum`}
        description={description}
        url={url}
        image={image}
        type="article"
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'Article',
          headline: `${exhibit.title}${exhibit.meaning ? `: ${exhibit.meaning}` : ''}`,
          description,
          image,
          url,
          ...(exhibit.publishedAt ? { datePublished: exhibit.publishedAt } : {}),
          ...(exhibit.updated_at ? { dateModified: exhibit.updated_at } : {}),
          about: { '@type': 'Thing', name: `${exhibit.patternName || exhibit.title} Kente pattern` },
          isPartOf: { '@type': 'CollectionPage', name: 'The Kente Museum', url: siteUrl('/museum') },
        }}
      />
      <article className="min-h-[60vh] bg-gray-50 dark:bg-gray-900 py-10">
        <div className="container mx-auto px-4 max-w-4xl">
          <Link to="/museum" className="inline-flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400 hover:underline mb-6">
            <FaArrowLeft aria-hidden="true" /> The Kente Museum
          </Link>

          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-md overflow-hidden">
            <div className="aspect-[16/9] bg-gradient-to-br from-amber-400 via-amber-600 to-orange-600 flex items-center justify-center">
              {exhibit.image ? (
                <img src={resolveImageUrl(exhibit.image)} alt={exhibit.title} className="w-full h-full object-cover" />
              ) : (
                <FaLandmark className="text-7xl text-white/70" aria-hidden="true" />
              )}
            </div>
            {exhibit.imageCredit && (
              <p className="px-6 pt-2 text-xs text-gray-400">Image: {exhibit.imageCredit}</p>
            )}
            <div className="p-6 md:p-8">
              <h1 className="text-3xl md:text-4xl font-bold text-gray-900 dark:text-white">{exhibit.title}</h1>
              {exhibit.meaning && (
                <p className="text-lg italic text-amber-800 dark:text-amber-300 mt-2">“{exhibit.meaning}”</p>
              )}
              {(exhibit.origin || exhibit.era) && (
                <dl className="flex flex-wrap gap-x-6 gap-y-1 mt-4 text-sm text-gray-500 dark:text-gray-400">
                  {exhibit.origin && (<div className="flex gap-1"><dt className="font-medium">Origin:</dt><dd>{exhibit.origin}</dd></div>)}
                  {exhibit.era && (<div className="flex gap-1"><dt className="font-medium">Era:</dt><dd>{exhibit.era}</dd></div>)}
                </dl>
              )}
              {exhibit.history && (
                <div className="mt-6 space-y-4 text-gray-700 dark:text-gray-300 leading-relaxed">
                  {exhibit.history.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)}
                </div>
              )}
              {exhibit.sourceNote && (
                <p className="mt-6 text-xs text-gray-400 border-t dark:border-gray-700 pt-3">Source: {exhibit.sourceNote}</p>
              )}
            </div>
          </div>

          {exhibit.products.length > 0 && (
            <section aria-labelledby="shop-pattern" className="mt-10">
              <h2 id="shop-pattern" className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
                Woven in {exhibit.patternName || exhibit.title}
              </h2>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {exhibit.products.map((p) => (
                  <Link key={p.id} to={`/product/${p.id}`} className="bg-white dark:bg-gray-800 rounded-lg shadow-sm hover:shadow-md overflow-hidden">
                    <div className="aspect-square bg-gray-100 dark:bg-gray-700">
                      {p.img && <img src={resolveImageUrl(p.img)} alt={p.title} loading="lazy" className="w-full h-full object-cover" />}
                    </div>
                    <div className="p-3">
                      <p className="text-sm font-semibold text-gray-900 dark:text-white line-clamp-2">{p.title}</p>
                      <p className="text-sm text-amber-700 dark:text-amber-400 mt-1">{formatCurrency(Number(p.price))}</p>
                      {p.vendorBusinessName && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{p.vendorBusinessName}</p>}
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>
      </article>
    </>
  );
};

export default MuseumExhibitPage;
