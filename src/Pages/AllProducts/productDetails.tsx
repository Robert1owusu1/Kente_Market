import React, { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useCart } from "../../Context/CartContext";
import { useGetProductsDetailsQuery } from "../../slices/productsApiSlice";
import { FaShoppingCart, FaChevronLeft, FaStore, FaCheckCircle, FaMagic, FaEnvelope, FaExclamationTriangle, FaStar, FaTags, FaHeart, FaRegHeart, FaMobileAlt } from "react-icons/fa";
import ProductReviews from "../../components/reviews/ProductReviews";
import ProductGalleryStrip from "../TryOnGallery/ProductGalleryStrip";
import SocialShare from "../../components/SocialShare/SocialShare";
import { resolveImageUrl } from "../../utils/imageUrl";
import Seo from "../../components/Seo/Seo";
import { useSelector } from "react-redux";
import type { RootState } from "../../store";
import AskModal from "../../components/Messages/AskModal";
import { pieceLengthLabel } from "../../utils/yards";
import { toCartItem } from "../../utils/cartItem";
import tryOnService, { type TryOnEligibility } from "../../ai-tryon/api/tryOnService";
import { useWishlistToggle } from "../../hooks/useWishlistToggle";
import BulkQuoteButton from "./BulkQuoteButton";
import GroupBuyProgress from "./GroupBuyProgress";
import { siteUrl } from '../../config/site';

