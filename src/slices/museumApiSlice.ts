// FILE LOCATION: src/slices/museumApiSlice.ts
// DESCRIPTION: Kente Museum exhibits (Phase 4, Step 12) — public + admin.
import { apiSlice } from "./apiSlice";

const MUSEUM_URL = "/api/museum";
const ADMIN_MUSEUM_URL = "/api/admin/museum";

export interface MuseumExhibit {
  id: number;
  slug: string;
  title: string;
  patternName: string | null;
  meaning: string | null;
  history: string | null;
  era: string | null;
  origin: string | null;
  image: string | null;
  imageCredit: string | null;
  sourceNote: string | null;
  sortOrder: number;
  publishedAt: string | null;
  updated_at?: string;
}

export interface MuseumPatternProduct {
  id: number;
  title: string;
  img: string | null;
  price: number | string;
  patternName: string | null;
  vendorBusinessName: string | null;
}

export interface MuseumExhibitDetail extends MuseumExhibit {
  products: MuseumPatternProduct[];
}

export interface AdminMuseumExhibit extends MuseumExhibit {
  isPublished: number | boolean;
}

export type MuseumExhibitInput = Partial<Omit<MuseumExhibit, "id" | "publishedAt" | "updated_at">> & {
  isPublished?: boolean;
};

export const museumApiSlice = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getMuseumExhibits: builder.query<MuseumExhibit[], void>({
      query: () => `${MUSEUM_URL}/exhibits`,
      providesTags: ["Museum"],
    }),
    getMuseumExhibit: builder.query<MuseumExhibitDetail, string>({
      query: (slug) => `${MUSEUM_URL}/exhibits/${encodeURIComponent(slug)}`,
      providesTags: ["Museum"],
    }),
    getAdminMuseumExhibits: builder.query<AdminMuseumExhibit[], void>({
      query: () => `${ADMIN_MUSEUM_URL}/exhibits`,
      providesTags: ["Museum"],
    }),
    createMuseumExhibit: builder.mutation<AdminMuseumExhibit, MuseumExhibitInput>({
      query: (body) => ({ url: `${ADMIN_MUSEUM_URL}/exhibits`, method: "POST", body }),
      invalidatesTags: ["Museum"],
    }),
    updateMuseumExhibit: builder.mutation<AdminMuseumExhibit, MuseumExhibitInput & { id: number }>({
      query: ({ id, ...body }) => ({ url: `${ADMIN_MUSEUM_URL}/exhibits/${id}`, method: "PUT", body }),
      invalidatesTags: ["Museum"],
    }),
    deleteMuseumExhibit: builder.mutation<{ message: string }, number>({
      query: (id) => ({ url: `${ADMIN_MUSEUM_URL}/exhibits/${id}`, method: "DELETE" }),
      invalidatesTags: ["Museum"],
    }),
  }),
});

export const {
  useGetMuseumExhibitsQuery,
  useGetMuseumExhibitQuery,
  useGetAdminMuseumExhibitsQuery,
  useCreateMuseumExhibitMutation,
  useUpdateMuseumExhibitMutation,
  useDeleteMuseumExhibitMutation,
} = museumApiSlice;
