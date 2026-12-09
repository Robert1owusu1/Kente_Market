// FILE LOCATION: src/slices/marketingApiSlice.ts
// DESCRIPTION: Admin email marketing hub (Phase 4, Step 14).
import { apiSlice } from "./apiSlice";
import { Base_URL } from "../constant";

const URL = "/api/admin/marketing/campaigns";

export interface Campaign {
  id: number;
  subject: string;
  headline: string | null;
  body: string;
  image: string | null;
  ctaLabel: string | null;
  ctaUrl: string | null;
  status: "draft" | "sending" | "sent";
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  sentAt: string | null;
  created_at: string;
}

export type CampaignInput = Partial<Pick<Campaign, "subject" | "headline" | "body" | "image" | "ctaLabel" | "ctaUrl">>;

/** Rendered email (admin cookie auth), for an <iframe>. */
export const campaignPreviewSrc = (id: number, version: string | number = "") =>
  `${Base_URL}${URL}/${id}/preview${version !== "" ? `?v=${encodeURIComponent(String(version))}` : ""}`;

export const marketingApiSlice = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getCampaigns: builder.query<{ campaigns: Campaign[]; subscriberCount: number }, void>({
      query: () => URL,
      providesTags: ["Marketing"],
    }),
    createCampaign: builder.mutation<Campaign, CampaignInput>({
      query: (body) => ({ url: URL, method: "POST", body }),
      invalidatesTags: ["Marketing"],
    }),
    updateCampaign: builder.mutation<Campaign, CampaignInput & { id: number }>({
      query: ({ id, ...body }) => ({ url: `${URL}/${id}`, method: "PUT", body }),
      invalidatesTags: ["Marketing"],
    }),
    deleteCampaign: builder.mutation<{ message: string }, number>({
      query: (id) => ({ url: `${URL}/${id}`, method: "DELETE" }),
      invalidatesTags: ["Marketing"],
    }),
    sendTestCampaign: builder.mutation<{ message: string }, { id: number; to: string }>({
      query: ({ id, to }) => ({ url: `${URL}/${id}/test`, method: "POST", body: { to } }),
    }),
    sendCampaign: builder.mutation<{ message: string; recipientCount: number }, number>({
      query: (id) => ({ url: `${URL}/${id}/send`, method: "POST" }),
      invalidatesTags: ["Marketing"],
    }),
  }),
});

export const {
  useGetCampaignsQuery,
  useCreateCampaignMutation,
  useUpdateCampaignMutation,
  useDeleteCampaignMutation,
  useSendTestCampaignMutation,
  useSendCampaignMutation,
} = marketingApiSlice;
