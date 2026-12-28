import { useCallback } from "react";
import useSWR, { mutate } from "swr";
import { api } from "@/lib/axios";
import { API_ROUTES } from "@/lib/api-routes";
import type {
  GenerateStackCardQrInput,
  ImportStackCardInput,
  PublicStackCardInfo,
  PublicStackCardLocation,
  StackCardQrCode,
  StackCardQrLocation,
  UpdateStackCardInput,
} from "@bulog-wms/schema";
import { useAuthStore } from "@/store/auth";

export function useStackCards(query?: {
  search?: string;
  page?: number;
  limit?: number;
  locationName?: string;
  snapshotDate?: string;
  isPublished?: string;
  dataSource?: "REAL_STOCK" | "CSV";
}) {
  const searchParams = new URLSearchParams();
  if (query?.page) searchParams.append("page", String(query.page));
  if (query?.limit) searchParams.append("limit", String(query.limit));
  if (query?.search) searchParams.append("search", query.search);
  if (query?.locationName) searchParams.append("locationName", query.locationName);
  if (query?.snapshotDate) searchParams.append("snapshotDate", query.snapshotDate);
  if (query?.isPublished) searchParams.append("isPublished", query.isPublished);
  if (query?.dataSource) searchParams.append("dataSource", query.dataSource);

  const queryString = searchParams.toString() ? `?${searchParams.toString()}` : "";

  const { data, error, isLoading } = useSWR(
    `${API_ROUTES.stackCards.list}${queryString}`,
    (url: string) => api.get(url).then((res) => res.data),
  );

  const refresh = useCallback(() => {
    mutate(
      (key) =>
        typeof key === "string" && key.startsWith(API_ROUTES.stackCards.list),
    );
  }, []);

  return {
    stackCardData: data,
    error,
    isLoading,
    refresh,
  };
}

export function useStackCardHistory() {
  const { data, error, isLoading } = useSWR(
    API_ROUTES.stackCards.history,
    (url: string) => api.get(url).then((res) => res.data),
  );

  const refreshHistory = useCallback(() => {
    mutate(API_ROUTES.stackCards.history);
  }, []);

  return {
    historyData: data || [],
    error,
    isLoading,
    refreshHistory,
  };
}

export function useStackCardDates(onlyPublished = false, dataSource?: "REAL_STOCK" | "CSV") {
  const queryString = dataSource ? `?onlyPublished=${onlyPublished}&dataSource=${dataSource}` : `?onlyPublished=${onlyPublished}`;
  const { data, error, isLoading } = useSWR(
    `${API_ROUTES.stackCards.snapshotDates}${queryString}`,
    (url: string) => api.get(url).then((res) => res.data),
  );

  const refreshDates = useCallback(() => {
    mutate(`${API_ROUTES.stackCards.snapshotDates}${queryString}`);
  }, [queryString]);

  return {
    dates: (data || []) as string[],
    error,
    isLoading,
    refreshDates,
  };
}

export function useStackCardLocations(onlyPublished = false, dataSource?: "REAL_STOCK" | "CSV") {
  const queryString = dataSource ? `?onlyPublished=${onlyPublished}&dataSource=${dataSource}` : `?onlyPublished=${onlyPublished}`;
  const { data, error, isLoading } = useSWR(
    `${API_ROUTES.stackCards.locations}${queryString}`,
    (url: string) => api.get(url).then((res) => res.data),
  );

  const refreshLocations = useCallback(() => {
    mutate(`${API_ROUTES.stackCards.locations}${queryString}`);
  }, [queryString]);

  return {
    locations: (data || []) as string[],
    error,
    isLoading,
    refreshLocations,
  };
}

