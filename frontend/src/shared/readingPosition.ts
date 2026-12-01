/** Move the former numeric-suffix cache to the current material key, once. */
export function migrateReadingPosition(
  storage: Storage,
  userId: number,
  classroomId: number,
  materialId: number,
) {
  const current = `read:${userId}:${classroomId}:material-${materialId}`;
  const pattern = new RegExp(`^${current}-(\\d+)(:(?:pdf|video))?$`);
  const previous: { key: string; number: number; suffix: string }[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    const match = key?.match(pattern);
    if (key && match) previous.push({ key, number: Number(match[1]), suffix: match[2] ?? "" });
  }
  previous.sort((a, b) => b.number - a.number);
  for (const entry of previous) {
    const target = current + entry.suffix;
    const value = storage.getItem(entry.key);
    if (storage.getItem(target) === null && value !== null) storage.setItem(target, value);
  }
  for (const entry of previous) storage.removeItem(entry.key);
}

/** Text readers store an array index; reuse its actual page number when PDF arrives. */
export function pdfResumePage(
  pages: { page_no: number }[],
  requested: number | null | undefined,
  savedPdf: string | null,
  textIndex: number,
  totalPages?: number,
) {
  const maxPageNo =
    totalPages && totalPages > 0
      ? totalPages
      : pages.reduce((max, item) => Math.max(max, item.page_no), 0);
  const candidates = [
    requested,
    savedPdf === null ? undefined : Number(savedPdf),
    pages[textIndex]?.page_no,
    1,
  ];
  return (
    candidates.find((page): page is number => {
      if (typeof page !== "number" || !Number.isInteger(page) || page <= 0) {
        return false;
      }
      if (totalPages && totalPages > 0) {
        return page <= totalPages;
      }
      if (!pages.length) return true;
      return page <= maxPageNo;
    }) ?? 1
  );
}
