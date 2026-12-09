import { useCallback } from "react";
import useSWR, { mutate } from "swr";
import { api } from "@/lib/axios";
import { API_ROUTES } from "@/lib/api-routes";
import type { InventoryExportQueryInput, InventoryListResponse } from "@bulog-wms/schema";

/** Saves a downloaded blob under the server-provided (or fallback) file name */
function saveBlob(data: BlobPart, type: string, headerDisposition: string | undefined, fallback: string) {
  const match = headerDisposition?.match(/filename="?([^";]+)"?/i);
  const url = window.URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", match?.[1] || fallback);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

const exportQueryString = (filters: InventoryExportQueryInput) => {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.category) params.set("category", filters.category);
  if (filters.gudang) params.set("gudang", filters.gudang);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
};

export function useInventory(query?: {
  search?: string;
  page?: number;
  limit?: number;
  /** Commodity (BERAS) or program (SPHP) */
  category?: string;
  /** Gudang (building) such as "GBB 01" */
  gudang?: string;
}) {
  const queryString = query
    ? `?page=${query.page || 1}&limit=${query.limit || 10}&search=${encodeURIComponent(query.search || "")}&category=${encodeURIComponent(query.category || "")}&gudang=${encodeURIComponent(query.gudang || "")}`
    : "";

  const { data, error, isLoading } = useSWR<InventoryListResponse>(
    query ? `${API_ROUTES.inventory.list}${queryString}` : null,
    (url: string) => api.get<InventoryListResponse>(url).then((res) => res.data),
    // Keep the warehouse summary on screen while another page or filter loads
    { keepPreviousData: true },
  );

  const refresh = useCallback(() => {
    mutate(
      (key) =>
        typeof key === "string" && key.startsWith(API_ROUTES.inventory.list),
    );
  }, []);

  /** Laporan Stok PDF (ringkasan + detail) for the current filters */
  const exportPdf = useCallback(async (filters: InventoryExportQueryInput = {}) => {
    const res = await api.get(`${API_ROUTES.inventory.exportPdf}${exportQueryString(filters)}`, {
      responseType: "blob",
    });
    saveBlob(res.data, "application/pdf", res.headers["content-disposition"], "Laporan-Stok.pdf");
  }, []);

  /** Laporan Stok Excel (sheet Ringkasan + Detail) for the current filters */
  const exportXlsx = useCallback(async (filters: InventoryExportQueryInput = {}) => {
    const res = await api.get(`${API_ROUTES.inventory.exportXlsx}${exportQueryString(filters)}`, {
      responseType: "blob",
    });
    saveBlob(
      res.data,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      res.headers["content-disposition"],
      "Laporan-Stok.xlsx",
    );
  }, []);

  return {
    inventoryData: data,
    error,
    isLoading,
    refresh,
    exportPdf,
    exportXlsx,
  };
}

export function useInventoryDetail(productUuid?: string, gudang?: string) {
  const detailUrl = productUuid
    ? `${API_ROUTES.inventory.detail(productUuid)}${gudang ? `?gudang=${encodeURIComponent(gudang)}` : ""}`
    : null;
  const { data, error, isLoading } = useSWR(
    detailUrl,
    (url) => api.get(url).then((res) => res.data),
  );

  const refreshDetail = useCallback(() => {
    if (detailUrl) {
      mutate(detailUrl);
    }
  }, [detailUrl]);

  return {
    detailData: data,
    error,
    isLoading,
    refresh: refreshDetail,
  };
}

export function useInventorySyncStatus() {
  const {
    data,
    error,
    isLoading,
    mutate: refreshStatus,
  } = useSWR(`${API_ROUTES.inventory.list}/sync/status`, (url) =>
    api.get(url).then((res) => res.data),
  );

  return {
    statusData: data,
    error,
    isLoading,
    refreshStatus,
  };
}

export function useWarehouseLocations() {
  const { data, error, isLoading } = useSWR(
    `${API_ROUTES.inventory.list}/locations`,
    (url) => api.get(url).then((res) => res.data),
  );

  return {
    locations: (data || []) as {
      id: number;
      uuid: string;
      displayName: string;
    }[],
    error,
    isLoading,
  };
}

export function useProducts(query?: {
  search?: string;
  selectedId?: number;
  selectedUuid?: string;
  onlyAvailable?: boolean;
  /** List products in stock at the active warehouse first (adds `stockInWarehouse`) */
  prioritizeStocked?: boolean;
}) {
  const searchParams = new URLSearchParams();
  if (query?.search) searchParams.append("search", query.search);
  if (query?.selectedId) searchParams.append("selectedId", String(query.selectedId));
  if (query?.selectedUuid) searchParams.append("selectedUuid", query.selectedUuid);
  if (query?.onlyAvailable) searchParams.append("onlyAvailable", "true");
  if (query?.prioritizeStocked) searchParams.append("prioritizeStocked", "true");

  const queryString = searchParams.toString() ? `?${searchParams.toString()}` : "";
  const { data, error, isLoading, mutate } = useSWR(
    `${API_ROUTES.inventory.products}${queryString}`,
    (url) => api.get(url).then((res) => res.data),
  );

  return {
    products: data || [],
    error,
    isLoading,
    mutate,
  };
}
