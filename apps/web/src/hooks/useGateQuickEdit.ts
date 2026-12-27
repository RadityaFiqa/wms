import { useCallback } from "react";
import useSWR, { mutate } from "swr";
import type {
  GateDocumentAssignmentResult,
  UpdateGateOperationDetailsInput,
} from "@bulog-wms/schema";
import { api } from "@/lib/axios";
import { API_ROUTES } from "@/lib/api-routes";

/** Reload everything that is calculated from gate operations */
function refreshGateData() {
  return mutate(
    (key) =>
      typeof key === "string" &&
      [
        API_ROUTES.reconciliation.list,
        API_ROUTES.gateOperations.list,
        API_ROUTES.erpDocumentReferences.list,
      ].some((prefix) => key.startsWith(prefix)),
  );
}

/** Edits on gate operations made straight from a list */
export function useGateQuickEdit() {
  const updateDetails = useCallback(
    async (operationUuid: string, payload: UpdateGateOperationDetailsInput) => {
      await api.put(API_ROUTES.gateOperations.update(operationUuid), payload);
      await refreshGateData();
    },
    [],
  );

  const updateQuantity = useCallback(
    async (cargoUuid: string, quantity: number) => {
      await api.put(API_ROUTES.gateOperations.updateCargo(cargoUuid), { quantity });
      await refreshGateData();
    },
    [],
  );

  const assignDocument = useCallback(
    async (documentUuid: string, cargoUuids: string[]): Promise<GateDocumentAssignmentResult> => {
      const res = await api.post(API_ROUTES.gateOperations.assignDocument, {
        documentUuid,
        cargoUuids,
      });
      await refreshGateData();
      return res.data;
    },
    [],
  );

  const unassignDocument = useCallback(async (cargoUuid: string) => {
    await api.delete(API_ROUTES.gateOperations.unassignDocument(cargoUuid));
    await refreshGateData();
  }, []);

  return { updateDetails, updateQuantity, assignDocument, unassignDocument };
}

/** What assigning the document to these cargo lines would do */
export function useDocumentAssignmentPreview(documentUuid: string | null, cargoUuids: string[]) {
  const { data, error, isLoading, isValidating } = useSWR<GateDocumentAssignmentResult>(
    documentUuid && cargoUuids.length > 0
      ? [API_ROUTES.gateOperations.previewAssignDocument, documentUuid, cargoUuids.join(",")]
      : null,
    () =>
      api
        .post(API_ROUTES.gateOperations.previewAssignDocument, { documentUuid, cargoUuids })
        .then((res) => res.data),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  return { preview: data, error, isLoading: isLoading || isValidating };
}