export function useStackCardActions() {
  const importStackCards = useCallback(async (data: ImportStackCardInput) => {
    const res = await api.post(API_ROUTES.stackCards.import, data);
    // Refresh all stack card queries
    mutate((key) => typeof key === "string" && key.includes("/stack-cards"));
    return res.data;
  }, []);

  const updateStackCard = useCallback(
    async (uuid: string, data: UpdateStackCardInput) => {
      const res = await api.put(API_ROUTES.stackCards.update(uuid), data);
      mutate((key) => typeof key === "string" && key.includes("/stack-cards"));
      return res.data;
    },
    [],
  );

  const deleteStackCard = useCallback(async (uuid: string) => {
    const res = await api.delete(API_ROUTES.stackCards.delete(uuid));
    mutate((key) => typeof key === "string" && key.includes("/stack-cards"));
    return res.data;
  }, []);

  const bulkDeleteStackCards = useCallback(async (uuids: string[]) => {
    const res = await api.delete(API_ROUTES.stackCards.bulkDelete, {
      data: { uuids },
    });
    mutate((key) => typeof key === "string" && key.includes("/stack-cards"));
    return res.data;
  }, []);

  const bulkPublishStackCards = useCallback(
    async (uuids: string[], isPublished: boolean) => {
      const res = await api.put(API_ROUTES.stackCards.bulkPublish, {
        uuids,
        isPublished,
      });
      mutate((key) => typeof key === "string" && key.includes("/stack-cards"));
      return res.data;
    },
    [],
  );

  const publishSnapshotDate = useCallback(
    async (snapshotDate: string, isPublished: boolean) => {
      const res = await api.put(API_ROUTES.stackCards.publishSnapshot, {
        snapshotDate,
        isPublished,
      });
      mutate((key) => typeof key === "string" && key.includes("/stack-cards"));
      return res.data;
    },
    [],
  );

  const updateKartuTumpukanSource = useCallback(
    async (source: "REAL_STOCK" | "CSV") => {
      const activeWarehouse = useAuthStore.getState().activeWarehouse;
      const headers: Record<string, string> = {};
      if (activeWarehouse?.uuid) {
        headers["x-warehouse-id"] = activeWarehouse.uuid;
      }
      const res = await api.put(
        API_ROUTES.stackCards.updateSource,
        { source },
        { headers },
      );
      if (activeWarehouse) {
        const updatedWarehouse = {
          ...activeWarehouse,
          kartuTumpukanSource: source,
        };
        useAuthStore.getState().setActiveWarehouse(updatedWarehouse);
        const currentUser = useAuthStore.getState().user;
        if (currentUser) {
          const updatedAccessible = (currentUser.accessibleWarehouses || []).map(
            (w) => (w.uuid === activeWarehouse.uuid ? updatedWarehouse : w)
          );
          useAuthStore.getState().setAuth(
            {
              ...currentUser,
              accessibleWarehouses: updatedAccessible,
            },
            useAuthStore.getState().token || ""
          );
        }
      }
      mutate((key) => typeof key === "string" && key.includes("/stack-cards"));
      return res.data;
    },
    [],
  );

  /** Downloads every stack card matching the filters as a spreadsheet, with SPK treatment dates */
  const exportStackCardsXlsx = useCallback(
    async (query: {
      search?: string;
      locationName?: string;
      snapshotDate?: string;
      isPublished?: string;
      dataSource?: "REAL_STOCK" | "CSV";
    }) => {
      await downloadStackCardXlsx(API_ROUTES.stackCards.exportXlsx, query);
    },
    [],
  );

  return {
    importStackCards,
    updateStackCard,
    deleteStackCard,
    bulkDeleteStackCards,
    bulkPublishStackCards,
    publishSnapshotDate,
    updateKartuTumpukanSource,
    exportStackCardsXlsx,
  };
}