const ProductDetails = () => {
  const { id: productId } = useParams();
  const navigate = useNavigate();
  const { addToCart } = useCart();
  const userInfo = useSelector((state: RootState) => state.auth?.userInfo);
  const wishlist = useWishlistToggle();

  const { data: product, isLoading, error } = useGetProductsDetailsQuery(Number(productId!));
  const apiError = error as { data?: { message?: string }; error?: string } | undefined;

 // Local states (sync with product once it loads)
  // Kente is sold as the seller's packaged piece (e.g. 6 yards for one
  // price): buyers choose only how many. Another length or colours is a
  // custom request (the customize flow, offered when the seller allows it).
  const [quantity, setQuantity] = useState(1);
  const [showAsk, setShowAsk] = useState(false);
  // AI try-on eligibility is decided by the server for THIS product; null
  // until it answers (the button stays hidden rather than guessing).
  const [tryOn, setTryOn] = useState<TryOnEligibility | null>(null);
  const [tryOnChecking, setTryOnChecking] = useState(true);

  useEffect(() => {
    const id = Number(productId);
    if (!Number.isInteger(id) || id <= 0) return;
    let cancelled = false;
    setTryOn(null);
    setTryOnChecking(true);
    tryOnService
      .getProductEligibility(id)
      .then((r) => { if (!cancelled) setTryOn(r); })
      .catch(() => { if (!cancelled) setTryOn(null); })
      .finally(() => { if (!cancelled) setTryOnChecking(false); });
    return () => { cancelled = true; };
  }, [productId]);

  useEffect(() => {
    if (product) {
      setQuantity(1);
    }
  }, [product]);

  if (isLoading)
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="inline-block animate-spin rounded-full h-16 w-16 border-t-4 border-b-4 border-primary"></div>
      </div>
    );
  if (error)
    return (
      <div className="min-h-screen flex items-center justify-center px-6 text-center">
        <p className="text-red-500">{apiError?.data?.message || apiError?.error || "Failed to load product"}</p>
      </div>
    );
  if (!product)
    return (
      <div className="min-h-screen flex items-center justify-center px-6 text-center">
        <p className="text-gray-500">Product not found.</p>
      </div>
    );

  const handleAddToCart = () => {
    addToCart(toCartItem(product, quantity));
    // Optionally navigate to cart or open drawer
  };

  const colors = product.colors || product.colorsAvailable || [];
  const pieceLength = pieceLengthLabel(product);

  // Honest stock signal: 0 => sold out, low threshold => "almost gone".
  const stockRaw = product.in_stock ?? product.stock;
  const stockLevel = stockRaw === undefined || stockRaw === null ? Number.MAX_SAFE_INTEGER : Number(stockRaw) || 0;
  const isOutOfStock = stockLevel <= 0;
  const isLowStock = !isOutOfStock && stockLevel <= 5;
  const canAsk = Boolean(userInfo) && Boolean(product.vendorId) && userInfo?.id !== product.vendorId;

  const productJsonLd = product
    ? {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: product.title,
        description: (product.description || product.title || '').slice(0, 300),
        image: resolveImageUrl(product.img),
        sku: `BK-${product.id}`,
        brand: {
          '@type': 'Brand',
          name: product.vendorBusinessName || 'Bonwire Kente',
        },
        offers: {
          '@type': 'Offer',
          priceCurrency: 'GHS',
          price: String(product.price || 0),
          availability: 'https://schema.org/InStock',
          url: siteUrl(`/product/${product.id}`),
        },
      }
    : undefined;

  return (
    <>
      <Seo
        title={`${product.title} | Bonwire Kente`}
        description={`${(product.description || product.title || '').slice(0, 160)} — Buy authentic Ghanaian Kente online.`}
        url={siteUrl(`/product/${product.id}`)}
        image={resolveImageUrl(product.img)}
        type="product"
        jsonLd={productJsonLd}
      />
    <div className="max-w-6xl mx-auto py-6 px-4 sm:py-10 sm:px-6">
      {/* Back button */}
      <button
        onClick={() => navigate(-1)}
        className="flex items-center space-x-2 text-gray-600 dark:text-gray-300 hover:text-primary transition-colors duration-200 mb-6"
      >
        <FaChevronLeft />
        <span>Back to Products</span>
      </button>

      {/* Product card */}
      <div className="grid md:grid-cols-2 gap-6 sm:gap-10 bg-white dark:bg-gray-800 p-4 sm:p-6 rounded-2xl shadow-lg">
        {/* Image */}
        <div className="flex justify-center items-center bg-gray-50 dark:bg-gray-700/40 rounded-xl overflow-hidden">
          <img
            src={resolveImageUrl(product.img)}
            alt={product.title}
            decoding="async"
            className="w-full h-72 sm:h-96 object-cover"
            onError={(e) => { const target = e.target as HTMLImageElement; target.onerror = null; target.src = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect fill="#f4eee1" width="400" height="400"/><text x="200" y="205" font-family="sans-serif" font-size="20" fill="#8a6d3b" text-anchor="middle">Kente image coming soon</text></svg>'); }}
          />
        </div>

        {/* Info */}
        <div className="flex flex-col justify-center">
          <h1 className="text-2xl sm:text-3xl font-bold mb-4">{product.title}</h1>

          {product.vendorBusinessName && (
            <div className="flex flex-wrap items-center gap-2 mb-4">
              <FaStore className="text-primary" />
              <span className="text-sm text-gray-600 dark:text-gray-300">
                Sold by <span className="font-semibold text-gray-800 dark:text-white">{product.vendorBusinessName}</span>
              </span>
              {product.vendorStatus === 'approved' && (
                <span className="inline-flex items-center gap-1 text-xs text-green-700 dark:text-green-400 font-medium">
                  <FaCheckCircle /> Verified
                </span>
              )}

              <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                {Number(product.verifiedReviewCount) > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                    <FaStar /> {product.verifiedReviewCount} verified order{Number(product.verifiedReviewCount) === 1 ? '' : 's'}
                  </span>
                )}
                {product.isRentable && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#7c2d12] dark:text-[#f2c169] bg-[#fdf8ef] dark:bg-[#431407]/20 rounded-full px-3 py-1">
                    <FaTags /> Rentable
                    {product.rentPricePerDay ? ` — from GH₵${product.rentPricePerDay}/day` : ''}
                  </span>
                )}
                {product.madeToOrder && !isOutOfStock && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-full px-3 py-1">
                    Made to order{product.productionTime ? ` — ships in ${product.productionTime}` : ''}
                  </span>
                )}
              </div>

              {canAsk && (
                <button
                  onClick={() => setShowAsk(true)}
                  className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 border border-amber-300 dark:border-amber-700 rounded-full px-3 py-1 hover:bg-amber-50 dark:hover:bg-amber-900/20 transition"
                  aria-label="Ask the weaver a question"
                >
                  <FaEnvelope /> Ask the weaver
                </button>
              )}
            </div>
          )}

          <p className="text-base sm:text-lg text-gray-600 dark:text-gray-300 mb-2">
            {product.description || "No description available."}
          </p>
          <div className="flex flex-wrap items-center gap-3 mb-6">
            <p className="text-2xl font-semibold text-gray-900 dark:text-white">
              GH₵{product.price}
              <span className="ml-2 text-sm font-normal text-gray-600 dark:text-gray-300">
                per piece{pieceLength ? ` (${pieceLength})` : ""}
              </span>
            </p>
            {isOutOfStock ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/20 rounded-full px-3 py-1">
                <FaExclamationTriangle /> Sold out
              </span>
            ) : isLowStock ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 rounded-full px-3 py-1">
                <FaExclamationTriangle /> Only {stockLevel} left
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 rounded-full px-3 py-1">
                <FaCheckCircle /> In stock
              </span>
            )}
          </div>

          {/* Social Share */}
          <div className="mb-4">
            <SocialShare url={window.location.href} title={product.title} />
          </div>

          {/* Colours of the design (display only — buyers never pick a colour) */}
          {colors.length > 0 && (
            <div className="mb-4">
              <span className="block text-sm font-medium mb-1">Colours in this design:</span>
              <p className="text-sm text-gray-600 dark:text-gray-300">{colors.join(", ")}</p>
            </div>
          )}

          {/* Thread composition */}
          {((product.threadTypes && product.threadTypes.length > 0) || product.dominantThread) && (
            <div className="mb-6">
              <label className="block text-sm font-medium mb-2">Thread:</label>
              <p className="text-sm text-gray-600 dark:text-gray-300">
                {product.threadTypes?.length ? product.threadTypes.join(", ") : "Traditional cotton"}{" "}
                {product.dominantThread && (
                  <span className="text-primary font-medium">— {product.dominantThread} dominates</span>
                )}
              </p>
            </div>
          )}

          {/* Quantity selector */}
          <div className="mb-6">
            <label className="block text-sm font-medium mb-2">Quantity (pieces):</label>
            <div className="flex items-center bg-gray-100 dark:bg-gray-700 rounded-lg w-fit">
              <button
                onClick={() => setQuantity(Math.max(1, quantity - 1))}
                className="px-4 py-2 text-xl hover:bg-gray-200 dark:hover:bg-gray-600 rounded-l-lg disabled:opacity-40"
                aria-label="Decrease quantity"
                disabled={isOutOfStock}
              >
                −
              </button>
              <span className="w-12 text-center font-bold">{isOutOfStock ? 0 : quantity}</span>
              <button
                onClick={() => setQuantity(Math.min(quantity + 1, isLowStock ? stockLevel : quantity + 1))}
                className="px-4 py-2 text-xl hover:bg-gray-200 dark:hover:bg-gray-600 rounded-r-lg disabled:opacity-40"
                aria-label="Increase quantity"
                disabled={isOutOfStock || (isLowStock && quantity >= stockLevel)}
              >
                +
              </button>
            </div>
            {isLowStock && !isOutOfStock && (
              <p className="text-xs text-amber-800 dark:text-amber-400 mt-1.5">
                Only {stockLevel} available — we'll tell you honestly before you pay.
              </p>
            )}
            {isOutOfStock && (
              <p className="text-sm text-red-600 dark:text-red-400 mt-1.5">
                This piece is currently sold out. Ask the weaver (above) whether more yards are being woven.
              </p>
            )}
          </div>

          {(product as { groupBuyStatus?: string | null }).groupBuyStatus ? <GroupBuyProgress productId={product.id} /> : null}

          {(product as { isPreorder?: boolean | number }).isPreorder ? (
            <div className="mb-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-3">
              <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                Pre-order — this is a limited run
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                {(product as { preorderAvailableOn?: string | null }).preorderAvailableOn
                  ? `Ships around ${new Date((product as { preorderAvailableOn?: string }).preorderAvailableOn as string).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}.`
                  : 'Ships once this run is woven.'}
                {stockLevel > 0 ? ` Only ${stockLevel} left in this run.` : ''} You pay now; funds are held in escrow until it ships.
              </p>
            </div>
          ) : null}

          {/* Try It On + Add to cart */}
          <div className="flex flex-col xs:flex-row gap-3 sm:gap-4">
            {tryOnChecking && (
              <button
                disabled
                aria-busy="true"
                className="btn btn-primary flex-1 rounded-xl opacity-60 cursor-wait"
              >
                Checking AI try-on…
              </button>
            )}
            {!tryOnChecking && tryOn?.enabled && (
              <button
                onClick={() =>
                  navigate(
                    `/ai-tryon?product=${product.id}`,
                  )
                }
                disabled={!tryOn.eligible}
                title={tryOn.eligible ? "See this piece on you with AI" : tryOn.reason || ""}
                aria-describedby="tryon-help"
                className="btn btn-primary flex-1 rounded-xl"
              >
                Try It On
              </button>
            )}
            <button
              onClick={handleAddToCart}
              disabled={isOutOfStock}
              title={isOutOfStock ? 'This piece is sold out' : ''}
              className="flex-1 px-6 py-3 bg-gray-800 dark:bg-gray-100 dark:text-gray-800 text-white rounded-xl shadow-md hover:bg-gray-700 transition flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-gray-800"
            >
              <FaShoppingCart />
              {isOutOfStock ? 'Sold out' : (product as { isPreorder?: boolean | number }).isPreorder ? 'Pre-order now' : 'Add to Cart'}
            </button>
            {(() => {
              const saved = wishlist.isSaved(product.id);
              return (
                <button
                  type="button"
                  onClick={() => wishlist.toggle(product.id)}
                  aria-pressed={saved}
                  aria-label={saved ? "Remove from wishlist" : "Save to wishlist"}
                  title={saved ? "Remove from wishlist" : "Save to wishlist"}
                  className="flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-gray-300 px-4 py-3 font-semibold text-gray-800 transition hover:border-red-400 hover:text-red-700 xs:w-14 xs:px-0 dark:border-gray-600 dark:text-gray-100"
                >
                  {saved ? <FaHeart aria-hidden="true" className="text-red-600" /> : <FaRegHeart aria-hidden="true" />}
                  <span className="xs:sr-only">{saved ? "Saved" : "Save to wishlist"}</span>
                </button>
              );
            })()}
          </div>

          <p className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300 mt-3">
            <FaMobileAlt aria-hidden="true" className="text-green-600" />
            Pay with Mobile Money (MTN, Telecel, AirtelTigo) or card at checkout.
          </p>

          {!tryOnChecking && tryOn?.enabled && (
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2" id="tryon-help">
              {tryOn.eligible
                ? "Try It On: upload a photo to see an AI preview of this exact piece on you."
                : tryOn.reason}
            </p>
          )}

          {product.isCustomizable && (
            <button
              onClick={() => navigate(`/customize/${product.id}`)}
              className="w-full mt-3 px-6 py-3 border-2 border-amber-700 text-amber-800 dark:border-primary dark:text-amber-300 rounded-xl font-semibold hover:bg-amber-50 dark:hover:bg-gray-800 transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <FaMagic />
              Need another length or colours? Request a custom piece
            </button>
          )}

          {(product as { wholesaleEnabled?: boolean | number }).wholesaleEnabled ? (
            <BulkQuoteButton
              productId={Number(product.id)}
              minQty={(product as { wholesaleMinQty?: number | null }).wholesaleMinQty}
            />
          ) : null}
        </div>
      </div>

      {/* Reusable review section */}
      <div className="mt-10">
        <ProductGalleryStrip productId={Number(product.id)} />
        <ProductReviews productId={product.id} />
      </div>
    </div>

    {showAsk && (
      <AskModal
        vendorId={product.vendorId}
        vendorName={product.vendorBusinessName}
        productId={product.id}
        onClose={() => setShowAsk(false)}
      />
    )}
    </>
  );
};

export default ProductDetails;
