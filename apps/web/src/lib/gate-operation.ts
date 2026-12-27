/** Readable date and time of a gate operation */
export function formatGateDate(value: string | Date): string {
  return new Date(value).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** History text of a GATE_OPERATION_UPDATE audit log */
export function describeGateOperationUpdate(details: any): string {
  const { before, after } = details ?? {};
  if (!before || !after) return "Mengubah data gate operation.";
  const changes: string[] = [];
  if (before.createdAt !== after.createdAt) {
    changes.push(`Tanggal: ${formatGateDate(before.createdAt)} → ${formatGateDate(after.createdAt)}`);
  }
  if (before.clientPartner !== after.clientPartner) {
    changes.push(`Client: ${before.clientPartner || "-"} → ${after.clientPartner || "-"}`);
  }
  return changes.join(". ") || "Tidak ada perubahan.";
}