/** Downloads a kartu tumpukan spreadsheet from an export endpoint with the given filters */
async function downloadStackCardXlsx(
  url: string,
  query: Record<string, string | undefined>,
  filenamePrefix = "kartu-tumpukan",
) {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value) searchParams.append(key, value);
  }
  const qs = searchParams.toString() ? `?${searchParams.toString()}` : "";
  const res = await api.get(`${url}${qs}`, { responseType: "blob" });
  const blobUrl = window.URL.createObjectURL(
    new Blob([res.data], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const link = document.createElement("a");
  link.href = blobUrl;
  link.setAttribute("download", `${filenamePrefix}-${date}.xlsx`);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(blobUrl);
}

/** Tumpukan of the active warehouse that a QR code can be generated for */
export function useStackCardQrLocations(enabled = true) {
  const { data, error, isLoading } = useSWR(
    enabled ? API_ROUTES.stackCards.qrLocations : null,
    (url: string) => api.get(url).then((res) => res.data),
  );

  return {
    qrLocations: (data || []) as StackCardQrLocation[],
    error,
    isLoading,
  };
}

export function useGenerateStackCardQr() {
  const generateQrCodes = useCallback(async (input: GenerateStackCardQrInput) => {
    const res = await api.post(API_ROUTES.stackCards.qrCodes, input);
    return res.data as StackCardQrCode[];
  }, []);

  return { generateQrCodes };
}

/** Excel export of the published kartu tumpukan of a tumpukan (unauthenticated) */
export function usePublicStackCardExport() {
  const exportPublicStackCardsXlsx = useCallback(
    async (
      query: {
        locationUuid: string;
        snapshotDate?: string;
        search?: string;
        printedBy?: string;
      },
      locationName: string,
    ) => {
      await downloadStackCardXlsx(
        API_ROUTES.stackCards.publicExportXlsx,
        query,
        `kartu-tumpukan-${locationName.replace(/[^\w.-]+/g, "_")}`,
      );
    },
    [],
  );

  return { exportPublicStackCardsXlsx };
}

/** SWR read of a public endpoint for a scanned tumpukan; idle without a uuid */
function usePublicStackCardSWR(
  route: string,
  locationUuid?: string,
  query: Record<string, string | number | undefined> = {},
) {
  const searchParams = new URLSearchParams({ locationUuid: locationUuid || "" });
  for (const [key, value] of Object.entries(query)) {
    if (value) searchParams.append(key, String(value));
  }
  return useSWR(
    locationUuid ? `${route}?${searchParams.toString()}` : null,
    (url: string) => api.get(url).then((res) => res.data),
  );
}

/** Name, warehouse and last Odoo sync of the scanned tumpukan */
export function usePublicStackCardInfo(locationUuid?: string) {
  const { data, error, isLoading } = usePublicStackCardSWR(
    API_ROUTES.stackCards.publicInfo,
    locationUuid,
  );
  return {
    info: data as PublicStackCardInfo | undefined,
    error,
    isLoading,
  };
}

export function usePublicStackCards(
  locationUuid?: string,
  query?: {
    search?: string;
    page?: number;
    limit?: number;
    snapshotDate?: string;
  },
) {
  const { data, error, isLoading } = usePublicStackCardSWR(
    API_ROUTES.stackCards.publicList,
    locationUuid,
    query,
  );
  return { stackCardData: data, error, isLoading };
}

export function usePublicStackCardDates(locationUuid?: string) {
  const { data, error, isLoading } = usePublicStackCardSWR(
    API_ROUTES.stackCards.publicSnapshotDates,
    locationUuid,
  );
  return { dates: (data || []) as string[], error, isLoading };
}

export interface StackCardOpnameCalculation {
  opnameUuid: string;
  opnameNumber: string;
  status: "DRAFT" | "COMPLETED";
  /** Completion date, or the last save of a draft */
  countedAt: string;
  uom: string | null;
  calculations: { expression: string; result: number }[];
  total: number;
  note: string | null;
}

/** Calculation and note of a tumpukan from its latest non-empty Stock Opname count. */
export function usePublicStackCardOpname(locationUuid?: string) {
  const { data, error, isLoading } = usePublicStackCardSWR(
    API_ROUTES.stackCards.publicStockOpname,
    locationUuid,
  );
  return {
    // The API answers null (empty body) when no opname counted the tumpukan
    opname: (data || null) as StackCardOpnameCalculation | null,
    error,
    isLoading,
  };
}

/** Published tumpukan in the same warehouse as the scanned one */
export function usePublicStackCardLocations(locationUuid?: string) {
  const { data, error, isLoading } = usePublicStackCardSWR(
    API_ROUTES.stackCards.publicLocations,
    locationUuid,
  );
  return {
    locations: (data || []) as PublicStackCardLocation[],
    error,
    isLoading,
  };
}
