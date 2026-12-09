// FILE LOCATION: src/slices/tryOnGalleryApiSlice.ts
// DESCRIPTION: Try-on gallery (Phase 4, Step 13) — public, customer, admin.
import { apiSlice } from "./apiSlice";
import { Base_URL } from "../constant";

const GALLERY_URL = "/api/tryon-gallery";
const ADMIN_GALLERY_URL = "/api/admin/tryon-gallery";

export type GalleryStatus = "pending" | "approved" | "rejected";

export interface PublicGalleryPost {
  id: number;
  productId: number;
  productTitle: string | null;
  caption: string | null;
  displayName: string;
  publishedAt: string | null;
  imageUrl: string;
}

export interface MyGalleryPost {
  id: number;
  productId: number;
  productTitle: string | null;
  caption: string | null;
  displayName: string;
  status: GalleryStatus | "withdrawn";
  rejectReason: string | null;
  created_at: string;
}

export interface AdminGalleryPost extends MyGalleryPost {
  imageUrl: string;
  moderatedAt: string | null;
}

/** Gallery images are served by the API; prefix its origin when hosted apart. */
export const galleryImageSrc = (path: string) => `${Base_URL}${path}`;

export const tryOnGalleryApiSlice = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getPublicGallery: builder.query<PublicGalleryPost[], { productId?: number; limit?: number } | void>({
      query: (args) => {
        const qs = new URLSearchParams();
        if (args?.productId) qs.set("productId", String(args.productId));
        if (args?.limit) qs.set("limit", String(args.limit));
        const s = qs.toString();
        return s ? `${GALLERY_URL}?${s}` : GALLERY_URL;
      },
      providesTags: ["TryOnGallery"],
    }),
    getMyGalleryPosts: builder.query<MyGalleryPost[], void>({
      query: () => `${GALLERY_URL}/mine`,
      providesTags: ["TryOnGallery"],
    }),
    shareToGallery: builder.mutation<MyGalleryPost, { jobId: string; caption?: string; consent: true }>({
      query: (body) => ({ url: GALLERY_URL, method: "POST", body }),
      invalidatesTags: ["TryOnGallery"],
    }),
    withdrawGalleryPost: builder.mutation<{ message: string }, number>({
      query: (id) => ({ url: `${GALLERY_URL}/${id}`, method: "DELETE" }),
      invalidatesTags: ["TryOnGallery"],
    }),
    getAdminGallery: builder.query<AdminGalleryPost[], GalleryStatus>({
      query: (status) => `${ADMIN_GALLERY_URL}?status=${status}`,
      providesTags: ["TryOnGallery"],
    }),
    moderateGalleryPost: builder.mutation<{ message: string }, { id: number; action: "approve" | "reject"; reason?: string }>({
      query: ({ id, ...body }) => ({ url: `${ADMIN_GALLERY_URL}/${id}`, method: "PUT", body }),
      invalidatesTags: ["TryOnGallery"],
    }),
  }),
});

export const {
  useGetPublicGalleryQuery,
  useGetMyGalleryPostsQuery,
  useShareToGalleryMutation,
  useWithdrawGalleryPostMutation,
  useGetAdminGalleryQuery,
  useModerateGalleryPostMutation,
} = tryOnGalleryApiSlice;
